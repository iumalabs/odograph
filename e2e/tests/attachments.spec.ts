import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { bootstrapDevSession, expect, test } from "../support/dev-session.ts";
import {
  addFuelRecord,
  addServiceRecord,
  addVehicle,
  fuelRecordRow,
  goToView,
  selectVehicle,
  serviceRecordRow,
  t,
} from "../support/app.ts";

// Attachment validation is shared logic duplicated across service-records.ts and fuel-records.ts
// (constitution Principle V, FR-010: type detected by magic bytes, never trusted Content-Type;
// size capped at MAX_ATTACHMENT_BYTES = 10MB). Both happy-path uploads are already covered in
// service-records.spec.ts / fuel-records.spec.ts; these cover the two rejection paths, once per
// record type since the check is implemented per-route rather than in one shared handler.

const NOT_A_REAL_FILE = Buffer.from("this is plain text, not jpeg/png/pdf/webp", "utf-8");
const OVERSIZED_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(10 * 1024 * 1024 + 1),
]);

/**
 * The local Miniflare proxy drops the connection when the Worker answers a 10MB+ POST without
 * reading its body (issue #89), so the server's reply never reaches the browser. The size cap
 * itself is covered by the server tests. This covers what the user sees.
 */
async function rejectAsTooLarge(page: Page): Promise<void> {
  await page.route(
    "**/attachments",
    (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 400, json: { error: "file_too_large" } })
        : route.continue(),
  );
}

test.describe("attachment validation (specs 007, 009, constitution Principle V)", () => {
  test("a service record rejects a file whose bytes don't match any allowed signature", async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Attachment Reject Car", odometerUnit: "km" });
    await selectVehicle(authedPage, "Attachment Reject Car");
    await goToView(authedPage, "service");
    await addServiceRecord(authedPage, { date: "2026-06-01", description: "Brake inspection" });
    const row = serviceRecordRow(authedPage, "Brake inspection");
    await row.getByRole("button", { name: t("attachmentUploadLabel") }).click();
    await row.getByLabel(t("attachmentUploadLabel")).setInputFiles({
      name: "not-a-file.png",
      mimeType: "image/png",
      buffer: NOT_A_REAL_FILE,
    });

    await expect(authedPage.getByRole("alert")).toHaveText(t("attachmentUnsupportedTypeError"));
    await expect(row.getByText(/KB$/)).toHaveCount(0);
  });

  test("a service record rejects a file over the 10MB cap", async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Oversize Car", odometerUnit: "km" });
    await selectVehicle(authedPage, "Oversize Car");
    await goToView(authedPage, "service");
    await addServiceRecord(authedPage, { date: "2026-06-01", description: "Timing belt" });
    const row = serviceRecordRow(authedPage, "Timing belt");
    await rejectAsTooLarge(authedPage);
    await row.getByRole("button", { name: t("attachmentUploadLabel") }).click();
    await row.getByLabel(t("attachmentUploadLabel")).setInputFiles({
      name: "huge.png",
      mimeType: "image/png",
      buffer: OVERSIZED_PNG,
    });

    await expect(authedPage.getByRole("alert")).toHaveText(t("attachmentTooLargeError"));
    await expect(row.getByText(/KB$/)).toHaveCount(0);
  });

  test("a fuel record rejects a file whose bytes don't match any allowed signature", async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Fuel Reject Car", odometerUnit: "km" });
    await selectVehicle(authedPage, "Fuel Reject Car");
    await goToView(authedPage, "fuel");
    await addFuelRecord(authedPage, {
      date: "2026-06-01",
      odometer: "1000",
      volume: "10",
      cost: "15",
    });
    const row = fuelRecordRow(authedPage, "1000");
    await row.getByRole("button", { name: t("attachmentUploadLabel") }).click();
    await row.getByLabel(t("attachmentUploadLabel")).setInputFiles({
      name: "not-a-file.png",
      mimeType: "image/png",
      buffer: NOT_A_REAL_FILE,
    });

    await expect(authedPage.getByRole("alert")).toHaveText(t("attachmentUnsupportedTypeError"));
    await expect(row.getByText(/KB$/)).toHaveCount(0);
  });

  test("a fuel record rejects a file over the 10MB cap", async ({ authedPage }) => {
    await addVehicle(authedPage, { name: "Fuel Oversize Car", odometerUnit: "km" });
    await selectVehicle(authedPage, "Fuel Oversize Car");
    await goToView(authedPage, "fuel");
    await addFuelRecord(authedPage, {
      date: "2026-06-01",
      odometer: "1000",
      volume: "10",
      cost: "15",
    });
    const row = fuelRecordRow(authedPage, "1000");
    await rejectAsTooLarge(authedPage);
    await row.getByRole("button", { name: t("attachmentUploadLabel") }).click();
    await row.getByLabel(t("attachmentUploadLabel")).setInputFiles({
      name: "huge.png",
      mimeType: "image/png",
      buffer: OVERSIZED_PNG,
    });

    await expect(authedPage.getByRole("alert")).toHaveText(t("attachmentTooLargeError"));
    await expect(row.getByText(/KB$/)).toHaveCount(0);
  });
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

// "Take Photo" is offered on touch devices only (issue #251), so these tests emulate a phone. The
// camera app itself can only be checked on a real one.
test.describe("Take Photo on a phone (spec 019)", () => {
  for (const kind of ["service", "fuel"] as const) {
    test(`a ${kind} record attaches a captured photo`, async ({ browser }) => {
      const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
      const context = await browser.newContext({ ...phone, serviceWorkers: "block" });
      await bootstrapDevSession(context);
      const page = await context.newPage();
      await page.goto("/");
      await page.getByText(t("vehiclesHeading")).waitFor();
      await addVehicle(page, { name: "Camera Car", odometerUnit: "km" });
      await selectVehicle(page, "Camera Car");
      await goToView(page, kind);
      if (kind === "service") {
        await addServiceRecord(page, { date: "2026-06-01", description: "Oil change" });
      } else {
        await addFuelRecord(page, { date: "2026-06-01", odometer: "1000", volume: "10", cost: "15" });
      }
      const row = kind === "service"
        ? serviceRecordRow(page, "Oil change")
        : fuelRecordRow(page, "1000");

      await row.getByRole("button", { name: t("takePhotoLabel") }).click();
      const input = row.getByLabel(t("takePhotoLabel"));
      await expect(input).toHaveAttribute("capture", "environment");
      await input.setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: PNG });

      await expect(row.getByText(`${t("uploadAttachment")} ✓`)).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await context.close();
    });
  }
});
