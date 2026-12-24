import {
  type DocumentDraft,
  documentInput,
  documentReview,
  documentSaveOptions,
  documentWords,
  editDocument,
  isCalendarDate,
} from "../../telegram/documents";
import { completionButton } from "../../telegram/reminders";
import { sha256Hex } from "../../auth/session";
import { MAX_TELEGRAM_PHOTOS, saveWithFiles, type TelegramMedia } from "../../attachments/telegram";
import { MAX_ATTACHMENT_BYTES } from "../../attachments/validate";
import {
  correctTelegramRecord,
  type FuelRecordInput,
  listReminderRulesWithStatus,
  type ReminderRule,
  saveTelegramRecord,
  type ScanValues,
  type ServiceRecordInput,
  setTelegramDraft,
  switchTelegramVehicle,
  telegramHistory,
  type TelegramLink,
  telegramLink,
  telegramVehicles,
  unlinkTelegram,
  vehicleSummary,
} from "../../db/repository";

type Field = keyof ScanValues | "date" | "description" | "notes" | "performedBy";
type Draft = ScanValues & {
  kind?: "service" | "fuel" | "document";
  document?: DocumentDraft;
  correction?: { id: string; updatedAt: string; grant: string };
  completion?:
    & Pick<
      ReminderRule,
      "id" | "updatedAt" | "intervalDays" | "intervalDistance" | "lastDoneDate" | "lastDoneOdometer"
    >
    & { subscription: string };
  description?: string;
  notes?: string;
  performedBy?: "self" | "shop";
  id: string;
  date: string;
  unit: "km" | "mi";
  editing?: Field;
  manual: Field[];
  photos?: string[];
};
export type BotMessage = {
  chat: { type: string; id: number };
  from?: { language_code?: string };
  text?: string;
  photo?: { file_id: string }[];
  document?: { file_id: string; mime_type?: string; file_size?: number };
};
export type Reply = {
  text: string;
  reply_markup?: { keyboard: string[][]; resize_keyboard: true } | { remove_keyboard: true };
};

