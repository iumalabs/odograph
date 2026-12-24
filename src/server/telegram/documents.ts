import type { DocumentCategory, DocumentInput } from "../db/repository";

type Field = "category" | "title" | "expiryDate" | "notes";

export type DocumentDraft = {
  grant: string;
  category?: DocumentCategory;
  /** Set once the owner edits it. Until then the title is the category name. */
  title?: string;
  /** Undefined until the owner answers, null when the document has no expiry date. */
  expiryDate?: string | null;
  notes?: string;
  editing?: Field;
  files: { id: string; pdf: boolean }[];
};

export function documentWords(ru: boolean) {
  return ru
    ? {
      start: "📄 Документ",
      categories: {
        insurance: "Страховка",
        registration: "Регистрация",
        inspection: "Техосмотр",
        warranty: "Гарантия",
        other: "Другое",
      },
      fields: {
        category: "Тип",
        title: "Название",
        expiryDate: "Срок действия",
        notes: "Заметки",
      },
      files: "Файлы",
      save: "✅ Сохранить",
      attach: "📎 Сохранить с файлами",
      without: "✅ Сохранить без файлов",
      cancel: "❌ Отмена",
      clear: "Очистить",
      noExpiry: "Без срока",
      denied: "Разрешите добавление документов в разделе «Топливо» Odograph.",
      help:
        "Для документа сначала отправьте /document, затем фото или PDF. Файлы документов не передаются в Workers AI.",
      startFirst: "Чтобы сохранить файл, сначала отправьте /document.",
      timedOut:
        "Черновик документа истёк, файл не обработан. Отправьте /document для документа или /fuel для заправки.",
      chooseCategory: "Выберите тип документа.",
      enterExpiry: "Введите срок действия в формате ГГГГ-ММ-ДД или нажмите «Без срока».",
      enter: "Введите значение",
      review: "Проверьте данные. Нажмите на поле для правки или пришлите фото либо PDF.",
      expired: "Срок действия уже истёк.",
      noReminder: "Срок не указан, напоминания не будет.",
      invalid: "Проверьте формат и повторите ввод.",
      unsupported: "Пришлите фото или PDF до 10 МБ.",
      full: "В черновике уже 6 файлов. Сохраните или отмените его.",
      limit: "Лимит файлов. Повторите через 10 минут или сохраните документ без новых файлов.",
      conflict: "Сначала сохраните текущий черновик или отправьте /cancel.",
      stale: "Данные изменились. Проверьте их ещё раз.",
      uploadFailed:
        "Не удалось подтвердить сохранение с файлами. Проверьте документы или повторите попытку.",
      saved: "Документ сохранён.",
      attached: "Прикреплено файлов",
    }
    : {
      start: "📄 Document",
      categories: {
        insurance: "Insurance",
        registration: "Registration",
        inspection: "Inspection",
        warranty: "Warranty",
        other: "Other",
      },
      fields: { category: "Type", title: "Title", expiryDate: "Expiry date", notes: "Notes" },
      files: "Files",
      save: "✅ Save",
      attach: "📎 Save with files",
      without: "✅ Save without files",
      cancel: "❌ Cancel",
      clear: "Clear",
      noExpiry: "No expiry date",
      denied: "Allow documents in Odograph under Fuel.",
      help:
        "For a document, send /document first, then photos or a PDF. Document files are not sent to Workers AI.",
      startFirst: "To save a file, send /document first.",
      timedOut:
        "The document draft expired and this file was not processed. Send /document for a document or /fuel for a fill-up.",
      chooseCategory: "Choose the document type.",
      enterExpiry: "Enter the expiry date as YYYY-MM-DD or tap No expiry date.",
      enter: "Enter a value",
      review: "Check the details. Tap a field to edit it, or send photos or a PDF.",
      expired: "This document has already expired.",
      noReminder: "No expiry date, so there will be no reminder.",
      invalid: "Check the format and try again.",
      unsupported: "Send a photo or a PDF up to 10 MB.",
      full: "This draft already has six files. Save or cancel it.",
      limit: "File limit reached. Try in 10 minutes or save without the new files.",
      conflict: "Save the current draft first or send /cancel.",
      stale: "Details changed. Review again.",
      uploadFailed: "Could not confirm saving with files. Check the documents or try again.",
      saved: "Document saved.",
      attached: "Files attached",
    };
}
export type DocumentWords = ReturnType<typeof documentWords>;

