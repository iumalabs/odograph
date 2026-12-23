import { useEffect, useRef, useState } from "react";
import { compressImageIfNeeded } from "../compress-image";
import { ReceiptIcon, ServiceIcon } from "../design/icons";
import { t } from "../i18n/strings";
import type { ReminderRule } from "../reminder-rules";
import type { ServiceInput } from "../service-records";
import type { DistanceUnit } from "../distance";

export type SaveService = (
  input: ServiceInput,
  files: File[],
  rule?: ReminderRule,
) => Promise<void>;
type Props = {
  unit: DistanceUnit;
  currency: string;
  onSave: SaveService;
  rules?: ReminderRule[];
  rule?: ReminderRule;
  onClose?: () => void;
};

function today() {
  const d = new Date();
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function ServiceForm({ unit, currency, onSave, rules = [], rule, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<ReminderRule | undefined>(rule);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const stale = !rule && selected &&
    !rules.some((r) => r.id === selected.id && r.updatedAt === selected.updatedAt);
  async function submit(form: HTMLFormElement) {
    if (busy || stale) return;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const description = selected?.label ?? value("work");
    if (!description) {
      setError(t("serviceDescriptionLabel"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const uploads: File[] = [];
      for (const file of files) {
        const upload = await compressImageIfNeeded(file);
        if (upload.size > 10 * 1024 * 1024) {
          setError(t("attachmentTooLargeError"));
          return;
        }
        uploads.push(upload);
      }
      const by = value("by");
      await onSave(
        {
          serviceDate: value("date"),
          description,
          odometerReading: value("odo") ? Number(value("odo")) : undefined,
          cost: value("cost") ? Number(value("cost")) : undefined,
          notes: value("notes") || undefined,
          performedBy: by === "self" || by === "shop" ? by : undefined,
        },
        uploads,
        selected,
      );
      form.reset();
      setFiles([]);
      setSelected(undefined);
      onClose?.();
    } catch {
      setError(t("genericError"));
    } finally {
      setBusy(false);
    }
  }
  const content = (
    <form
      className="work-entry"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(event.currentTarget);
      }}
    >
      <header>
        <ServiceIcon size={21} />
        <h2 id="service-heading">{rule ? rule.label : t("serviceNew")}</h2>
      </header>
      {!rule && rules.length > 0 && (
        <label className="wide">
          {t("serviceLink")}
          <select
            disabled={busy}
            value={selected?.id ?? ""}
            onChange={(event) => setSelected(rules.find((r) => r.id === event.target.value))}
          >
            <option value="">{t("serviceStandalone")}</option>
            {rules.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
      )}
      {selected ? <p className="wide">{t("serviceAdvance")}</p> : (
        <label className="wide">
          {t("serviceDescriptionLabel")}
          <input
            disabled={busy}
            name="work"
            type="text"
            required
            placeholder={t("serviceExample")}
          />
        </label>
      )}
      <label>
        {t("serviceDateLabel")}
        <input
          name="date"
          type="date"
          required
          min={selected?.intervalDays ? selected.lastDoneDate ?? undefined : undefined}
          max={today()}
          defaultValue={today()}
          readOnly={busy}
        />
      </label>
      <label>
        {t("odometerLabel")} · {unit}
        {selected?.intervalDistance != null ? " *" : ""}
        <input
          name="odo"
          type="number"
          inputMode="numeric"
          step="1"
          min={selected?.intervalDistance != null ? selected.lastDoneOdometer ?? 0 : 0}
          required={selected?.intervalDistance != null}
          readOnly={busy}
        />
      </label>
      <label>
        {t("costLabel")} · {currency}
        <input name="cost" type="number" inputMode="decimal" min="0" step="0.01" readOnly={busy} />
      </label>
      <label>
        {t("performedByLabel")}
        <select name="by" disabled={busy}>
          <option value="">—</option>
          <option value="self">{t("performedBySelf")}</option>
          <option value="shop">{t("performedByShop")}</option>
        </select>
      </label>
      <label className="wide">
        {t("notesLabel")}
        <textarea name="notes" rows={2} readOnly={busy} />
      </label>
      <label className="work-files wide">
        <ReceiptIcon size={18} />
        {t("attachmentUploadLabel")}
        <input
          type="file"
          multiple
          disabled={busy}
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => {
            setFiles([...files, ...Array.from(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </label>
      {files.map((file, i) => (
        <button
          type="button"
          className="work-file"
          aria-label={t("serviceRemoveFile") + " " + file.name}
          key={i}
          disabled={busy}
          onClick={() => setFiles(files.filter((_, index) => index !== i))}
        >
          <span>{file.name}</span> ×
        </button>
      ))}
      {(error || stale) && (
        <p className="wide" role="alert">{stale ? t("serviceChanged") : error}</p>
      )}
      {onClose && <button type="button" disabled={busy} onClick={onClose}>{t("cancelEdit")}
      </button>}
      <button type="submit" className={onClose ? "" : "wide"} disabled={busy || !!stale}>
        {busy ? "…" : selected ? t("serviceComplete") : t("addServiceRecord")}
      </button>
    </form>
  );
  return rule
    ? (
      <dialog
        ref={dialog}
        aria-labelledby="service-heading"
        className="work-dialog"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) onClose?.();
        }}
      >
        {content}
      </dialog>
    )
    : content;
}
