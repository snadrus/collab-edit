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

test("a loan payment formula shows the monthly amount", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("=PMT(0.08/12,10,10000)");
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 0, 0)).toBe("-1037.032089");
});

test("a net present value stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("=NPV(0.1,-10000,3000,4200,6800)");
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 0, 0)).toBe("1188.443412");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
