import { useEffect, useState } from "react";
import { t } from "../i18n/strings";
import { CameraIcon } from "../design/icons";

type Reading = { odometer: number | null; volume: number | null; cost: number | null };
export function TelegramScan(
  { vehicleId, unit, currency, apply }: {
    vehicleId: string;
    unit: "km" | "mi";
    currency: string;
    apply: (reading: Reading) => void;
  },
) {
  const endpoint = "/api/v1/fuel-scans/vehicle/" + encodeURIComponent(vehicleId);
  const [enabled, setEnabled] = useState(false);
  const [draft, setDraft] = useState<Reading | null>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const res = await fetch(endpoint, { cache: "no-store" });
        if (!res.ok) throw Error();
        const status = await res.json() as { enabled: boolean; draft: Reading | null };
        if (disposed) return;
        setEnabled(status.enabled);
        setDraft(status.draft);
        setError(false);
        if (!status.draft) {
          setUrl("");
          return;
        }
      } catch {
        if (disposed) return;
        setError(true);
      }
      if (!document.hidden && !disposed) timer = globalThis.setTimeout(check, 5000);
    }
    function resume() {
      if (!document.hidden) refresh((v) => v + 1);
    }
    document.addEventListener("visibilitychange", resume);
    check();
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [endpoint, version]);

  async function change(method: "POST" | "DELETE") {
    setBusy(true);
    try {
      const res = await fetch(endpoint, { method, headers: { "X-Odograph": "scan" } });
      if (!res.ok) throw Error();
      setUrl(method === "POST" ? (await res.json() as { url: string }).url : "");
      setDraft(null);
      refresh((v) => v + 1);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  if (!enabled) return null;
  const values = draft
    ? [
      draft.odometer && draft.odometer + " " + unit,
      draft.volume && draft.volume + " " + (unit === "km" ? "L" : "gal"),
      draft.cost && currency + draft.cost,
    ].filter(Boolean).join("  ·  ")
    : "";
  return (
    <div className="scan">
      <CameraIcon size={21} />
      <div aria-live="polite">
        <strong>{t("scanTitle")}</strong>
        <div>{error ? t("scanError") : draft ? t("scanWaiting") : t("scanHint")}</div>
        {values && <strong>{values}</strong>}
      </div>
      {!draft && (
        <button type="button" disabled={busy} onClick={() => change("POST")}>
          {t("scanStart")}
        </button>
      )}
      {url && <a href={url} target="_blank" rel="noreferrer">{t("scanOpen")} ↗</a>}
      {draft && values && (
        <button type="button" onClick={() => apply(draft)}>{t("scanApply")}</button>
      )}
      {draft && (
        <button type="button" disabled={busy} onClick={() => change("DELETE")}>
          {t("scanEnd")}
        </button>
      )}
    </div>
  );
}
