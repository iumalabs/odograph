import { createExecutionContext, env, SELF, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, expect, it, vi } from "vitest";
import { sha256Hex } from "../../src/server/auth/session";
import { fuelScans } from "../../src/server/routes/v1/fuel-scans";
import {
  challengeTelegram,
  confirmTelegram,
  createFuelRecord,
  createReminderRule,
  evaluateAllReminders,
  setTelegramService,
  setTelegramVehicle,
  startTelegramPair,
  switchTelegramVehicle,
  telegramLink,
  telegramVehicles,
  type TenantContext,
  updateReminderRule,
} from "../../src/server/db/repository";
const db = env.DB;
let nextChat = 2105;
const date = (ago: number) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
afterEach(() => vi.unstubAllGlobals());
async function setup(email = false) {
  const session = await SELF.fetch("https://example.org/api/v1/_dev/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(email ? { email: crypto.randomUUID() + "@example.com" } : {}),
  });
  const owner = await session.json<TenantContext>();
  const headers = {
    Cookie: session.headers.get("set-cookie")!.split(";")[0]!,
    "Content-Type": "application/json",
    "X-Odograph": "scan",
  };
  async function add(name: string) {
    return (await (await SELF.fetch("https://example.org/api/v1/vehicles", {
      method: "POST",
      headers,
      body: JSON.stringify({ name, odometerUnit: "km" }),
    })).json<{ id: string }>()).id;
  }
  const id = await add("Outback");
  const chatNumber = nextChat++;
  const chat = await sha256Hex(String(chatNumber));
  const code = await startTelegramPair(db, owner, id, "KGS", "Asia/Bishkek");
  const pin = await challengeTelegram(db, code!, chat);
  expect(await confirmTelegram(db, owner, id, pin!)).toBe(true);
  const bindings = {
    ...env,
    TELEGRAM_BOT_TOKEN: "test-token",
    TELEGRAM_WEBHOOK_SECRET: "secret",
    TELEGRAM_BOT_NAME: "testbot",
    AI: {},
  };
  const calls: { chat_id: string; text: string; reply_markup?: { keyboard: string[][] } }[] = [];
  let httpStatus = 200;
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    const data = JSON.parse(String(init.body));
    if (typeof data.chat_id === "string") calls.push(data);
    return Promise.resolve(Response.json({ ok: httpStatus === 200 }, { status: httpStatus }));
  });
  async function command(text: string, language_code = "ru", chatId = chatNumber) {
    const ctx = createExecutionContext();
    await fuelScans.request(
      "/telegram",
      {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "secret" },
        body: JSON.stringify({
          message: { text, from: { language_code }, chat: { id: chatId, type: "private" } },
        }),
      },
      bindings,
      ctx,
    );
    await waitOnExecutionContext(ctx);
  }
  async function status() {
    const res = await fuelScans.request("/vehicle/" + id, { headers }, bindings);
    return (await res.json() as { pairing: { choice: string; reminders: string } }).pairing;
  }
  const { choice } = await status();
  async function toggle(enabled = true, key = choice) {
    return (await fuelScans.request("/vehicle/" + id + "/pair", {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "reminders", choice: key, enabled }),
    }, bindings)).status;
  }
  const sweep = (token = bindings.TELEGRAM_BOT_TOKEN) =>
    evaluateAllReminders({ ...env, TELEGRAM_BOT_TOKEN: token });
  const rule = (days = 95) =>
    createReminderRule(db, owner, id, {
      label: "Oil filter",
      intervalDays: 100,
      lastDoneDate: date(days),
      intervalDistance: null,
      lastDoneOdometer: null,
    });
  return {
    chatNumber,
    chat,
    owner,
    id,
    choice,
    add,
    command,
    status,
    toggle,
    calls,
    sweep,
    rule,
    respond: (status: number) => httpStatus = status,
  };
}

