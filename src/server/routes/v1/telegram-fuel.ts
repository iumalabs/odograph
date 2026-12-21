import {
  saveTelegramFuel,
  type ScanValues,
  setTelegramDraft,
  type TelegramLink,
  telegramLink,
  unlinkTelegram,
} from "../../db/repository";

type Field = keyof ScanValues | "date";
type Draft = ScanValues & {
  id: string;
  date: string;
  unit: "km" | "mi";
  editing?: Field;
  manual: Field[];
};
export type BotMessage = {
  chat: { type: string; id: number };
  from?: { language_code?: string };
  text?: string;
  photo?: { file_id: string }[];
};
export type Reply = {
  text: string;
  reply_markup?: { keyboard: string[][]; resize_keyboard: true } | { remove_keyboard: true };
};

function words(ru: boolean) {
  return ru
    ? {
      fields: { odometer: "Пробег", volume: "Объём", cost: "Сумма", date: "Дата" },
      save: "✅ Сохранить",
      cancel: "❌ Отмена",
      start: "⛽ Заправка",
      saved: "Заправка сохранена.",
      cancelled: "Черновик удалён.",
      help:
        "Пришлите фото одометра и колонки или чека. Снимки обрабатывает Cloudflare Workers AI. Для ручного ввода нажмите «Заправка». /unlink — отключить.",
      review: "Проверьте данные. Нажмите на поле для правки или пришлите ещё фото.",
      enter: "Введите значение",
      invalid: "Проверьте формат и повторите ввод.",
      stale: "Данные изменились. Проверьте их ещё раз.",
      limit: "Лимит фото. Повторите через 10 минут или введите данные вручную.",
      failed: "Не удалось прочитать фото. Попробуйте ещё раз или введите данные вручную.",
      removed: "Telegram отключён.",
      missing: "Заполните все поля перед сохранением.",
      reset: "Единицы изменились. Отмените черновик и начните заново.",
    }
    : {
      fields: { odometer: "Odometer", volume: "Volume", cost: "Total", date: "Date" },
      save: "✅ Save",
      cancel: "❌ Cancel",
      start: "⛽ Fill-up",
      saved: "Fill-up saved.",
      cancelled: "Draft discarded.",
      help:
        "Send dashboard and pump or receipt photos. Cloudflare Workers AI processes photos. Tap Fill-up for manual entry. /unlink disconnects.",
      review: "Check the details. Tap a field to edit it or send another photo.",
      enter: "Enter a value",
      invalid: "Check the format and try again.",
      stale: "Details changed. Review again.",
      limit: "Photo limit reached. Try in 10 minutes or enter values manually.",
      failed: "Could not read the photo. Retry or enter values manually.",
      removed: "Telegram disconnected.",
      missing: "Complete all fields before saving.",
      reset: "Units changed. Cancel this draft and start again.",
    };
}
type Words = ReturnType<typeof words>;
function keyboard(text: string, keyboard: string[][]): Reply {
  return { text, reply_markup: { keyboard, resize_keyboard: true } };
}
function newDraft(link: TelegramLink): Draft {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: link.zone }).format(new Date());
  return {
    date,
    id: crypto.randomUUID(),
    unit: link.unit,
    manual: [],
    odometer: null,
    volume: null,
    cost: null,
  };
}
function parseDraft(link: TelegramLink): Draft | null {
  return link.draft ? JSON.parse(link.draft) : null;
}
const fields: Field[] = ["odometer", "volume", "cost", "date"];
const maxima = { odometer: 9999999, volume: 2000, cost: 10000000 };
function valid(field: keyof ScanValues, n: number | null): n is number {
  return n !== null && n > 0 && n <= maxima[field] && (field !== "odometer" || Number.isInteger(n));
}
function edit(d: Draft, field: Field, text: string) {
  if (field === "date") {
    const date = new Date(text);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(+date) ||
      date.toISOString().slice(0, 10) !== text
    ) return false;
    d.date = text;
  } else {
    const n = Number(text.replace(",", "."));
    if (!/^\d+([.,]\d{1,3})?$/.test(text) || !valid(field, n)) return false;
    d[field] = n;
  }
  if (!d.manual.includes(field)) d.manual.push(field);
  delete d.editing;
  return true;
}
function review(link: TelegramLink, d: Draft, w: Words, notice = ""): Reply {
  const f = w.fields;
  const units = {
    odometer: d.unit,
    volume: d.unit === "km" ? "L" : "US gal",
    cost: link.currency,
    date: "",
  };
  const lines = fields.map((k) => f[k] + " · " + (d[k] ?? "—") + " " + units[k]);
  const rows = [[f.odometer, f.volume], [f.cost, f.date], [w.cancel]];
  const complete = d.odometer !== null && d.volume !== null && d.cost !== null;
  if (complete && !d.editing) rows.unshift([w.save + " #" + link.version.slice(0, 8)]);
  const hint = d.editing
    ? w.enter + " · " + f[d.editing] + " " + (units[d.editing] || "YYYY-MM-DD")
    : w.review;
  return keyboard([notice, "⛽ " + link.name, ...lines, hint].filter(Boolean).join("\n"), rows);
}

