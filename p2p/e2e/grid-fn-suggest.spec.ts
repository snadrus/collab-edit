import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

test("typing =su offers SUM and Enter inserts it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("=su");
  const pop = page.locator("#fn-pop");
  await expect(pop).toBeVisible();
  await expect(pop).toContainText("SUM(range)");
  await page.keyboard.press("Enter");
  await expect(page.locator("#formula")).toHaveValue("=SUM(");
  await expect(pop).toBeHidden();
});

test("function suggestions stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("=su");
  const box = await page.locator("#fn-pop").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
