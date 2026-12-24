import { env, SELF } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import {
  cleanupTelegramUploads,
  type TelegramMedia,
  telegramPdf,
} from "../../src/server/attachments/telegram";
import {
  challengeTelegram,
  confirmTelegram,
  listDocumentAttachmentsForDocument,
  listDocuments,
  listFuelRecordsWithEconomy,
  saveTelegramRecord,
  startTelegramPair,
  telegramLink,
  telegramStatus,
  type TenantContext,
} from "../../src/server/db/repository";
import { fuelScans } from "../../src/server/routes/v1/fuel-scans";
import {
  type BotMessage,
  pairedMessage,
  type Reply,
} from "../../src/server/routes/v1/telegram-fuel";

const db = env.DB;
const JPEG = new Uint8Array([255, 216, 255, 217]);
const PDF = new TextEncoder().encode("%PDF-1.7 test");

async function setup(allowed = true) {
  const session = await SELF.fetch("https://example.org/api/v1/_dev/session", { method: "POST" });
  const owner = await session.json<TenantContext>();
  const headers = {
    Cookie: session.headers.get("set-cookie")!.split(";")[0]!,
    "Content-Type": "application/json",
  };
  const { id } = await (await SELF.fetch("https://example.org/api/v1/vehicles", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Outback", odometerUnit: "km" }),
  })).json<{ id: string }>();
  const chat = crypto.randomUUID();
  const key = await startTelegramPair(db, owner, id, "KGS", "Asia/Bishkek");
  expect(await confirmTelegram(db, owner, id, (await challengeTelegram(db, key!, chat))!)).toBe(
    true,
  );
  const status = () => telegramStatus(db, owner, id) as Promise<Record<string, unknown>>;
  const allow = async (enabled: boolean, choice?: string) =>
    (await fuelScans.request("/vehicle/" + id + "/pair", {
      method: "POST",
      headers: { ...headers, "X-Odograph": "scan" },
      body: JSON.stringify({
        action: "documents",
        enabled,
        choice: choice ?? (await status()).choice,
      }),
    }, env)).status;
  const media: TelegramMedia = {
    bucket: env.ATTACHMENTS,
    download: vi.fn((_file: string, pdf: boolean) => Promise.resolve(pdf ? PDF : JPEG)),
  };
  // Stands for Workers AI: no document file may ever reach it.
  const recognize = vi.fn(() => Promise.resolve({ odometer: 100, volume: 10, cost: 20 }));
  const send = async (message: string | Partial<BotMessage>, language = "en") =>
    (await pairedMessage(
      db,
      chat,
      {
        chat: { type: "private", id: 33 },
        from: { language_code: language },
        ...(typeof message === "string" ? { text: message } : message),
      },
      recognize,
      media,
    ))!;
  if (allowed) expect(await allow(true)).toBe(204);
  return {
    owner,
    id,
    chat,
    headers,
    status,
    allow,
    media,
    recognize,
    send,
    documents: () => listDocuments(db, owner, id),
    objects: async () =>
      (await env.ATTACHMENTS.list({ prefix: "tenants/" + owner.tenantId + "/" })).objects,
  };
}
const photo = (id: string) => ({ photo: [{ file_id: "small" }, { file_id: id }] });
const pdf = (id: string, size = 100, type = "application/pdf") => ({
  document: { file_id: id, mime_type: type, file_size: size },
});
function buttons(reply: Reply) {
  const markup = reply.reply_markup;
  return markup && "keyboard" in markup ? markup.keyboard.flat() : [];
}
function saveButton(reply: Reply, icon: "✅" | "📎" = "✅") {
  const save = buttons(reply).find((key) => key.startsWith(icon));
  expect(save).toBeDefined();
  return save!;
}
async function fill(s: Awaited<ReturnType<typeof setup>>, date = "2030-05-01") {
  await s.send("/document");
  await s.send("Insurance");
  return s.send(date);
}

it("requires a separate opt-in and explains how to turn it on", async () => {
  const s = await setup(false);
  expect((await s.status()).documentsEnabled).toBe(0);
  const denied = await s.send("/document");
  expect(denied.text).toContain("Allow documents");
  expect(buttons(denied)).not.toContain("📄 Document");
  expect((await telegramLink(db, s.chat))!.draft).toBeNull();
  expect(await s.allow(true, "stale")).toBe(409);
  expect(await s.allow(true)).toBe(204);
  expect((await s.status()).documentsEnabled).toBe(1);
  expect(buttons(await s.send("/start"))).toContain("📄 Document");
});

