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

function formatOf(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { style: (r: number, c: number) => { format?: string } | null } }).__sheet.style(r, c)?.format || "", [r, c]);
}

test("the semicolon chords insert a date, a time, and both", async ({ page }) => {
  await newSheet(page);
  const today = await page.evaluate(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  });
  await page.keyboard.press("Control+Semicolon");
  expect(await display(page, 0, 0)).toBe(today);
  expect(await formatOf(page, 0, 0)).toBe("date");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.press("Control+Shift+Semicolon");
  expect(await display(page, 0, 1)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  expect(await formatOf(page, 0, 1)).toBe("time");
  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await page.keyboard.press("Control+Alt+Shift+Semicolon");
  expect(await display(page, 0, 2)).toMatch(new RegExp("^" + today.replace(/-/g, "\\-") + " \\d{2}:\\d{2}$"));
  expect(await formatOf(page, 0, 2)).toBe("datetime");
});

test("the date and time chord stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.press("Control+Alt+Shift+Semicolon");
  expect(await formatOf(page, 0, 0)).toBe("datetime");
  expect(await display(page, 0, 0)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
