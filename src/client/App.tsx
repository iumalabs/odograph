import type { SaveService } from "./components/ServiceForm";
import { lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { addPasskey, loginWithPasskey, registerWithPasskey } from "./auth/passkey";
import type { PasskeyIdentity } from "./auth/passkey";
import { MagicLinkRequestError, requestMagicLink, requestMagicLinkLink } from "./auth/magic-link";
import {
  CLOUDFLARE_LINK_URL,
  CLOUDFLARE_SIGN_IN_URL,
  getOidcProviders,
  GOOGLE_LINK_URL,
  GOOGLE_SIGN_IN_URL,
} from "./auth/oidc";
import type { OidcProviders } from "./auth/oidc";
import { getCurrentIdentity } from "./auth/session";
import { deleteAccount, getAccountProfile, REQUIRED_CONFIRMATION_PHRASE, signOut } from "./account";
import type { AccountProfile } from "./account";
import { createVehicle, listVehicles, uploadVehicleCoverPhoto } from "./vehicles";
import { AttachmentUploadError as VehicleAttachmentUploadError } from "./vehicles";
import type { Vehicle } from "./vehicles";
import {
  clearSelectedVehicleId,
  readStoredSelectedVehicleId,
  storeSelectedVehicleId,
} from "./selected-vehicle";
import { lookupVin } from "./vin-lookup";
import {
  AttachmentUploadError,
  createServiceRecord,
  deleteServiceRecord,
  dismissDuplicate as dismissServiceDuplicate,
  listServiceRecords,
  updateServiceRecord,
  uploadAttachment,
} from "./service-records";
import type { Attachment, ServiceRecord } from "./service-records";
import {
  AttachmentUploadError as FuelAttachmentUploadError,
  createFuelRecord,
  deleteFuelRecord,
  dismissDuplicate as dismissFuelDuplicate,
  listFuelRecords,
  updateFuelRecord,
  uploadAttachment as uploadFuelAttachment,
} from "./fuel-records";
import type { FuelRecord } from "./fuel-records";
import {
  createReminderRule,
  deleteReminderRule,
  listReminderRules,
  markDone as markReminderDone,
} from "./reminder-rules";
import type { ReminderRule } from "./reminder-rules";
import {
  AttachmentUploadError as DocumentAttachmentUploadError,
  createDocument,
  deleteDocument,
  listDocuments,
  updateDocument,
  uploadDocumentAttachment,
} from "./documents";
import type { DocumentCategory, VehicleDocument } from "./documents";
import {
  createPlanCard,
  deletePlanCard,
  listPlanCards,
  updatePlanCard as updatePlanCardApi,
} from "./plan-cards";
import type { PlanCard, PlanCardStage } from "./plan-cards";
import { t, useLanguage } from "./i18n/strings";
import { currencySymbol, useCurrency } from "./currency";
import { useDistanceUnit } from "./distance";
import type { AppView } from "./components/AppShell";
import { AppShell } from "./components/AppShell";
import { navigate, pathForView, useRoute } from "./router";
import { LandingPage } from "./components/LandingPage";
import { Garage } from "./components/Garage";
import { SearchBar } from "./components/SearchBar";
import { LazyViewBoundary } from "./components/LazyViewBoundary";
import { en as docsEn, ru as docsRu } from "./docs-content";
import { SyncStatusIndicator } from "./components/SyncStatusIndicator";
import {
  mergeFuelRecords,
  mergePlanCards,
  mergeReminderRules,
  mergeServiceRecords,
  mergeVehicles,
} from "./offline/merge";
import {
  eraseQueue,
  getSnapshot as getQueueSnapshot,
  onSyncEvent,
  setQueueOwner,
  subscribe as subscribeQueue,
} from "./offline/queue";
import type { PendingActionType } from "./offline/types";

// Lazily loaded: none of these render on the initial screen (specs/051) — Garage/SearchBar
// (post-login) and LandingPage (pre-login, specs/056) are the only "first paint" content and stay
// statically imported above. Adapts each named export to React.lazy's { default } contract (research.md)
// rather than adding an `export default` to 9 files just for this.
const SettingsView = lazy(() =>
  import("./components/SettingsView").then((m) => ({ default: m.SettingsView }))
);
const ServiceRecordPanel = lazy(() =>
  import("./components/ServiceRecordPanel").then((m) => ({ default: m.ServiceRecordPanel }))
);
const PhotoGalleryPanel = lazy(() =>
  import("./components/PhotoGalleryPanel").then((m) => ({ default: m.PhotoGalleryPanel }))
);
const FuelRecordPanel = lazy(() =>
  import("./components/FuelRecordPanel").then((m) => ({ default: m.FuelRecordPanel }))
);
const ReminderRulePanel = lazy(() =>
  import("./components/ReminderRulePanel").then((m) => ({ default: m.ReminderRulePanel }))
);
const DocumentPanel = lazy(() =>
  import("./components/DocumentPanel").then((m) => ({ default: m.DocumentPanel }))
);
const PlanBoard = lazy(() =>
  import("./components/PlanBoard").then((m) => ({ default: m.PlanBoard }))
);
// ExpenseBreakdownPanel deliberately isn't its own lazy() entry (issue #207) — it's statically
// imported inside DashboardView.tsx itself now, so both resolve as one chunk instead of racing
// as two independently-timed dynamic imports under the same Suspense boundary.
const DashboardView = lazy(() =>
  import("./components/DashboardView").then((m) => ({ default: m.DashboardView }))
);
const SyncReviewScreen = lazy(() =>
  import("./components/SyncReviewScreen").then((m) => ({ default: m.SyncReviewScreen }))
);
const HelpView = lazy(() => import("./components/HelpView").then((m) => ({ default: m.HelpView })));
const AccountView = lazy(() =>
  import("./components/AccountView").then((m) => ({ default: m.AccountView }))
);

type MagicLinkOutcome = "ok" | "error" | "linked" | null;
type OidcOutcome = "ok" | "error" | "linked" | null;
type OidcProvider = "google" | "cloudflare" | null;

function localToday() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function App() {
  const [currency, setCurrency] = useCurrency();
  const symbol = currencySymbol(currency);
  const [distanceUnit, setDistanceUnit] = useDistanceUnit();
  const route = useRoute();
  const view: AppView = route.kind === "app" ? route.view : "garage";
  const [email, setEmail] = useState("");
  const [linkEmail, setLinkEmail] = useState("");
  const [identity, setIdentity] = useState<PasskeyIdentity | null>(null);
  // Distinct from `identity === null`: that's also true for the entire initial session-check
  // window, which the redirect guard below must not act on yet — otherwise a bookmarked
  // `/app/dashboard` link for an actually-authenticated visitor would flash-redirect to `/` and
  // back (specs/059 research.md Decision 2, FR-004).
  const [authChecked, setAuthChecked] = useState(false);
  const [accountProfile, setAccountProfile] = useState<AccountProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Guards the three SignInCard actions (passkey sign-up/sign-in, magic link) against a
  // double-click firing two concurrent ceremonies — a slow WebAuthn prompt (Touch ID/Windows
  // Hello) left the buttons clickable the whole time, and a second navigator.credentials.create()
  // call implicitly aborts the first while consuming a *different* server-issued challenge,
  // which can surface as a same-request "challenge not found or already consumed" failure
  // (investigated live for issue #46).
  const [authPending, setAuthPending] = useState(false);
  const [magicLinkSent, setMagicLinkSent] = useState(false);
  const [linkEmailSent, setLinkEmailSent] = useState(false);
  const [magicLinkOutcome, setMagicLinkOutcome] = useState<MagicLinkOutcome>(null);
  const [oidcOutcome, setOidcOutcome] = useState<OidcOutcome>(null);
  const [oidcProvider, setOidcProvider] = useState<OidcProvider>(null);
  // Hidden until the server confirms them, and if it cannot be asked: neither works without it.
  const [oidcProviders, setOidcProviders] = useState<OidcProviders>({
    google: false,
    cloudflare: false,
  });
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  // Distinct from `vehicles.length === 0`: that's also true before the list has even been
  // fetched for the current identity, which the stale-selectedVehicleId cleanup below must not
  // act on yet (issue #276) -- clearing a legitimate returning user's selection before their own
  // vehicle list has loaded would be its own bug.
  const [vehiclesLoaded, setVehiclesLoaded] = useState(false);
  const [vehicleName, setVehicleName] = useState("");
  const [vehicleOdometerUnit, setVehicleOdometerUnit] = useState<"km" | "mi">("km");
  const [vehicleVin, setVehicleVin] = useState("");
  const [vehicleMake, setVehicleMake] = useState("");
  const [vehicleModel, setVehicleModel] = useState("");
  const [vehicleYear, setVehicleYear] = useState("");
  const [vinLookupPending, setVinLookupPending] = useState(false);
  const [vinLookupNotFound, setVinLookupNotFound] = useState(false);
  // Bumped whenever the add-vehicle form is reset (a successful create) so a lookup already in
  // flight at that moment can detect it's stale and not apply its result to the next vehicle's
  // now-blank form (code-review finding — createVehicle resolves near-instantly since it only
  // writes to the local offline queue, so it can easily finish before a slower NHTSA round trip).
  const vinLookupFormGeneration = useRef(0);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(() =>
    readStoredSelectedVehicleId()
  );
  const [serviceRecords, setServiceRecords] = useState<ServiceRecord[]>([]);
  const [attachmentsByRecordId, setAttachmentsByRecordId] = useState<Record<string, Attachment[]>>(
    {},
  );
  const [fuelRecords, setFuelRecords] = useState<FuelRecord[]>([]);
  const [fuelDate, setFuelDate] = useState(localToday);
  const [fuelOdometerReading, setFuelOdometerReading] = useState("");
  const [fuelVolume, setFuelVolume] = useState("");
  const [fuelCost, setFuelCost] = useState("");
  const [fuelAttachmentsByRecordId, setFuelAttachmentsByRecordId] = useState<
    Record<string, Attachment[]>
  >({});
  const [reminderRules, setReminderRules] = useState<ReminderRule[]>([]);
  const [reminderLabel, setReminderLabel] = useState("");
  const [reminderIntervalDays, setReminderIntervalDays] = useState("");
  const [reminderIntervalDistance, setReminderIntervalDistance] = useState("");
  const [reminderLastDoneDate, setReminderLastDoneDate] = useState("");
  const [reminderLastDoneOdometer, setReminderLastDoneOdometer] = useState("");
  // Not routed through the offline write queue (spec 020) — documents (specs/023) explicitly
  // scope offline sync out, so this state is plain fetched-then-locally-patched data, not a
  // merge.ts overlay like serviceRecords/fuelRecords/reminderRules above.
  const [documents, setDocuments] = useState<VehicleDocument[]>([]);
  const [documentTitle, setDocumentTitle] = useState("");
  const [documentCategory, setDocumentCategory] = useState<DocumentCategory>("registration");
  const [documentAttachmentsByDocumentId, setDocumentAttachmentsByDocumentId] = useState<
    Record<string, Attachment[]>
  >({});
  // Routed through the offline write queue (spec 020), unlike documents above — the issue's own
  // text explicitly requires it for plan cards.
  const [planCards, setPlanCards] = useState<PlanCard[]>([]);
  const [planCardTitle, setPlanCardTitle] = useState("");
  const [planCardTargetDate, setPlanCardTargetDate] = useState("");
  const [planCardEstimatedCost, setPlanCardEstimatedCost] = useState("");
  const [planCardUrgent, setPlanCardUrgent] = useState(false);

  // Subscribing here (spec 060) forces this un-memoized tree to re-render on language change —
  // every t() call below re-evaluates automatically, so no other component needs its own
  // subscription (research.md Decision 1). The value itself is read below only to pick the right
  // docs-content locale (issue #267) — every t() call site still just needs the subscription.
  const [language] = useLanguage();
  const docSections = language === "ru" ? docsRu : docsEn;

  // Offline write queue (spec 020): re-renders whenever a pending/rejected action changes, so the
  // lists below always reflect the queue's current state without a manual refetch.
  const queueSnapshot = useSyncExternalStore(subscribeQueue, getQueueSnapshot);
  const rejectedActionCount = queueSnapshot.actions.filter((a) => a.status === "rejected").length;
  const mergedVehicles = useMemo(() => mergeVehicles(vehicles, queueSnapshot.actions), [
    vehicles,
    queueSnapshot.actions,
  ]);
  const vehicleScopedActions = queueSnapshot.actions.filter((a) =>
    a.vehicleId === selectedVehicleId
  );
  const mergedServiceRecords = mergeServiceRecords(serviceRecords, vehicleScopedActions);
  const mergedFuelRecords = mergeFuelRecords(fuelRecords, vehicleScopedActions);
  const mergedReminderRules = mergeReminderRules(reminderRules, vehicleScopedActions);
  const mergedPlanCards = mergePlanCards(planCards, vehicleScopedActions);

  // GET /api/v1/auth/magic-link/verify redirects here with ?magicLink=ok/
  // error/linked, and GET /api/v1/auth/oidc/{google,cloudflare}/callback with
  // ?oidc=ok/error/linked&provider=google|cloudflare (contracts/api.md) — the
  // session cookie, if any, is already set by the time this page loads.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const magicLinkOutcomeParam = params.get("magicLink");
    if (
      magicLinkOutcomeParam === "ok" || magicLinkOutcomeParam === "error" ||
      magicLinkOutcomeParam === "linked"
    ) {
      setMagicLinkOutcome(magicLinkOutcomeParam);
    }
    const oidcOutcomeParam = params.get("oidc");
    if (
      oidcOutcomeParam === "ok" || oidcOutcomeParam === "error" || oidcOutcomeParam === "linked"
    ) {
      setOidcOutcome(oidcOutcomeParam);
    }
    const oidcProviderParam = params.get("provider");
    if (oidcProviderParam === "google" || oidcProviderParam === "cloudflare") {
      setOidcProvider(oidcProviderParam);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getOidcProviders().then((found) => {
      if (active) setOidcProviders(found);
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Discovers an existing session on page load — passkey's identity comes
  // straight from its own ceremony response, but magic-link/Google sign-ins
  // redirect here server-side and never touch client state otherwise.
  useEffect(() => {
    let active = true;
    getCurrentIdentity().catch(() => null).then((found) => {
      if (!active) return;
      if (found) setIdentity(found);
      setAuthChecked(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Keeps `/` and `/app` in sync with the real session state (specs/059 FR-002/FR-003) — waits
  // for authChecked so a valid deep link never flash-redirects before settling (FR-004), and
  // preserves the query string across the redirect so `?magicLink=`/`?oidc=` outcome banners keep
  // working regardless of which of the two paths they land on (FR-007).
  useEffect(() => {
    if (!authChecked) return;
    if (route.kind === "app" && !identity) {
      navigate("/" + location.search, { replace: true });
    } else if (route.kind === "landing" && identity) {
      navigate("/app" + location.search, { replace: true });
    }
  }, [authChecked, route.kind, identity]);

  useEffect(() => {
    if (!identity) {
      setVehiclesLoaded(false);
      return;
    }
    listVehicles().then((found) => {
      setVehicles(found);
      setVehiclesLoaded(true);
    }).catch(() => setError(t("genericError")));
  }, [identity]);

  // Header account dropdown + Account page (specs/058).
  useEffect(() => {
    if (!identity) {
      setAccountProfile(null);
      return;
    }
    refetchAccountProfile();
  }, [identity]);

  function refetchAccountProfile() {
    getAccountProfile().then(setAccountProfile).catch(() => {});
  }

  function selectVehicle(id: string) {
    if (id !== selectedVehicleId) {
      setFuelDate(localToday());
      setFuelCost("");
      setFuelVolume("");
      setFuelOdometerReading("");
    }
    storeSelectedVehicleId(id);
    setSelectedVehicleId(id);
  }

  // Nav-rail clicks push a real history entry instead of only updating in-memory state (specs/059
  // FR-005) — every existing `onSelectView={setView}` call site is unchanged.
  function setView(next: AppView) {
    navigate(pathForView(next));
  }

  // Never leave the picker unselected once at least one vehicle exists: with exactly one
  // vehicle it's always selected outright (there's nothing else it could mean), otherwise fall
  // back to the last one the owner picked (persisted across reloads) or, failing that, the
  // first. Depends on `vehicles` (not `mergedVehicles`) so it fires only when the fetched/synced
  // list itself changes, not on every render.
  useEffect(() => {
    if (vehicles.length === 0) {
      // A genuinely empty account (not just "not fetched yet" -- vehiclesLoaded distinguishes
      // the two) never has a legitimate selection to fall back to. Clearing a leftover foreign
      // id from a previously signed-in account (issue #276) here, rather than only relying on
      // validSelectedVehicleId to stop it being *used*, also stops it lingering in storage to
      // confuse a future selectVehicle() call or a future account that happens to own a vehicle
      // with that same id in a different tenant (ids are UUIDs, so collision is theoretical, but
      // there's no reason to leave known-stale data sitting in localStorage regardless).
      if (vehiclesLoaded && selectedVehicleId !== null) {
        setSelectedVehicleId(null);
        clearSelectedVehicleId();
      }
      return;
    }
    if (vehicles.length === 1) {
      const only = vehicles[0]!;
      if (selectedVehicleId !== only.id) selectVehicle(only.id);
      return;
    }
    if (selectedVehicleId && vehicles.some((v) => v.id === selectedVehicleId)) return;
    const stored = readStoredSelectedVehicleId();
    const fallback = stored && vehicles.some((v) => v.id === stored) ? stored : vehicles[0]!.id;
    selectVehicle(fallback);
  }, [vehicles, selectedVehicleId, vehiclesLoaded]);

  // The offline queue only ever holds the signed-in user's actions (issue #348). Signing back in
  // also resumes a queue paused on a 401 (research.md).
  useEffect(() => {
    setQueueOwner(identity?.userId ?? null).catch(() => setError(t("genericError")));
  }, [identity]);

  // Every vehicle-scoped fetch below is also gated on `identity`, not just `selectedVehicleId` —
  // the latter is read from localStorage unconditionally at mount (research above: issue #272),
  // so on a signed-out `/app/*` load with a vehicle selected from a previous session, these would
  // otherwise fire against the API with no session, 401, and surface the catch-all error banner
  // for a state (being signed out) that isn't actually an error. `identity` in the dependency
  // array re-fires the fetch once sign-in actually completes.
  //
  // Beyond that, `selectedVehicleId` isn't scoped per-account either (issue #276) — signing in as
  // a *different* account on the same browser leaves the previous account's vehicle id sitting in
  // state/localStorage, which is truthy and therefore still "valid enough" to pass the guard
  // above even though it belongs to someone else's data entirely. `validSelectedVehicleId` closes
  // that gap: it's only ever a real id once `vehicles` (this identity's own list) has loaded *and*
  // actually contains it, so these five effects wait for that confirmation instead of firing
  // against a foreign/stale id and getting a cascade of 404s. Every other use of
  // `selectedVehicleId` elsewhere in this file (selection UI, form submission, the offline-queue
  // merge) is deliberately left as-is — this file-load race is specific to fetches that fire
  // automatically on identity/vehicle change, not to something the user has to click into first.
  const validSelectedVehicleId =
    selectedVehicleId && vehicles.some((v) => v.id === selectedVehicleId)
      ? selectedVehicleId
      : null;

  useEffect(() => {
    if (!validSelectedVehicleId || !identity) {
      setServiceRecords([]);
      setFuelRecords([]);
      return;
    }
    // Telegram can add records while the app is in the background.
    let revision = 0;
    const reload = () => {
      const current = ++revision;
      const reportError = () => {
        if (current === revision && !document.hidden && navigator.onLine) {
          setError(t("genericError"));
        }
      };
      listServiceRecords(validSelectedVehicleId).then((records) => {
        if (current === revision) setServiceRecords(records);
      }).catch(reportError);
      listFuelRecords(validSelectedVehicleId, distanceUnit).then((records) => {
        if (current === revision) setFuelRecords(records);
      }).catch(reportError);
    };
    const resume = () => {
      if (!document.hidden && navigator.onLine) reload();
    };
    reload();
    document.addEventListener("visibilitychange", resume);
    return () => {
      revision++;
      document.removeEventListener("visibilitychange", resume);
    };
  }, [validSelectedVehicleId, distanceUnit, identity]);

  // The server computes reminder statuses from the newest odometer reading, so the list is loaded
  // again whenever a record can have changed that reading (issue #351). Only the newest request
  // counts: an older answer may be missing a reminder that has synced since.
  const reminderRevision = useRef(0);
  function reloadReminderRules(vehicleId: string) {
    const current = ++reminderRevision.current;
    listReminderRules(vehicleId).then((rules) => {
      if (current === reminderRevision.current) setReminderRules(rules);
    }).catch(() => {
      if (current === reminderRevision.current && !document.hidden && navigator.onLine) {
        setError(t("genericError"));
      }
    });
  }

  useEffect(() => {
    if (!validSelectedVehicleId || !identity) {
      setReminderRules([]);
      return;
    }
    // Telegram can add records while the app is in the background.
    const resume = () => {
      if (!document.hidden && navigator.onLine) reloadReminderRules(validSelectedVehicleId);
    };
    reloadReminderRules(validSelectedVehicleId);
    document.addEventListener("visibilitychange", resume);
    return () => {
      reminderRevision.current++;
      document.removeEventListener("visibilitychange", resume);
    };
  }, [validSelectedVehicleId, identity]);

  useEffect(() => {
    if (!validSelectedVehicleId || !identity) {
      setDocuments([]);
      return;
    }
    listDocuments(validSelectedVehicleId).then(setDocuments).catch(() =>
      setError(t("genericError"))
    );
  }, [validSelectedVehicleId, identity]);

  useEffect(() => {
    if (!validSelectedVehicleId || !identity) {
      setPlanCards([]);
      return;
    }
    listPlanCards(validSelectedVehicleId).then(setPlanCards).catch(() =>
      setError(t("genericError"))
    );
  }, [validSelectedVehicleId, identity]);

  // Once a queued action actually syncs, patch it into the cached server-confirmed list (the
  // same "apply the server's response" pattern every handler used before this feature) and let it
  // fall out of the queue snapshot — merge.ts stops overlaying it automatically. Re-subscribes on
  // every vehicle switch so it always applies to the vehicle currently being viewed, never a
  // stale one captured at mount time.
  useEffect(() => {
    function upsert<T extends { id: string }>(
      setState: (updater: (current: T[]) => T[]) => void,
      actionType: PendingActionType,
      resourceId: string,
      responseBody: unknown,
    ) {
      if (actionType === "delete") {
        setState((current) => current.filter((record) => record.id !== resourceId));
        return;
      }
      const record = responseBody as T;
      setState((current) =>
        current.some((existing) => existing.id === record.id)
          ? current.map((existing) =>
            existing.id === record.id ? { ...existing, ...record } : existing
          )
          : [...current, record]
      );
    }

    let active = true;
    function refreshServiceHistory(vehicleId: string) {
      listServiceRecords(vehicleId).then((records) => {
        if (active) setServiceRecords(records);
      }).catch(() => {
        if (active) setError(t("genericError"));
      });
    }
    const unsubscribe = onSyncEvent((event) => {
      if (event.type === "needsReauth") {
        // This app has no separate sign-out/session-expired screen — reusing LandingPage (already
        // shown whenever `identity` is null, specs/056) is the smallest correct way to get the
        // user back to a working sign-in flow (FR-011), rather than building a second one.
        setIdentity(null);
        return;
      }
      if (event.type !== "synced") return;
      const { action, responseBody } = event;

      if (action.entity === "serviceAttachment") {
        setAttachmentsByRecordId((current) => ({
          ...current,
          [action.resourceId]: [...(current[action.resourceId] ?? []), responseBody as Attachment],
        }));
      } else if (action.entity === "vehicle") {
        upsert<Vehicle>(setVehicles, action.actionType, action.resourceId, responseBody);
      } else if (action.entity === "serviceRecord" && action.vehicleId === selectedVehicleId) {
        upsert<ServiceRecord>(
          setServiceRecords,
          action.actionType,
          action.resourceId,
          responseBody,
        );
      } else if (action.entity === "fuelRecord" && action.vehicleId === selectedVehicleId) {
        upsert<FuelRecord>(setFuelRecords, action.actionType, action.resourceId, responseBody);
      } else if (action.entity === "reminderRule" && action.vehicleId === selectedVehicleId) {
        const { serviceRecord, ...rule } =
          responseBody as ReminderRule & { serviceRecord?: ServiceRecord } ?? {};
        upsert<ReminderRule>(setReminderRules, action.actionType, action.resourceId, rule);
        if (action.actionType === "markDone" && selectedVehicleId) {
          if (serviceRecord) {
            upsert<ServiceRecord>(setServiceRecords, "create", serviceRecord.id, serviceRecord);
          } else refreshServiceHistory(selectedVehicleId); // Older queued requests return just the rule.
        }
      } else if (action.entity === "planCard" && action.vehicleId === selectedVehicleId) {
        upsert<PlanCard>(setPlanCards, action.actionType, action.resourceId, responseBody);
        if (
          action.actionType === "update" && selectedVehicleId &&
          (action.body as { stage?: unknown } | undefined)?.stage === "done"
        ) refreshServiceHistory(selectedVehicleId);
      }
      if (
        selectedVehicleId && action.vehicleId === selectedVehicleId &&
        (action.entity === "serviceRecord" || action.entity === "fuelRecord" ||
          action.entity === "reminderRule")
      ) reloadReminderRules(selectedVehicleId);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [selectedVehicleId]);

  // Maps the server's specific magic-link error codes to actionable copy instead of routing every
  // failure through genericError (issue #288) — shared by both the sign-in request below and
  // AccountView's email-link request, which hit the same server error codes.
  function magicLinkRequestErrorMessage(error: unknown): string {
    if (error instanceof MagicLinkRequestError) {
      if (error.code === "invalid_email") return t("invalidEmailError");
      if (error.code === "rate_limited") return t("rateLimitedError");
      if (error.code === "send_failed") return t("magicLinkSendFailedError");
    }
    return t("genericError");
  }

  async function handleSendMagicLink() {
    if (authPending) return;
    setAuthPending(true);
    setError(null);
    try {
      await requestMagicLink(email);
      setMagicLinkSent(true);
    } catch (error) {
      setError(magicLinkRequestErrorMessage(error));
    } finally {
      setAuthPending(false);
    }
  }

  async function handleLinkEmail() {
    setError(null);
    try {
      await requestMagicLinkLink(linkEmail);
      setLinkEmailSent(true);
      refetchAccountProfile();
    } catch (error) {
      setError(magicLinkRequestErrorMessage(error));
    }
  }

  async function handle<T>(
    action: () => Promise<T>,
    onSuccess: (result: T) => void,
    successMessage?: string,
  ) {
    setError(null);
    try {
      onSuccess(await action());
      if (successMessage) {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast(successMessage);
        toastTimer.current = setTimeout(() => setToast(null), 3000);
      }
    } catch {
      setError(t("genericError"));
    }
  }

  async function handleDeleteAccount() {
    setError(null);
    try {
      await deleteAccount(REQUIRED_CONFIRMATION_PHRASE);
      setIdentity(null);
      if (identity) await eraseQueue(identity.userId);
    } catch {
      setError(t("genericError"));
    }
  }

  async function handleSignOut() {
    setError(null);
    try {
      await signOut();
      setIdentity(null);
    } catch {
      setError(t("genericError"));
    }
  }

  // Pre-submit assist step, not part of vehicle creation itself (specs/030 FR-009) — never
  // enqueued, always resolves rather than throwing (vin-lookup.ts). Only fields the lookup
  // actually returned are pre-filled; the VIN input is locked while in flight so a stale response
  // can never land against a VIN the owner has since changed (speckit-analyze finding, FR-011).
  // Also guarded against a subtler race (code-review finding): createVehicle resolves near-
  // instantly (local offline queue write, no network round trip), so the owner can submit and
  // reset the form for a *second* vehicle before this lookup's NHTSA round trip returns — the
  // generation check below discards the result rather than pre-filling the wrong vehicle's form.
  async function handleLookupVin() {
    const generation = vinLookupFormGeneration.current;
    setVinLookupPending(true);
    setVinLookupNotFound(false);
    const result = await lookupVin(vehicleVin);
    setVinLookupPending(false);
    if (generation !== vinLookupFormGeneration.current) return;
    if (!result.found) {
      setVinLookupNotFound(true);
      return;
    }
    if (result.make !== null) setVehicleMake(result.make);
    if (result.model !== null) setVehicleModel(result.model);
    if (result.year !== null) setVehicleYear(String(result.year));
  }

  async function handleAuthAction<T>(action: () => Promise<T>, onSuccess: (result: T) => void) {
    if (authPending) return;
    setAuthPending(true);
    try {
      await handle(action, onSuccess);
    } finally {
      setAuthPending(false);
    }
  }

  async function handleUploadAttachment(recordId: string, file: File) {
    setError(null);
    try {
      const attachment = await uploadAttachment(recordId, file);
      setAttachmentsByRecordId((current) => ({
        ...current,
        [recordId]: [...(current[recordId] ?? []), attachment],
      }));
    } catch (error) {
      if (error instanceof AttachmentUploadError && error.code === "file_too_large") {
        setError(t("attachmentTooLargeError"));
      } else if (
        error instanceof AttachmentUploadError && error.code === "unsupported_file_type"
      ) {
        setError(t("attachmentUnsupportedTypeError"));
      } else {
        setError(t("genericError"));
      }
    }
  }

  async function handleUploadFuelAttachment(recordId: string, file: File) {
    setError(null);
    try {
      const attachment = await uploadFuelAttachment(recordId, file);
      setFuelAttachmentsByRecordId((current) => ({
        ...current,
        [recordId]: [...(current[recordId] ?? []), attachment],
      }));
    } catch (error) {
      if (error instanceof FuelAttachmentUploadError && error.code === "file_too_large") {
        setError(t("attachmentTooLargeError"));
      } else if (
        error instanceof FuelAttachmentUploadError && error.code === "unsupported_file_type"
      ) {
        setError(t("attachmentUnsupportedTypeError"));
      } else {
        setError(t("genericError"));
      }
    }
  }

  async function handleUploadDocumentAttachment(documentId: string, file: File) {
    setError(null);
    try {
      const attachment = await uploadDocumentAttachment(documentId, file);
      setDocumentAttachmentsByDocumentId((current) => ({
        ...current,
        [documentId]: [...(current[documentId] ?? []), attachment],
      }));
    } catch (error) {
      if (error instanceof DocumentAttachmentUploadError && error.code === "file_too_large") {
        setError(t("attachmentTooLargeError"));
      } else if (
        error instanceof DocumentAttachmentUploadError && error.code === "unsupported_file_type"
      ) {
        setError(t("attachmentUnsupportedTypeError"));
      } else {
        setError(t("genericError"));
      }
    }
  }

  // Plain fetch-then-patch-local-state, not the offline-queue pattern below — like every other
  // attachment upload in this file, a binary photo upload isn't routed through the offline write
  // queue, so there's no merge.ts overlay or onSyncEvent-driven confirmation to wait for.
  async function handleUploadVehiclePhoto(vehicleId: string, file: File) {
    setError(null);
    try {
      const updated = await uploadVehicleCoverPhoto(vehicleId, file);
      setVehicles((current) => current.map((v) => v.id === vehicleId ? updated : v));
    } catch (error) {
      if (error instanceof VehicleAttachmentUploadError && error.code === "file_too_large") {
        setError(t("attachmentTooLargeError"));
      } else if (
        error instanceof VehicleAttachmentUploadError && error.code === "unsupported_file_type"
      ) {
        setError(t("attachmentUnsupportedTypeError"));
      } else {
        setError(t("genericError"));
      }
    }
  }

  // Plain fetch-then-patch-local-state, not the offline-queue pattern below — documents
  // (specs/023) explicitly scope offline sync out, so there's no merge.ts overlay or
  // onSyncEvent-driven confirmation to wait for.
  function handleUpdateDocument(
    documentId: string,
    patch: {
      title: string;
      category: DocumentCategory;
      expiryDate: string | null;
      notes: string | null;
    },
  ) {
    handle(
      () => updateDocument(documentId, patch),
      (updated) => setDocuments((current) => current.map((d) => d.id === documentId ? updated : d)),
    );
  }

  function handleDeleteDocument(documentId: string) {
    handle(
      () => deleteDocument(documentId),
      () => setDocuments((current) => current.filter((d) => d.id !== documentId)),
    );
  }

  // These all route through the offline write queue (spec 020) — nothing to apply to state
  // directly here. The pending overlay comes from merge.ts on every render; the confirmed
  // server-side result gets applied by the onSyncEvent effect above once it actually syncs.

  function handleDismissServiceDuplicate(recordId: string) {
    if (!selectedVehicleId) return;
    handle(() => dismissServiceDuplicate(recordId, selectedVehicleId), () => {});
  }

  function handleDismissFuelDuplicate(recordId: string) {
    if (!selectedVehicleId) return;
    handle(() => dismissFuelDuplicate(recordId, selectedVehicleId), () => {});
  }

  function handleUpdateServiceRecord(
    recordId: string,
    patch: {
      serviceDate: string;
      description: string;
      odometerReading: number | null;
      cost: number | null;
      notes: string | null;
      performedBy: "self" | "shop" | null;
    },
  ) {
    if (!selectedVehicleId) return;
    handle(() => updateServiceRecord(recordId, selectedVehicleId, patch), () => {});
  }

  function handleDeleteServiceRecord(recordId: string) {
    if (!selectedVehicleId) return;
    handle(() => deleteServiceRecord(recordId, selectedVehicleId), () => {});
  }

  function handleUpdateFuelRecord(
    recordId: string,
    patch: {
      fuelDate: string;
      odometerReading: number;
      volume: number;
      cost: number;
      station: string | null;
      notes: string | null;
    },
  ) {
    if (!selectedVehicleId) return;
    handle(() => updateFuelRecord(recordId, selectedVehicleId, patch), () => {});
  }

  function handleDeleteFuelRecord(recordId: string) {
    if (!selectedVehicleId) return;
    handle(() => deleteFuelRecord(recordId, selectedVehicleId), () => {});
  }

  const saveService: SaveService = async (input, files, rule) => {
    if (!selectedVehicleId) throw Error();
    setError(null);
    if (rule) await markReminderDone(rule, selectedVehicleId, input, files);
    else await createServiceRecord(selectedVehicleId, input, files);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(t("serviceQueued"));
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  };

  function handleDeleteReminderRule(ruleId: string) {
    if (!selectedVehicleId) return;
    handle(() => deleteReminderRule(ruleId, selectedVehicleId), () => {});
  }

  function handleAdvancePlanCard(cardId: string, nextStage: PlanCardStage) {
    if (!selectedVehicleId) return;
    handle(() => updatePlanCardApi(cardId, selectedVehicleId, { stage: nextStage }), () => {});
  }

  function handleDeletePlanCard(cardId: string) {
    if (!selectedVehicleId) return;
    handle(() => deletePlanCard(cardId, selectedVehicleId), () => {});
  }

  // The initial null identity also covers the pending session check. Keep guest
  // controls unmounted until we know whether to restore the requested view.
  if (!authChecked) {
    return (
      <div role="status" className="session-loading">
        {t("viewLoadingLabel")}
      </div>
    );
  }

  if (!identity) {
    return (
      <LandingPage
        email={email}
        onEmailChange={setEmail}
        onSignUpPasskey={() => handleAuthAction(() => registerWithPasskey(email), setIdentity)}
        onSignInPasskey={() => handleAuthAction(loginWithPasskey, setIdentity)}
        onSendMagicLink={handleSendMagicLink}
        pending={authPending}
        magicLinkSent={magicLinkSent}
        magicLinkOutcome={magicLinkOutcome}
        oidcOutcome={oidcOutcome}
        oidcProvider={oidcProvider}
        googleSignInUrl={oidcProviders.google ? GOOGLE_SIGN_IN_URL : null}
        cloudflareSignInUrl={oidcProviders.cloudflare ? CLOUDFLARE_SIGN_IN_URL : null}
        error={error}
        changesWaiting={queueSnapshot.waitingForSignIn}
      />
    );
  }

  if (view === "dashboard") {
    return (
      <AppShell
        title={t("dashboardHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        <LazyViewBoundary>
          <DashboardView
            vehicle={mergedVehicles.find((v) => v.id === selectedVehicleId) ?? null}
            currencySymbol={symbol}
            distanceUnit={distanceUnit}
            serviceRecords={mergedServiceRecords}
            fuelRecords={mergedFuelRecords}
            reminderRules={mergedReminderRules}
          />
        </LazyViewBoundary>
      </AppShell>
    );
  }

  if (view === "fuel") {
    return (
      <AppShell
        title={t("fuelRecordsHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        {!selectedVehicleId
          ? (
            <div
              style={{
                border: "1px dashed var(--line)",
                borderRadius: "var(--radius-lg)",
                padding: 18,
                color: "var(--dim)",
              }}
            >
              <span style={{ font: "500 12.5px var(--font-ui)" }}>
                {t("selectVehiclePrompt")}
              </span>
            </div>
          )
          : (
            <LazyViewBoundary>
              <FuelRecordPanel
                key={selectedVehicleId}
                vehicleId={selectedVehicleId}
                records={mergedFuelRecords}
                currencySymbol={symbol}
                distanceUnit={distanceUnit}
                vehicleOdometerUnit={mergedVehicles.find((v) => v.id === selectedVehicleId)
                  ?.odometerUnit ?? "km"}
                fuelDate={fuelDate}
                onFuelDateChange={setFuelDate}
                odometerReading={fuelOdometerReading}
                onOdometerReadingChange={setFuelOdometerReading}
                volume={fuelVolume}
                onVolumeChange={setFuelVolume}
                cost={fuelCost}
                onCostChange={setFuelCost}
                onAddRecord={() =>
                  handle(
                    () =>
                      createFuelRecord(selectedVehicleId, {
                        fuelDate,
                        odometerReading: Number(fuelOdometerReading),
                        volume: Number(fuelVolume),
                        cost: Number(fuelCost),
                      }),
                    () => {
                      setFuelDate(localToday());
                      void fetch(
                        "/api/v1/fuel-scans/vehicle/" + encodeURIComponent(selectedVehicleId),
                        { method: "DELETE" },
                      ).catch(() => {});
                      setFuelOdometerReading("");
                      setFuelVolume("");
                      setFuelCost("");
                    },
                    t("fuelRecordAddedToast"),
                  )}
                onUploadAttachment={handleUploadFuelAttachment}
                attachmentsByRecordId={fuelAttachmentsByRecordId}
                onDismissDuplicate={handleDismissFuelDuplicate}
                onUpdateRecord={handleUpdateFuelRecord}
                onDeleteRecord={handleDeleteFuelRecord}
              />
            </LazyViewBoundary>
          )}
      </AppShell>
    );
  }

  if (view === "service") {
    return (
      <AppShell
        title={t("serviceRecordsHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        {!selectedVehicleId
          ? (
            <div
              style={{
                border: "1px dashed var(--line)",
                borderRadius: "var(--radius-lg)",
                padding: 18,
                color: "var(--dim)",
              }}
            >
              <span style={{ font: "500 12.5px var(--font-ui)" }}>
                {t("selectVehiclePrompt")}
              </span>
            </div>
          )
          : (
            <LazyViewBoundary>
              <ServiceRecordPanel
                vehicleId={selectedVehicleId}
                records={mergedServiceRecords}
                currencySymbol={symbol}
                distanceUnit={distanceUnit}
                vehicleOdometerUnit={mergedVehicles.find((v) => v.id === selectedVehicleId)
                  ?.odometerUnit ?? "km"}
                rules={mergedReminderRules.filter((r) => !r.syncStatus)}
                onAddRecord={saveService}
                onUploadAttachment={handleUploadAttachment}
                attachmentsByRecordId={attachmentsByRecordId}
                onDismissDuplicate={handleDismissServiceDuplicate}
                onUpdateRecord={handleUpdateServiceRecord}
                onDeleteRecord={handleDeleteServiceRecord}
              />
            </LazyViewBoundary>
          )}
      </AppShell>
    );
  }

  if (view === "photos") {
    return (
      <AppShell
        title={t("photoGalleryHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        {!selectedVehicleId
          ? (
            <div
              style={{
                border: "1px dashed var(--line)",
                borderRadius: "var(--radius-lg)",
                padding: 18,
                color: "var(--dim)",
              }}
            >
              <span style={{ font: "500 12.5px var(--font-ui)" }}>
                {t("selectVehiclePrompt")}
              </span>
            </div>
          )
          : (
            <LazyViewBoundary>
              <PhotoGalleryPanel
                vehicleId={selectedVehicleId}
                vehicleOdometerUnit={mergedVehicles.find((v) => v.id === selectedVehicleId)
                  ?.odometerUnit ?? "km"}
                distanceUnit={distanceUnit}
                serviceRecords={mergedServiceRecords}
              />
            </LazyViewBoundary>
          )}
      </AppShell>
    );
  }

  if (view === "reminders") {
    return (
      <AppShell
        title={t("reminderRulesHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        {!selectedVehicleId
          ? (
            <div
              style={{
                border: "1px dashed var(--line)",
                borderRadius: "var(--radius-lg)",
                padding: 18,
                color: "var(--dim)",
              }}
            >
              <span style={{ font: "500 12.5px var(--font-ui)" }}>
                {t("selectVehiclePrompt")}
              </span>
            </div>
          )
          : (
            <LazyViewBoundary>
              <ReminderRulePanel
                rules={mergedReminderRules}
                distanceUnit={distanceUnit}
                vehicleOdometerUnit={mergedVehicles.find((v) => v.id === selectedVehicleId)
                  ?.odometerUnit ?? "km"}
                label={reminderLabel}
                onLabelChange={setReminderLabel}
                intervalDays={reminderIntervalDays}
                onIntervalDaysChange={setReminderIntervalDays}
                intervalDistance={reminderIntervalDistance}
                onIntervalDistanceChange={setReminderIntervalDistance}
                lastDoneDate={reminderLastDoneDate}
                onLastDoneDateChange={setReminderLastDoneDate}
                lastDoneOdometer={reminderLastDoneOdometer}
                onLastDoneOdometerChange={setReminderLastDoneOdometer}
                onAddRule={() =>
                  handle(
                    () =>
                      createReminderRule(selectedVehicleId, {
                        label: reminderLabel,
                        ...(reminderIntervalDays !== ""
                          ? { intervalDays: Number(reminderIntervalDays) }
                          : {}),
                        ...(reminderIntervalDistance !== ""
                          ? { intervalDistance: Number(reminderIntervalDistance) }
                          : {}),
                        ...(reminderLastDoneDate !== ""
                          ? { lastDoneDate: reminderLastDoneDate }
                          : {}),
                        ...(reminderLastDoneOdometer !== ""
                          ? { lastDoneOdometer: Number(reminderLastDoneOdometer) }
                          : {}),
                      }),
                    () => {
                      setReminderLabel("");
                      setReminderIntervalDays("");
                      setReminderIntervalDistance("");
                      setReminderLastDoneDate("");
                      setReminderLastDoneOdometer("");
                    },
                    t("reminderAddedToast"),
                  )}
                key={selectedVehicleId}
                currency={symbol}
                onMarkDone={saveService}
                onDeleteRule={handleDeleteReminderRule}
              />
            </LazyViewBoundary>
          )}
      </AppShell>
    );
  }

  if (view === "planner") {
    return (
      <AppShell
        title={t("planBoardHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        {!selectedVehicleId
          ? (
            <div
              style={{
                border: "1px dashed var(--line)",
                borderRadius: "var(--radius-lg)",
                padding: 18,
                color: "var(--dim)",
              }}
            >
              <span style={{ font: "500 12.5px var(--font-ui)" }}>
                {t("selectVehiclePrompt")}
              </span>
            </div>
          )
          : (
            <LazyViewBoundary>
              <PlanBoard
                cards={mergedPlanCards}
                currencySymbol={symbol}
                title={planCardTitle}
                onTitleChange={setPlanCardTitle}
                targetDate={planCardTargetDate}
                onTargetDateChange={setPlanCardTargetDate}
                estimatedCost={planCardEstimatedCost}
                onEstimatedCostChange={setPlanCardEstimatedCost}
                urgent={planCardUrgent}
                onUrgentChange={setPlanCardUrgent}
                onAddCard={() =>
                  handle(
                    () =>
                      createPlanCard(selectedVehicleId, {
                        title: planCardTitle,
                        ...(planCardTargetDate !== "" ? { targetDate: planCardTargetDate } : {}),
                        ...(planCardEstimatedCost !== ""
                          ? { estimatedCost: Number(planCardEstimatedCost) }
                          : {}),
                        ...(planCardUrgent ? { urgent: true } : {}),
                      }),
                    () => {
                      setPlanCardTitle("");
                      setPlanCardTargetDate("");
                      setPlanCardEstimatedCost("");
                      setPlanCardUrgent(false);
                    },
                    t("planCardAddedToast"),
                  )}
                onAdvanceCard={handleAdvancePlanCard}
                onDeleteCard={handleDeletePlanCard}
              />
            </LazyViewBoundary>
          )}
      </AppShell>
    );
  }

  if (view === "documents") {
    return (
      <AppShell
        title={t("documentsHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        {!selectedVehicleId
          ? (
            <div
              style={{
                border: "1px dashed var(--line)",
                borderRadius: "var(--radius-lg)",
                padding: 18,
                color: "var(--dim)",
              }}
            >
              <span style={{ font: "500 12.5px var(--font-ui)" }}>
                {t("selectVehiclePrompt")}
              </span>
            </div>
          )
          : (
            <LazyViewBoundary>
              <DocumentPanel
                documents={documents}
                title={documentTitle}
                onTitleChange={setDocumentTitle}
                category={documentCategory}
                onCategoryChange={setDocumentCategory}
                onAddDocument={() =>
                  handle(
                    () =>
                      createDocument(selectedVehicleId, {
                        title: documentTitle,
                        category: documentCategory,
                      }),
                    (created) => {
                      setDocuments((current) => [...current, created]);
                      setDocumentTitle("");
                    },
                    t("documentAddedToast"),
                  )}
                onUploadAttachment={handleUploadDocumentAttachment}
                attachmentsByDocumentId={documentAttachmentsByDocumentId}
                onUpdateDocument={handleUpdateDocument}
                onDeleteDocument={handleDeleteDocument}
              />
            </LazyViewBoundary>
          )}
      </AppShell>
    );
  }

  if (view === "review") {
    return (
      <AppShell
        title={t("syncReviewHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        <LazyViewBoundary>
          <SyncReviewScreen actions={queueSnapshot.actions} />
        </LazyViewBoundary>
      </AppShell>
    );
  }

  if (view === "settings") {
    return (
      <AppShell
        title={t("settingsScreenHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        <LazyViewBoundary>
          <SettingsView
            onError={() => setError(t("genericError"))}
            currency={currency}
            onCurrencyChange={setCurrency}
          />
        </LazyViewBoundary>
      </AppShell>
    );
  }

  if (view === "help") {
    return (
      <AppShell
        title={t("helpNavLabel")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        <LazyViewBoundary>
          <HelpView sections={docSections} />
        </LazyViewBoundary>
      </AppShell>
    );
  }

  if (view === "account") {
    return (
      <AppShell
        title={t("accountPageHeading")}
        view={view}
        onSelectView={setView}
        reviewBadgeCount={rejectedActionCount}
        vehicles={mergedVehicles}
        selectedVehicleId={selectedVehicleId}
        onSelectVehicle={selectVehicle}
        toast={toast}
        error={error}
        currency={currency}
        onCurrencyChange={setCurrency}
        distanceUnit={distanceUnit}
        onDistanceUnitChange={setDistanceUnit}
        accountProfile={accountProfile}
        onSignOut={handleSignOut}
      >
        <LazyViewBoundary>
          <AccountView
            profile={accountProfile}
            linkEmail={linkEmail}
            onLinkEmailChange={setLinkEmail}
            onAddPasskey={() => handle(addPasskey, refetchAccountProfile)}
            onLinkEmail={handleLinkEmail}
            linkEmailSent={linkEmailSent}
            googleLinkUrl={oidcProviders.google ? GOOGLE_LINK_URL : null}
            cloudflareLinkUrl={oidcProviders.cloudflare ? CLOUDFLARE_LINK_URL : null}
            onError={() => setError(t("genericError"))}
            onConfirmDelete={handleDeleteAccount}
          />
        </LazyViewBoundary>
      </AppShell>
    );
  }

  return (
    <AppShell
      title={t("vehiclesHeading")}
      view={view}
      onSelectView={setView}
      reviewBadgeCount={rejectedActionCount}
      vehicles={mergedVehicles}
      selectedVehicleId={selectedVehicleId}
      onSelectVehicle={selectVehicle}
      toast={toast}
      error={error}
      currency={currency}
      onCurrencyChange={setCurrency}
      distanceUnit={distanceUnit}
      onDistanceUnitChange={setDistanceUnit}
      accountProfile={accountProfile}
      onSignOut={handleSignOut}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div className="garage-tools">
          <SyncStatusIndicator
            snapshot={queueSnapshot}
            onOpenReview={() => setView("review")}
          />
          <SearchBar
            onSelectVehicle={(id) => {
              selectVehicle(id);
              setView("dashboard");
            }}
            onSelectRecord={(id, kind) => {
              selectVehicle(id);
              setView(kind);
            }}
          />
        </div>
        <Garage
          vehicles={mergedVehicles}
          distanceUnit={distanceUnit}
          currencySymbol={symbol}
          selectedVehicleId={selectedVehicleId}
          onSelectVehicle={(id) => {
            selectVehicle(id);
            setView("dashboard");
          }}
          onViewPhotos={(id) => {
            selectVehicle(id);
            setView("photos");
          }}
          onUploadPhoto={handleUploadVehiclePhoto}
          vehicleName={vehicleName}
          onVehicleNameChange={setVehicleName}
          vehicleOdometerUnit={vehicleOdometerUnit}
          onVehicleOdometerUnitChange={setVehicleOdometerUnit}
          vehicleVin={vehicleVin}
          onVehicleVinChange={(value) => {
            setVehicleVin(value);
            setVinLookupNotFound(false);
          }}
          vehicleMake={vehicleMake}
          onVehicleMakeChange={setVehicleMake}
          vehicleModel={vehicleModel}
          onVehicleModelChange={setVehicleModel}
          vehicleYear={vehicleYear}
          onVehicleYearChange={setVehicleYear}
          vinLookupPending={vinLookupPending}
          onLookupVin={handleLookupVin}
          vinLookupNotFound={vinLookupNotFound}
          onAddVehicle={() =>
            handle(
              () =>
                createVehicle({
                  name: vehicleName,
                  odometerUnit: vehicleOdometerUnit,
                  make: vehicleMake || null,
                  model: vehicleModel || null,
                  year: vehicleYear.trim() ? Number(vehicleYear) : null,
                  vin: vehicleVin || null,
                }),
              () => {
                vinLookupFormGeneration.current += 1;
                setVehicleName("");
                setVehicleVin("");
                setVehicleMake("");
                setVehicleModel("");
                setVehicleYear("");
                setVinLookupNotFound(false);
              },
              t("vehicleAddedToast"),
            )}
        />
        <small className="session-id">
          {t("signedInAs", { tenantId: identity.tenantId ?? "" })}
        </small>
      </div>
    </AppShell>
  );
}
