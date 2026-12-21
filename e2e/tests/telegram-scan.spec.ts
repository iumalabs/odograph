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
  await page.getByRole("button", { name: t("scanEnd") }).click();
  await expect(page.getByRole("button", { name: t("pairStart") })).toBeVisible();
});
