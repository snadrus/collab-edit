import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

test("ArrowRight announces the next cell", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("42");
  await page.keyboard.press("Tab");
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#grid-live")).toHaveText("B1, 7");
  await expect(page.locator("#stage")).toHaveAttribute("role", "grid");
});

test("the live region stays off screen on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#grid-live")).toHaveText("B1, blank");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
