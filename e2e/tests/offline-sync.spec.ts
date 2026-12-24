import type { Page } from "@playwright/test";
import { bootstrapDevSession, expect, test } from "../support/dev-session.ts";
import {
  addVehicle,
  goToAccount,
  goToView,
  rejectFirstVehicleCreate,
  t,
  vehicleCard,
} from "../support/app.ts";

// Offline write queue (spec 020) and sync rejection review (spec 021). The offline/pending
// indicator (SyncStatusIndicator) is only rendered on the Garage screen, while the rejected count
// shows everywhere through the REVIEW nav item's badge. Rejections are mocked: the UI has no
// input that the server reliably refuses.
test.describe("offline write queue & sync review (specs 020, 021)", () => {
  test("a write made while offline queues and shows a pending count, then flushes once back online", async ({ authedPage }) => {
    await authedPage.context().setOffline(true);
    const form = authedPage.getByRole("button", { name: t("addVehicle"), exact: true })
      .locator("..");
    await form.getByLabel(t("vehicleNameLabel")).fill("Sync Test Car");
    await form.getByLabel(t("vehicleYearLabel")).fill("2021");
    await form.getByRole("button", { name: t("addVehicle"), exact: true }).click();

    // One combined span ("Offline — 1 pending"), not two separate texts — and "Offline" alone
    // would also match substrings elsewhere (e.g. a garage card's own placeholder text), so
    // match the exact combined string.
    const offlineBadge = authedPage.getByText(
      `${t("offlineIndicatorLabel")} — ${t("pendingSyncCountLabel", { count: "1" })}`,
      { exact: true },
    );
    await expect(offlineBadge).toBeVisible();
    // The optimistic card still renders immediately, offline or not.
    await expect(vehicleCard(authedPage, "Sync Test Car")).toBeVisible();

    const syncedResponse = authedPage.waitForResponse(
      (res) => res.url().includes("/api/v1/vehicles") && res.request().method() === "POST",
    );
    await authedPage.context().setOffline(false);
    await syncedResponse;

    await expect(authedPage.getByText(t("offlineIndicatorLabel"))).toHaveCount(0);
    await expect(vehicleCard(authedPage, "Sync Test Car")).toBeVisible();
  });

  test("a rejected create surfaces a review badge on the REVIEW nav item from any screen", async ({ authedPage }) => {
    await rejectFirstVehicleCreate(authedPage);
    await addVehicle(authedPage, { name: "Refused Car", odometerUnit: "km" });
    await expect(
      vehicleCard(authedPage, "Refused Car").getByText(t("rejectedSyncLabel"), { exact: true }),
    )
      .toBeVisible();

    const reviewNavBadge = authedPage.locator("nav").getByText("1", { exact: true });
    await expect(reviewNavBadge).toBeVisible();

    // Still visible from a completely different screen — the nav badge, unlike the Garage-only
    // pending/offline indicator, isn't view-scoped.
    await goToView(authedPage, "settings");
    await expect(reviewNavBadge).toBeVisible();
  });

  test("the review screen describes a rejected action and lets you discard it", async ({ authedPage }) => {
    await rejectFirstVehicleCreate(authedPage);
    await addVehicle(authedPage, { name: "To Discard", odometerUnit: "km" });
    await goToView(authedPage, "review");

    await expect(authedPage.getByText(t("syncReviewEmpty"))).toHaveCount(0);
    await expect(authedPage.getByText(/Create vehicle.*To Discard/)).toBeVisible();
    await expect(authedPage.getByText(t("rejectReasonInvalidRequest"))).toBeVisible();

    await authedPage.getByRole("button", { name: t("discardAction"), exact: true }).click();
    await expect(authedPage.getByText(t("syncReviewEmpty"))).toBeVisible();
    await expect(authedPage.locator("nav").getByText("1", { exact: true })).toHaveCount(0);
  });

  test("retrying a rejected action re-submits it, and it disappears from review once the server accepts it", async ({ authedPage }) => {
    await rejectFirstVehicleCreate(authedPage);
    await addVehicle(authedPage, { name: "Retry Car", odometerUnit: "km", year: "2021" });
    await goToView(authedPage, "review");
    await expect(authedPage.getByText(/Create vehicle.*Retry Car/)).toBeVisible();

    const retrySuccess = authedPage.waitForResponse(
      (res) => res.url().includes("/api/v1/vehicles") && res.request().method() === "POST",
    );
    await authedPage.getByRole("button", { name: t("retryAction"), exact: true }).click();
    await retrySuccess;

    await expect(authedPage.getByText(t("syncReviewEmpty"))).toBeVisible();
    await goToView(authedPage, "garage");
    await expect(
      vehicleCard(authedPage, "Retry Car").getByText(t("rejectedSyncLabel"), { exact: true }),
    )
      .toHaveCount(0);
  });
});

