import { readStoredCurrency } from "../currency";
import { useEffect, useState } from "react";
import { t } from "../i18n/strings";
import { CameraIcon } from "../design/icons";

type Pairing = {
  vehicleId: string;
  linked: number;
  serviceEnabled?: number;
  statsEnabled?: number;
  historyEnabled?: number;
  documentsEnabled?: number;
  allowed?: number;
  activeChoice?: string;
  choice?: string;
  reminders?: "off" | "pending" | "active";
};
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
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [pin, setPin] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [pairUrl, setPairUrl] = useState("");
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
        const status = await res.json() as {
          enabled: boolean;
          pairing?: Pairing | null;
          draft: Reading | null;
        };
        if (disposed) return;
        setEnabled(status.enabled);
        setPairing(status.pairing ?? null);
        if (!status.pairing || status.pairing.linked) setPairUrl("");
        setDraft(status.draft);
        setError(false);
        if (
          (!status.draft && !status.pairing) ||
          (status.pairing?.linked && status.pairing.reminders !== "pending")
        ) {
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
  async function pair(
    action:
      | "pair"
      | "confirm"
      | "unlink"
      | "service"
      | "vehicle"
      | "reminders"
      | "stats"
      | "history"
      | "documents",
  ) {
    setBusy(true);
    setInvalid(false);
    try {
      const res = await fetch(endpoint + "/pair", {
        method: "POST",
        headers: { "X-Odograph": "scan", "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "pair"
            ? {
              action,
              currency: readStoredCurrency(),
              zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            }
            : action === "confirm"
            ? { action, pin }
            : action === "history"
            ? { action, choice: pairing?.choice, enabled: !pairing?.historyEnabled }
            : action === "documents"
            ? { action, choice: pairing?.choice, enabled: !pairing?.documentsEnabled }
            : action === "stats"
            ? { action, choice: pairing?.choice, enabled: !pairing?.statsEnabled }
            : action === "reminders"
            ? { action, choice: pairing?.choice, enabled: pairing?.reminders === "off" }
            : action === "vehicle"
            ? { action, enabled: !pairing?.allowed, activeChoice: pairing?.activeChoice }
            : action === "service"
            ? { action, enabled: !pairing?.serviceEnabled }
            : { action },
        ),
      });
      if (res.status === 409) {
        refresh((v) => v + 1);
        return;
      }
      if (action === "confirm" && res.status === 400) {
        setInvalid(true);
        return;
      }
      if (!res.ok) throw Error();
      setPin("");
      setPairUrl(action === "pair" ? (await res.json() as { url: string }).url : "");
      if (action === "pair" || action === "confirm" || action === "unlink") {
        setPairing(action === "unlink" ? null : { vehicleId, linked: +(action === "confirm") });
      }
      refresh((v) => v + 1);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  if (!enabled && !pairing) return null;
  if (pairing) {
    const other = pairing.vehicleId !== vehicleId;
    const canManage = !!pairing.linked && (!other || !!pairing.allowed);
    return (
      <div className="scan">
        <CameraIcon size={21} />
        <div aria-live="polite">
          <strong>{t("scanTitle")}{pairing.choice && " · #" + pairing.choice.slice(0, 4)}</strong>
          <div>
            {error
              ? t("scanError")
              : other && pairing.linked
              ? t(pairing.allowed ? "pairAvailable" : "pairOffer")
              : other
              ? t("pairOther")
              : pairing.linked
              ? t(pairing.serviceEnabled ? "pairServiceActive" : "pairActive")
              : t("pairPending")}
          </div>
          {canManage && pairing.reminders === "pending" && <div>{t("pairRemindersPending")}</div>}
          {canManage && pairing.reminders === "active" && <div>{t("pairRemindersActive")}</div>}
          {canManage && !!pairing.statsEnabled && <div>{t("pairStatsActive")}</div>}
          {canManage && !!pairing.historyEnabled && <div>{t("pairHistoryActive")}</div>}
          {canManage && !!pairing.documentsEnabled && <div>{t("pairDocumentsActive")}</div>}
          {invalid && <div role="alert">{t("pairInvalid")}</div>}
        </div>
        {other && !!pairing.linked && (
          <button
            type="button"
            disabled={busy}
            onClick={() => pair("vehicle")}
          >
            {t(pairing.allowed ? "pairRemove" : "pairAdd")}
          </button>
        )}
        {canManage && (
          <button
            type="button"
            disabled={busy}
            onClick={() => pair("service")}
          >
            {t(pairing.serviceEnabled ? "pairServiceOff" : "pairServiceOn")}
          </button>
        )}
        {canManage && pairing.choice && pairing.statsEnabled !== undefined && (
          <button
            type="button"
            disabled={busy}
            onClick={() => pair("stats")}
          >
            {t(pairing.statsEnabled ? "pairStatsOff" : "pairStatsOn")}
          </button>
        )}
        {canManage && pairing.choice && pairing.historyEnabled !== undefined && (
          <button
            type="button"
            disabled={busy}
            onClick={() => pair("history")}
          >
            {t(pairing.historyEnabled ? "pairHistoryOff" : "pairHistoryOn")}
          </button>
        )}
        {canManage && pairing.choice && pairing.documentsEnabled !== undefined && (
          <button
            type="button"
            disabled={busy}
            onClick={() => pair("documents")}
          >
            {t(pairing.documentsEnabled ? "pairDocumentsOff" : "pairDocumentsOn")}
          </button>
        )}
        {canManage && pairing.choice && pairing.reminders && (
          <button
            type="button"
            disabled={busy}
            onClick={() => pair("reminders")}
          >
            {t(
              pairing.reminders === "off"
                ? "pairRemindersOn"
                : pairing.reminders === "pending"
                ? "pairRemindersCancel"
                : "pairRemindersOff",
            )}
          </button>
        )}
        {!other && !pairing.linked && (
          <>
            {pairUrl
              ? <a href={pairUrl} target="_blank" rel="noreferrer">{t("scanOpen")} ↗</a>
              : (
                <button type="button" disabled={busy} onClick={() => pair("pair")}>
                  {t("pairStart")}
                </button>
              )}
            <input
              className="pair-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label={t("pairCode")}
              placeholder={t("pairCode")}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            />
            <button
              type="button"
              disabled={busy || pin.length !== 6}
              onClick={() => pair("confirm")}
            >
              {t("pairConfirm")}
            </button>
          </>
        )}
        {!other && (
          <button type="button" disabled={busy} onClick={() => pair("unlink")}>
            {t(pairing.linked ? "pairUnlink" : "pairCancel")}
          </button>
        )}
      </div>
    );
  }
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
        <button type="button" disabled={busy} onClick={() => pair("pair")}>{t("pairStart")}</button>
      )}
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
