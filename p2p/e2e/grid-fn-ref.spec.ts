import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function display(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(r, c), [r, c]);
}

test("ROW and COLUMN report the cell that holds the formula", async ({ page }) => {
  await newSheet(page);
  await page.locator("#grid").click({ position: { x: 180, y: 88 } });
  await page.keyboard.type("=ROW()&COLUMN()");
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 2, 1)).toBe("32");
});

test("a reference formula stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("=COLUMN()");
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 0, 0)).toBe("1");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