it("saves a photo and a PDF as an ordinary document without photo recognition", async () => {
  const s = await setup();
  const type = await s.send("📄 Document");
  expect(buttons(type)).toEqual(
    ["Insurance", "Registration", "Inspection", "Warranty", "Other", "❌ Cancel"],
  );
  expect((await s.send("Insurance")).text).toContain("YYYY-MM-DD");
  await s.send("2030-05-01");
  await s.send(photo("front"));
  const review = await s.send(pdf("policy"));
  expect(review.text).toContain("Files · 2");
  const save = saveButton(review, "📎");
  expect(save).toContain("(2)");
  const [first, second] = await Promise.all([s.send(save), s.send(save)]);
  expect([first.text, second.text].filter((text) => text.includes("Document saved"))).toHaveLength(
    1,
  );

  const documents = await s.documents();
  expect(documents).toHaveLength(1);
  expect(documents[0]).toMatchObject({
    title: "Insurance",
    category: "insurance",
    expiryDate: "2030-05-01",
    notes: null,
    reminderStatus: "on_track",
  });
  const files = await listDocumentAttachmentsForDocument(db, s.owner, documents[0]!.id);
  expect(files.map((file) => file.contentType).sort()).toEqual(["application/pdf", "image/jpeg"]);
  const stored = files.find((file) => file.contentType === "application/pdf")!;
  const response = await SELF.fetch(
    `https://example.org/api/v1/documents/${documents[0]!.id}/attachments/${stored.id}`,
    { headers: s.headers },
  );
  expect(response.headers.get("Content-Type")).toBe("application/pdf");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF);
  expect(s.recognize).not.toHaveBeenCalled();
  expect(await listFuelRecordsWithEconomy(db, s.owner, s.id)).toHaveLength(0);
});

it("keeps the files of a saved document when the daily cleanup runs", async () => {
  const s = await setup();
  await fill(s);
  await s.send(saveButton(await s.send(photo("front")), "📎"));
  const [document] = await s.documents();
  expect(
    await db.prepare("SELECT 1 FROM telegram_uploads WHERE record_id=?").bind(document!.id).first(),
  ).toBeNull();
  await db.prepare("UPDATE telegram_uploads SET expires=0").run();
  await cleanupTelegramUploads(db, env.ATTACHMENTS);
  expect(await s.objects()).toHaveLength(1);
  expect(
    (await SELF.fetch("https://example.org/api/v1/documents/" + document!.id, {
      method: "DELETE",
      headers: s.headers,
    })).status,
  ).toBe(204);
  expect(await s.objects()).toHaveLength(0);
});

it("edits every field, validates answers and rejects buttons of an older review", async () => {
  const s = await setup();
  await s.send("/document", "ru");
  expect((await s.send("Паспорт", "ru")).text).toContain("Проверьте формат");
  await s.send("Техосмотр", "ru");
  for (const bad of ["2030-02-30", "01.05.2030", "soon"]) {
    expect((await s.send(bad, "ru")).text).toContain("Проверьте формат");
  }
  const old = saveButton(await s.send("Без срока", "ru"));
  await s.send("Название", "ru");
  expect((await s.send("x".repeat(301), "ru")).text).toContain("Проверьте формат");
  await s.send("Техосмотр 2026", "ru");
  await s.send("Заметки", "ru");
  const review = await s.send("Станция на Льва Толстого", "ru");
  expect(review.text).toContain("напоминания не будет");
  expect((await s.send(old, "ru")).text).toContain("изменились");
  expect(await s.documents()).toHaveLength(0);
  const past = await (async () => {
    await s.send("Срок действия", "ru");
    return s.send("2020-01-01", "ru");
  })();
  expect(past.text).toContain("уже истёк");
  expect((await s.send(saveButton(past), "ru")).text).toContain("Документ сохранён");
  expect(await s.documents()).toMatchObject([{
    title: "Техосмотр 2026",
    category: "inspection",
    expiryDate: "2020-01-01",
    notes: "Станция на Льва Толстого",
    isExpired: true,
  }]);
});

it("does not replace other drafts, and other drafts do not replace a document", async () => {
  const s = await setup();
  await s.send("/fuel");
  expect((await s.send("/document")).text).toContain("Save the current draft first");
  await s.send("/cancel");
  await fill(s);
  for (const command of ["/fuel", "/service", "/history", "/vehicles"]) {
    const reply = await s.send(command);
    expect(reply.text).toContain("Save the current draft first");
    expect(reply.text).toContain("2030-05-01");
  }
  await s.send("/cancel");
  expect((await telegramLink(db, s.chat))!.draft).toBeNull();
  expect(await s.documents()).toHaveLength(0);
});

