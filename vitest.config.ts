import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, "migrations"));

  return {
    test: {
      include: ["tests/server/**/*.test.ts", "tests/client/**/*.test.ts"],
      setupFiles: ["./tests/setup/apply-migrations.ts"],
      // CI and Deploy Preview run this suite at the same time on one host, where
      // the slowest tests exceed the default of 5 seconds.
      testTimeout: 20_000,
    },
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          // Test-only binding so the setup file can apply migrations
          // (see tests/setup/apply-migrations.ts and tests/setup/env.d.ts).
          bindings: { TEST_MIGRATIONS: migrations },
        },
      }),
    ],
  };
});
