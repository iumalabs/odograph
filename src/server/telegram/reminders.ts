import type { ReminderStatusResult } from "../db/repository";

const encoder = new TextEncoder();
async function keyFor(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode("odograph:telegram:reminders:v1:" + token),
  );
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// Bind each address to its own subscription. Re-confirming in chat after bot token rotation
// refreshes the address without storing the numeric chat ID in plaintext.
export async function sealChat(token: string, subscription: string, chat: number) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(subscription) },
    await keyFor(token),
    encoder.encode(String(chat)),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(data)));
}

export type TelegramTarget = {
  id: string;
  address: string;
  language: "ru" | "en";
  vehicle: string;
  unit: "km" | "mi";
};
export async function sendMaintenanceAlert(
  token: string,
  target: TelegramTarget,
  label: string,
  result: ReminderStatusResult,
) {
  const ru = target.language === "ru";
  const late = result.status === "overdue";
  const title = ru
    ? (late ? "🔴 ТО просрочено" : "🔔 Скоро ТО")
    : (late ? "🔴 Maintenance overdue" : "🔔 Maintenance coming up");
  const text = [
    title,
    target.vehicle.slice(0, 300),
    label.slice(0, 1000),
    result.dueDate && (ru ? "Срок · " : "Due · ") + result.dueDate,
    result.dueOdometer !== null &&
    (ru ? "Пробег · " : "Due at · ") + result.dueOdometer + " " +
      (ru ? (target.unit === "km" ? "км" : "миль") : target.unit),
    ru
      ? "Отключить для этой машины в Odograph → Топливо."
      : "Disable for this vehicle in Odograph → Fuel.",
  ].filter(Boolean).join("\n");
  let chat: string;
  try {
    const bytes = Uint8Array.from(atob(target.address), (c) => c.charCodeAt(0));
    const data = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: encoder.encode(target.id) },
      await keyFor(token),
      bytes.slice(12),
    );
    chat = new TextDecoder().decode(data);
  } catch {
    return "reconfirm";
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ chat_id: chat, text, link_preview_options: { is_disabled: true } }),
    });
    if (res.status === 403) return "blocked";
    return res.ok && (await res.json<{ ok: boolean }>()).ok === true ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