it("requires consent in both places, never accepts another chat and stops from either side", async () => {
  const s = await setup();
  await s.rule();
  await s.command("/reminders");
  expect((await s.status()).reminders).toBe("off");
  expect(await s.toggle(true, "stale")).toBe(409);
  expect(await s.toggle()).toBe(204);
  await s.command("/reminders", "en", 100);
  expect((await s.status()).reminders).toBe("pending");
  await s.sweep();
  expect(s.calls).toEqual([]);
  await s.command("/reminders");
  expect((await s.status()).reminders).toBe("active");
  await s.command("/reminders_off");
  expect((await s.status()).reminders).toBe("off");
  await s.toggle();
  await s.command("/reminders");
  await s.toggle(false);
  await s.sweep();
  expect(s.calls).toEqual([]);
});
it("retries Telegram independently of an email success, escalates once and resets on completion", async () => {
  const s = await setup(true);
  const rule = await s.rule();
  await s.toggle();
  await s.command("/reminders");
  s.respond(503);
  expect((await s.sweep()).notified).toBe(1);
  s.respond(200);
  await Promise.all([s.sweep(), s.sweep()]);
  await s.sweep();
  expect(s.calls).toHaveLength(2);
  expect(s.calls[1]?.chat_id).toBe(String(s.chatNumber));
  expect(s.calls[1]?.text).toContain("Скоро ТО");
  expect(s.calls[1]?.text).toContain("Oil filter");
  expect(s.calls[1]?.text).toContain(date(-5));
  await updateReminderRule(db, s.owner, rule.id, { intervalDays: 90 });
  await s.sweep();
  await s.sweep();
  expect(s.calls).toHaveLength(3);
  expect(s.calls[2]?.text).toContain("просрочено");
  await updateReminderRule(db, s.owner, rule.id, { lastDoneDate: date(0) });
  await s.sweep();
  expect(s.calls).toHaveLength(3);
  await updateReminderRule(db, s.owner, rule.id, { lastDoneDate: date(85) });
  await s.sweep();
  expect(s.calls).toHaveLength(4);
  await s.command("/unlink");
});
it("checks mileage on inactive authorized vehicles and stops when access is revoked", async () => {
  const s = await setup();
  await s.toggle();
  await s.command("/reminders", "en");
  const other = await s.add("Other");
  await setTelegramVehicle(db, s.owner, other, s.choice, true);
  const link = (await telegramLink(db, s.chat))!;
  const choice = (await telegramVehicles(db, link)).find((v) => v.id === other)!.choice;
  await switchTelegramVehicle(db, link, choice);
  await createReminderRule(db, s.owner, s.id, {
    label: "Oil",
    intervalDistance: 1000,
    lastDoneOdometer: 1000,
    intervalDays: null,
    lastDoneDate: null,
  });
  await s.sweep();
  expect(s.calls).toHaveLength(0);
  const fuel = (reading: number) =>
    createFuelRecord(db, s.owner, s.id, {
      fuelDate: date(0),
      volume: 30,
      cost: 75,
      odometerReading: reading,
      station: null,
      notes: null,
    });
  await fuel(1950);
  await s.sweep();
  expect(s.calls[0]?.text).toContain("Outback");
  expect(s.calls[0]?.text).toContain("2000 km");
  expect(s.calls[0]?.text).toContain("coming up");
  await setTelegramVehicle(db, s.owner, s.id, choice, false);
  await fuel(2010);
  await s.sweep();
  expect(s.calls).toHaveLength(1);
});
it("requires reconfirmation after token rotation and removes a blocked destination", async () => {
  const s = await setup();
  await s.rule();
  await s.toggle();
  await s.command("/reminders");
  await s.sweep("rotated");
  expect(s.calls).toHaveLength(0);
  expect((await s.status()).reminders).toBe("pending");
  await s.command("/reminders");
  s.respond(403);
  await s.sweep();
  await s.sweep();
  expect((await s.status()).reminders).toBe("off");
  expect(s.calls).toHaveLength(1);
});

it("delivers separate oil changes once per rule for the same vehicle", async () => {
  const s = await setup();
  await s.toggle();
  await s.command("/reminders");
  const labels = ["Замена масла в двигателе", "Замена масла в коробке передач"];
  for (const [index, label] of labels.entries()) {
    await createReminderRule(db, s.owner, s.id, {
      label,
      intervalDays: 100,
      lastDoneDate: date(index ? 101 : 95),
      intervalDistance: null,
      lastDoneOdometer: null,
    });
  }
  await s.sweep();
  await s.sweep();
  expect(s.calls).toHaveLength(2);
  expect(s.calls.find((c) => c.text.includes(labels[0]!))?.text).toContain("Скоро ТО");
  expect(s.calls.find((c) => c.text.includes(labels[1]!))?.text).toContain("просрочено");
});

it("opens the specific service draft from an active vehicle alert", async () => {
  const s = await setup();
  await s.rule();
  await setTelegramService(db, s.owner, s.id, true);
  await s.toggle();
  await s.command("/reminders");
  await s.sweep();
  const button = s.calls[0]?.reply_markup?.keyboard[0]?.[0];
  expect(button).toContain("Выполнено");
  await s.command(button!);
  const draft = JSON.parse((await telegramLink(db, s.chat))!.draft!);
  expect(draft.description).toBe("Oil filter");
  expect(draft.completion.subscription).toBeTruthy();
});