it("discards the draft on revocation and saves nothing, even during a download", async () => {
  const s = await setup();
  const save = saveButton(await fill(s));
  const reviewed = (await telegramLink(db, s.chat))!;
  expect(await s.allow(false)).toBe(204);
  await s.allow(true);
  const input = { title: "x", category: "other" as const, expiryDate: null, notes: null };
  expect(await saveTelegramRecord(db, reviewed, input)).toBe(false);
  await s.send(save);

  await s.send("/cancel");
  await fill(s);
  const withFile = saveButton(await s.send(photo("front")), "📎");
  s.media.download = async () => {
    await s.allow(false);
    return JPEG;
  };
  expect((await s.send(withFile)).text).toContain("Details changed");
  expect(await s.documents()).toHaveLength(0);
  expect(await s.objects()).toHaveLength(0);
});

it("keeps a fuel draft when document access is revoked", async () => {
  const s = await setup();
  await s.send("/fuel");
  await s.allow(false);
  expect((await telegramLink(db, s.chat))!.draft).not.toBeNull();
});

it("keeps the draft and creates nothing when a file cannot be downloaded", async () => {
  const s = await setup();
  await fill(s);
  const save = saveButton(await s.send(pdf("policy")), "📎");
  const download = s.media.download;
  s.media.download = () => Promise.reject(Error("unavailable"));
  const failed = await s.send(save);
  expect(failed.text).toContain("Could not confirm");
  expect(await s.documents()).toHaveLength(0);
  expect(await s.objects()).toHaveLength(0);
  s.media.download = download;
  expect((await s.send(saveButton(failed, "📎"))).text).toContain("Document saved");
});

it("accepts an album in any order, ignores repeats and limits the number of files", async () => {
  const s = await setup();
  await fill(s);
  await Promise.all(["a", "b", "c"].map((id) => s.send(photo(id))));
  expect((await s.send(photo("a"))).text).toContain("Files · 3");
  await s.send(photo("d"));
  const last = await s.send(photo("e"));
  expect(last.text).toContain("Files · 5");
  expect(last.text).not.toContain("limit");
  const limited = await s.send(photo("f"));
  expect(limited.text).toContain("File limit reached");
  expect(limited.text).toContain("Files · 5");
  expect(s.recognize).not.toHaveBeenCalled();
});

it("rejects other file types and oversized PDFs", async () => {
  const s = await setup();
  await fill(s);
  for (const file of [pdf("a", 100, "image/png"), pdf("b", 10 * 1024 * 1024 + 1)]) {
    const reply = await s.send(file);
    expect(reply.text).toContain("photo or a PDF");
    expect(reply.text).not.toContain("Files ·");
  }
});

it("never sends a photo to recognition while its document draft is being closed", async () => {
  const s = await setup();
  for (let i = 0; i < 6; i++) {
    await fill(s);
    await Promise.all([s.send("/cancel"), s.send(photo("a" + i)), s.send(photo("b" + i))]);
    await db.prepare(
      "UPDATE telegram_fuel SET draft=NULL,draft_until=NULL,photos=0 WHERE user_id=?",
    )
      .bind(s.owner.userId).run();
  }
  expect(s.recognize).not.toHaveBeenCalled();
});

it("asks before processing a photo when the document draft has expired", async () => {
  const s = await setup();
  await fill(s);
  await db.prepare("UPDATE telegram_fuel SET draft_until=0 WHERE user_id=?").bind(s.owner.userId)
    .run();
  expect((await s.send(photo("late"))).text).toContain("document draft expired");
  expect(s.recognize).not.toHaveBeenCalled();
  // The owner decides explicitly, then fuel photos work as before.
  await s.send("/fuel");
  await s.send(photo("pump"));
  expect(s.recognize).toHaveBeenCalledOnce();
});

it("points to /document when a PDF arrives without a draft", async () => {
  const s = await setup();
  expect((await s.send(pdf("policy"))).text).toContain("send /document first");
  expect((await telegramLink(db, s.chat))!.draft).toBeNull();
});

it("downloads PDFs up to 10 MB and checks their path and signature", async () => {
  let file_path = "documents/file_1.pdf";
  let file_size = PDF.length;
  let body = PDF;
  vi.stubGlobal("fetch", (url: string) =>
    Promise.resolve(
      url.includes("getFile")
        ? Response.json({ result: { file_path, file_size } })
        : new Response(body.slice()),
    ));
  try {
    expect(await telegramPdf("test", "id")).toEqual(PDF);
    file_path = "photos/file_1.jpg";
    await expect(telegramPdf("test", "id")).rejects.toThrow();
    file_path = "documents/file_1.pdf";
    file_size = 10 * 1024 * 1024 + 1;
    await expect(telegramPdf("test", "id")).rejects.toThrow();
    body = JPEG;
    file_size = JPEG.length;
    await expect(telegramPdf("test", "id")).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});
