import { env, SELF } from "cloudflare:test";
import { expect, it } from "vitest";
import {
  challengeTelegram,
  confirmTelegram,
  createFuelRecord,
  createServiceRecord,
  listFuelRecordsWithEconomy,
  listServiceRecords,
  setTelegramService,
  startTelegramPair,
  telegramLink,
  type TenantContext,
  updateFuelRecord,
} from "../../src/server/db/repository";
import { fuelScans } from "../../src/server/routes/v1/fuel-scans";
import { pairedMessage, type Reply } from "../../src/server/routes/v1/telegram-fuel";

const db = env.DB;
async function setup() {
  const session = await SELF.fetch("https://example.org/api/v1/_dev/session", { method: "POST" });
  const owner = await session.json<TenantContext>();
  const headers = {
    Cookie: session.headers.get("set-cookie")!.split(";")[0]!,
    "Content-Type": "application/json",
  };
  async function add(name: string, odometerUnit = "km") {
    const result = await SELF.fetch("https://example.org/api/v1/vehicles", {
      method: "POST",
      headers,
      body: JSON.stringify({ name, odometerUnit }),
    });
    return (await result.json<{ id: string }>()).id;
  }
  const first = await add("Forester");
  const second = await add("Forester", "mi");
  const chat = crypto.randomUUID();
  async function pair() {
    const token = await startTelegramPair(db, owner, first, "KGS", "Asia/Bishkek");
    const pin = await challengeTelegram(db, token!, chat);
    expect(await confirmTelegram(db, owner, first, pin!)).toBe(true);
  }
  await pair();
  async function status(id: string) {
    const res = await fuelScans.request("/vehicle/" + id, { headers }, env);
    return (await res.json() as {
      pairing: {
        vehicleId: string;
        activeChoice: string;
        choice: string;
        statsEnabled: number;
        historyEnabled: number;
        allowed: number;
        serviceEnabled: number;
      };
    }).pairing;
  }
  const activeChoice = (await status(first)).activeChoice;
  async function grant(id: string, enabled = true, key = activeChoice) {
    const res = await fuelScans.request("/vehicle/" + id + "/pair", {
      method: "POST",
      headers: { ...headers, "X-Odograph": "scan" },
      body: JSON.stringify({ action: "vehicle", enabled, activeChoice: key }),
    }, env);
    return res.status;
  }
  async function stats(id: string, enabled: boolean, choice: string) {
    return (await fuelScans.request("/vehicle/" + id + "/pair", {
      method: "POST",
      headers: { ...headers, "X-Odograph": "scan" },
      body: JSON.stringify({ action: "stats", enabled, choice }),
    }, env)).status;
  }
  async function history(enabled = true, choice = activeChoice) {
    return (await fuelScans.request("/vehicle/" + first + "/pair", {
      method: "POST",
      headers: { ...headers, "X-Odograph": "scan" },
      body: JSON.stringify({ action: "history", enabled, choice }),
    }, env)).status;
  }
  async function send(text: string, language_code = "en") {
    const reply = await pairedMessage(db, chat, {
      text,
      chat: { type: "private", id: 124 },
      from: { language_code },
    }, () => Promise.reject(Error("unexpected photo")));
    return reply!;
  }
  return { owner, first, second, chat, send, status, grant, pair, add, stats, history };
}
function buttons(reply: Reply) {
  const markup = reply.reply_markup;
  if (!markup || !("keyboard" in markup)) throw Error("Expected keyboard");
  return markup.keyboard.flat();
}
it("switches the vehicle and units, preserves independent service permission and saves to the selected log", async () => {
  const { owner, first, second, chat, send, status, grant } = await setup();
  expect(await setTelegramService(db, owner, first, true)).toBe(true);
  expect((await status(second)).allowed).toBe(0);
  expect(buttons(await send("/vehicles")).filter((b) => b.startsWith("🚙"))).toHaveLength(1);
  expect(await grant(second)).toBe(204);
  const choices = buttons(await send("🚗 Vehicles"));
  const miles = choices.find((b) => b.includes("· mi"))!;
  const km = choices.find((b) => b.includes("· km"))!;
  expect((await send(miles)).text).toContain("Forester · mi");
  expect((await telegramLink(db, chat))?.vehicleId).toBe(second);
  expect((await send(km)).text).toContain("changed");
  expect((await send("/service")).text).toContain("Enable service");
  const back = buttons(await send("/vehicles")).find((b) => b.includes("· km"))!;
  expect((await send("/fuel")).text).toContain("US gal");
  await send("Odometer");
  await send("4800");
  expect((await send(back)).text).toContain("/cancel");
  await send("Volume");
  await send("10");
  await send("Total");
  const save = buttons(await send("39")).find((b) => b.startsWith("✅"))!;
  await send(save);
  expect(await listFuelRecordsWithEconomy(db, owner, first)).toHaveLength(0);
  expect(await listFuelRecordsWithEconomy(db, owner, second)).toMatchObject([{
    volume: 10,
    cost: 39,
    odometerReading: 4800,
  }]);
  const next = buttons(await send("/vehicles")).find((b) => b.includes("· km"))!;
  await send(next);
  expect((await telegramLink(db, chat))?.serviceEnabled).toBe(1);
  await send("/repair");
  await send(buttons(await send("Oil change")).find((b) => b.startsWith("✅"))!);
  expect(await listServiceRecords(db, owner, first)).toHaveLength(1);
  expect(await listServiceRecords(db, owner, second)).toHaveLength(0);
});
it("rejects a foreign vehicle, revoked buttons and old grants after re-pairing", async () => {
  const { first, second, grant, send, status, pair } = await setup();
  const foreign = await setup();
  expect(await grant(foreign.second)).toBe(409);
  expect(await grant(first, false)).toBe(409);
  expect(await grant(second)).toBe(204);
  const old = buttons(await send("/vehicles")).find((b) => b.includes("· mi"))!;
  expect(await grant(second, false)).toBe(204);
  expect((await send(old)).text).toContain("changed");
  expect(await grant(second)).toBe(204);
  expect((await send(old)).text).toContain("changed");
  await send("/unlink");
  await pair();
  expect((await status(second)).allowed).toBe(0);
  expect(await grant(second)).toBe(409);
});
it("paginates the permitted garage and distinguishes identical vehicle names and units", async () => {
  const { grant, send, add } = await setup();
  for (let i = 0; i < 8; i++) expect(await grant(await add("Forester"))).toBe(204);
  const first = buttons(await send("/vehicles"));
  expect(new Set(first.filter((b) => b.startsWith("🚙"))).size).toBe(8);
  expect(first).toContain("/vehicles 2");
  expect(buttons(await send("/vehicles 2"))).toContain("/vehicles 1");
});

