import type { CloudflareOptions } from "@sentry/cloudflare";
import manifest from "../../../.release-please-manifest.json";

// @sentry/cloudflare doesn't export ErrorEvent directly at a stable import path usable from
// deno.json's import map — derived from CloudflareOptions["beforeSend"] itself instead.
type ScrubbableEvent = Parameters<NonNullable<CloudflareOptions["beforeSend"]>>[0];

// Sentry-protocol-compatible ingest identifier for FlightDeck's Odograph project. Not treated as a
// protected secret — it's a write-only event-submission identifier that ships inside the client
// bundle by design regardless of where it's stored (specs/054-error-monitoring/research.md).
const FLIGHTDECK_DSN = "https://fff5f0c1fbd9f8d9aef704ad1d22c0e2@flightdeck.iuma.dev/7";

// Same manifest src/client/version.ts already reads — release tags on both sides always match the
// app's own version display (FR-010), not a Cloudflare-internal version id.
const RELEASE: string = manifest["."];

/**
 * Strips anything that could carry tenant-identifying data (FR-005) from an outgoing event —
 * defense-in-depth on top of the `dataCollection` config below, which already disables cookie/body
 * collection at the source.
 */
function scrubEvent(event: ScrubbableEvent): ScrubbableEvent {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.env;
    const headers = event.request.headers;
    if (headers) {
      for (const key of Object.keys(headers)) {
        if (
          key.toLowerCase() === "cookie" || key.toLowerCase() === "authorization" ||
          key.toLowerCase() === "x-telegram-bot-api-secret-token"
        ) {
          delete headers[key];
        }
      }
    }
  }
  return event;
}

export function buildServerMonitoringConfig(
  env: Env & { TELEGRAM_BOT_TOKEN?: string },
): CloudflareOptions {
  // Span descriptions can contain a method followed by a URL. The token may also appear
  // on its own, e.g. in a relative path after the SDK has split the URL into attributes.
  function containsTelegramData(value: unknown): boolean {
    const text = JSON.stringify(value);
    const token = env.TELEGRAM_BOT_TOKEN;
    if (token && (text.includes(token) || text.includes(encodeURIComponent(token)))) return true;
    for (const [url] of text.matchAll(/https?:\/\/[^\s"<>]+/gi)) {
      try {
        if (new URL(url).hostname === "api.telegram.org") return true;
      } catch {
        // Ignore malformed URL fragments in free text.
      }
    }
    return false;
  }

  return {
    dsn: FLIGHTDECK_DSN,
    environment: env.ENVIRONMENT,
    release: RELEASE,
    // Errors are never sampled (FR-001/FR-002 — every unhandled error is reported); this rate is
    // for performance traces only (FR-009, spec.md Assumptions).
    tracesSampleRate: 0.1,
    // FR-004: capture is a structural no-op outside production — withSentry() is still always
    // called (research.md), it just never sends anything when this is false.
    enabled: env.ENVIRONMENT === "production",
    // FR-005: no cookies, no request/response bodies, no auto-populated user info. Headers are
    // still collected (useful for triage — e.g. content-type, user-agent) but with Cookie/
    // Authorization explicitly denied on top of the SDK's own built-in sensitive-value filtering.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      httpHeaders: {
        request: { deny: ["cookie", "authorization", "x-telegram-bot-api-secret-token"] },
        response: { deny: ["set-cookie"] },
      },
    },
    // Telegram file and bot URLs contain credentials. Never export their traces or breadcrumbs.
    beforeBreadcrumb: (crumb) => containsTelegramData(crumb) ? null : crumb,
    beforeSendTransaction: (event) => containsTelegramData(event) ? null : event,
    beforeSend: (event) => containsTelegramData(event) ? null : scrubEvent(event),
  };
}
