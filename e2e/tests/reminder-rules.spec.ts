import { expect, test } from "../support/dev-session.ts";
import {
  addFuelRecord,
  addReminderRule,
  addServiceRecord,
  addVehicle,
  goToView,
  reminderForm,
  reminderRuleRow,
  selectVehicle,
  serviceRecordRow,
  t,
} from "../support/app.ts";

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// Status thresholds mirror src/server/db/repository.ts's classifyRemainingFraction: overdue once
// the due date/mileage has passed, coming_up in the last 10% of the interval, on_track otherwise.
test.describe("reminder rules — status computation (spec 011)", () => {
  test.beforeEach(async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Reminder Test Car", odometerUnit: "km" });
    await selectVehicle(authedPage, "Reminder Test Car");
    await goToView(authedPage, "reminders");
  });

  test("engine and transmission oil have independent due targets", async ({ authedPage: page }) => {
    await goToView(page, "fuel");
    await addFuelRecord(page, { date: isoDaysAgo(1), odometer: "10000", volume: "10", cost: "15" });
    await goToView(page, "reminders");
    await page.setViewportSize({ width: 390, height: 844 });
    const form = reminderForm(page);
    const save = form.getByRole("button", { name: t("addReminderRule") });
    await form.getByRole("button", { name: t("engineOil") }).click();
    await expect(form.getByLabel(t("reminderLabelLabel"))).toHaveValue(t("engineOilChange"));
    await form.getByLabel(t("reminderIntervalDistanceLabel")).fill("10000");
    await expect(save).toBeDisabled();
    await form.getByLabel(t("reminderLastDoneOdometerLabel")).fill("0");
    await save.click();
    const engine = reminderRuleRow(page, t("engineOilChange"));
    await expect(engine.getByText(t("reminderStatusOverdue"))).toBeVisible();
    await form.getByRole("button", { name: t("transmissionOil") }).click();
    await form.getByLabel(t("reminderIntervalDaysLabel")).fill("365");
    await form.getByLabel(t("reminderLastDoneDateLabel")).fill(isoDaysAgo(370));
    await save.click();
    const gearbox = reminderRuleRow(page, t("transmissionOilChange"));
    await expect(gearbox).toContainText(isoDaysAgo(5));
    await engine.getByRole("button", { name: t("markReminderDone") }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: t("cancelEdit") }).click();
    await expect(dialog).toBeHidden();
    await expect(engine.getByText(t("reminderStatusOverdue"))).toBeVisible();
    await engine.getByRole("button", { name: t("markReminderDone") }).click();
    const submit = dialog.getByRole("button", { name: t("serviceComplete") });
    await submit.click();
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(t("odometerLabel")).fill("10000");
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(engine).toContainText("20000 km");
    await expect(gearbox).toContainText(isoDaysAgo(5));
    await expect(gearbox.getByText(t("reminderStatusOverdue"))).toBeVisible();
  });

  test("a freshly-done date-based reminder is on track", async ({ authedPage }) => {
    await addReminderRule(authedPage, {
      label: "Oil change",
      intervalDays: "30",
      lastDoneDate: isoDaysAgo(0),
    });
    await expect(
      reminderRuleRow(authedPage, "Oil change").getByText(t("reminderStatusOnTrack"), {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("a reminder within the last 10% of its interval is coming up", async ({ authedPage }) => {
    // interval 30 days, done 29 days ago -> 1/30 = 3.3% remaining <= 10% threshold.
    await addReminderRule(authedPage, {
      label: "Tire rotation",
      intervalDays: "30",
      lastDoneDate: isoDaysAgo(29),
    });
    await expect(
      reminderRuleRow(authedPage, "Tire rotation").getByText(t("reminderStatusComingUp"), {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("a reminder past its due date is overdue", async ({ authedPage }) => {
    await addReminderRule(authedPage, {
      label: "Brake fluid",
      intervalDays: "30",
      lastDoneDate: isoDaysAgo(40),
    });
    await expect(
      reminderRuleRow(authedPage, "Brake fluid").getByText(t("reminderStatusOverdue"), {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("a distance-based reminder on a vehicle with no odometer history shows not enough data, never a guess", async ({ authedPage }) => {
    await addReminderRule(authedPage, {
      label: "Timing belt",
      intervalDistance: "5000",
      lastDoneOdometer: "10000",
    });
    await expect(
      reminderRuleRow(authedPage, "Timing belt").getByText(t("reminderStatusNotEnoughData"), {
        exact: true,
      }),
    ).toBeVisible();
  });

  // Issue #351: the server computes the status from the newest odometer reading, so records that
  // change that reading have to refresh it without a page reload.
  test("a mileage reminder follows fuel and service records without a reload", async ({ authedPage: page }) => {
    await addReminderRule(page, {
      label: "Timing belt",
      intervalDistance: "5000",
      lastDoneOdometer: "10000",
    });
    const row = reminderRuleRow(page, "Timing belt");
    const status = (
      key: "reminderStatusNotEnoughData" | "reminderStatusOnTrack" | "reminderStatusOverdue",
    ) => row.getByText(t(key), { exact: true });
    await expect(status("reminderStatusNotEnoughData")).toBeVisible();

    await goToView(page, "fuel");
    await addFuelRecord(page, {
      date: isoDaysAgo(1),
      odometer: "12000",
      volume: "10",
      cost: "15",
    });
    await goToView(page, "reminders");
    await expect(status("reminderStatusOnTrack")).toBeVisible();

    await goToView(page, "service");
    await addServiceRecord(page, {
      date: isoDaysAgo(0),
      description: "Inspection",
      odometer: "16000",
    });
    await goToView(page, "reminders");
    await expect(status("reminderStatusOverdue")).toBeVisible();

    await goToView(page, "service");
    await serviceRecordRow(page, "Inspection").getByRole("button", {
      name: t("deleteRecord"),
    }).click();
    await goToView(page, "reminders");
    await expect(status("reminderStatusOnTrack")).toBeVisible();
  });

  test("a reminder added while the statuses refresh is not dropped", async ({ authedPage: page }) => {
    let release = () => {};
    const added = new Promise<void>((resolve) => release = resolve);
    let held = false;
    await page.route("**/reminder-rules", async (route) => {
      if (held || route.request().method() !== "GET") return route.fallback();
      held = true;
      const response = await route.fetch(); // a list from before the reminder exists
      await added;
      await route.fulfill({ response });
    });
    await goToView(page, "fuel");
    await addFuelRecord(page, { date: isoDaysAgo(1), odometer: "16000", volume: "10", cost: "15" });
    await expect.poll(() => held).toBe(true);

    await goToView(page, "reminders");
    await addReminderRule(page, {
      label: "Timing belt",
      intervalDistance: "5000",
      lastDoneOdometer: "10000",
    });
    const row = reminderRuleRow(page, "Timing belt");
    await expect(row.getByText(t("reminderStatusOverdue"), { exact: true })).toBeVisible();
    const late = page.waitForResponse((res) =>
      res.url().endsWith("/reminder-rules") && res.request().method() === "GET"
    );
    release();
    await (await late).finished();
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
    await expect(row).toBeVisible();
  });

  test("whichever comes first wins (FR-006): overdue by date beats on-track by mileage", async ({ authedPage }) => {
    // Establishes a current odometer reading of 1000 so the mileage side is computable at all.
    await goToView(authedPage, "fuel");
    await addFuelRecord(authedPage, {
      date: isoDaysAgo(1),
      odometer: "1000",
      volume: "10",
      cost: "15",
    });
    await goToView(authedPage, "reminders");
    await addReminderRule(authedPage, {
      label: "Combined - date overdue",
      intervalDays: "30",
      lastDoneDate: isoDaysAgo(40), // due 10 days ago -> overdue by date
      intervalDistance: "1000",
      lastDoneOdometer: "900", // due at 1900 vs current 1000 -> 90% remaining, on track by mileage
    });
    await expect(
      reminderRuleRow(authedPage, "Combined - date overdue").getByText(t("reminderStatusOverdue"), {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("whichever comes first wins (FR-006): overdue by mileage beats on-track by date", async ({ authedPage }) => {
    await goToView(authedPage, "fuel");
    await addFuelRecord(authedPage, {
      date: isoDaysAgo(1),
      odometer: "1000",
      volume: "10",
      cost: "15",
    });
    await goToView(authedPage, "reminders");
    await addReminderRule(authedPage, {
      label: "Combined - mileage overdue",
      intervalDays: "30",
      lastDoneDate: isoDaysAgo(0), // on track by date
      intervalDistance: "200",
      lastDoneOdometer: "700", // due at 900 vs current 1000 -> already past -> overdue by mileage
    });
    await expect(
      reminderRuleRow(authedPage, "Combined - mileage overdue").getByText(
        t("reminderStatusOverdue"),
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("marking an overdue reminder done resets it to on track", async ({ authedPage }) => {
    await addReminderRule(authedPage, {
      label: "Air filter",
      intervalDays: "30",
      lastDoneDate: isoDaysAgo(40),
    });
    const row = reminderRuleRow(authedPage, "Air filter");
    await expect(row.getByText(t("reminderStatusOverdue"), { exact: true })).toBeVisible();

    await row.getByRole("button", { name: t("markReminderDone") }).click();
    await authedPage.getByRole("dialog").getByRole("button", { name: t("serviceComplete") })
      .click();
    await expect(authedPage.getByRole("dialog")).toBeHidden();
    await expect(row.getByText(t("reminderStatusOnTrack"), { exact: true })).toBeVisible();
  });

  test("marking a reminder done auto-logs a service record (spec 049)", async ({ authedPage }) => {
    await addReminderRule(authedPage, {
      label: "Spark plugs",
      intervalDays: "30",
      lastDoneDate: isoDaysAgo(40),
    });
    const row = reminderRuleRow(authedPage, "Spark plugs");
    const doneResponse = authedPage.waitForResponse(
      (res) => res.url().includes("/mark-done") && res.request().method() === "POST",
    );
    await row.getByRole("button", { name: t("markReminderDone") }).click();
    const dialog = authedPage.getByRole("dialog");
    await dialog.getByLabel(t("costLabel")).fill("125.75");
    await dialog.getByLabel(t("notesLabel")).fill("New plugs");
    await dialog.getByRole("button", { name: t("serviceComplete") }).click();
    expect((await doneResponse).ok()).toBeTruthy();
    await goToView(authedPage, "service");

    const record = serviceRecordRow(authedPage, "Spark plugs");
    await expect(record).toBeVisible();
    await expect(record).toContainText("New plugs");
    await expect(record).toContainText("125.75");
  });

  test("deleting a reminder removes it from the list", async ({ authedPage }) => {
    await addReminderRule(authedPage, {
      label: "Cabin filter",
      intervalDays: "30",
      lastDoneDate: isoDaysAgo(0),
    });
    const row = reminderRuleRow(authedPage, "Cabin filter");
    await expect(row).toBeVisible();

    await row.getByRole("button", { name: t("deleteReminderRule") }).click();
    await expect(authedPage.getByText("Cabin filter", { exact: true })).toHaveCount(0);
    await expect(authedPage.getByText(t("noReminderRulesYet"))).toBeVisible();
  });

  test("selecting a reminder in Service links the receipt and advances mileage", async ({ authedPage: page }) => {
    await addReminderRule(page, {
      label: "Oil filter",
      intervalDistance: "8000",
      lastDoneOdometer: "40000",
    });
    await goToView(page, "service");
    await page.getByRole("combobox", { name: t("serviceLink"), exact: true }).selectOption({
      label: "Oil filter",
    });
    await page.getByLabel(t("odometerLabel")).fill("49000");
    await page.locator("form input[type=file]").setInputFiles({
      name: "filter.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await page.getByRole("button", { name: t("serviceComplete") }).click();
    await expect(serviceRecordRow(page, "Oil filter").getByRole("link")).toBeVisible();
    await goToView(page, "reminders");
    await expect(reminderRuleRow(page, "Oil filter")).toContainText("57000 km");
  });
});
