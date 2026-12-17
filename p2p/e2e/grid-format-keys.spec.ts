import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function display(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([rr, cc]) => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(rr, cc), [r, c]);
}

async function enterAt(page: Page, x: number, value: string): Promise<void> {
  await page.locator("#grid").click({ position: { x, y: 40 } });
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x, y: 40 } });
}

test("Ctrl+Shift+1 through 6 format the cell", async ({ page }) => {
  await newSheet(page);
  await enterAt(page, 80, "1234");
  await page.keyboard.press("Control+Shift+Digit6");
  await expect.poll(() => display(page, 0, 0)).toBe("1.23E+03");
  await page.keyboard.press("Control+Shift+Digit1");
  await expect.poll(() => display(page, 0, 0)).toBe("1234.00");
  await page.keyboard.press("Control+Shift+Digit4");
  await expect.poll(() => display(page, 0, 0)).toBe("$1,234.00");
  await enterAt(page, 180, "0.5");
  await page.keyboard.press("Control+Shift+Digit2");
  await expect.poll(() => display(page, 0, 1)).toBe("12:00:00");
  await page.keyboard.press("Control+Shift+Digit5");
  await expect.poll(() => display(page, 0, 1)).toBe("50%");
  await enterAt(page, 280, "1");
  await page.keyboard.press("Control+Shift+Digit3");
  await expect.poll(() => display(page, 0, 2)).toBe("1899-12-31");
});

test("a format shortcut stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await enterAt(page, 80, "1234");
  await page.keyboard.press("Control+Shift+Digit6");
  await expect.poll(() => display(page, 0, 0)).toBe("1.23E+03");
  await page.keyboard.press("Control+Shift+Digit3");
  await expect.poll(() => display(page, 0, 0)).toBe("1903-05-18");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