export async function pairedMessage(
  db: D1Database,
  chat: string,
  m: BotMessage,
  recognize: (file: string, unit: "km" | "mi") => Promise<ScanValues>,
): Promise<Reply | null> {
  const w = words(!m.from?.language_code || m.from.language_code.startsWith("ru"));
  const text = m.text?.trim() ?? "";
  const file = m.photo?.at(-1)?.file_id;
  const initial = await telegramLink(db, chat);
  if (!initial) return null;
  const home = (notice = "") =>
    keyboard([notice, initial.name, w.help].filter(Boolean).join("\n"), [[w.start]]);
  if (text === "/unlink") {
    await unlinkTelegram(db, initial, initial.vehicleId);
    return { text: w.removed, reply_markup: { remove_keyboard: true } };
  }
  // Album photos may finish in either order. Retry the merge against the latest revision,
  // never against a replacement draft or a different pairing.
  let link: TelegramLink | null = initial;
  let scan: { id: string; values: ScanValues | null } | undefined;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) link = await telegramLink(db, chat);
    if (!link || link.userId !== initial.userId || link.vehicleId !== initial.vehicleId) {
      return { text: w.stale };
    }
    let d = parseDraft(link);
    if (scan) {
      if (!d || d.id !== scan.id || d.unit !== link.unit) return { text: w.stale };
      if (!scan.values) return review(link, d, w, w.failed);
      for (const k of ["odometer", "volume", "cost"] as const) {
        const value = scan.values[k];
        if (valid(k, value) && !d.manual.includes(k)) d[k] = value;
      }
    } else {
      if (text === w.cancel || text === "/cancel") {
        return await setTelegramDraft(db, link, null) ? home(w.cancelled) : { text: w.stale };
      }
      if (d && d.unit !== link.unit) return keyboard(w.reset, [[w.cancel]]);
      if (!d && !file && text !== w.start && text !== "/fuel") return home();
      d ??= newDraft(link);
      const field = fields.find((k) => text === w.fields[k]);
      if (file) {
        if (!await setTelegramDraft(db, link, JSON.stringify(d), true)) {
          const next = await telegramLink(db, chat);
          if (next?.version === link.version) return review(link, d, w, w.limit);
          continue;
        }
        const values = await recognize(file, d.unit).catch(() => null);
        scan = {
          id: d.id,
          values: values && Object.values(values).some((v) => v !== null) ? values : null,
        };
        continue;
      } else if (text.startsWith(w.save)) {
        if (text !== w.save + " #" + link.version.slice(0, 8) || d.editing) {
          return review(link, d, w, w.stale);
        }
        if (d.odometer === null || d.volume === null || d.cost === null) {
          return review(link, d, w, w.missing);
        }
        const ok = await saveTelegramFuel(db, link, {
          fuelDate: d.date,
          odometerReading: d.odometer,
          volume: d.volume,
          cost: d.cost,
          station: null,
          notes: null,
        });
        return ok ? home(w.saved) : { text: w.stale };
      } else if (field) d.editing = field;
      else if (text === "/fuel" || text === w.start || text === "/start") delete d.editing;
      else if (!d.editing || !edit(d, d.editing, text)) return review(link, d, w, w.invalid);
    }
    const version = await setTelegramDraft(db, link, JSON.stringify(d));
    if (version) return review({ ...link, version }, d, w);
    if (!scan) return { text: w.stale };
  }
  return { text: w.stale };
}