it("limits stats to explicitly enabled vehicles and invalidates old permissions", async () => {
  const { first, second, send, status, grant, stats, pair } = await setup();
  const { choice, statsEnabled } = await status(first);
  expect(statsEnabled).toBe(0);
  expect(buttons(await send("/start"))).toContain("📊 Stats");
  expect((await send("/stats")).text).toContain("Allow expense access");
  expect(await stats(first, true, "old")).toBe(409);
  expect(await stats(first, true, choice)).toBe(204);
  expect((await send("📊 Stats")).text).toContain("No fuel");
  expect(await grant(second)).toBe(204);
  expect(await stats(second, true, choice)).toBe(409);
  await send(buttons(await send("/vehicles")).find((b) => b.includes("· mi"))!);
  expect((await send("/stats")).text).toContain("Allow expense access");
  const key = (await status(second)).choice;
  expect(await stats(second, true, key)).toBe(204);
  expect((await send("/stats")).text).toContain("No fuel");
  expect(await stats(second, false, key)).toBe(204);
  expect((await send("/stats")).text).toContain("Allow expense access");
  await send("/unlink");
  await pair();
  expect(await stats(first, true, choice)).toBe(409);
  expect((await send("/stats")).text).toContain("Allow expense access");
});

it("uses dashboard totals without duplicates, preserves drafts and hides raw records", async () => {
  const { first, send, status, stats, owner, chat } = await setup();
  await stats(first, true, (await status(first)).choice);
  const fuel = (odometerReading: number) =>
    createFuelRecord(db, owner, first, {
      fuelDate: "2026-01-01",
      volume: 8,
      cost: 100,
      odometerReading,
      station: null,
      notes: null,
    });
  await fuel(1000);
  expect((await send("/stats")).text).toContain("Average economy · —");
  await fuel(1100);
  await fuel(1100);
  await createServiceRecord(db, owner, first, {
    serviceDate: "2026-01-02",
    description: "private work",
    cost: 50,
    odometerReading: null,
    notes: null,
    performedBy: null,
  });
  await send("/fuel");
  await send("Odometer");
  const before = await telegramLink(db, chat);
  const report = (await send("📊 Статистика", "ru")).text;
  expect(report).toContain("8.00 л/100 км");
  expect(report).toContain("Топливо · 200.00 KGS");
  expect(report).toContain("Обслуживание · 50.00 KGS");
  expect(report).toContain("Всего · 250.00 KGS");
  expect(report).toContain("2.50 KGS/км");
  expect(report).not.toContain("private work");
  expect(await telegramLink(db, chat)).toEqual(before);
});

