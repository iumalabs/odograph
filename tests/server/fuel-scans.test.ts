import { createExecutionContext, env, SELF, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { fuelScans, parseReading } from "../../src/server/routes/v1/fuel-scans";
import {
  claimFuelScan,
  endFuelScan,
  mergeFuelPhoto,
  readFuelScan,
  reserveFuelPhoto,
  startFuelScan,
  type TenantContext,
} from "../../src/server/db/repository";

describe("Telegram fuel import", () => {
  it("rejects untrusted updates and anonymous reads", async () => {
    expect(
      (await SELF.fetch("https://example.org/api/v1/fuel-scans/telegram", { method: "POST" }))
        .status,
    ).toBe(403);
    expect((await SELF.fetch("https://example.org/api/v1/fuel-scans/vehicle/abc")).status).toBe(
      401,
    );
  });
  it("requires explicit units, handles decimal commas and converts to native units", () => {
    expect(
      parseReading('{"volume":"37,85","unit":"L","odometer":100,"distance":"mi","cost":-1}', "km"),
    ).toEqual({ volume: 37.85, odometer: 161, cost: null });
    expect(parseReading('{"volume":37.854,"unit":"L","odometer":1234}', "mi")).toEqual({
      volume: 10,
      odometer: null,
      cost: null,
    });
    expect(parseReading('{"volume":99999,"unit":"L","cost":"free"}', "km")).toEqual({
      volume: null,
      odometer: null,
      cost: null,
    });
  });
  it("binds once, isolates owners, merges two photos, discards late results", async () => {
    const session = await SELF.fetch("https://example.org/api/v1/_dev/session", { method: "POST" });
    const owner = await session.json<TenantContext>();
    const other =
      await (await SELF.fetch("https://example.org/api/v1/_dev/session", { method: "POST" })).json<
        TenantContext
      >();
    const { id } = await (await SELF.fetch("https://example.org/api/v1/vehicles", {
      method: "POST",
      headers: {
        Cookie: session.headers.get("set-cookie")!.split(";")[0]!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Test", odometerUnit: "km" }),
    })).json<{ id: string }>();
    expect(await startFuelScan(env.DB, other, id)).toBeNull();
    const key = (await startFuelScan(env.DB, owner, id))!;
    expect(await claimFuelScan(env.DB, key, "first")).toBe(true);
    expect(await claimFuelScan(env.DB, key, "second")).toBe(false);
    expect(await reserveFuelPhoto(env.DB, "second")).toBeNull();
    expect(await reserveFuelPhoto(env.DB, "first")).toEqual({ unit: "km", id: key });
    await mergeFuelPhoto(env.DB, key, { odometer: 45000, volume: null, cost: null });
    await mergeFuelPhoto(env.DB, key, { odometer: null, volume: 42, cost: 3000 });
    expect(await readFuelScan(env.DB, other, id)).toBeNull();
    expect(await readFuelScan(env.DB, owner, id)).toEqual({
      odometer: 45000,
      volume: 42,
      cost: 3000,
    });
    await endFuelScan(env.DB, owner, id);
    await mergeFuelPhoto(env.DB, key, { odometer: 100, volume: null, cost: null });
    expect(await readFuelScan(env.DB, owner, id)).toBeNull();
  });
});

it("imports a private Telegram JPEG through the webhook and returns a reviewable draft", async () => {
  const session = await SELF.fetch("https://example.org/api/v1/_dev/session", { method: "POST" });
  const owner = await session.json<TenantContext>();
  const Cookie = session.headers.get("set-cookie")!.split(";")[0]!;
  const { id } = await (await SELF.fetch("https://example.org/api/v1/vehicles", {
    method: "POST",
    headers: { Cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Test", odometerUnit: "km" }),
  })).json<{ id: string }>();
  const run = vi.fn(() => Promise.resolve({ response: '{"volume":42.5,"unit":"L"}' }));
  const bindings = {
    ...env,
    AI: { run },
    TELEGRAM_BOT_NAME: "testbot",
    TELEGRAM_BOT_TOKEN: "test",
    TELEGRAM_WEBHOOK_SECRET: "secret",
  };
  const setup = await fuelScans.request("/vehicle/" + id, {
    method: "POST",
    headers: { Cookie, "X-Odograph": "scan" },
  }, bindings);
  const { url } = await setup.json() as { url: string };
  const code = new URL(url).searchParams.get("start");
  const call = async (data: object, secret = "secret") => {
    const ctx = createExecutionContext();
    const response = await fuelScans.request(
      "/telegram",
      {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
        body: JSON.stringify({ message: { chat: { type: "private", id: 123 }, ...data } }),
      },
      bindings,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return response.status;
  };
  vi.stubGlobal("fetch", (url: string) => {
    if (url.includes("getFile")) {
      return Response.json({ result: { file_path: "photos/file_12.jpg", file_size: 3 } });
    }
    if (url.includes("file_12.jpg")) return new Response(new Uint8Array([255, 216, 255]));
    return Promise.resolve(Response.json({ ok: true }));
  });
  try {
    expect(await call({ text: "/start " + code }, "wrong")).toBe(403);
    expect(await call({ text: "/start " + code })).toBe(200);
    expect(await call({ photo: [{ file_id: "abc" }] })).toBe(200);
    expect(run).toHaveBeenCalledOnce();
    expect(await readFuelScan(env.DB, owner, id)).toEqual({
      volume: 42.5,
      odometer: null,
      cost: null,
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
