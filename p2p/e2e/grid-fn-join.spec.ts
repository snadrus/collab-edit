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

test("JOIN combines a column with a delimiter", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("North");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Blue");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Large");
  await page.keyboard.press("Enter");
  await page.keyboard.type('=JOIN(" / ",A1:A3)');
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 3, 0)).toBe("North / Blue / Large");
});

test("JOIN stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("North");
  await page.keyboard.press("Enter");
  await page.keyboard.type("East");
  await page.keyboard.press("Enter");
  await page.keyboard.type('=JOIN("-",A1:A2)');
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 2, 0)).toBe("North-East");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
