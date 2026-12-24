import {
  deletePendingAction,
  getAllPendingActionsInOrder,
  putPendingAction,
  replaceWithUploads,
} from "./db";
import { isOnline, subscribeNetworkStatus } from "./network-status";
import type { PendingAction, PendingActionEntity, PendingActionType } from "./types";

export type EnqueueInput = {
  entity: PendingActionEntity;
  actionType: PendingActionType;
  vehicleId: string | null;
  /** Required for update/delete/dismissDuplicate/markDone — the existing record's id. Ignored
   * for "create", where the generated action id is used instead (FR-007). */
  targetId?: string;
  method: "POST" | "PATCH" | "DELETE";
  path: string;
  body: unknown;
  files?: File[];
};

export type SyncEvent =
  | { type: "synced"; action: PendingAction; responseBody: unknown }
  | { type: "needsReauth" };

export type QueueSnapshot = {
  actions: PendingAction[];
  online: boolean;
  /** Nobody is signed in and this browser still holds changes to send (FR-011, issue #350). */
  waitingForSignIn: boolean;
};

// Single-flight, strictly sequence-ordered drain (research.md: ordering is a byproduct of never
// having more than one request in flight, not a server-side reordering mechanism — a per-vehicle
// order is always a subsequence of a correctly-maintained total order).
const TRANSIENT_RETRY_DELAY_MS = 3000;

// The store is shared by every account that uses this browser, so memory only ever holds the
// signed-in user's actions (issue #348). Null while signed out: nothing is shown or sent. Undefined
// until the first setQueueOwner().
let ownerId: string | null | undefined;
// Users whose account was deleted here. A request still in flight must not write their action back.
const erasedOwners = new Set<string>();
let loading: Promise<void> = Promise.resolve();
let actions: PendingAction[] = [];
let online = isOnline();
let needsReauth = false;
let waitingForSignIn = false;
let nextSequence = 1;
let draining = false;
let started = false;

// useSyncExternalStore requires getSnapshot() to return a referentially stable value between
// notifications — a fresh object literal on every call makes React treat every render as "the
// store changed," which can spin into an infinite re-render loop. `notify()` is the single point
// that mutates this cache, exactly when (and only when) the underlying state actually changed.
let cachedSnapshot: QueueSnapshot = { actions, online, waitingForSignIn };

const listeners = new Set<() => void>();
const syncListeners = new Set<(event: SyncEvent) => void>();

function notify(): void {
  cachedSnapshot = { actions, online, waitingForSignIn };
  for (const listener of listeners) listener();
}

