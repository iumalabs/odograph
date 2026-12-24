import { cleanupTelegramUploads, type TelegramMedia } from "../../src/server/attachments/telegram";
import { env, SELF } from "cloudflare:test";
import { expect, it } from "vitest";
import { fuelScans } from "../../src/server/routes/v1/fuel-scans";
import { pairedMessage, type Reply } from "../../src/server/routes/v1/telegram-fuel";
import {
  abandonedTelegramUploads,
  challengeTelegram,
  confirmTelegram,
  confirmTelegramReminder,
  createReminderRule,
  findReminderRuleById,
  listAttachmentsForServiceRecord,
  listFuelRecordsWithEconomy,
  listServiceRecords,
  saveTelegramRecord,
  setTelegramDraft,
  setTelegramReminders,
  setTelegramService,
  stageTelegramUpload,
  startTelegramPair,
  telegramLink,
  telegramReminderDestination,
  telegramStatus,
  type TenantContext,
  updateReminderRule,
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
  const media: TelegramMedia = {
    bucket: env.ATTACHMENTS,
    download: () => Promise.resolve(new Uint8Array([255, 216, 255, 217])),
  };
  const send = async (text: string, language_code = "ru") => {
    const reply = await pairedMessage(db, chat, {
      chat: { type: "private", id: 33 },
      from: { language_code },
      ...(text.startsWith("photo") ? { photo: [{ file_id: text }] } : { text }),
    }, (_file, _unit, service) => {
      expect(service).toBe(true);
      return Promise.resolve({ odometer: 56007, volume: 10, cost: 9800 });
    }, media);
    return reply!;
  };
  return {
    owner,
    id,
    chat,
    send,
    toggle,
    media,
    headers,
    records: () => listServiceRecords(db, owner, id),
  };
}
function saveButton(reply: Reply, icon = "✅") {
  const markup = reply.reply_markup;
  if (!markup || !("keyboard" in markup)) throw Error("No review keyboard");
  const save = markup.keyboard.flat().find((key) => key.startsWith(icon));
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
  expect(await listAttachmentsForServiceRecord(db, owner, (await records())[0]!.id)).toHaveLength(
    0,
  );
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

it("keeps the repair draft on partial upload failure and attaches each file once on retry", async () => {
  const { send, toggle, media, records, owner, headers } = await setup();
  await toggle(true);
  await send("/service");
  await send("Замена фар");
  const first = saveButton(await send("photo"), "📎");
  const next = await send("photo2");
  const save = saveButton(next, "📎");
  expect(save).toContain("(2)");
  const objects = async () =>
    (await env.ATTACHMENTS.list({ prefix: "tenants/" + owner.tenantId + "/" })).objects;
  const download = media.download;
  media.download = (file) =>
    file === "photo2" ? Promise.reject(Error("unavailable")) : download(file, false);
  expect((await send(first)).text).toContain("изменились");
  expect((await send(save)).text).toContain("Не удалось");
  expect(await objects()).toHaveLength(0);
  expect(await records()).toHaveLength(0);
  media.download = download;
  await Promise.all([send(save), send(save)]);
  expect(await records()).toHaveLength(1);
  const record = (await records())[0]!;
  const files = await listAttachmentsForServiceRecord(db, owner, record.id);
  expect(files).toHaveLength(2);
  expect(await objects()).toHaveLength(2);
  expect(await abandonedTelegramUploads(db, record.id)).toHaveLength(0);
  const url = "https://example.org/api/v1/service-records/" + record.id;
  const image = await SELF.fetch(url + "/attachments/" + files[0]!.id, { headers });
  expect(image.status).toBe(200);
  expect(image.headers.get("Content-Type")).toBe("image/jpeg");
  expect((await SELF.fetch(url, { headers, method: "DELETE" })).ok).toBe(true);
  expect(await objects()).toHaveLength(0);
});
it("cleans up a service upload if access is revoked during download", async () => {
  const { send, toggle, media, records, owner } = await setup();
  await toggle(true);
  await send("/service");
  await send("Замена фильтра");
  const save = saveButton(await send("photo"), "📎");
  const download = media.download;
  media.download = async (file) => {
    await toggle(false);
    return download(file, false);
  };
  expect((await send(save)).text).toContain("изменились");
  expect(await records()).toHaveLength(0);
  expect((await env.ATTACHMENTS.list({ prefix: "tenants/" + owner.tenantId + "/" })).objects)
    .toHaveLength(0);
});
it("preserves live upload markers and removes abandoned files idempotently", async () => {
  const recordId = crypto.randomUUID(), r2Key = "test/" + recordId;
  await stageTelegramUpload(db, {
    recordId,
    files: [{ id: "test", r2Key, size: 1, contentType: "image/jpeg" }],
  });
  await env.ATTACHMENTS.put(r2Key, "x");
  await cleanupTelegramUploads(db, env.ATTACHMENTS);
  expect(await env.ATTACHMENTS.head(r2Key)).not.toBeNull();
  await cleanupTelegramUploads(db, env.ATTACHMENTS, recordId);
  await cleanupTelegramUploads(db, env.ATTACHMENTS, recordId);
  expect(await env.ATTACHMENTS.head(r2Key)).toBeNull();
  expect(await abandonedTelegramUploads(db, recordId)).toHaveLength(0);
});

it("counts only distinct accepted photos on the review keyboard", async () => {
  const { send, toggle } = await setup();
  await toggle(true);
  await send("/service");
  await send("Осмотр");
  for (let i = 0; i < 6; i++) await send("photo1");
  const limited = await send("photo2");
  expect(limited.text).toContain("Лимит");
  expect(saveButton(limited, "📎")).toContain("(1)");
});

async function maintenance() {
  const s = await setup();
  const { owner, id, chat } = s;
  const rule = await createReminderRule(db, owner, id, {
    label: "Engine oil",
    intervalDays: 30,
    lastDoneDate: "2020-01-01",
    intervalDistance: 10000,
    lastDoneOdometer: 45000,
  });
  const other = await createReminderRule(db, owner, id, {
    label: "Gearbox",
    intervalDays: 100,
    lastDoneDate: "2021-01-01",
    intervalDistance: null,
    lastDoneOdometer: null,
  });
  await createReminderRule(db, owner, id, {
    label: "Future",
    intervalDays: 100,
    lastDoneDate: new Date().toISOString().slice(0, 10),
    intervalDistance: null,
    lastDoneOdometer: null,
  });
  const choice = (await telegramStatus(db, owner, id))!.choice as string;
  expect((await s.send("/due")).text).not.toContain("Engine oil");
  await setTelegramReminders(db, owner, id, choice, true);
  expect((await s.send("/due")).text).not.toContain("Engine oil");
  const target = (await telegramReminderDestination(db, chat))!;
  await confirmTelegramReminder(db, chat, target.id, "test", "ru");
  const readOnly = await s.send("/due");
  expect(readOnly.text).toContain("Gearbox");
  expect(JSON.stringify(readOnly)).not.toContain("🛠");
  expect(readOnly.text).not.toContain("Future");
  await s.toggle(true);
  const menu = await s.send("/due");
  const button = saveButton(menu, "🛠 Выполнено · Engine oil");
  return {
    ...s,
    button,
    rule,
    other,
    choice,
    read: (key: string) => findReminderRuleById(db, owner, key),
  };
}

it("reviews a receipt and atomically advances one rule with the confirmed date and mileage", async () => {
  const s = await maintenance();
  const draft = await s.send(s.button);
  expect(draft.text).toContain("Укажите пробег");
  expect(JSON.stringify(draft)).not.toContain("✅ Сохранить");
  await s.send("Дата");
  await s.send("2026-01-01");
  const button = saveButton(await s.send("photo1"), "📎");
  expect(await s.records()).toHaveLength(0);
  const reply = await s.send(button);
  expect(reply.text).toContain("2026-01-31");
  expect(reply.text).toContain("66007 km");
  await s.send(button);
  const records = await s.records();
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    description: "Engine oil",
    odometerReading: 56007,
    cost: 9800,
    serviceDate: "2026-01-01",
  });
  expect(await listAttachmentsForServiceRecord(db, s.owner, records[0]!.id)).toHaveLength(1);
  expect(await s.read(s.rule.id)).toMatchObject({
    lastDoneDate: "2026-01-01",
    lastDoneOdometer: 56007,
    dueOdometer: 66007,
  });
  expect((await s.read(s.other.id))?.lastDoneDate).toBe("2021-01-01");
  await s.send(s.button);
  expect((await telegramLink(db, s.chat))?.draft).toBeNull();
});

