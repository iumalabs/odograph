import {
  abandonedTelegramUploads,
  forgetTelegramUploads,
  saveTelegramRecord,
  stageTelegramUpload,
  type TelegramLink,
  type TelegramRecordInput,
  type TelegramUpload,
} from "../db/repository";
import { attachmentKey, deleteAttachments, putAttachment } from "./storage";
import { stripJpegExif } from "./strip-exif";
import { contentTypeFor, detectFileType, MAX_ATTACHMENT_BYTES } from "./validate";

export const MAX_TELEGRAM_PHOTOS = 6;
const MAX_JPEG_BYTES = 4 * 1024 * 1024;

export async function telegramJpeg(token: string, fileId: string) {
  return stripJpegExif(await telegramFile(token, fileId, "jpeg"));
}

export function telegramPdf(token: string, fileId: string) {
  return telegramFile(token, fileId, "pdf");
}

async function telegramFile(token: string, fileId: string, type: "jpeg" | "pdf") {
  const limit = type === "pdf" ? MAX_ATTACHMENT_BYTES : MAX_JPEG_BYTES;
  const path = type === "pdf" ? /^documents\/\w[\w.-]*$/ : /^photos\/[\w-]+\.jpg$/i;
  const meta = await fetch(
    `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
  );
  if (!meta.ok) throw Error("Telegram file unavailable");
  const { result } = await meta.json<{ result?: { file_size: number; file_path: string } }>();
  if (
    !result || !Number.isSafeInteger(result.file_size) || result.file_size < 3 ||
    result.file_size > limit ||
    !path.test(result.file_path)
  ) throw Error("Invalid Telegram file");
  const response = await fetch(`https://api.telegram.org/file/bot${token}/${result.file_path}`);
  if (!response.ok || !response.body) throw Error("Telegram download failed");
  const bytes = new Uint8Array(result.file_size);
  const reader = response.body.getReader();
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > bytes.length) {
      await reader.cancel();
      throw Error("File exceeds announced size");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== bytes.length || detectFileType(bytes) !== type) throw Error("Invalid " + type);
  return bytes;
}

export async function cleanupTelegramUploads(db: D1Database, bucket: R2Bucket, recordId?: string) {
  const pending = await abandonedTelegramUploads(db, recordId);
  if (!pending.length) return;
  await deleteAttachments(bucket, pending.flatMap((p) => p.keys));
  await forgetTelegramUploads(db, pending.map((p) => p.id));
}

export type TelegramFile = { id: string; pdf: boolean };
export type TelegramMedia = {
  bucket: R2Bucket;
  download: (fileId: string, pdf: boolean) => Promise<Uint8Array>;
};
export async function saveWithFiles(
  db: D1Database,
  link: TelegramLink,
  input: TelegramRecordInput,
  files: TelegramFile[],
  media: TelegramMedia,
) {
  if (!files.length || files.length > MAX_TELEGRAM_PHOTOS) throw Error("Invalid file count");
  const recordId = crypto.randomUUID();
  const resource = "category" in input
    ? "documents"
    : "serviceDate" in input
    ? "service-records"
    : "fuel-records";
  const upload: TelegramUpload = {
    recordId,
    files: files.map(({ pdf }) => {
      const id = crypto.randomUUID();
      return {
        id,
        r2Key: attachmentKey(link.tenantId, resource, recordId, id),
        size: 0,
        contentType: contentTypeFor(pdf ? "pdf" : "jpeg"),
      };
    }),
  };
  await stageTelegramUpload(db, upload);
  let committing = false;
  try {
    // Keep only one file in memory at a time, including for full albums.
    for (const [index, file] of upload.files.entries()) {
      const source = files[index]!;
      const bytes = await media.download(source.id, source.pdf);
      file.size = bytes.length;
      await putAttachment(media.bucket, file.r2Key, bytes, file.contentType);
    }
    committing = true;
    const saved = await saveTelegramRecord(db, link, input, upload);
    if (!saved) await cleanupTelegramUploads(db, media.bucket, recordId);
    return saved;
  } catch (error) {
    // If the D1 response was lost the transaction may have committed. Let the sweep
    // inspect its marker later instead of racing the commit.
    if (!committing) await cleanupTelegramUploads(db, media.bucket, recordId);
    throw error;
  }
}
