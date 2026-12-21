import { env, SELF } from "cloudflare:test";
import { expect, it } from "vitest";
import { fuelScans } from "../../src/server/routes/v1/fuel-scans";
import { pairedMessage, type Reply } from "../../src/server/routes/v1/telegram-fuel";
import {
  challengeTelegram,
  confirmTelegram,
  listFuelRecordsWithEconomy,
  listServiceRecords,
  saveTelegramRecord,
  setTelegramDraft,
  setTelegramService,
  startTelegramPair,
  telegramLink,
  type TenantContext,
} from "../../src/server/db/repository";

const db = env.DB;
async function setup() {
  const session = await SELF.fetch("https://example.org/api/v1/_dev/session", { method: "POST" });
  const owner = await session.json<TenantContext>();
  const headers = {
    Cookie: session.headers.get("set-cookie")!.split(";")[0]!,
    "Content-Type": "application/json",
  };
  const { id } = await (await SELF.fetch("https://example.org/api/v1/vehicles", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Test", odometerUnit: "km" }),
  })).json<{ id: string }>();
  const chat = crypto.randomUUID();
  const key = await startTelegramPair(db, owner, id, "KGS", "Asia/Bishkek");
  const pin = await challengeTelegram(db, key!, chat);
  expect(await confirmTelegram(db, owner, id, pin!)).toBe(true);
  const toggle = (enabled: boolean, marker = "scan") =>
    fuelScans.request("/vehicle/" + id + "/pair", {
      method: "POST",
      headers: { ...headers, "X-Odograph": marker },
      body: JSON.stringify({ action: "service", enabled }),
    }, env);
  const send = async (text: string, language_code = "ru") => {
    const reply = await pairedMessage(db, chat, {
      chat: { type: "private", id: 33 },
      from: { language_code },
      ...(text === "photo" ? { photo: [{ file_id: "receipt" }] } : { text }),
    }, (_file, _unit, service) => {
      expect(service).toBe(true);
      return Promise.resolve({ odometer: 56007, volume: 10, cost: 9800 });
    });
    return reply!;
  };
  return { owner, id, chat, send, toggle, records: () => listServiceRecords(db, owner, id) };
}
function saveButton(reply: Reply) {
  const markup = reply.reply_markup;
  if (!markup || !("keyboard" in markup)) throw Error("No review keyboard");
  const save = markup.keyboard.flat().find((key) => key.startsWith("✅"));
  expect(save).toBeDefined();
  return save!;
}
it("requires owner opt-in and invalidates reviewed repairs on revocation", async () => {
  const { id, chat, send, toggle, records, owner } = await setup();
  expect((await send("/repair")).text).toContain("Включите");
  expect((await toggle(true, "")).status).toBe(403);
  expect(await setTelegramService(db, { ...owner, userId: crypto.randomUUID() }, id, true)).toBe(
    false,
  );
  expect((await toggle(true)).status).toBe(204);
  const starting = (await telegramLink(db, chat))!;
  await toggle(false);
  expect(await setTelegramDraft(db, starting, JSON.stringify({ kind: "service" }))).toBeNull();
  await toggle(true);
  await send("/repair");
  const save = saveButton(await send("Замена колодок"));
  const before = (await telegramLink(db, chat))!;
  expect((await toggle(false)).status).toBe(204);
  expect(
    await saveTelegramRecord(db, before, {
      description: "Замена колодок",
      serviceDate: "2026-12-20",
      odometerReading: null,
      cost: null,
      performedBy: null,
      notes: null,
    }),
  ).toBe(false);
  await send(save);
  expect(await records()).toHaveLength(0);
  expect((await send("/fuel")).text).toContain("Объём");
});
it("merges invoice readings, preserves corrections and only commits the latest review", async () => {
  const { send, toggle, records, owner, id } = await setup();
  await toggle(true);
  await send("/fuel");
  expect((await send("/service")).text).toContain("/cancel");
  await send("/cancel");
  expect((await send("/service")).text).toContain("Опишите");
  expect((await send("/fuel")).text).toContain("/cancel");
  const first = saveButton(await send("Замена масла"));
  await send("Сумма");
  await send("9300,5");
  const scan = await send("photo");
  expect(scan.text).toContain("56007 km");
  expect(scan.text).toContain("9300.5 KGS");
  expect(scan.text).not.toContain("Объём");
  await send("Исполнитель");
  await send("В мастерской");
  await send("Дата");
  await send("2026-12-20");
  await send("Заметки");
  const latest = saveButton(await send("Фильтр включён"));
  await send(first);
  expect(await records()).toHaveLength(0);
  await Promise.all([send(latest), send(latest)]);
  expect(await records()).toMatchObject([{
    description: "Замена масла",
    serviceDate: "2026-12-20",
    cost: 9300.5,
    odometerReading: 56007,
    performedBy: "shop",
    notes: "Фильтр включён",
  }]);
  expect(await listFuelRecordsWithEconomy(db, owner, id)).toHaveLength(0);
});
it("supports minimal service entries and normal duplicate classification", async () => {
  const { send, toggle, records } = await setup();
  await toggle(true);
  for (let i = 0; i < 2; i++) {
    await send("/service", "en");
    await send("Rotate tires", "en");
    await send("Total", "en");
    await send("100", "en");
    await send("Total", "en");
    const review = await send("Clear", "en");
    expect((await send(saveButton(review), "en")).text).toContain("Service record saved");
  }
  const entries = await records();
  expect(entries).toHaveLength(2);
  const original = entries.find((e) => !e.duplicateOfId)!;
  expect(original).toMatchObject({
    cost: null,
    performedBy: null,
    notes: null,
    odometerReading: null,
  });
  expect(entries.some((e) => e.duplicateOfId === original.id)).toBe(true);
});
