import { registerConfigHooks } from "@cloudflare/config";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// Works around a Deno bug (seen in 2.9.3 and 2.9.10): while any module hook is registered, require()
// runs .json and .node files as JavaScript. The Cloudflare plugin registers a hook to read
// cloudflare.config.ts and leaves it on, which breaks Workbox later in the build. The hook is not
// needed once the config is read, and the plugin adds it again if it reloads the config.
const removeConfigHooks: Plugin = {
  name: "odograph:remove-config-hooks",
  configResolved() {
    registerConfigHooks()();
  },
};

// The mode picks the Cloudflare environment in cloudflare.config.ts: "prod", "preview", or local
// development for anything else. It is recorded in the build, so the deploy uses the same one.
export default defineConfig(({ mode }) => {
  const environment = mode === "prod"
    ? "production"
    : mode === "preview"
    ? "preview"
    : "development";

  return {
    // Exposes which Cloudflare environment this build targets to client code as a build-time
    // constant — import.meta.env.PROD alone can't distinguish preview from production, as both run
    // `vite build`. Used by src/client/monitoring.ts
    // (specs/054-error-monitoring) to keep error/trace capture off outside production.
    define: {
      __CLOUDFLARE_ENV__: JSON.stringify(environment),
      // Without this, @sentry/core's DEBUG_BUILD constant defaults to true in every build
      // (including production), which activates a dev-only strict DSN validator that rejects
      // FlightDeck's UUID-format project_ids and silently drops the client transport — Sentry
      // never sends anything, with no error anywhere (issue #205).
      __SENTRY_DEBUG__: JSON.stringify(false),
    },
    build: {
      // For FlightDeck only (scripts/upload-source-maps.sh, issue #359). "hidden": the scripts do
      // not point to the maps, which are removed before the deploy.
      sourcemap: environment === "production" ? "hidden" as const : false,
      // Fonts must stay same-origin url() references, never inlined as data: URIs — the CSP
      // (specs/015-csp-nonces) deliberately keeps font-src to 'self' only, matching how
      // @fontsource files are meant to be served (csp.ts's own comment: "fonts are self-hosted
      // via @fontsource, bundled as same-origin files"). Vite's default size-based inlining
      // (assetsInlineLimit, 4KB) doesn't know about that constraint and silently inlines small
      // font subsets as data: URIs, which the CSP then blocks on every single page load
      // (issue #191) — both .woff2 (the primary format) and its .woff fallback (smaller, and the
      // one actually falling under the 4KB default) need excluding; every other asset type's
      // default inlining behavior is untouched.
      assetsInlineLimit: (filePath: string) =>
        filePath.endsWith(".woff2") || filePath.endsWith(".woff") ? false : undefined,
    },
    // The Worker's own bundle ("ssr" is the plugin's name for it). Without this the plugin writes a
    // source map and the deploy uploads it to Cloudflare.
    environments: { ssr: { build: { sourcemap: false } } },
    plugins: [
      react(),
      cloudflare(),
      removeConfigHooks,
      // Manifest is hand-written at public/manifest.webmanifest (manifest: false) and
      // registration is done manually from src/client/pwa.ts (injectRegister: null) — see
      // specs/018-pwa-installability/research.md. injectManifest (not generateSW) hands full
      // control of the service worker's fetch handling to src/client/sw.ts, whose own code
      // contains no navigation-caching logic at all: every page load must reach the Worker over
      // the network unconditionally so it gets a fresh CSP nonce (specs/015-csp-nonces) — a
      // config flag can't guarantee that as reliably as the absence of the code that would do it.
      VitePWA({
        strategies: "injectManifest",
        srcDir: "src/client",
        filename: "sw.ts",
        injectRegister: null,
        manifest: false,
        injectManifest: {
          globPatterns: ["**/*.{js,css,woff2,png,svg}"],
        },
      }),
    ],
  };
});
