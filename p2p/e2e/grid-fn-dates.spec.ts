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

test("WEEKNUM of January 1 2026 is 1", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("=WEEKNUM(DATE(2026,1,1))");
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 0, 0)).toBe("1");
});

test("a date formula stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type('=DATEDIF(DATE(2020,1,15),DATE(2023,4,10),"M")');
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 0, 0)).toBe("38");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