function words(ru: boolean) {
  return { ...(ru ? russian : english), document: documentWords(ru) };
}
type Words = ReturnType<typeof words>;
const russian = {
  fields: {
    odometer: "Пробег",
    volume: "Объём",
    cost: "Сумма",
    date: "Дата",
    description: "Работы",
    notes: "Заметки",
    performedBy: "Исполнитель",
  },
  save: "✅ Сохранить",
  attach: "📎 Сохранить с фото",
  without: "✅ Сохранить без фото",
  uploaded: "Прикреплено фото",
  full: "В черновике уже 6 фото. Сохраните или отмените его.",
  uploadFailed: "Не удалось подтвердить сохранение с фото. Проверьте журнал или повторите попытку.",
  cancel: "❌ Отмена",
  start: "⛽ Заправка",
  vehicles: "🚗 Автомобили",
  stats: "📊 Статистика",
  history: "📒 История",
  historyDenied: "Разрешите просмотр и правку истории в разделе «Топливо» Odograph.",
  historyHint: "Выберите запись для исправления.",
  historyEmpty: "На этой странице нет записей.",
  correcting:
    "Правка записи. Выберите поле и сохраните изменения. Фотографии и сроки ТО останутся прежними.",
  update: "💾 Сохранить изменения",
  updated: "Запись обновлена.",
  due: "📅 Ближайшее ТО",
  next: "Следующее ТО",
  completing:
    "Укажите пробег и стоимость или пришлите фото чека. Проверьте дату. Сохранение перенесёт срок ТО.",
  baseline:
    "Проверьте дату и пробег. Укажите выполненное ТО после предыдущего, не позднее сегодняшнего дня.",
  mileage: "Укажите пробег при выполнении ТО.",
  choose: "Выберите машину. Чтобы добавить ещё одну, откройте её раздел «Топливо» в Odograph.",
  selected: "Выбрана машина",
  back: "Назад",
  service: "🔧 Ремонт и ТО",
  serviceSaved: "Запись добавлена в журнал обслуживания.",
  disabled: "Включите запись ТО в разделе «Топливо» Odograph.",
  conflict: "Сначала сохраните текущий черновик или отправьте /cancel.",
  serviceHint:
    "Опишите работы или отправьте фото счёта для распознавания суммы и пробега. Остальные поля необязательны.",
  self: "Самостоятельно",
  shop: "В мастерской",
  clear: "Очистить",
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
};
const english: typeof russian = {
  fields: {
    odometer: "Odometer",
    volume: "Volume",
    cost: "Total",
    date: "Date",
    description: "Work",
    notes: "Notes",
    performedBy: "Performed by",
  },
  save: "✅ Save",
  attach: "📎 Save with photos",
  without: "✅ Save without photos",
  uploaded: "Photos attached",
  full: "This draft already has six photos. Save or cancel it.",
  uploadFailed: "Could not confirm saving with photos. Check the log or try again.",
  cancel: "❌ Cancel",
  start: "⛽ Fill-up",
  vehicles: "🚗 Vehicles",
  stats: "📊 Stats",
  history: "📒 History",
  historyDenied: "Allow history and edits in Odograph under Fuel.",
  historyHint: "Select a record to correct it.",
  historyEmpty: "No records on this page.",
  correcting:
    "Editing a saved record. Select a field, then save changes. Photos and reminders stay unchanged.",
  update: "💾 Save changes",
  updated: "Record updated.",
  due: "📅 Upcoming maintenance",
  next: "Next maintenance",
  completing:
    "Enter mileage and cost or send a receipt photo. Check the date. Saving advances this reminder.",
  baseline:
    "Check mileage and date. Record work after the previous service and no later than today.",
  mileage: "Enter the odometer at service.",
  choose: "Choose a vehicle. To add another, open Fuel for that vehicle in Odograph.",
  selected: "Selected vehicle",
  back: "Back",
  service: "🔧 Repair & service",
  serviceSaved: "Service record saved.",
  disabled: "Enable service logging in Odograph under Fuel.",
  conflict: "Save the current draft first or send /cancel.",
  serviceHint:
    "Describe the work or send an invoice photo to read the total and mileage. The remaining fields are optional.",
  self: "DIY",
  shop: "Workshop",
  clear: "Clear",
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
function keyboard(text: string, keyboard: string[][]): Reply {
  return { text, reply_markup: { keyboard, resize_keyboard: true } };
}
function localDate(link: TelegramLink) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: link.zone }).format(new Date());
}
function newDraft(link: TelegramLink, service: boolean): Draft {
  const date = localDate(link);
  return {
    date,
    kind: service ? "service" : "fuel",
    editing: service ? "description" : undefined,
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
const fuelFields: Field[] = ["odometer", "volume", "cost", "date"];
const serviceFields: Field[] = ["description", "date", "odometer", "cost", "performedBy", "notes"];
function optional(field: Field) {
  return field !== "date" && field !== "description";
}
const maxima = { odometer: 9999999, volume: 2000, cost: 10000000 };
function valid(field: keyof ScanValues, n: number | null): n is number {
  return n !== null && n > 0 && n <= maxima[field] && (field !== "odometer" || Number.isInteger(n));
}
function edit(d: Draft, field: Field, text: string, w: Words) {
  if (d.kind === "service" && optional(field) && text === w.clear) {
    if (field === "notes" || field === "performedBy") delete d[field];
    else if (field === "cost" || field === "odometer") d[field] = null;
  } else if (field === "description" || field === "notes") {
    if (!text || text.startsWith("/") || text.length > (field === "notes" ? 1000 : 300)) {
      return false;
    }
    d[field] = text;
  } else if (field === "performedBy") {
    if (text !== w.self && text !== w.shop) return false;
    d.performedBy = text === w.self ? "self" : "shop";
  } else if (field === "date") {
    if (!isCalendarDate(text)) return false;
    d.date = text;
  } else {
    const n = Number(text.replace(",", "."));
    if (
      !/^\d+([.,]\d{1,3})?$/.test(text) || (!valid(field, n) && !(d.kind === "service" && n === 0))
    ) return false;
    d[field] = n;
  }
  if (!d.manual.includes(field)) d.manual.push(field);
  delete d.editing;
  return true;
}
function saveOptions(link: TelegramLink, d: Draft, w: Words) {
  const suffix = " #" + link.version.slice(0, 8);
  const count = d.photos?.length ?? 0;
  return {
    plain: (d.correction ? w.update : count ? w.without : w.save) + suffix,
    attach: count ? w.attach + " (" + count + ")" + suffix : null,
  };
}
function review(link: TelegramLink, d: Draft, w: Words, notice = ""): Reply {
  if (d.document) {
    const { text, rows } = documentReview(link, d.document, w.document, localDate(link), notice);
    return keyboard(text, rows);
  }
  const options = saveOptions(link, d, w);
  const saveRows = [[options.plain]];
  if (options.attach) saveRows.push([options.attach]);
  const f = w.fields;
  const units: Record<Field, string> = {
    description: "",
    performedBy: "",
    notes: "",
    odometer: d.unit,
    volume: d.unit === "km" ? "L" : "US gal",
    cost: link.currency,
    date: "",
  };
  if (d.correction) {
    const service = d.kind === "service";
    const fields: Field[] = service ? ["description", "date", "odometer", "cost"] : fuelFields;
    // Web descriptions may exceed Telegram's message limit. Clip only the preview.
    const lines = fields.map((k) => {
      const value = String(d[k] ?? "—");
      return f[k] + " · " + (value.length > 1200 ? value.slice(0, 1200) + "…" : value) + " " +
        units[k];
    });
    const rows = service
      ? [[f.description, f.date], [f.odometer, f.cost]]
      : [[f.odometer, f.volume], [f.cost, f.date]];
    if (d.editing && service && optional(d.editing)) rows.unshift([w.clear]);
    if (!d.editing && d.manual.length) rows.unshift(...saveRows);
    rows.push([w.cancel]);
    return keyboard(
      [
        notice,
        w.history + " · " + link.name.slice(0, 200),
        ...lines,
        d.editing
          ? w.enter + " · " + f[d.editing] + " " +
            (d.editing === "date" ? "YYYY-MM-DD" : units[d.editing])
          : w.correcting,
      ].filter(Boolean).join("\n"),
      rows,
    );
  }
  if (d.kind === "service") {
    const rows = [d.completion ? [f.date] : [f.description, f.date], [f.odometer, f.cost], [
      f.performedBy,
      f.notes,
    ], [
      w.cancel,
    ]];
    if (d.editing === "performedBy") rows.unshift([w.self, w.shop]);
    if (d.editing && optional(d.editing)) rows.unshift([w.clear]);
    const needsMileage = d.completion?.intervalDistance != null && d.odometer === null;
    if (d.description && !d.editing && !needsMileage) rows.unshift(...saveRows);
    const values = { ...d, performedBy: d.performedBy ? w[d.performedBy] : null };
    const lines = serviceFields.map((k) =>
      f[k] + " · " + (values[k] ?? "—") + (k === "odometer" || k === "cost" ? " " + units[k] : "")
    );
    const hint = d.editing === "description"
      ? w.serviceHint
      : d.editing
      ? w.enter + " · " + f[d.editing] + (d.editing === "date" ? " YYYY-MM-DD" : "")
      : w.review;
    return keyboard(
      [
        notice,
        w.service + " · " + link.name,
        ...lines,
        d.completion && !d.editing ? w.completing : hint,
        needsMileage && !d.editing && w.mileage,
      ].filter(Boolean).join("\n"),
      rows,
    );
  }
  const lines = fuelFields.map((k) => f[k] + " · " + (d[k] ?? "—") + " " + units[k]);
  const rows = [[f.odometer, f.volume], [f.cost, f.date], [w.cancel]];
  const complete = d.odometer !== null && d.volume !== null && d.cost !== null;
  if (complete && !d.editing) rows.unshift(...saveRows);
  const hint = d.editing
    ? w.enter + " · " + f[d.editing] + " " +
      (units[d.editing] || "YYYY-MM-DD")
    : w.review;
  return keyboard([notice, "⛽ " + link.name, ...lines, hint].filter(Boolean).join("\n"), rows);
}

function home(link: TelegramLink, w: Words, notice = "") {
  const actions = link.serviceEnabled ? [w.start, w.service] : [w.start];
  const lines = [
    notice,
    link.name + " · " + link.unit,
    w.help,
    link.documentGrant && w.document.help,
  ];
  return keyboard(lines.filter(Boolean).join("\n"), [
    actions,
    ...(link.documentGrant ? [[w.document.start]] : []),
    [w.vehicles, w.stats, w.history],
    ...(link.reminderGrant ? [[w.due]] : []),
  ]);
}

async function historyMenu(
  db: D1Database,
  chat: string,
  link: TelegramLink,
  text: string,
  w: Words,
): Promise<Reply> {
  const draft = parseDraft(link);
  if (draft?.completion && draft.completion.subscription !== link.reminderGrant) {
    return keyboard(w.stale, [[w.cancel]]);
  }
  if (draft) return review(link, draft, w, w.conflict);
  if (!link.historyGrant) return home(link, w, w.historyDenied);
  const size = 5;
  const page = Number(text.match(/(?:^\/history | #)([1-9]\d{0,5})(?:-|$)/)?.[1] ?? 1);
  const rows = await telegramHistory(db, link, (page - 1) * size, size + 1);
  const current = await telegramLink(db, chat);
  if (
    current?.version !== link.version || current.historyGrant !== link.historyGrant ||
    current.unit !== link.unit
  ) return { text: w.stale };
  const lines = [w.history + " · " + link.name.slice(0, 200)];
  const keys: string[][] = [];
  for (const [i, row] of rows.slice(0, size).entries()) {
    const key = (await sha256Hex(
      JSON.stringify([
        link.historyGrant,
        link.version,
        row.kind,
        row.id,
        row.updatedAt,
        link.unit,
      ]),
    )).slice(0, 12);
    const icon = row.kind === "fuel" ? "⛽" : "🔧";
    const button = "✏️ " + (i + 1) + " · " + icon + " " + row.date + " #" + page + "-" + key;
    if (text === button) {
      const d = newDraft(link, row.kind === "service");
      delete d.editing;
      d.correction = { id: row.id, updatedAt: row.updatedAt, grant: link.historyGrant };
      d.odometer = row.odometer;
      d.cost = row.cost;
      d.date = row.date;
      d.volume = row.volume;
      if (row.description !== null) d.description = row.description;
      const version = await setTelegramDraft(db, link, JSON.stringify(d));
      return version ? review({ ...link, version }, d, w) : { text: w.stale };
    }
    const details = row.kind === "fuel"
      ? row.volume + (link.unit === "km" ? " L" : " US gal")
      : row.description?.replace(/\s+/g, " ").slice(0, 160);
    lines.push(
      [
        (i + 1) + ". " + icon + " " + row.date,
        details,
        row.odometer !== null && row.odometer + " " + link.unit,
        row.cost !== null && row.cost + " " + link.currency,
      ].filter(Boolean).join(" · "),
    );
    keys.push([button]);
  }
  if (text.startsWith("✏️ ")) return home(link, w, w.stale + " /history");
  const pages = [];
  if (page > 1) pages.push("/history " + (page - 1));
  if (rows.length > size) pages.push("/history " + (page + 1));
  if (pages.length) keys.push(pages);
  keys.push([w.back]);
  lines.push(rows.length ? w.historyHint : w.historyEmpty);
  return keyboard(lines.join("\n"), keys);
}

async function vehicleMenu(
  db: D1Database,
  chat: string,
  link: TelegramLink,
  text: string,
  w: Words,
) {
  const draft = parseDraft(link);
  if (draft?.completion && draft.completion.subscription !== link.reminderGrant) {
    return keyboard(w.stale, [[w.cancel]]);
  }
  if (draft) return review(link, draft, w, w.conflict);
  const vehicles = await telegramVehicles(db, link);
  if (!vehicles.length) return { text: w.stale };
  const labels = await Promise.all(vehicles.map(async (v) => {
    const key = (await sha256Hex(link.version + ":" + v.choice)).slice(0, 10);
    const name = Array.from(v.name.replace(/\s+/g, " ").trim()).slice(0, 32).join("");
    const year = v.year ? " " + v.year : "";
    const active = v.id === link.vehicleId ? " ✓" : "";
    return "🚙 " + name + year + " · " + v.unit + " #" + v.choice.slice(0, 4) + "-" +
      key.slice(0, 6) + active;
  }));
  if (text.startsWith("🚙 ")) {
    const target = vehicles[labels.indexOf(text)];
    if (!target || !await switchTelegramVehicle(db, link, target.choice)) {
      return home(link, w, w.stale);
    }
    const selected = await telegramLink(db, chat);
    if (!selected || selected.userId !== link.userId || selected.vehicleId !== target.id) {
      return { text: w.stale };
    }
    return home(selected, w, w.selected);
  }
  const size = 8;
  const page = Math.min(
    Math.floor((labels.length - 1) / size),
    Number(text.match(/^\/vehicles (\d{1,6})$/)?.[1] ?? 1) - 1,
  );
  const offset = Math.max(0, page) * size;
  const rows = labels.slice(offset, offset + size).map((label) => [label]);
  const pages = [];
  if (offset > 0) pages.push("/vehicles " + page);
  if (offset + size < labels.length) pages.push("/vehicles " + (page + 2));
  if (pages.length) rows.push(pages);
  rows.push([w.back]);
  return keyboard(w.selected + " · " + link.name + " · " + link.unit + "\n" + w.choose, rows);
}

async function maintenanceMenu(
  db: D1Database,
  chat: string,
  link: TelegramLink,
  text: string,
  w: Words,
  ru: boolean,
): Promise<Reply> {
  const draft = parseDraft(link);
  if (draft?.completion && draft.completion.subscription !== link.reminderGrant) {
    return keyboard(w.stale, [[w.cancel]]);
  }
  if (draft) return review(link, draft, w, w.conflict);
  const subscription = link.reminderGrant;
  if (!subscription) {
    return home(
      link,
      w,
      ru
        ? "Сначала включите напоминания для этой машины через /reminders."
        : "Enable alerts for this vehicle with /reminders first.",
    );
  }
  const due = (await listReminderRulesWithStatus(db, link, link.vehicleId))
    .filter((r) => r.status === "coming_up" || r.status === "overdue")
    .sort((a, b) => (a.remainingFraction ?? 0) - (b.remainingFraction ?? 0));
  const current = await telegramLink(db, chat);
  if (
    current?.reminderGrant !== subscription || current.version !== link.version ||
    current.unit !== link.unit
  ) return { text: w.stale };
  if (text.startsWith("🛠 ")) {
    if (!link.serviceEnabled) return home(link, w, w.disabled);
    // An alert uses the language at subscription time. The chat language may have changed.
    const buttons = await Promise.all(
      due.map((r) => completionButton(subscription, r, text.startsWith("🛠 Выполнено"))),
    );
    const rule = due[buttons.indexOf(text)];
    if (!rule) return home(link, w, w.stale + " /vehicles · /due");
    const d = newDraft(link, true);
    d.description = rule.label.slice(0, 300);
    delete d.editing;
    const { id, updatedAt, intervalDays, intervalDistance, lastDoneDate, lastDoneOdometer } = rule;
    d.completion = {
      subscription,
      id,
      updatedAt,
      intervalDays,
      intervalDistance,
      lastDoneDate,
      lastDoneOdometer,
    };
    const version = await setTelegramDraft(db, link, JSON.stringify(d));
    return version ? review({ ...link, version }, d, w) : { text: w.stale };
  }
  if (!due.length) {
    return home(
      link,
      w,
      ru ? "Нет ближайших или просроченных работ." : "No upcoming or overdue maintenance.",
    );
  }
  const size = 6;
  const page = Math.max(1, Math.min(Math.ceil(due.length / size), Number(text.split(" ")[1]) || 1));
  const lines = [w.due + " · " + link.name.slice(0, 200)];
  const rows: string[][] = [];
  for (const r of due.slice((page - 1) * size, page * size)) {
    const icon = r.status === "overdue" ? "🔴" : "🔔";
    const targets = [r.dueDate, r.dueOdometer !== null && r.dueOdometer + " " + link.unit].filter(
      Boolean,
    );
    lines.push(icon + " " + r.label.slice(0, 200) + " · " + targets.join(" / "));
    if (link.serviceEnabled) rows.push([await completionButton(subscription, r, ru)]);
  }
  if (!link.serviceEnabled) lines.push(w.disabled);
  const pages = [];
  if (page > 1) pages.push("/due " + (page - 1));
  if (page * size < due.length) pages.push("/due " + (page + 1));
  if (pages.length) rows.push(pages);
  rows.push([w.back]);
  return keyboard(lines.join("\n"), rows);
}

function nextMaintenance(d: Draft, w: Words) {
  const rule = d.completion;
  if (!rule) return "";
  const targets = [];
  if (rule.intervalDays != null) {
    targets.push(
      new Date(Date.parse(d.date) + rule.intervalDays * 86400000).toISOString().slice(0, 10),
    );
  }
  if (rule.intervalDistance != null && d.odometer !== null) {
    targets.push((d.odometer + rule.intervalDistance) + " " + d.unit);
  }
  return "\n" + w.next + " · " + targets.join(" / ");
}

async function stats(
  db: D1Database,
  chat: string,
  link: TelegramLink,
  ru: boolean,
): Promise<Reply> {
  const denied = {
    text: ru
      ? "Разрешите доступ к расходам этой машины в разделе «Топливо» Odograph."
      : "Allow expense access for this vehicle in Odograph under Fuel.",
  };
  if (!link.statsGrant) return denied;
  const summary = await vehicleSummary(db, link, link.vehicleId);
  // Unlink, switching and revocation can race the history reads.
  const current = await telegramLink(db, chat);
  if (
    !current || current.userId !== link.userId || current.tenantId !== link.tenantId ||
    current.vehicleId !== link.vehicleId || current.statsGrant !== link.statsGrant ||
    current.unit !== link.unit
  ) return denied;
  const title = "📊 " + link.name + " · " + (ru ? "За всё время" : "All time");
  if (!summary.count) {
    return {
      text: title + "\n" +
        (ru ? "Пока нет записей о заправках и ТО." : "No fuel or service records yet."),
    };
  }
  const { averageFuelEconomy, currentOdometer, costPerDistance } = summary.aggregates;
  const money = (value: number) => value.toFixed(2) + " " + link.currency;
  const unit = ru ? (link.unit === "km" ? "км" : "мили") : link.unit;
  const economy = link.unit === "mi" ? "mpg" : ru ? "л/100 км" : "L/100 km";
  return {
    text: [
      title,
      (ru ? "Пробег" : "Odometer") + " · " +
      (currentOdometer === null ? "—" : currentOdometer + " " + unit),
      (ru ? "Средний расход" : "Average economy") + " · " +
      (averageFuelEconomy === null ? "—" : averageFuelEconomy.toFixed(2) + " " + economy),
      (ru ? "Топливо" : "Fuel") + " · " + money(summary.fuelCost),
      (ru ? "Обслуживание" : "Service") + " · " + money(summary.maintenanceCost),
      (ru ? "Всего" : "Total") + " · " + money(summary.totalCost),
      (ru ? "Стоимость пути" : "Running cost") + " · " +
      (costPerDistance === null
        ? "—"
        : money(costPerDistance) + "/" + (ru && link.unit === "km" ? "км" : link.unit)),
    ].join("\n"),
  };
}

/**
 * One message about a document. Handled apart from fuel and service drafts so that document files
 * never reach photo recognition. Returns null if the draft changed meanwhile: reload it and retry.
 */
async function documentMessage(
  db: D1Database,
  chat: string,
  link: TelegramLink,
  draft: Draft | null,
  m: BotMessage,
  w: Words,
  media?: TelegramMedia,
): Promise<Reply | null> {
  const words = w.document;
  if (!link.documentGrant) return home(link, w, words.denied);
  if (draft && !draft.document) return review(link, draft, w, w.conflict);
  const text = m.text?.trim() ?? "";
  const d: Draft = draft ?? { ...newDraft(link, false), kind: "document" };
  const document: DocumentDraft = d.document ??= {
    grant: link.documentGrant,
    editing: "category",
    files: [],
  };

  const photo = m.photo?.at(-1);
  if (photo || m.document) {
    if (
      !photo && (m.document!.mime_type !== "application/pdf" ||
        (m.document!.file_size ?? 0) > MAX_ATTACHMENT_BYTES)
    ) return review(link, d, w, words.unsupported);
    const file = { id: photo?.file_id ?? m.document!.file_id, pdf: !photo };
    if (!document.files.some((known) => known.id === file.id)) {
      if (document.files.length >= MAX_TELEGRAM_PHOTOS) return review(link, d, w, words.full);
      document.files.push(file);
    }
    const version = await setTelegramDraft(db, link, JSON.stringify(d), true);
    if (version) return review({ ...link, version }, d, w);
    const current = await telegramLink(db, chat);
    if (current?.version !== link.version) return null;
    document.files = document.files.filter((known) => known.id !== file.id);
    return review(link, d, w, words.limit);
  }

  if ([w.start, "/fuel", w.service, "/service", "/repair"].includes(text)) {
    return review(link, d, w, words.conflict);
  }
  if (text.startsWith(words.save) || text.startsWith(words.attach)) {
    const options = documentSaveOptions(link.version, document, words);
    const input = documentInput(document, words);
    if (!input || (text !== options.plain && text !== options.attach)) {
      return review(link, d, w, words.stale);
    }
    if (text !== options.attach) {
      return await saveTelegramRecord(db, link, input)
        ? home(link, w, words.saved)
        : { text: words.stale };
    }
    if (!media) return review(link, d, w, words.uploadFailed);
    try {
      return await saveWithFiles(db, link, input, document.files, media)
        ? home(link, w, words.saved + "\n" + words.attached + ": " + document.files.length)
        : { text: words.stale };
    } catch {
      return review(link, d, w, words.uploadFailed);
    }
  }
  if (text !== words.start && text !== "/document" && text !== "/start") {
    if (!editDocument(document, text, words)) return review(link, d, w, words.invalid);
  }
  const version = await setTelegramDraft(db, link, JSON.stringify(d));
  return version ? review({ ...link, version }, d, w) : { text: words.stale };
}

export async function pairedMessage(
  db: D1Database,
  chat: string,
  m: BotMessage,
  recognize: (file: string, unit: "km" | "mi", service: boolean) => Promise<ScanValues>,
  media?: TelegramMedia,
): Promise<Reply | null> {
  const ru = !m.from?.language_code || m.from.language_code.startsWith("ru");
  const w = words(ru);
  const text = m.text?.trim() ?? "";
  const file = m.photo?.at(-1)?.file_id;
  const initial = await telegramLink(db, chat);
  if (!initial) return null;
  if (text === w.history || /^\/history(?: [1-9]\d{0,5})?$/.test(text) || text.startsWith("✏️ ")) {
    return historyMenu(db, chat, initial, text, w);
  }
  if (text === w.due || /^\/due(?: \d{1,6})?$/.test(text) || text.startsWith("🛠 ")) {
    return maintenanceMenu(db, chat, initial, text, w, ru);
  }
  if (text === "/stats" || text === w.stats) return stats(db, chat, initial, ru);
  if (text === w.vehicles || /^\/vehicles(?: \d{1,6})?$/.test(text) || text.startsWith("🚙 ")) {
    return vehicleMenu(db, chat, initial, text, w);
  }
  if (text === "/unlink") {
    await unlinkTelegram(db, initial, initial.vehicleId);
    return { text: w.removed, reply_markup: { remove_keyboard: true } };
  }
  // Album photos may finish in either order. Retry the merge against the latest revision,
  // never against a replacement draft or a different pairing.
  const startsDocument = text === w.document.start || text === "/document";
  const openDraft = parseDraft(initial);
  let link: TelegramLink | null = initial;
  let scan: { id: string; values: ScanValues | null } | undefined;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) link = await telegramLink(db, chat);
    if (!link || link.userId !== initial.userId || link.vehicleId !== initial.vehicleId) {
      return { text: w.stale };
    }
    let d = parseDraft(link);
    if (
      d?.completion && link.reminderGrant !== d.completion.subscription && text !== "/cancel" &&
      text !== w.cancel
    ) return keyboard(w.stale, [[w.cancel]]);
    if (scan) {
      if (!d || d.id !== scan.id || d.unit !== link.unit) return { text: w.stale };
      if (!scan.values) return review(link, d, w, w.failed);
      for (const k of ["odometer", "volume", "cost"] as const) {
        if (d.kind === "service" && k === "volume") continue;
        const value = scan.values[k];
        if (valid(k, value) && !d.manual.includes(k)) d[k] = value;
      }
    } else {
      if (text === w.cancel || text === "/cancel") {
        return await setTelegramDraft(db, link, null)
          ? home(link, w, w.cancelled)
          : { text: w.stale };
      }
      // The document was saved or cancelled while this file waited. It must not reach another
      // draft, where a photo would go to recognition.
      if (openDraft?.document && d?.id !== openDraft.id) return { text: w.stale };
      if (d?.document || startsDocument) {
        const reply = await documentMessage(db, chat, link, d, m, w, media);
        if (reply) return reply;
        continue;
      }
      if (!d && link.documentExpired && (file || m.document)) {
        return home(link, w, w.document.timedOut);
      }
      if (m.document && !d) return home(link, w, link.documentGrant ? w.document.startFirst : "");
      if (d && d.unit !== link.unit) return keyboard(w.reset, [[w.cancel]]);
      const service = text === w.service || text === "/service" || text === "/repair";
      const fuel = text === w.start || text === "/fuel";
      if (service && !link.serviceEnabled) return { text: w.disabled };
      if (d && ((service && d.kind !== "service") || (fuel && d.kind === "service"))) {
        return review(link, d, w, w.conflict);
      }
      if (!d && !file && !fuel && !service) return home(link, w);
      d ??= newDraft(link, service);
      const fields = d.kind === "service" ? serviceFields : fuelFields;
      if (d.correction) {
        if (file || service || fuel) return review(link, d, w, w.conflict);
        if (text === w.fields.notes || text === w.fields.performedBy) {
          return review(link, d, w, w.invalid);
        }
        if (text.startsWith("💾") || text.startsWith(w.save) || text.startsWith(w.attach)) {
          if (!d.manual.length || d.editing || text !== saveOptions(link, d, w).plain) {
            return review(link, d, w, w.stale);
          }
          const ok = await correctTelegramRecord(db, link, {
            id: d.correction.id,
            updatedAt: d.correction.updatedAt,
            kind: d.kind === "service" ? "service" : "fuel",
            date: d.date,
            description: d.description ?? null,
            volume: d.volume,
            cost: d.cost,
            odometer: d.odometer,
          });
          return ok
            ? home(link, w, w.updated + " /history")
            : keyboard(w.stale + " /cancel → /history", [[w.cancel]]);
        }
      }
      const field = fields.find((k) => text === w.fields[k]);
      if (file) {
        const photos = [...new Set([...(d.photos ?? []), file])];
        if (photos.length > MAX_TELEGRAM_PHOTOS) return review(link, d, w, w.full);
        if (!await setTelegramDraft(db, link, JSON.stringify({ ...d, photos }), true)) {
          const next = await telegramLink(db, chat);
          if (next?.version === link.version) return review(link, d, w, w.limit);
          continue;
        }
        const values = await recognize(file, d.unit, d.kind === "service").catch(() => null);
        scan = {
          id: d.id,
          values: values && Object.values(values).some((v) => v !== null) ? values : null,
        };
        continue;
      } else if (text.startsWith(w.save) || text.startsWith(w.attach)) {
        const options = saveOptions(link, d, w);
        const attach = options.attach === text;
        if ((!attach && text !== options.plain) || d.editing) return review(link, d, w, w.stale);
        let input: ServiceRecordInput | FuelRecordInput;
        if (d.kind === "service") {
          if (!d.description) return review(link, d, w, w.missing);
          if (d.completion) {
            const r = d.completion;
            if (r.intervalDistance != null && d.odometer === null) {
              return review(link, d, w, w.mileage);
            }
            if (
              d.date > localDate(link) ||
              ((r.intervalDays == null || d.date === r.lastDoneDate) &&
                (r.intervalDistance == null || d.odometer === r.lastDoneOdometer)) ||
              (r.intervalDays != null && r.lastDoneDate && d.date < r.lastDoneDate) ||
              (r.intervalDistance != null && d.odometer !== null && r.lastDoneOdometer !== null &&
                d.odometer < r.lastDoneOdometer)
            ) return review(link, d, w, w.baseline);
          }
          input = {
            serviceDate: d.date,
            description: d.description,
            notes: d.notes ?? null,
            performedBy: d.performedBy ?? null,
            cost: d.cost,
            odometerReading: d.odometer,
          };
        } else {
          if (d.odometer === null || d.volume === null || d.cost === null) {
            return review(link, d, w, w.missing);
          }
          input = {
            fuelDate: d.date,
            odometerReading: d.odometer,
            volume: d.volume,
            cost: d.cost,
            station: null,
            notes: null,
          };
        }
        const saved = d.kind === "service" ? w.serviceSaved + nextMaintenance(d, w) : w.saved;
        const stale = d.completion
          ? keyboard(w.stale + " /cancel → /due", [[w.cancel]])
          : { text: w.stale };
        if (attach) {
          if (!media || !d.photos?.length) return review(link, d, w, w.uploadFailed);
          try {
            const ok = await saveWithFiles(
              db,
              link,
              input,
              d.photos.map((id) => ({ id, pdf: false })),
              media,
            );
            return ok ? home(link, w, saved + "\n" + w.uploaded + ": " + d.photos.length) : stale;
          } catch {
            return review(link, d, w, w.uploadFailed);
          }
        }
        return await saveTelegramRecord(db, link, input) ? home(link, w, saved) : stale;
      } else if (d.completion && field === "description") return review(link, d, w);
      else if (field) d.editing = field;
      else if (fuel || service || text === "/start") {
        if (d.kind === "service" && !d.description) d.editing = "description";
        else delete d.editing;
      } else if (!d.editing || !edit(d, d.editing, text, w)) return review(link, d, w, w.invalid);
    }
    if (d.kind === "service" && !d.description && !d.editing) d.editing = "description";
    const version = await setTelegramDraft(db, link, JSON.stringify(d));
    if (version) return review({ ...link, version }, d, w);
    if (!scan) return { text: w.stale };
  }
  return { text: w.stale };
}
