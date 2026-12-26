import { defineConfig, devices } from "@playwright/test";

// Not the dev server's 5173: a running `deno task dev` must never be reused as the target.
// Overridable for machines where this port is already taken.
const PORT = Number(process.env.E2E_PORT) || 4173;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests",
  // The target under test is one local `vite preview` process backed by one
  // Miniflare-simulated D1/KV/R2 instance — not a real deployed Worker's
  // stateless, horizontally-scaled request handling. Concurrent test
  // sessions hitting that single simulated backend at once produced
  // dropped clicks/lost requests that don't reproduce serially; running
  // fully serial trades suite speed for determinism against this
  // particular target, which local dev tooling doesn't parallelize well.
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // Same single-local-server caveat as above. One retry has been enough for
  // every genuine flake seen against this target (dropped clicks, a
  // server hiccup on reload, etc.).
  retries: 1,
  workers: 1,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",

  // Absorbs the local server's cold-first-request tax before any real test's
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
    // The built app registers a service worker. Its caching would carry over between page loads,
    // and it is not what these tests check.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },

  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],

  // Builds the app and serves it with the real Worker, instead of using the dev server. The dev
  // server sends about 70 unbundled modules per page load and sometimes stalls every request for
  // several seconds, which made tests flaky (issue #343).
  //
  // ENVIRONMENT stays "development" (the default in cloudflare.config.ts), which is what keeps
  // /api/v1/_dev/session reachable for auth bootstrap (see support/dev-session.ts).
  webServer: {
    // Goes through the root project's own tasks, so it uses the Vite version pinned in the root
    // deno.json. A bare `npm:vite` specifier pulls the latest release instead.
    // Source maps are only needed for coverage (see support/coverage.ts).
    command: `deno task build --sourcemap && deno task preview --port ${PORT} --strictPort`,
    cwd: "..",
    // The Cloudflare Vite plugin traces every local request by default. Nothing here reads those
    // traces.
    env: { X_LOCAL_OBSERVABILITY: "false" },
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
