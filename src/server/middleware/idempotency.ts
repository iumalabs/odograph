import { createMiddleware } from "hono/factory";
import { findWriteOperation, recordWriteOperation } from "../db/repository";
import type { AppEnv } from "../types";

/**
 * Opt-in via the `Idempotency-Key` request header (spec 020: offline write queue, constitution
 * Principle III). Absent header = today's exact behavior, no dedup, no change — existing
 * API-token callers (spec 017) that don't know about this header are unaffected.
 *
 * A matching key for this tenant *and this exact method+path* short-circuits *before* the route
 * handler runs, returning the originally-stored response verbatim rather than re-executing —
 * required because some handlers have side effects beyond a single row (e.g. spec 010's
 * duplicate-detection classification), which could observably differ on a second run even though
 * the row itself would be deduped (research.md). Scoping by method+path (not just tenant+key) is
 * deliberate: a key reused across two different routes must never short-circuit the second,
 * unrelated request with the first request's cached response — that would be a silent wrong
 * success, exactly what Principle III forbids.
 *
 * Only successful outcomes are stored. A 4xx is returned before anything is written, so running the
 * request again cannot apply it twice, and replaying it would make the sync review screen's Retry
 * (spec 021) fail forever, even after the cause is gone (issue #349). A 5xx is transient.
 */
export const idempotent = createMiddleware<AppEnv>(async (c, next) => {
  const idempotencyKey = c.req.header("Idempotency-Key");
  if (!idempotencyKey) {
    await next();
    return;
  }

  const tenant = c.get("tenant");
  const existing = await findWriteOperation(
    c.env.DB,
    tenant,
    c.req.method,
    c.req.path,
    idempotencyKey,
  );
  if (existing) {
    // A raw Response, not c.body()/c.json() — the stored status code is a plain runtime number,
    // not one of Hono's literal status-code unions, and a 204 must carry a null body regardless
    // of what (empty) text was stored for it.
    return new Response(existing.statusCode === 204 ? null : existing.responseBody, {
      status: existing.statusCode,
      headers: existing.statusCode === 204 ? {} : { "Content-Type": "application/json" },
    });
  }

  await next();

  const status = c.res.status;
  if (status < 300) {
    const responseBody = await c.res.clone().text();
    await recordWriteOperation(c.env.DB, tenant, {
      idempotencyKey,
      method: c.req.method,
      path: c.req.path,
      statusCode: status,
      responseBody,
    });
  }
});