it("keeps other drafts, rejects changed rules and blocks reviewed saves after revocation", async () => {
  const s = await maintenance();
  await s.send("/fuel");
  const before = await telegramLink(db, s.chat);
  await s.send(s.button);
  expect(await telegramLink(db, s.chat)).toEqual(before);
  await s.send("/cancel");
  await s.send(s.button);
  await s.send("Пробег");
  const stale = saveButton(await s.send("55000"));
  await updateReminderRule(db, s.owner, s.rule.id, { intervalDistance: 9000 });
  await s.send(stale);
  await s.send("/cancel");
  await s.send(saveButton(await s.send("/due"), "🛠 Выполнено · Engine"));
  const save = saveButton(await s.send("photo2"), "📎");
  await setTelegramReminders(db, s.owner, s.id, s.choice, false);
  await s.send(save);
  expect(await s.records()).toHaveLength(0);
  expect((await s.read(s.rule.id))?.lastDoneOdometer).toBe(45000);
});

it("saves a manual date-only completion once under concurrent taps", async () => {
  const s = await maintenance();
  const done = saveButton(await s.send("/due", "en"), "🛠 Done · Gearbox");
  await s.send(done, "en");
  await s.send("Total", "en");
  const save = saveButton(await s.send("50", "en"));
  await Promise.all([s.send(save, "en"), s.send(save, "en")]);
  expect(await s.records()).toHaveLength(1);
  expect((await s.records())[0]).toMatchObject({ cost: 50, description: "Gearbox" });
  expect((await s.read(s.other.id))?.status).toBe("on_track");
});
