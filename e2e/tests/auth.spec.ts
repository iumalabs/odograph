import type { Page } from "@playwright/test";
import { bootstrapDevSession, expect, test } from "../support/dev-session.ts";
import { addVehicle, goToAccount, t, vehicleCard } from "../support/app.ts";

// The passkey/magic-link/Google WebAuthn ceremonies themselves aren't automated here — that
// needs a virtual WebAuthn authenticator (CDP) or a real email inbox and is tracked as follow-up
// QA infra, not skipped silently. These specs cover what every other spec's `authedPage` fixture
// depends on: the sign-out screen renders its real entry points, and dev-session-issued sessions
// are genuinely tenant-isolated (constitution Principle I).

/** The local server has no provider secrets, so it reports none as configured. */
async function configureProviders(
  page: Page,
  providers: { google: boolean; cloudflare: boolean },
): Promise<void> {
  await page.route("**/api/v1/auth/oidc/providers", (route) => route.fulfill({ json: providers }));
}

test.describe("sign-out screen", () => {
  for (const width of [1589, 390]) {
    test(`header Sign in focuses the form from landing and docs at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 790 });
      await page.goto("/");
      const header = page.getByRole("banner");
      const signIn = header.getByRole("button", { name: t("landingSignInButton"), exact: true });
      const email = page.getByLabel(t("emailLabel"));
      await expect(signIn).toBeInViewport({ ratio: 1 });
      await signIn.click();
      await expect(email).toBeFocused();
      await expect(email).toBeInViewport({ ratio: 1 });
      await expect(email).toHaveCSS("outline-style", "solid");
      await email.fill("visitor@example.invalid");
      await header.getByRole("button", { name: t("landingDocsLink") }).click();
      await expect(email).toHaveCount(0);
      await signIn.click();
      await expect(email).toBeFocused();
      await expect(email).toBeInViewport({ ratio: 1 });
      await expect(email).toHaveValue("visitor@example.invalid");
    });
  }

  test("shows every real sign-in entry point", async ({ page }) => {
    await configureProviders(page, { google: true, cloudflare: true });
    await page.goto("/");
    await expect(page.getByLabel(t("emailLabel"))).toBeVisible();
    await expect(page.getByRole("button", { name: t("signUpWithPasskey") })).toBeVisible();
    await expect(page.getByRole("button", { name: t("signInWithPasskey") })).toBeVisible();
    await expect(page.getByRole("button", { name: t("sendMagicLink") })).toBeVisible();
    await expect(page.getByRole("link", { name: t("continueWithGoogle") })).toBeVisible();
    await expect(page.getByRole("link", { name: t("continueWithCloudflare") })).toBeVisible();
  });

  test("offers only the configured providers (issue #395)", async ({ page }) => {
    await configureProviders(page, { google: true, cloudflare: false });
    await page.goto("/");
    await expect(page.getByRole("link", { name: t("continueWithGoogle") })).toBeVisible();
    await expect(page.getByRole("link", { name: t("continueWithCloudflare") })).toHaveCount(0);
  });

  test("the account page links only the configured providers (issue #395)", async ({ page, context }) => {
    await configureProviders(page, { google: false, cloudflare: true });
    await bootstrapDevSession(context);
    await page.goto("/");
    await goToAccount(page);
    await expect(page.getByRole("link", { name: t("linkCloudflareAccount") })).toBeVisible();
    await expect(page.getByRole("link", { name: t("linkGoogleAccount") })).toHaveCount(0);
  });

  test("magic-link request shows the sent banner without requiring a real email", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel(t("emailLabel")).fill(`e2e-${Date.now()}@example.invalid`);
    await page.getByRole("button", { name: t("sendMagicLink") }).click();
    await expect(page.getByRole("status").filter({ hasText: t("magicLinkSentBanner") }))
      .toBeVisible();
  });
});

test.describe("dev-session bootstrap", () => {
  test("lands signed in on the garage screen", async ({ authedPage, session }) => {
    await expect(authedPage.getByText(t("vehiclesHeading"))).toBeVisible();
    await expect(authedPage.getByText(t("signedInAs", { tenantId: session.tenantId })))
      .toBeVisible();
  });

  test("two sessions get two different tenants with isolated vehicle lists (Principle I)", async ({ browser }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    try {
      const sessionA = await bootstrapDevSession(contextA);
      const sessionB = await bootstrapDevSession(contextB);
      expect(sessionA.tenantId).not.toBe(sessionB.tenantId);

      const pageA = await contextA.newPage();
      await pageA.goto("/");
      await addVehicle(pageA, { name: "Tenant A's Car", odometerUnit: "km" });
      await expect(vehicleCard(pageA, "Tenant A's Car")).toBeVisible();

      const pageB = await contextB.newPage();
      await pageB.goto("/");
      await expect(pageB.getByText(t("noVehiclesYet"))).toBeVisible();
      await expect(vehicleCard(pageB, "Tenant A's Car")).toHaveCount(0);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});

test.describe("session restoration", () => {
  test("reload keeps the fuel deep link and hides sign-in while whoami is pending", async ({ authedPage: page }) => {
    await page.goto("/app/fuel");
    const title = page.getByText(t("fuelRecordsHeading"), { exact: true });
    await expect(title).toBeVisible();

    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/auth/whoami", async (route) => {
      await pending;
      await route.continue();
    });
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("status")).toHaveText(t("viewLoadingLabel"));
      await expect(page.getByLabel(t("emailLabel"))).toHaveCount(0);
      await expect(page).toHaveURL(/\/app\/fuel$/);
    } finally {
      release();
    }
    await expect(title).toBeVisible();
    await expect(page).toHaveURL(/\/app\/fuel$/);
    await expect(page.getByLabel(t("emailLabel"))).toHaveCount(0);
  });

  for (const status of [401, 503]) {
    test(`whoami returning ${status} leaves loading and allows sign-in`, async ({ page }) => {
      await page.route("**/api/v1/auth/whoami", (route) => route.fulfill({ status }));
      await page.goto("/app/fuel");
      await expect(page.getByLabel(t("emailLabel"))).toBeVisible();
      await expect(page).toHaveURL("/");
      await expect(page.getByText(t("viewLoadingLabel"))).toHaveCount(0);
    });
  }
});
