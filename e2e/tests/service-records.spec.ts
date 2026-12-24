import { expect, test } from "../support/dev-session.ts";
import {
  addServiceRecord,
  addVehicle,
  goToView,
  selectVehicle,
  serviceForm,
  serviceRecordRow,
  t,
} from "../support/app.ts";

test.describe("service record CRUD & duplicate detection (specs 007, 010)", () => {
  test.beforeEach(async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Service Test Car", odometerUnit: "km" });
    await selectVehicle(authedPage, "Service Test Car");
    await goToView(authedPage, "service");
  });

  test("keeps two receipts offline and restores their links after reload", async ({ authedPage: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const form = serviceForm(page);
    await form.getByLabel(t("serviceDescriptionLabel")).fill("New brakes");
    await form.getByLabel(t("costLabel")).fill("345.50");
    await form.getByLabel(t("odometerLabel")).fill("64000");
    await form.locator('input[type="file"]').setInputFiles(
      ["a.pdf", "b.pdf"].map((name) => ({
        name,
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\n" + name),
      })),
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBeTruthy();
    await page.context().setOffline(true);
    await form.getByRole("button", { name: t("addServiceRecord") }).click();
    const row = serviceRecordRow(page, "New brakes");
    await expect(row).toBeVisible();
    const saved = page.waitForResponse((res) =>
      res.url().endsWith("/service-records") && res.request().method() === "POST"
    );
    await page.context().setOffline(false);
    expect((await saved).ok()).toBeTruthy();
    await expect(row.getByRole("link")).toHaveCount(2, { timeout: 15000 });
    await page.reload();
    await expect(row.getByRole("link")).toHaveCount(2, { timeout: 15000 });
  });

  // Uses real server responses: a mocked rejection never reaches the server's idempotency ledger,
  // which is what used to block the retry (issue #349).
  test("retrying a rejected edit works once the record exists again", async ({ authedPage: page }) => {
    await addServiceRecord(page, { date: "2026-06-01", description: "Belt" });
    const { vehicles } = await (await page.request.get("/api/v1/vehicles")).json();
    const listUrl = `/api/v1/vehicles/${vehicles[0].id}/service-records`;
    const [{ id }] = Object.values(await (await page.request.get(listUrl)).json())[0] as {
      id: string;
    }[];

    await page.context().setOffline(true);
    await serviceRecordRow(page, "Belt").getByRole("button", { name: t("editRecord") }).click();
    const save = page.getByRole("button", { name: t("saveEdit"), exact: true });
    await save.locator("xpath=ancestor::*[.//input][1]").getByLabel(t("serviceDescriptionLabel"))
      .fill("Belt and pulley");
    await save.click();
    await page.request.delete(`/api/v1/service-records/${id}`);
    await page.context().setOffline(false);
    await goToView(page, "review");
    const rejected = page.getByText(/Belt and pulley/);
    const retry = page.getByRole("button", { name: t("retryAction"), exact: true });
    await expect(rejected).toBeVisible();

    // Still missing, so the retry is refused again.
    const refused = page.waitForResponse((res) => res.request().method() === "PATCH");
    await retry.click();
    expect((await refused).status()).toBe(404);
    await expect(rejected).toBeVisible();

    await page.request.post(listUrl, {
      data: { id, serviceDate: "2026-06-01", description: "Belt" },
    });
    const accepted = page.waitForResponse((res) => res.request().method() === "PATCH");
    await retry.click();
    expect((await accepted).status()).toBe(200);
    await expect(page.getByText(t("syncReviewEmpty"))).toBeVisible();
    const record = await (await page.request.get(`/api/v1/service-records/${id}`)).json();
    expect(record.description).toBe("Belt and pulley");
  });

  test("adding a record with required fields shows it in the history", async ({ authedPage }) => {
    await expect(authedPage.getByText(t("noServiceRecordsYet"))).toBeVisible();
    await addServiceRecord(authedPage, { date: "2026-01-15", description: "Oil change" });
    await expect(authedPage.getByText(t("noServiceRecordsYet"))).toHaveCount(0);
    await expect(serviceRecordRow(authedPage, "Oil change")).toContainText("2026-01-15");
  });

  test("a second record with the same date and description is flagged a possible duplicate", async ({ authedPage }) => {
    await addServiceRecord(authedPage, { date: "2026-02-01", description: "Brake pads" });
    await addServiceRecord(authedPage, { date: "2026-02-01", description: "Brake pads" });

    const rows = authedPage.getByText("Brake pads", { exact: true });
    await expect(rows).toHaveCount(2);
    // Exactly one of the two rows carries the duplicate flag — the original never does.
    await expect(authedPage.getByText(t("possibleDuplicateLabel"))).toHaveCount(1);
    await expect(authedPage.getByRole("button", { name: t("dismissDuplicate") })).toHaveCount(1);
  });

  test("a different description on the same date is not flagged (description must match too)", async ({ authedPage }) => {
    await addServiceRecord(authedPage, { date: "2026-03-01", description: "Tire rotation" });
    await addServiceRecord(authedPage, { date: "2026-03-01", description: "Cabin air filter" });
    await expect(authedPage.getByText(t("possibleDuplicateLabel"))).toHaveCount(0);
  });

  test("dismissing a duplicate flag clears the badge", async ({ authedPage }) => {
    await addServiceRecord(authedPage, { date: "2026-04-01", description: "Coolant flush" });
    await addServiceRecord(authedPage, { date: "2026-04-01", description: "Coolant flush" });
    await expect(authedPage.getByText(t("possibleDuplicateLabel"))).toHaveCount(1);

    await authedPage.getByRole("button", { name: t("dismissDuplicate") }).click();
    await expect(authedPage.getByText(t("possibleDuplicateLabel"))).toHaveCount(0);
    await expect(authedPage.getByRole("button", { name: t("dismissDuplicate") })).toHaveCount(0);
  });

  test("the same date and description on a DIFFERENT vehicle is not flagged (duplicate detection is per-vehicle)", async ({ authedPage }) => {
    await addServiceRecord(authedPage, { date: "2026-07-01", description: "Spark plugs" });

    await goToView(authedPage, "garage");
    await addVehicle(authedPage, { name: "Second Car", odometerUnit: "km" });
    await selectVehicle(authedPage, "Second Car");
    await goToView(authedPage, "service");
    await addServiceRecord(authedPage, { date: "2026-07-01", description: "Spark plugs" });

    await expect(authedPage.getByText(t("possibleDuplicateLabel"))).toHaveCount(0);
  });

  test("uploading a valid attachment shows it on the record", async ({ authedPage }) => {
    await addServiceRecord(authedPage, { date: "2026-05-01", description: "Wiper blades" });
    const row = serviceRecordRow(authedPage, "Wiper blades");
    await row.getByRole("button", { name: t("attachmentUploadLabel") }).click();

    // Minimal valid 1x1 PNG (magic bytes 89 50 4E 47 0D 0A 1A 0A + IHDR/IDAT/IEND) — the server
    // detects type by signature, not Content-Type (constitution Principle V, FR-010).
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await row.locator('input[type="file"]').setInputFiles({
      name: "receipt.png",
      mimeType: "image/png",
      buffer: png,
    });
    await expect(row.getByText(`${t("uploadAttachment")} ✓`)).toBeVisible();
    await expect(row.getByText(/KB$/)).toBeVisible();
  });

  test("editing a service record updates its fields and returns to the display view (issue #49)", async ({ authedPage }) => {
    await addServiceRecord(authedPage, { date: "2026-08-01", description: "Battery check" });
    const row = serviceRecordRow(authedPage, "Battery check");
    await row.getByRole("button", { name: t("editRecord"), exact: true }).click();

    // The edit form is inline in the row — scope through the Save button's own container (two
    // hops up, past the action-buttons wrapper), same pattern create forms use, since "Date"/
    // "Description" here are the same label text the create form below also uses.
    // Editing swaps the row's whole non-editing branch (its description text included) for the
    // edit form, so `row` — anchored on that now-gone text — can't be used to reach into the
    // form. Scope through the page-level Save button instead (two hops up, past the
    // action-buttons wrapper, same pattern create forms use) — unambiguous since only one row
    // is ever mid-edit at a time in these tests.
    const editForm = authedPage.getByRole("button", { name: t("saveEdit"), exact: true })
      .locator("..").locator("..");
    await editForm.getByLabel(t("serviceDescriptionLabel"), { exact: true }).fill(
      "Battery replaced",
    );
    await editForm.getByRole("button", { name: t("saveEdit"), exact: true }).click();

    await expect(authedPage.getByRole("button", { name: t("saveEdit") })).toHaveCount(0);
    await expect(authedPage.getByText("Battery replaced", { exact: true })).toBeVisible();
    await expect(authedPage.getByText("Battery check", { exact: true })).toHaveCount(0);
  });

  test("cancelling a service record edit discards the draft", async ({ authedPage }) => {
    await addServiceRecord(authedPage, { date: "2026-08-02", description: "Headlight bulb" });
    const row = serviceRecordRow(authedPage, "Headlight bulb");
    await row.getByRole("button", { name: t("editRecord"), exact: true }).click();

    // Editing swaps the row's whole non-editing branch (its description text included) for the
    // edit form, so `row` — anchored on that now-gone text — can't be used to reach into the
    // form. Scope through the page-level Save button instead (two hops up, past the
    // action-buttons wrapper, same pattern create forms use) — unambiguous since only one row
    // is ever mid-edit at a time in these tests.
    const editForm = authedPage.getByRole("button", { name: t("saveEdit"), exact: true })
      .locator("..").locator("..");
    await editForm.getByLabel(t("serviceDescriptionLabel"), { exact: true }).fill(
      "Discarded draft",
    );
    await editForm.getByRole("button", { name: t("cancelEdit"), exact: true }).click();

    await expect(authedPage.getByRole("button", { name: t("saveEdit") })).toHaveCount(0);
    await expect(authedPage.getByText("Discarded draft", { exact: true })).toHaveCount(0);
    await expect(authedPage.getByText("Headlight bulb", { exact: true })).toBeVisible();
  });

  test("deleting a service record removes it from the history (issue #49)", async ({ authedPage }) => {
    await addServiceRecord(authedPage, { date: "2026-08-03", description: "Cabin filter swap" });
    const row = serviceRecordRow(authedPage, "Cabin filter swap");
    await expect(row).toBeVisible();

    await row.getByRole("button", { name: t("deleteRecord"), exact: true }).click();

    await expect(authedPage.getByText("Cabin filter swap", { exact: true })).toHaveCount(0);
    await expect(authedPage.getByText(t("noServiceRecordsYet"))).toBeVisible();
  });
});
