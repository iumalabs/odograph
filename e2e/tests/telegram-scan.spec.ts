import { expect, test } from "../support/dev-session.ts";
import { addVehicle, fuelRecordRow, t } from "../support/app.ts";

test("mobile Telegram draft requires review before save", async ({ authedPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await addVehicle(page, { name: "Forester" });
  let active = false;
  await page.route("**/api/v1/fuel-scans/vehicle/*", (route) => {
    const method = route.request().method();
    if (method === "POST") {
      active = true;
      return route.fulfill({ json: { url: "https://t.me/demo?start=123" } });
    }
    if (method === "DELETE") active = false;
    return route.fulfill({
      json: { enabled: true, draft: active ? { odometer: 12040, volume: 41.2, cost: 72 } : null },
    });
  });
  await page.getByRole("button", { name: t("quickFuel"), exact: true }).click();
  await page.getByRole("button", { name: t("scanStart") }).click();
  await expect(page.getByRole("link", { name: new RegExp(t("scanOpen")) })).toHaveAttribute(
    "href",
    "https://t.me/demo?start=123",
  );
  await expect(page.getByLabel(t("fuelVolumeLabel"))).toHaveValue("");
  await page.getByRole("button", { name: t("scanApply") }).click();
  await expect(page.getByLabel(t("fuelVolumeLabel"))).toHaveValue("41.2");
  await expect(page.getByText(t("noFuelRecordsYet"))).toBeVisible();
  await page.getByLabel(t("fuelOdometerLabel")).fill("12041");
  await page.getByRole("button", { name: t("addFuelRecord") }).click();
  await expect(fuelRecordRow(page, "12041")).toBeVisible();
  await page.locator("nav").getByRole("button", { name: t("navMore") }).click();
  await page.locator("nav").getByRole("button", { name: t("settingsNavLabel") }).click();
  await expect(page).toHaveURL(/\/app\/settings$/);
});

test("pair a private chat, correct a wrong code and revoke from mobile", async ({ authedPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await addVehicle(page, { name: "Forester" });
  let pairing: null | { vehicleId: string; linked: number; serviceEnabled?: number } = null;
  await page.route("**/api/v1/fuel-scans/vehicle/**", (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      return route.fulfill({ json: { enabled: true, pairing, draft: null } });
    }
    const data = request.postDataJSON();
    if (data.action === "pair") {
      pairing = { vehicleId: request.url().split("/").at(-2)!, linked: 0 };
      return route.fulfill({ json: { url: "https://t.me/demo?start=link_test" } });
    }
    if (data.action === "confirm") {
      if (data.pin !== "123456") return route.fulfill({ status: 400 });
      pairing!.linked = 1;
    } else if (data.action === "service") pairing!.serviceEnabled = +data.enabled;
    else pairing = null;
    return route.fulfill({ status: 204 });
  });
  await page.getByRole("button", { name: t("quickFuel"), exact: true }).click();
  await page.getByRole("button", { name: t("pairStart") }).click();
  await expect(page.getByRole("link", { name: new RegExp(t("scanOpen")) })).toHaveAttribute(
    "href",
    "https://t.me/demo?start=link_test",
  );
  const pin = page.getByLabel(t("pairCode"));
  await pin.fill("234567");
  await page.getByRole("button", { name: t("pairConfirm") }).click();
  await expect(page.getByText(t("pairInvalid"))).toBeVisible();
  await pin.fill("123456");
  await page.getByRole("button", { name: t("pairConfirm") }).click();
  await expect(page.getByText(t("pairActive"))).toBeVisible();
  await page.getByRole("button", { name: t("pairServiceOn") }).click();
  await expect(page.getByText(t("pairServiceActive"))).toBeVisible();
  await page.reload();
  await expect(page.getByText(t("pairServiceActive"))).toBeVisible();
  await page.getByRole("button", { name: t("pairServiceOff") }).click();
  await expect(page.getByText(t("pairActive"))).toBeVisible();
  await page.getByRole("button", { name: t("pairUnlink") }).click();
  await expect(page.getByRole("button", { name: t("pairStart") })).toBeVisible();
});

test("share and revoke an additional vehicle without disconnecting the active chat", async ({ authedPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await addVehicle(page, { name: "Outback" });
  const pairing = {
    vehicleId: "active",
    linked: 1,
    allowed: 0,
    activeChoice: "abc",
    serviceEnabled: 0,
  };
  await page.route("**/api/v1/fuel-scans/vehicle/**", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { enabled: true, pairing, draft: null } });
    }
    const data = route.request().postDataJSON();
    expect(data.action).toBe("vehicle");
    expect(data.activeChoice).toBe("abc");
    pairing.allowed = +data.enabled;
    return route.fulfill({ status: 204 });
  });
  await page.getByRole("button", { name: t("quickFuel"), exact: true }).click();
  await expect(page.getByText(t("pairOffer"))).toBeVisible();
  await page.getByRole("button", { name: t("pairAdd") }).click();
  await expect(page.getByText(t("pairAvailable"))).toBeVisible();
  await expect(page.getByRole("button", { name: t("pairUnlink") })).toHaveCount(0);
  await expect(page.getByRole("button", { name: t("pairServiceOn") })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: t("pairRemove") }).click();
  await expect(page.getByText(t("pairOffer"))).toBeVisible();
  await expect(page.getByRole("button", { name: t("pairServiceOn") })).toHaveCount(0);
});