/** Fills in and submits the add-vehicle form without waiting for the server. */
async function queueVehicle(page: Page, name: string): Promise<void> {
  const form = page.getByRole("button", { name: t("addVehicle"), exact: true }).locator("..");
  await form.getByLabel(t("vehicleNameLabel")).fill(name);
  await form.getByLabel(t("vehicleYearLabel")).fill("2021");
  await form.getByRole("button", { name: t("addVehicle"), exact: true }).click();
  await expect(vehicleCard(page, name)).toBeVisible();
}

async function serverVehicleNames(page: Page): Promise<string[]> {
  const res = await page.request.get("/api/v1/vehicles");
  const { vehicles } = await res.json() as { vehicles: { name: string }[] };
  return vehicles.map((v) => v.name);
}

/** Reads or rewrites the persisted queue directly. */
function storedActions(page: Page, dropOwner = false): Promise<unknown[]> {
  return page.evaluate(async (dropOwner) => {
    const done = <T>(req: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await done(indexedDB.open("odograph-offline-queue"));
    const store = db.transaction("pendingActions", "readwrite").objectStore("pendingActions");
    const rows = await done(store.getAll());
    if (dropOwner) {
      for (const { ownerId: _ownerId, ...row } of rows) await done(store.put(row));
    }
    db.close();
    return rows;
  }, dropOwner);
}

async function signOut(page: Page): Promise<void> {
  const header = page.locator("header");
  await header.getByRole("button").last().click();
  await header.getByText(t("signOutLabel"), { exact: true }).click();
  await page.getByLabel(t("emailLabel")).waitFor();
}

async function deleteAccount(page: Page): Promise<void> {
  await goToAccount(page);
  await page.getByRole("button", { name: t("deleteAccountToggle") }).click();
  await page.getByLabel(
    t("deleteAccountConfirmPrompt", { phrase: "DELETE MY ACCOUNT" }),
    { exact: false },
  ).fill("DELETE MY ACCOUNT");
  await page.getByRole("button", { name: t("deleteAccountConfirmButton"), exact: true }).click();
  await page.getByLabel(t("emailLabel")).waitFor();
}

// Issue #348: the queue is stored per browser, so every action has to stay with its own account.
test.describe("offline queue ownership", () => {
  test("a queued write waits for its own account instead of syncing to the next one", async ({ authedPage: page }) => {
    const context = page.context();
    await context.setOffline(true);
    await queueVehicle(page, "Owned by A");
    const cookiesOfA = await context.cookies();
    await context.clearCookies();
    await context.setOffline(false);
    await page.getByLabel(t("emailLabel")).waitFor();

    await bootstrapDevSession(context);
    await page.goto("/app");
    await addVehicle(page, { name: "Owned by B" }); // B's own queue still drains
    await expect(vehicleCard(page, "Owned by B")).toBeVisible();
    await expect(vehicleCard(page, "Owned by A")).toHaveCount(0);
    expect(await serverVehicleNames(page)).toEqual(["Owned by B"]);

    await context.clearCookies();
    await context.addCookies(cookiesOfA);
    await page.goto("/app");
    await expect.poll(() => serverVehicleNames(page)).toEqual(["Owned by A"]);
    await expect.poll(() => storedActions(page)).toEqual([]);
  });

  test("a rejected action is hidden from the next account and kept for its own", async ({ authedPage: page }) => {
    const context = page.context();
    const cookiesOfA = await context.cookies();
    await rejectFirstVehicleCreate(page);
    await addVehicle(page, { name: "Private to A" });
    const badge = page.locator("nav").getByText("1", { exact: true });
    await expect(badge).toBeVisible();
    // Only the cookie goes, so that A's session can be restored below.
    await context.clearCookies();
    await bootstrapDevSession(context);
    await page.goto("/app");
    await goToView(page, "review");
    await expect(page.getByText(t("syncReviewEmpty"))).toBeVisible();
    await expect(page.getByText(/Private to A/)).toHaveCount(0);

    await context.clearCookies();
    await context.addCookies(cookiesOfA);
    await page.goto("/app");
    await expect(badge).toBeVisible();
    await goToView(page, "review");
    await expect(page.getByText(/Private to A/)).toBeVisible();
  });

  test("signing out leaves nothing of the queue for the next account", async ({ authedPage: page }) => {
    await rejectFirstVehicleCreate(page);
    await addVehicle(page, { name: "Private to A" });
    await expect(page.locator("nav").getByText("1", { exact: true })).toBeVisible();
    await signOut(page);
    await bootstrapDevSession(page.context());
    await page.goto("/app");
    await goToView(page, "review");
    await expect(page.getByText(t("syncReviewEmpty"))).toBeVisible();
  });

  test("a tab left open does not write to the account signed in from another tab", async ({ authedPage: page }) => {
    const context = page.context();
    await context.setOffline(true);
    await queueVehicle(page, "Owned by A");
    await context.clearCookies();
    await bootstrapDevSession(context); // the other tab signs in as B
    const refused = page.waitForResponse((res) =>
      res.url().endsWith("/api/v1/vehicles") && res.request().method() === "POST"
    );
    await context.setOffline(false);
    expect((await refused).status()).toBe(401);
    await page.getByLabel(t("emailLabel")).waitFor();
    expect(await serverVehicleNames(page)).toEqual([]);
    expect(await storedActions(page)).toHaveLength(1);
  });

  test("deleting the account removes its queued actions from the browser", async ({ authedPage: page }) => {
    await rejectFirstVehicleCreate(page);
    await addVehicle(page, { name: "Erased" });
    await expect.poll(() => storedActions(page)).toHaveLength(1);
    await deleteAccount(page);
    await expect.poll(() => storedActions(page)).toEqual([]);
  });

  test("an action queued by an older version still syncs", async ({ authedPage: page }) => {
    await page.context().setOffline(true);
    await queueVehicle(page, "Queued before update");
    await storedActions(page, true);
    await page.goto("about:blank").catch(() => {});
    await page.context().setOffline(false);
    await page.goto("/app");
    await expect.poll(() => serverVehicleNames(page)).toEqual(["Queued before update"]);
  });
});

// Issue #350 (spec 020 FR-011): being signed out must not look like the changes are lost.
test.describe("changes waiting for a sign-in", () => {
  test("a session that expires during sync says that changes are waiting", async ({ authedPage: page }) => {
    const context = page.context();
    await context.setOffline(true);
    await queueVehicle(page, "Waiting Car");
    const cookies = await context.cookies();
    await context.clearCookies();
    await context.setOffline(false);
    const notice = page.getByText(t("changesWaitingForSignIn"));
    await expect(notice).toBeVisible();

    // Still there when the app is opened again without a session.
    await page.goto("/app");
    await expect(notice).toBeVisible();

    await context.addCookies(cookies);
    await page.goto("/app");
    await expect.poll(() => serverVehicleNames(page)).toEqual(["Waiting Car"]);
    await expect.poll(() => storedActions(page)).toEqual([]);
    await signOut(page);
    await expect(notice).toHaveCount(0);
  });

  test("signing out with unsynced changes says that they are waiting", async ({ authedPage: page }) => {
    await page.route(
      "**/api/v1/vehicles",
      (route) =>
        route.request().method() === "POST"
          ? route.fulfill({ status: 503, body: "" })
          : route.fallback(),
    );
    await queueVehicle(page, "Waiting Car");
    await signOut(page);
    await expect(page.getByText(t("changesWaitingForSignIn"))).toBeVisible();
  });

  test("a deleted account and a rejected change leave no such message", async ({ authedPage: page }) => {
    await rejectFirstVehicleCreate(page);
    await addVehicle(page, { name: "Refused" });
    await expect(page.locator("nav").getByText("1", { exact: true })).toBeVisible();
    await signOut(page);
    await expect(page.getByText(t("changesWaitingForSignIn"))).toHaveCount(0);

    await bootstrapDevSession(page.context());
    await page.goto("/app");
    await page.route(
      "**/api/v1/vehicles",
      (route) =>
        route.request().method() === "POST"
          ? route.fulfill({ status: 503, body: "" })
          : route.fallback(),
    );
    await queueVehicle(page, "Erased");
    await deleteAccount(page);
    await expect.poll(() => storedActions(page)).toHaveLength(1); // only the other account's
    await expect(page.getByText(t("changesWaitingForSignIn"))).toHaveCount(0);
  });
});
