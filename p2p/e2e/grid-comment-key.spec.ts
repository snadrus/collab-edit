import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0));
}

test("Ctrl+Alt+M comments on the active cell", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("here");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Control+Alt+M");
  const box = page.getByRole("textbox", { name: "Comment" });
  await expect(box).toBeVisible();
  await expect(page.locator("#thread-list")).toContainText("Comment on A1");
  await box.fill("Check this");
  await page.locator("#thread-list").getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.locator("#thread-list article.note")).toContainText("Check this");
  await expect(page.locator("#thread-list article.note")).toContainText("A1");
  expect(await raw(page)).toBe("here");
});

test("Ctrl+Alt+M stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.press("Control+Alt+M");
  await expect(page.getByRole("textbox", { name: "Comment" })).toBeVisible();
  await expect(page.locator("#thread-list")).toContainText("Comment on A1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