export function isCalendarDate(text: string) {
  const date = new Date(text);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(+date) &&
    date.toISOString().slice(0, 10) === text;
}

/** The document to save, or null while a required answer is missing. */
export function documentInput(d: DocumentDraft, w: DocumentWords): DocumentInput | null {
  if (!d.category || d.expiryDate === undefined || d.editing) return null;
  return {
    category: d.category,
    title: d.title ?? w.categories[d.category],
    expiryDate: d.expiryDate,
    notes: d.notes ?? null,
  };
}

/** Button texts carry the draft version, so buttons of an older review no longer match. */
export function documentSaveOptions(version: string, d: DocumentDraft, w: DocumentWords) {
  const suffix = " #" + version.slice(0, 8);
  const count = d.files.length;
  return {
    plain: (count ? w.without : w.save) + suffix,
    attach: count ? w.attach + " (" + count + ")" + suffix : null,
  };
}

/** Applies a tapped field or a typed answer. Returns false if the text does not fit. */
export function editDocument(d: DocumentDraft, text: string, w: DocumentWords): boolean {
  const field = d.category &&
    (Object.keys(w.fields) as Field[]).find((key) => w.fields[key] === text);
  if (field) {
    d.editing = field;
    return true;
  }
  if (d.editing === "category") {
    const category = (Object.keys(w.categories) as DocumentCategory[])
      .find((key) => w.categories[key] === text);
    if (!category) return false;
    d.category = category;
  } else if (d.editing === "expiryDate") {
    if (text !== w.noExpiry && !isCalendarDate(text)) return false;
    d.expiryDate = text === w.noExpiry ? null : text;
  } else if (d.editing === "notes" && text === w.clear) {
    delete d.notes;
  } else if (d.editing === "title" || d.editing === "notes") {
    if (!text || text.startsWith("/") || text.length > (d.editing === "notes" ? 1000 : 300)) {
      return false;
    }
    d[d.editing] = text;
  } else return false;
  delete d.editing;
  if (d.expiryDate === undefined) d.editing = "expiryDate";
  return true;
}

export function documentReview(
  link: { name: string; version: string },
  d: DocumentDraft,
  w: DocumentWords,
  today: string,
  notice = "",
): { text: string; rows: string[][] } {
  const f = w.fields;
  const rows: string[][] = [];
  if (d.editing === "category") {
    const c = w.categories;
    rows.push([c.insurance, c.registration], [c.inspection, c.warranty], [c.other]);
  } else if (d.editing === "expiryDate") rows.push([w.noExpiry]);
  else if (d.editing === "notes") rows.push([w.clear]);
  if (documentInput(d, w)) {
    const options = documentSaveOptions(link.version, d, w);
    rows.push([options.plain]);
    if (options.attach) rows.push([options.attach]);
  }
  if (d.category && d.editing !== "category") {
    rows.push([f.category, f.title], [f.expiryDate, f.notes]);
  }
  rows.push([w.cancel]);

  const hint = d.editing === "category"
    ? w.chooseCategory
    : d.editing === "expiryDate"
    ? w.enterExpiry
    : d.editing
    ? w.enter + " · " + f[d.editing]
    : w.review;
  return {
    text: [
      notice,
      w.start + " · " + link.name.slice(0, 200),
      ...(d.category
        ? [
          f.category + " · " + w.categories[d.category],
          f.title + " · " + (d.title ?? w.categories[d.category]),
          f.expiryDate + " · " + (d.expiryDate ?? "—"),
          f.notes + " · " + (d.notes ?? "—"),
        ]
        : []),
      d.files.length > 0 && w.files + " · " + d.files.length,
      d.expiryDate === null && w.noReminder,
      // Same rule as the web app: a document counts as expired on its expiry date.
      d.expiryDate && d.expiryDate <= today && w.expired,
      hint,
    ].filter(Boolean).join("\n"),
    rows,
  };
}
