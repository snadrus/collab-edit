import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0));
}

async function rowNumber(page: Page): Promise<number> {
  const name = await page.locator("#namebox").innerText();
  return Number(name.replace(/\D/g, ""));
}

test("page down and page up move by a screen", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("here");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await expect(page.locator("#namebox")).toHaveText("A1");
  await page.keyboard.press("PageDown");
  const mid = await rowNumber(page);
  expect(mid).toBeGreaterThan(5);
  expect(await raw(page)).toBe("here");
  await page.keyboard.press("PageUp");
  expect(await rowNumber(page)).toBeLessThan(mid);
  await page.keyboard.press("PageUp");
  await expect(page.locator("#namebox")).toHaveText("A1");
  expect(await raw(page)).toBe("here");
});

test("page down stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("here");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("PageDown");
  expect(await rowNumber(page)).toBeGreaterThan(2);
  expect(await raw(page)).toBe("here");
  await page.keyboard.press("PageUp");
  await page.keyboard.press("PageUp");
  await expect(page.locator("#namebox")).toHaveText("A1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
