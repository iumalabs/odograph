import {
  abandonedTelegramUploads,
  forgetTelegramUploads,
  type FuelRecordInput,
  saveTelegramRecord,
  type ServiceRecordInput,
  stageTelegramUpload,
  type TelegramLink,
  type TelegramUpload,
} from "../db/repository";
import { attachmentKey, deleteAttachments, putAttachment } from "./storage";
import { stripJpegExif } from "./strip-exif";
import { detectFileType } from "./validate";

export const MAX_TELEGRAM_PHOTOS = 6;
const limit = 4 * 1024 * 1024;
export async function telegramJpeg(token: string, fileId: string) {
  const meta = await fetch(
    `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
  );
  if (!meta.ok) throw Error("Telegram file unavailable");
  const { result } = await meta.json<{ result?: { file_size: number; file_path: string } }>();
  if (
    !result || !Number.isSafeInteger(result.file_size) || result.file_size < 3 ||
    result.file_size > limit ||
    !/^photos\/[\w-]+\.jpg$/i.test(result.file_path)
  ) throw Error("Invalid Telegram photo");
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
      throw Error("Photo exceeds announced size");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== bytes.length || detectFileType(bytes) !== "jpeg") throw Error("Invalid JPEG");
  return stripJpegExif(bytes);
}

export async function cleanupTelegramUploads(db: D1Database, bucket: R2Bucket, recordId?: string) {
  const pending = await abandonedTelegramUploads(db, recordId);
  if (!pending.length) return;
  await deleteAttachments(bucket, pending.flatMap((p) => p.keys));
  await forgetTelegramUploads(db, pending.map((p) => p.id));
}

export type TelegramMedia = { bucket: R2Bucket; download: (fileId: string) => Promise<Uint8Array> };
export async function saveWithPhotos(
  db: D1Database,
  link: TelegramLink,
  input: FuelRecordInput | ServiceRecordInput,
  ids: string[],
  media: TelegramMedia,
) {
  if (!ids.length || ids.length > MAX_TELEGRAM_PHOTOS) throw Error("Invalid photo count");
  const recordId = crypto.randomUUID();
  const resource = "serviceDate" in input ? "service-records" : "fuel-records";
  const upload: TelegramUpload = {
    recordId,
    files: ids.map(() => {
      const id = crypto.randomUUID();
      return { id, r2Key: attachmentKey(link.tenantId, resource, recordId, id), size: 0 };
    }),
  };
  await stageTelegramUpload(db, upload);
  let committing = false;
  try {
    // Keep only one image in memory at a time, including for full albums.
    for (const [index, file] of upload.files.entries()) {
      const bytes = await media.download(ids[index]!);
      file.size = bytes.length;
      await putAttachment(media.bucket, file.r2Key, bytes, "image/jpeg");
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
