import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

test("hovering a divide-by-zero cell explains the error", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("=1/0");
  await page.keyboard.press("Enter");
  await page.locator("#grid").hover({ position: { x: 80, y: 40 } });
  const tip = page.locator("#note-pop");
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText("Division by zero.");
  await expect(tip).toHaveClass(/error/);
});

test("an error tooltip stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("=1/0");
  await page.keyboard.press("Enter");
  await page.locator("#grid").hover({ position: { x: 80, y: 40 } });
  const tip = page.locator("#note-pop");
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText("Division by zero.");
  const box = await tip.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
