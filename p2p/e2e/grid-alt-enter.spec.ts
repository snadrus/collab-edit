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

test("alt enter keeps a line break in the cell", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Alt+Enter");
  await page.keyboard.type("there");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("hello\nthere");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await expect(page.locator("#formula")).toHaveValue("hello\nthere");
  await page.keyboard.press("Control+z");
  await expect.poll(() => raw(page, 0, 0)).toBe("");
});

test("alt enter stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("one");
  await page.keyboard.press("Alt+Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("one\ntwo");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await expect(page.locator("#formula")).toHaveValue("one\ntwo");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