function emitSync(event: SyncEvent): void {
  for (const listener of syncListeners) listener(event);
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function onSyncEvent(listener: (event: SyncEvent) => void): () => void {
  syncListeners.add(listener);
  return () => syncListeners.delete(listener);
}

export function getSnapshot(): QueueSnapshot {
  return cachedSnapshot;
}

/** Follows the network state — call once at app startup. Loading waits for `setQueueOwner`. */
export function init(): void {
  if (started) return;
  started = true;
  online = isOnline();
  notify();

  subscribeNetworkStatus((isNowOnline) => {
    online = isNowOnline;
    notify();
    if (isNowOnline) void drain();
  });
}

/**
 * Switches the queue to the signed-in user, or to nobody (null) on sign-out. Loads that user's
 * persisted actions and resumes draining, which is also how a queue paused on a 401 continues after
 * signing back in. Other users' actions stay stored for when they return.
 */
export function setQueueOwner(next: string | null): Promise<void> {
  if (next === ownerId) return loading;
  ownerId = next;
  actions = [];
  waitingForSignIn = false;
  if (next) needsReauth = false;
  notify();
  loading = next ? load(next) : checkWaiting();
  return loading;
}

/** Only says that something is waiting. Whose changes they are stays hidden while signed out. */
async function checkWaiting(): Promise<void> {
  // Without storage nothing can be waiting, and a visitor should not see an error for it.
  const persisted = await getAllPendingActionsInOrder().catch(() => []);
  if (ownerId !== null) return;
  waitingForSignIn = persisted.some((a) => a.status !== "rejected" && !erasedOwners.has(a.ownerId));
  notify();
}

async function load(owner: string): Promise<void> {
  const persisted = await getAllPendingActionsInOrder();
  const own: PendingAction[] = [];
  for (const stored of persisted) {
    // Actions queued before owners were recorded go to the first user who signs in. Their author
    // is unknown, and dropping them could lose real changes.
    if (stored.ownerId && stored.ownerId !== owner) continue;
    // Anything still "syncing" from a previous session was interrupted mid-flight (tab closed,
    // device lost power) — safe to retry, never lost or double-applied (FR-008).
    const action: PendingAction = {
      ...stored,
      ownerId: owner,
      status: stored.status === "syncing" ? "pending" : stored.status,
    };
    if (!stored.ownerId) await persist(action);
    own.push(action);
  }
  if (ownerId !== owner) return;

  actions = own;
  nextSequence =
    actions.reduce((max, a) => Math.max(max, a.sequence + (a.receipts?.length ?? 0)), 0) + 1;
  notify();
  if (online) void drain();
}

/** Signs the queue out and removes a deleted account's actions from this browser. */
export async function eraseQueue(owner: string): Promise<void> {
  erasedOwners.add(owner);
  if (ownerId === owner) await setQueueOwner(null);
  for (const action of await getAllPendingActionsInOrder()) {
    if (action.ownerId === owner) await deletePendingAction(action.id);
  }
  if (ownerId === null) await checkWaiting();
}

async function persist(action: PendingAction): Promise<void> {
  if (!erasedOwners.has(action.ownerId)) await putPendingAction(action);
}

export async function enqueue(input: EnqueueInput): Promise<PendingAction> {
  const owner = ownerId;
  if (!owner) throw new Error("cannot queue a change while signed out");
  // A sequence number is only correct once the user's stored actions are known.
  await loading;

  const id = crypto.randomUUID();
  // For a create, the same id doubles as the new resource's own id (FR-007) — assigned before it
  // ever reaches the server, so a further offline edit/delete of this same record can still be
  // queued correctly.
  const body = input.actionType === "create" && input.body && typeof input.body === "object"
    ? { ...(input.body as Record<string, unknown>), id }
    : input.body;

  const action: PendingAction = {
    id,
    ownerId: owner,
    sequence: nextSequence,
    ...(input.files?.length
      ? { receipts: input.files.map((file) => ({ id: crypto.randomUUID(), file })) }
      : {}),
    entity: input.entity,
    actionType: input.actionType,
    vehicleId: input.vehicleId,
    resourceId: input.actionType === "create" ? id : input.targetId ?? id,
    method: input.method,
    path: input.path,
    body,
    status: "pending",
    rejectReason: null,
    createdAt: new Date().toISOString(),
  };

  nextSequence += 1 + (action.receipts?.length ?? 0);
  await persist(action);
  if (ownerId === owner) actions = [...actions, action];
  notify();
  void drain();
  return action;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function setStatus(action: PendingAction, status: PendingAction["status"]): Promise<void> {
  const updated: PendingAction = { ...action, status };
  actions = actions.map((a) => (a.id === action.id ? updated : a));
  notify();
  await persist(updated);
}

/**
 * Four response-outcome branches (research.md's drain-loop decision): 2xx succeeds and advances;
 * 401 pauses the *entire* queue for reauth, without marking anything rejected; 429/network
 * failure/5xx are transient — retry the same action after a delay, never surfaced as a rejection
 * (FR-010); any other 4xx is a genuine rejection (FR-009) — marked and the loop moves on to the
 * next action, not blocked by one rejection (SC-003).
 *
 * The user can change while a request is in flight. The result is then still stored for the
 * action's own user, but nothing about it reaches the screen of the new one.
 */
async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    for (;;) {
      if (needsReauth || !isOnline()) return;
      const next = actions.find((a) => a.status === "pending");
      if (!next) return;

      await setStatus(next, "syncing");
      if (next.ownerId !== ownerId) {
        await persist({ ...next, status: "pending" });
        continue;
      }

      let response: Response;
      try {
        const upload = next.entity === "serviceAttachment" ? next.body as File : null;
        response = await fetch(next.path, {
          method: next.method,
          headers: {
            "Content-Type": upload?.type || "application/json",
            "Idempotency-Key": next.id,
            // The session cookie can change in another tab. The server refuses a mismatch with 401.
            "X-Queue-Owner": next.ownerId,
          },
          body: upload ?? (next.method === "DELETE" ? undefined : JSON.stringify(next.body)),
        });
      } catch {
        await setStatus(next, "pending");
        await sleep(TRANSIENT_RETRY_DELAY_MS);
        continue;
      }

      if (response.ok) {
        const responseBody = response.status === 204
          ? null
          : await response.json().catch(() => null);
        const uploads: PendingAction[] = [];
        if (next.receipts?.length) {
          const recordId = next.entity === "serviceRecord"
            ? next.resourceId
            : (responseBody as { serviceRecordId?: string } | null)?.serviceRecordId;
          if (!recordId) {
            const rejected: PendingAction = {
              ...next,
              status: "rejected",
              rejectReason: "missing_service_record",
            };
            await persist(rejected);
            actions = actions.map((a) => a.id === next.id ? rejected : a);
            notify();
            continue;
          }
          for (const { id, file } of next.receipts) {
            uploads.push({
              id,
              ownerId: next.ownerId,
              sequence: next.sequence + uploads.length + 1,
              entity: "serviceAttachment",
              actionType: "create",
              resourceId: recordId,
              vehicleId: next.vehicleId,
              method: "POST",
              path: "/api/v1/service-records/" + encodeURIComponent(recordId) + "/attachments",
              body: file,
              status: "pending",
              rejectReason: null,
              createdAt: next.createdAt,
            });
          }
          await replaceWithUploads(next.id, uploads);
        } else await deletePendingAction(next.id);
        actions = actions.flatMap((a) => a.id === next.id ? uploads : [a]);
        notify();
        if (next.ownerId === ownerId) emitSync({ type: "synced", action: next, responseBody });
        continue;
      }

      if (response.status === 401) {
        await setStatus(next, "pending");
        if (next.ownerId !== ownerId) continue;
        needsReauth = true;
        notify();
        emitSync({ type: "needsReauth" });
        return;
      }

      if (response.status === 429 || response.status >= 500) {
        await setStatus(next, "pending");
        const retryAfterHeader = response.headers.get("Retry-After");
        const retryAfterMs = retryAfterHeader
          ? Number(retryAfterHeader) * 1000
          : TRANSIENT_RETRY_DELAY_MS;
        await sleep(Number.isFinite(retryAfterMs) ? retryAfterMs : TRANSIENT_RETRY_DELAY_MS);
        continue;
      }

      // Any other 4xx: a real rejection, not a transient one.
      const rejectReason = await response.text().catch(() => "");
      const rejected: PendingAction = { ...next, status: "rejected", rejectReason };
      actions = actions.map((a) => (a.id === next.id ? rejected : a));
      notify();
      await persist(rejected);
      continue;
    }
  } finally {
    draining = false;
    // The last request can finish after the user signed out.
    if (ownerId === null) void checkWaiting();
  }
}

/** Removes a rejected action the user has acknowledged (spec 021 User Story 2). */
export function discardRejected(id: string): void {
  actions = actions.filter((a) => a.id !== id);
  notify();
  void deletePendingAction(id);
}

/**
 * Resubmits a rejected action unchanged (spec 021 User Story 3, research.md): reuses its existing
 * `id` — the same value serving as both the idempotency key and, for a create, the resource's own
 * id (FR-007) — rather than generating a new one, which would reopen the double-application risk
 * idempotency keys exist to prevent. Clears the stale reason so a second rejection (or a success)
 * never leaves an old one visible.
 */
export async function retryRejected(id: string): Promise<void> {
  const action = actions.find((a) => a.id === id);
  if (!action || action.status !== "rejected") return;

  const retried: PendingAction = { ...action, status: "pending", rejectReason: null };
  actions = actions.map((a) => (a.id === id ? retried : a));
  notify();
  await persist(retried);
  void drain();
}
