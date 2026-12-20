import { expect, test } from "../support/dev-session.ts";
import { t } from "../support/app.ts";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync("../.release-please-manifest.json", "utf8"));

const repo = "https://github.com/iumalabs/odograph";
const tag = "v" + manifest["."];

test("landing and docs link to the current release and its source", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  const links = [
    [tag, "releases/tag/" + tag],
    ["AGPL-3.0", "blob/" + tag + "/LICENSE"],
    [t("footerSource"), "tree/" + tag],
    [t("footerIssue"), "issues/new"],
  ] as const;
  for (const [name, path] of links) {
    const link = footer.getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("href", repo + "/" + path);
    await expect(link).toHaveAttribute("target", "_blank");
  }
  await page.getByRole("button", { name: t("landingDocsLink") }).click();
  await expect(footer.getByText(tag)).toBeVisible();
});

test("mobile footer fits above the bottom navigation in Russian", async ({ authedPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: t("languageToggleToRu"), exact: true }).click();
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByText("Исходный код")).toBeVisible();
  await footer.scrollIntoViewIfNeeded();
  await expect(footer).toBeInViewport({ ratio: 1 });
  const bounds = await footer.boundingBox();
  const nav = await page.locator(".app-nav").boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(nav!.y);
  expect(await footer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(page.getByText(tag, { exact: true })).toHaveCount(1);
});
