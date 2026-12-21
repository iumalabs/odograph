import { env, SELF } from "cloudflare:test";
import { expect, it } from "vitest";
import {
  challengeTelegram,
  confirmTelegram,
  listFuelRecordsWithEconomy,
  listServiceRecords,
  setTelegramService,
  startTelegramPair,
  telegramLink,
  type TenantContext,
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
      pairing: { vehicleId: string; activeChoice: string; allowed: number; serviceEnabled: number };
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
  async function send(text: string) {
    const reply = await pairedMessage(db, chat, {
      text,
      chat: { type: "private", id: 124 },
      from: { language_code: "en" },
    }, () => Promise.reject(Error("unexpected photo")));
    return reply!;
  }
  return { owner, first, second, chat, send, status, grant, pair, add };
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
