import { expect, test } from "../support/dev-session.ts";
import { addVehicle, goToView, t, vehicleCard } from "../support/app.ts";

test.describe("vehicle CRUD (spec 006)", () => {
  test("empty garage shows the empty state", async ({ authedPage }) => {
    await expect(authedPage.getByText(t("noVehiclesYet"))).toBeVisible();
  });

  test("creating a vehicle adds it to the garage with its odometer unit", async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Subaru Forester", odometerUnit: "mi" });
    const card = vehicleCard(authedPage, "Subaru Forester");
    await expect(card).toBeVisible();
    await expect(card).toContainText("mi");
    await expect(authedPage.getByText(t("noVehiclesYet"))).toHaveCount(0);
  });

  test("multiple vehicles all appear, independently", async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Daily Driver", odometerUnit: "km" });
    await addVehicle(authedPage, { name: "Weekend Car", odometerUnit: "mi" });
    await expect(vehicleCard(authedPage, "Daily Driver")).toBeVisible();
    await expect(vehicleCard(authedPage, "Weekend Car")).toBeVisible();
  });

  test("selecting a vehicle in the Garage jumps straight to its Dashboard (spec 038)", async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Test Vehicle", odometerUnit: "km" });
    await expect(authedPage.getByText(t("dashboardHeading"), { exact: true })).toHaveCount(0);

    await vehicleCard(authedPage, "Test Vehicle").click();
    // Garage's own vehicle-add form ("Odometer unit" field) is gone now — a different screen.
    await expect(authedPage.getByText(t("dashboardHeading"), { exact: true })).toBeVisible();
    await expect(authedPage.getByLabel(t("vehicleOdometerUnitLabel"))).toHaveCount(0);

    // The Garage nav destination still shows this vehicle's card once navigated back to.
    await goToView(authedPage, "garage");
    await expect(vehicleCard(authedPage, "Test Vehicle")).toBeVisible();
  });

  test("a vehicle can be added without a year (issue #178)", async ({ authedPage }) => {
    const created = authedPage.waitForResponse(
      (res) => res.url().includes("/api/v1/vehicles") && res.request().method() === "POST",
    );
    await addVehicle(authedPage, { name: "No Year Car", odometerUnit: "km", year: "" });
    expect((await created).status()).toBe(201);

    await authedPage.reload();
    const card = vehicleCard(authedPage, "No Year Car");
    await expect(card).toBeVisible();
    await expect(card.getByText(t("rejectedSyncLabel"))).toHaveCount(0);
  });
});
