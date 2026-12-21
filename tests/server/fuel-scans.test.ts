import { telegramJpeg } from "../../src/server/attachments/telegram";
import { buildFixtureJpeg } from "./fixtures/jpeg";
import { pairedMessage } from "../../src/server/routes/v1/telegram-fuel";
import { createExecutionContext, env, SELF, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { fuelScans, parseReading } from "../../src/server/routes/v1/fuel-scans";
import {
  challengeTelegram,
  claimFuelScan,
  confirmTelegram,
  endFuelScan,
  listAttachmentsForFuelRecord,
  listFuelRecordsWithEconomy,
  mergeFuelPhoto,
  readFuelScan,
  reserveFuelPhoto,
  startFuelScan,
  startTelegramPair,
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

it("pairs through the owner, merges photos and saves only the reviewed revision once", async () => {
  const session = await SELF.fetch("https://example.org/api/v1/_dev/session", { method: "POST" });
  const owner = await session.json<TenantContext>();
  const Cookie = session.headers.get("set-cookie")!.split(";")[0]!;
  const headers = { Cookie, "Content-Type": "application/json", "X-Odograph": "scan" };
  const { id } = await (await SELF.fetch("https://example.org/api/v1/vehicles", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Forester", odometerUnit: "km" }),
  })).json<{ id: string }>();
  const run = vi.fn().mockResolvedValueOnce({ response: '{"odometer":12000,"distance":"km"}' })
    .mockResolvedValueOnce({ response: '{"volume":43,"unit":"L","cost":3200}' });
  const bindings = {
    ...env,
    AI: { run },
    TELEGRAM_BOT_NAME: "demo",
    TELEGRAM_BOT_TOKEN: "test",
    TELEGRAM_WEBHOOK_SECRET: "secret",
  };
  const pair = (action: string, pin?: string) =>
    fuelScans.request("/vehicle/" + id + "/pair", {
      method: "POST",
      headers,
      body: JSON.stringify({ action, pin, currency: "KGS", zone: "Asia/Bishkek" }),
    }, bindings);
  const records = () => listFuelRecordsWithEconomy(env.DB, owner, id);
  const responses: { text: string; reply_markup?: { keyboard?: string[][] } }[] = [];
  let sequence = 100;
  async function send(message: string | object, chat = 124, update = ++sequence) {
    const ctx = createExecutionContext();
    const res = await fuelScans.request(
      "/telegram",
      {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "secret" },
        body: JSON.stringify({
          update_id: update,
          message: {
            chat: { type: "private", id: chat },
            from: { language_code: "ru" },
            ...(typeof message === "string" ? { text: message } : message),
          },
        }),
      },
      bindings,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    return responses.at(-1)!;
  }
  const jpeg = buildFixtureJpeg({ includeExif: true });
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.includes("getFile")) {
      return Response.json({ result: { file_path: "photos/a.jpg", file_size: jpeg.length } });
    }
    if (url.includes("a.jpg")) return new Response(jpeg.slice());
    responses.push(JSON.parse(String(init.body)));
    return Promise.resolve(Response.json({ ok: true }));
  });
  try {
    const setup = await pair("pair");
    expect(setup.status).toBe(200);
    const start = "/start " +
      new URL((await setup.json() as { url: string }).url).searchParams.get("start");
    const pin = (await send(start)).text.match(/\d{6}/)![0];
    expect((await send(start, 125)).text).not.toContain(pin);
    expect((await send("/fuel")).text).not.toContain("Forester");
    expect((await pair("confirm", "000000")).status).toBe(400);
    expect((await pair("confirm", pin)).status).toBe(204);
    expect((await pair("pair")).status).toBe(409);
    expect((await send("/fuel", 125)).text).not.toContain("Forester");
    const photo = { photo: [{ file_id: "photo" }] };
    const first = await send(photo);
    expect(first.text).toContain("12000 km");
    expect(first.reply_markup?.keyboard?.flat().join()).not.toContain("Сохранить");
    await send(photo, 124, sequence);
    expect(run).toHaveBeenCalledOnce();
    const second = await send({ photo: [{ file_id: "pump" }] });
    expect(second.text).toContain("3200 KGS");
    expect(second.text).toContain("12000 km");
    const old = second.reply_markup!.keyboard![0]![0]!;
    expect(old).toContain("Сохранить");
    await send("Сумма");
    expect((await send("-1")).text).toContain("формат");
    const edited = await send("3180,5");
    expect(edited.text).toContain("3180.5 KGS");
    expect((await send(old)).text).toContain("изменились");
    expect(await records()).toHaveLength(0);
    const plain = edited.reply_markup!.keyboard![0]![0]!;
    expect(plain).toContain("без фото");
    const save = edited.reply_markup!.keyboard![1]![0]!;
    expect(save).toContain("с фото (2)");
    const objects = async () =>
      (await env.ATTACHMENTS.list({ prefix: "tenants/" + owner.tenantId + "/" })).objects;
    expect(await objects()).toHaveLength(0);
    expect((await send(save)).text).toContain("сохранена");
    await send(save);
    await send(plain);
    const record = (await records())[0]!;
    const attachments = await listAttachmentsForFuelRecord(env.DB, owner, record.id);
    expect(attachments).toHaveLength(2);
    for (const file of attachments) {
      const object = await env.ATTACHMENTS.get(file.r2Key);
      expect(new Uint8Array(await object!.arrayBuffer())).toEqual(
        buildFixtureJpeg({ includeExif: false }),
      );
      expect(object!.size).toBe(file.size);
    }
    expect(await objects()).toHaveLength(2);
    expect(
      await listAttachmentsForFuelRecord(
        env.DB,
        { ...owner, tenantId: crypto.randomUUID() },
        record.id,
      ),
    ).toHaveLength(0);
    expect(await records()).toMatchObject([{ volume: 43, cost: 3180.5, odometerReading: 12000 }]);
    await send("/fuel");
    await send("Пробег");
    await send("12001");
    await send("Объём");
    await send("23,4");
    await send("Дата");
    expect((await send("2026-02-30")).text).toContain("формат");
    await send("2026-02-28");
    await send("Сумма");
    const manual = await send("1500");
    expect(manual.text).toContain("2026-02-28");
    const manualSave = manual.reply_markup!.keyboard![0]![0]!;
    expect(manualSave).toContain("Сохранить");
    await send("/cancel");
    await send(manualSave);
    expect(await records()).toHaveLength(1);
    expect((await pair("unlink")).status).toBe(204);
    expect((await send("/fuel")).text).not.toContain("Forester");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("isolates pairings, merges an album in reverse order and rejects concurrent saves and late photos", async () => {
  const session = await SELF.fetch("https://example.org/api/v1/_dev/session", { method: "POST" });
  const owner = await session.json<TenantContext>();
  const { id } = await (await SELF.fetch("https://example.org/api/v1/vehicles", {
    method: "POST",
    headers: {
      Cookie: session.headers.get("set-cookie")!.split(";")[0]!,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: "Car", odometerUnit: "mi" }),
  })).json<{ id: string }>();
  const db = env.DB, chat = "album";
  const other = { userId: crypto.randomUUID(), tenantId: crypto.randomUUID() };
  expect(await startTelegramPair(db, other, id, "USD", "UTC")).toBeNull();
  const pair = async () => {
    const key = (await startTelegramPair(db, owner, id, "USD", "UTC"))!;
    const code = await challengeTelegram(db, key, chat);
    expect(code).toMatch(/^[1-9]\d{5}$/);
    return code!;
  };
  const locked = await pair();
  for (let i = 0; i < 5; i++) expect(await confirmTelegram(db, owner, id, "000000")).toBe(false);
  expect(await confirmTelegram(db, owner, id, locked)).toBe(false);
  const pin = await pair();
  expect(await confirmTelegram(db, other, id, pin)).toBe(false);
  expect(await confirmTelegram(db, owner, id, pin)).toBe(true);
  const message = { chat: { type: "private", id: 123 }, from: { language_code: "en" } };
  const photo = { ...message, photo: [{ file_id: "test" }] };
  const readings = { odometer: 456, volume: null, cost: null };
  const send = (text: string) =>
    pairedMessage(db, chat, { ...message, text }, () => Promise.resolve(readings));
  const delayPhoto = () => {
    let resume!: () => void;
    const wait = new Promise<void>((resolve) => resume = resolve);
    let started!: () => void;
    const ready = new Promise<void>((resolve) => started = resolve);
    const response = pairedMessage(db, chat, photo, async () => {
      started();
      await wait;
      return readings;
    });
    return { ready, resume, response };
  };
  const delayed = delayPhoto();
  await delayed.ready;
  await pairedMessage(
    db,
    chat,
    photo,
    () => Promise.resolve({ odometer: null, volume: 14, cost: 33 }),
  );
  delayed.resume();
  const review = await delayed.response;
  expect(review?.text).toContain("456 mi");
  expect(review?.text).toContain("14 US gal");
  const markup = review!.reply_markup!;
  if (!("keyboard" in markup)) throw Error("Missing review keyboard");
  const save = markup.keyboard[0]![0]!;
  expect(save).toContain("Save");
  await Promise.all([send(save), send(save)]);
  expect(await listFuelRecordsWithEconomy(db, owner, id)).toHaveLength(1);
  const late = delayPhoto();
  await late.ready;
  await send("/cancel");
  await send("/fuel");
  late.resume();
  await late.response;
  expect((await send("/fuel"))?.text).not.toContain("456 mi");
  await send("/unlink");
  expect(await send("/fuel")).toBeNull();
});

it("rejects invalid JPEG signatures, oversized downloads and incorrect Telegram file lengths", async () => {
  const bytes = new Uint8Array([255, 216, 255, 217]);
  let size = bytes.length;
  const fetchPhoto = vi.fn((url: string) =>
    Promise.resolve(
      url.includes("getFile")
        ? Response.json({ result: { file_path: "photos/test.jpg", file_size: size } })
        : new Response(bytes.slice()),
    )
  );
  vi.stubGlobal("fetch", fetchPhoto);
  try {
    size = 4 * 1024 * 1024 + 1;
    await expect(telegramJpeg("test", "id")).rejects.toThrow();
    expect(fetchPhoto).toHaveBeenCalledOnce();
    size = 3;
    await expect(telegramJpeg("test", "id")).rejects.toThrow();
    size = 5;
    await expect(telegramJpeg("test", "id")).rejects.toThrow();
    size = bytes.length;
    bytes[0] = 0;
    await expect(telegramJpeg("test", "id")).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});
