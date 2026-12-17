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

test("RAND draws a fraction and keeps it while the sheet is unchanged", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("=RAND()");
  await page.keyboard.press("Enter");
  let shown = "";
  await expect.poll(async () => {
    shown = await display(page, 0, 0);
    const n = Number(shown);
    return Number.isFinite(n) && n >= 0 && n < 1 ? shown : "";
  }).not.toBe("");
  expect(await display(page, 0, 0)).toBe(shown);
});

test("RANDBETWEEN stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("=RANDBETWEEN(1,6)");
  await page.keyboard.press("Enter");
  let shown = "";
  await expect.poll(async () => {
    shown = await display(page, 0, 0);
    const n = Number(shown);
    return Number.isInteger(n) && n >= 1 && n <= 6 ? shown : "";
  }).not.toBe("");
  expect(await display(page, 0, 0)).toBe(shown);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
