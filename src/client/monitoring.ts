import { browserTracingIntegration, withStaticSpan } from "@sentry/react";
import type { BrowserOptions } from "@sentry/react";
import { scrubEvent, scrubSpan } from "../shared/monitoring-scrub";
import { APP_VERSION } from "./version";

// Sentry-protocol-compatible ingest identifier for FlightDeck's Odograph project. Not treated as a
// protected secret — it's a write-only event-submission identifier that ships inside the client
// bundle by design regardless of where it's stored (specs/054-error-monitoring/research.md).
const FLIGHTDECK_DSN = "https://fff5f0c1fbd9f8d9aef704ad1d22c0e2@flightdeck.iuma.dev/7";

export function buildClientMonitoringConfig(): BrowserOptions {
  return {
    dsn: FLIGHTDECK_DSN,
    environment: __CLOUDFLARE_ENV__,
    release: APP_VERSION,
    // Errors are never sampled (FR-001 — every unhandled error is reported); this rate is for
    // performance traces only (FR-009, spec.md Assumptions).
    tracesSampleRate: 0.1,
    // browserTracingIntegration is what actually produces route/request traces —
    // tracesSampleRate alone is inert without it (User Story 3).
    integrations: [browserTracingIntegration()],
    // FR-004: capture is a structural no-op outside production — Sentry.init() is still always
    // called (research.md), it just never sends anything when this is false.
    enabled: __CLOUDFLARE_ENV__ === "production",
    // FR-005: no cookies, no request/response bodies, no auto-populated user info. Headers are
    // still collected (useful for triage — e.g. content-type, user-agent) but with Cookie/
    // Authorization explicitly denied on top of the SDK's own built-in sensitive-value filtering.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      httpHeaders: {
        request: { deny: ["cookie", "authorization"] },
        response: { deny: ["set-cookie"] },
      },
    },
    // Version 11 streams spans by default, which skips beforeSendTransaction and with it our
    // scrubbing (issue #372). "static" keeps sending whole traces.
    traceLifecycle: "static",
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeSendSpan: withStaticSpan((span) => scrubSpan(span)),
  };
}
