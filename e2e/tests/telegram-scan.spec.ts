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