it("reports miles and US gallons for the selected vehicle", async () => {
  const { owner, second, grant, stats, status, send } = await setup();
  await grant(second);
  await stats(second, true, (await status(second)).choice);
  await send(buttons(await send("/vehicles")).find((b) => b.includes("· mi"))!);
  for (const odometerReading of [200, 440]) {
    await createFuelRecord(db, owner, second, {
      fuelDate: "2026-02-01",
      volume: 10,
      cost: 60,
      odometerReading,
      station: null,
      notes: null,
    });
  }
  const report = (await send("/stats")).text;
  expect(report).toContain("440 mi");
  expect(report).toContain("24.00 mpg");
  expect(report).toContain("0.50 KGS/mi");
});

async function historySetup() {
  const s = await setup();
  const fuel = (day: number, id = s.first) =>
    createFuelRecord(db, s.owner, id, {
      fuelDate: "2026-01-0" + day,
      odometerReading: 1000 * day,
      volume: 40,
      cost: 200,
      station: "private station",
      notes: "private notes",
    });
  const record = await fuel(1);
  await fuel(8, s.second);
  expect((await s.status(s.first)).historyEnabled).toBe(0);
  await s.stats(s.first, true, (await s.status(s.first)).choice);
  expect((await s.send("/history")).text).toContain("Allow history");
  expect(await s.history(true, "stale")).toBe(409);
  expect(await s.history()).toBe(204);
  const list = () => listFuelRecordsWithEconomy(db, s.owner, s.first);
  return { ...s, fuel, record, list };
}
it("pages only current vehicle entries and saves a correction once without exposing private fields", async () => {
  const s = await historySetup();
  for (let i = 2; i < 7; i++) await s.fuel(i);
  const first = await s.send("📒 History");
  expect(first.text).toContain("2026-01-06");
  expect(first.text).not.toContain("2026-01-08");
  expect(first.text).not.toContain("2026-01-01");
  expect(buttons(first)).toContain("/history 2");
  const page = await s.send("/history 2");
  expect(page.text).not.toContain("private");
  const edit = buttons(page)[0]!;
  expect((await s.send(edit)).text).toContain("Editing");
  await s.send("Volume");
  const save = buttons(await s.send("38,5"))[0]!;
  expect(save).toContain("💾");
  const replies = await Promise.all([s.send(save), s.send(save)]);
  expect(replies.filter((r) => r.text.includes("Record updated"))).toHaveLength(1);
  expect((await telegramLink(db, s.chat))?.draft).toBeNull();
  const records = await s.list();
  expect(records).toHaveLength(6);
  expect(records.find((r) => r.id === s.record.id)).toMatchObject({
    volume: 38.5,
    station: "private station",
    notes: "private notes",
  });
  expect((await s.send(edit)).text).toContain("changed");
});
it("rejects stale revisions, revocation and old menus and preserves an unrelated draft", async () => {
  const s = await historySetup();
  const edit = buttons(await s.send("/history"))[0]!;
  await s.send(edit);
  await s.send("Total");
  const save = buttons(await s.send("90"))[0]!;
  await updateFuelRecord(db, s.owner, s.record.id, { cost: 300 });
  expect((await s.send(save)).text).toContain("changed");
  await s.send("/cancel");
  const fresh = buttons(await s.send("/history"))[0]!;
  await s.send(fresh);
  await s.send("Total");
  const revoked = buttons(await s.send("95"))[0]!;
  await s.history(false);
  expect((await telegramLink(db, s.chat))?.draft).toBeNull();
  await s.history();
  await s.send(revoked);
  await s.send(fresh);
  expect((await s.list())[0]?.cost).toBe(300);
  expect((await telegramLink(db, s.chat))?.draft).toBeNull();
  await s.send("/fuel");
  const before = await telegramLink(db, s.chat);
  await s.send("/history");
  await s.history(false);
  expect((await telegramLink(db, s.chat))?.draft).toBe(before?.draft);
});
it("requires service access and preserves service notes and performer on edits", async () => {
  const s = await historySetup();
  await createServiceRecord(db, s.owner, s.first, {
    description: "Oil",
    cost: 100,
    odometerReading: null,
    serviceDate: "2026-02-01",
    notes: "private",
    performedBy: "shop",
  });
  expect((await s.send("/history")).text).not.toContain("Oil");
  await setTelegramService(db, s.owner, s.first, true);
  const menu = await s.send("📒 История", "ru");
  expect(menu.text).toContain("Oil");
  const review = await s.send(buttons(menu)[0]!, "ru");
  expect(review.text).not.toContain("private");
  await s.send("Работы", "ru");
  const save = buttons(await s.send("Замена масла", "ru"))[0]!;
  expect((await s.send(save, "ru")).text).toContain("обновлена");
  expect(await listServiceRecords(db, s.owner, s.first)).toMatchObject([{
    description: "Замена масла",
    notes: "private",
    performedBy: "shop",
  }]);
});
