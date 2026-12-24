import { defineConfig, devices } from "@playwright/test";

// Overridable so a dev machine (or a sandboxed environment) that already has
// something else bound to the project's usual 5173 can point tests
// elsewhere without editing this file.
const PORT = Number(process.env.E2E_PORT) || 5173;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests",
  // The target under test is one local `vite dev` process backed by one
  // Miniflare-simulated D1/KV/R2 instance — not a real deployed Worker's
  // stateless, horizontally-scaled request handling. Concurrent test
  // sessions hitting that single simulated backend at once produced
  // dropped clicks/lost requests that don't reproduce serially; running
  // fully serial trades suite speed for determinism against this
  // particular target, which local dev tooling doesn't parallelize well.
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // Same single-dev-server caveat as above. One retry has been enough for
  // every genuine flake seen against this target (dropped clicks, a
  // dev-server hiccup on reload, etc.).
  retries: 1,
  workers: 1,
  // The dev server occasionally stalls every request, static files included, for 2 to 6 seconds
  // (measured with plain fetches, no app code involved). The default 5s is shorter than that.
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",

  // Absorbs the dev server's cold-first-request tax before any real test's
  // fixed assertion window has to pay for it — see the doc comment in
  // warm-up-dev-server.ts (issue #89).
  globalSetup: "./support/warm-up-dev-server.ts",

  // Coverage aggregation must run exactly once, after every worker
  // (including every retry's fresh worker process) has finished — see
  // support/coverage.ts's module doc comment for why per-worker teardown
  // alone can't do this (issue #89).
  globalTeardown: "./support/coverage-global-teardown.ts",

  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },

  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],

  // Boots the real Worker + client via the root project's own Deno task —
  // e2e tests run against the same `vite dev` stack a developer uses
  // locally, not a mocked server. ENVIRONMENT stays "development" (the
  // wrangler.toml default), which is what keeps /api/v1/_dev/session
  // reachable for auth bootstrap (see support/dev-session.ts).
  webServer: {
    // Goes through the root project's own `deno task dev` — never a bare
    // `deno run -A npm:vite` — so it resolves the exact Vite version pinned
    // in the root deno.json. A bare npm: specifier outside that task's
    // resolution context silently pulls whatever is latest on the npm
    // registry instead of the pin, which surfaced as broken click handling
    // during this suite's own development (a completely different, far
    // newer major Vite/Rolldown build) and cost real time to diagnose.
    command: `deno task dev --port ${PORT}`,
    cwd: "..",
    // The Cloudflare Vite plugin traces every local request by default. The dev server proxies
    // each unbundled client module (about 70 per page load) through the Worker, so that adds
    // about 50ms per module and 5s per page load. Nothing here reads those traces.
    env: { X_LOCAL_OBSERVABILITY: "false" },
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
