import * as Sentry from "@sentry/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportViewError } from "../../src/client/report-view-error";

describe("reportViewError (specs/054-error-monitoring FR-001, issue #358)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function isReported(error: Error, online: boolean): boolean {
    const capture = vi.spyOn(Sentry, "captureReactException").mockReturnValue("id");
    capture.mockClear();
    reportViewError(error, { componentStack: "\n    at DashboardView" }, online);
    return capture.mock.calls.length === 1 && capture.mock.calls[0]?.[0] === error;
  }

  it("reports a crash inside a screen, online or offline", () => {
    const crash = new TypeError("Cannot read properties of undefined (reading 'cost')");
    expect(isReported(crash, true)).toBe(true);
    expect(isReported(crash, false)).toBe(true);
  });

  it.each([
    "Failed to fetch dynamically imported module: https://odograph.example/assets/View.js",
    "error loading dynamically imported module: https://odograph.example/assets/View.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/View.css",
  ])("reports a failed screen download only while online: %s", (message) => {
    const error = new TypeError(message);
    expect(isReported(error, false)).toBe(false);
    expect(isReported(error, true)).toBe(true);
  });
});
