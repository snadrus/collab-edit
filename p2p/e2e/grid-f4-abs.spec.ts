import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
}

test("F4 cycles a reference and Enter keeps it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("=A1+B2");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.locator("#formula").press("F4");
  await expect(page.locator("#formula")).toHaveValue("=$A$1+B2");
  await page.locator("#formula").press("F4");
  await expect(page.locator("#formula")).toHaveValue("=A$1+B2");
  await page.locator("#formula").press("F4");
  await expect(page.locator("#formula")).toHaveValue("=$A1+B2");
  await page.locator("#formula").press("F4");
  await expect(page.locator("#formula")).toHaveValue("=A1+B2");
  await page.keyboard.press("End");
  await page.keyboard.press("F4");
  await expect(page.locator("#formula")).toHaveValue("=A1+$B$2");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 0)).toBe("=A1+$B$2");
});

test("F4 stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("=A1");
  await page.locator("#formula").press("F4");
  await expect(page.locator("#formula")).toHaveValue("=$A$1");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 0)).toBe("=$A$1");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