test("request maintenance alerts, confirm in chat and turn them off from Fuel", async ({ authedPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await addVehicle(page, { name: "Outback" });
  let historyEnabled = 0;
  let documentsEnabled = 0;
  let statsEnabled = 0;
  let reminders = "off";
  await page.route("**/api/v1/fuel-scans/vehicle/**", (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      return route.fulfill({
        json: {
          enabled: true,
          draft: null,
          pairing: {
            vehicleId: req.url().split("/").at(-1),
            linked: 1,
            allowed: 1,
            choice: "abcde",
            statsEnabled,
            historyEnabled,
            documentsEnabled,
            reminders,
          },
        },
      });
    }
    const data = req.postDataJSON();
    if (data.action === "documents") {
      expect(data.choice).toBe("abcde");
      documentsEnabled = +data.enabled;
      return route.fulfill({ status: 204 });
    }
    if (data.action === "history") {
      expect(data.choice).toBe("abcde");
      historyEnabled = +data.enabled;
      return route.fulfill({ status: 204 });
    }
    if (data.action === "stats") {
      expect(data.choice).toBe("abcde");
      statsEnabled = +data.enabled;
      return route.fulfill({ status: 204 });
    }
    expect(data.action).toBe("reminders");
    expect(data.choice).toBe("abcde");
    reminders = data.enabled ? "pending" : "off";
    return route.fulfill({ status: 204 });
  });
  await page.getByRole("button", { name: t("quickFuel"), exact: true }).click();
  await page.getByRole("button", { name: t("pairStatsOn") }).click();
  await page.getByRole("button", { name: t("pairDocumentsOn") }).click();
  await expect(page.getByText(t("pairDocumentsActive"))).toBeVisible();
  await page.getByRole("button", { name: t("pairDocumentsOff") }).click();
  await expect(page.getByText(t("pairDocumentsActive"))).toHaveCount(0);
  await page.getByRole("button", { name: t("pairHistoryOn") }).click();
  await expect(page.getByText(t("pairHistoryActive"))).toBeVisible();
  await page.getByRole("button", { name: t("pairHistoryOff") }).click();
  await expect(page.getByText(t("pairHistoryActive"))).toHaveCount(0);
  await expect(page.getByText(t("pairStatsActive"))).toBeVisible();
  await page.getByRole("button", { name: t("pairRemindersOn") }).click();
  await expect(page.getByText(t("pairRemindersPending"))).toBeVisible();
  await page.getByRole("button", { name: t("pairRemindersCancel") }).click();
  await page.getByRole("button", { name: t("pairRemindersOn") }).click();
  await expect(page.getByText(t("pairRemindersPending"))).toBeVisible();
  reminders = "active";
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText(t("pairRemindersActive"))).toBeVisible();
  await page.getByRole("button", { name: t("pairStatsOff") }).click();
  await expect(page.getByRole("button", { name: t("pairStatsOn") })).toBeVisible();
  await expect(page.getByText(t("pairStatsActive"))).toHaveCount(0);
  await page.getByRole("button", { name: t("pairRemindersOff") }).click();
  await expect(page.getByRole("button", { name: t("pairRemindersOn") })).toBeVisible();
});
