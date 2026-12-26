import { bindings, defineConfig, triggers } from "cf/config";

// Which resources each environment uses. The environment is the Vite mode (vite.config.ts):
// "prod", "preview", and anything else is local development, including tests and a plain
// `vite build`. The production one is not called "production" on purpose: that is Vite's default
// mode for every build, so a build without a mode would silently get the production resources.
const environments = {
  development: {
    // Never deployed. A name of its own, so that a mistaken deploy cannot replace production.
    name: "odograph-development",
    domains: [],
    // Local development and tests simulate these resources and never call the real ones, so
    // sharing the preview IDs is safe (specs/001-tenant-session-foundation/research.md).
    database: { name: "odograph-preview", id: "a55a25d1-0270-44e7-8d85-ae4873626ca7" },
    sessionCache: "eaf8958e040049ecbe52408b28fa1d1c",
    attachments: "odograph-preview-attachments",
  },
  // Every PR uploads a new version of this one Worker (deploy-preview.yml) instead of deploying a
  // separate Worker per PR. None of them serves default traffic. Each PR gets a stable URL, e.g.
  // https://pr-42-odograph-preview.kgz.workers.dev (docs/deployment.md).
  preview: {
    name: "odograph-preview",
    domains: [],
    database: { name: "odograph-preview", id: "a55a25d1-0270-44e7-8d85-ae4873626ca7" },
    sessionCache: "eaf8958e040049ecbe52408b28fa1d1c",
    attachments: "odograph-preview-attachments",
  },
  production: {
    name: "odograph",
    // The sole production domain. odograph.dev was removed on 2026-08-26, completing the migration
    // to iumalabs (issue #202). Any WebAuthn passkey registered against odograph.dev's origin no
    // longer resolves there; affected users re-register a passkey against odograph.iuma.dev (or use
    // magic-link/Google in the meantime, both origin-independent).
    domains: ["odograph.iuma.dev"],
    database: { name: "odograph-production", id: "d8bcd8f6-3521-487d-aa78-8b7a075ef372" },
    sessionCache: "aa415e9f6b9646d2ba2318090008c0f8",
    attachments: "odograph-production-attachments",
  },
};

// Optional: each one switches a feature on, and the app works without it. Declared for local
// development only, where a value reaches the Worker from .dev.vars only if it is declared here. In
// a deployed environment a declared secret is required, so a deploy without it would be rejected.
// Secrets that are already set there stay as they are.
const localSecrets = {
  GOOGLE_CLIENT_ID: bindings.secret(),
  GOOGLE_CLIENT_SECRET: bindings.secret(),
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: bindings.secret(),
  CLOUDFLARE_ACCESS_CLIENT_ID: bindings.secret(),
  CLOUDFLARE_ACCESS_CLIENT_SECRET: bindings.secret(),
  VAPID_PUBLIC_KEY: bindings.secret(),
  VAPID_PRIVATE_KEY: bindings.secret(),
  TELEGRAM_BOT_NAME: bindings.secret(),
  TELEGRAM_BOT_TOKEN: bindings.secret(),
  TELEGRAM_WEBHOOK_SECRET: bindings.secret(),
};

export default defineConfig(({ mode }) => {
  const environment = mode === "prod"
    ? "production"
    : mode === "preview"
    ? "preview"
    : "development";
  const { name, domains, database, sessionCache, attachments } = environments[environment];

  return {
    worker: {
      name,
      entrypoint: "./src/server/index.ts",
      compatibilityDate: "2025-04-01",
      // Required by @sentry/cloudflare (specs/054-error-monitoring) — it uses Node's
      // AsyncLocalStorage API internally for request-scoped context propagation.
      compatibilityFlags: ["nodejs_compat"],
      // Every request goes through the Worker first, rather than letting Cloudflare's asset layer
      // answer directly. That is what attaches a fresh Content-Security-Policy nonce to every HTML
      // response (specs/015-csp-nonces/research.md).
      assets: { notFoundHandling: "single-page-application", runWorkerFirst: true },
      observability: { enabled: true },
      domains,
      workersDev: false,
      previewUrls: environment === "preview",
      // Once daily — every reminder interval this feature supports is measured in
      // days/weeks/months, never minutes/hours, so this keeps a reminder never more than about a
      // day stale between scheduled checks (specs/011-reminder-rules-cron/research.md).
      triggers: [triggers.scheduled({ schedule: "0 8 * * *" })],
      env: {
        ENVIRONMENT: bindings.text<string>(environment),
        ASSETS: bindings.assets(),
        DB: bindings.d1(database),
        SESSION_CACHE: bindings.kv({ id: sessionCache }),
        EMAIL: bindings.sendEmail(),
        ATTACHMENTS: bindings.r2({ name: attachments }),
        ...(mode === "development" ? localSecrets : {}),
      },
    },
  };
});
