import type { CloudflareOptions } from "@sentry/cloudflare";
import manifest from "../../../.release-please-manifest.json";
import { scrubEvent } from "../../shared/monitoring-scrub";

// Sentry-protocol-compatible ingest identifier for FlightDeck's Odograph project. Not treated as a
// protected secret — it's a write-only event-submission identifier that ships inside the client
// bundle by design regardless of where it's stored (specs/054-error-monitoring/research.md).
const FLIGHTDECK_DSN = "https://fff5f0c1fbd9f8d9aef704ad1d22c0e2@flightdeck.iuma.dev/7";

// Same manifest src/client/version.ts already reads — release tags on both sides always match the
// app's own version display (FR-010), not a Cloudflare-internal version id.
const RELEASE: string = manifest["."];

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
        request: {
          deny: ["cookie", "authorization", "x-queue-owner", "x-telegram-bot-api-secret-token"],
        },
        response: { deny: ["set-cookie"] },
      },
    },
    // Version 11 streams spans by default, which skips beforeSendTransaction and with it our
    // scrubbing (issue #372). "static" keeps sending whole traces.
    traceLifecycle: "static",
    // One client now serves every request of an isolate, so deduplication would drop the same error
    // when it repeats in the next request, and a recurring failure would look like a single one.
    enableDedupe: false,
    // Telegram file and bot URLs contain credentials. Never export their traces or breadcrumbs.
    beforeBreadcrumb: (crumb) => containsTelegramData(crumb) ? null : crumb,
    beforeSendTransaction: (event) => containsTelegramData(event) ? null : scrubEvent(event),
    beforeSend: (event) => containsTelegramData(event) ? null : scrubEvent(event),
  };
}
