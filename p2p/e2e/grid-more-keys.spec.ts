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

test("the remaining chords scroll, open, border, and compact", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("here");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.evaluate(() => (window as unknown as { __sheet: { scrollToRow: (r: number) => void } }).__sheet.scrollToRow(80));
  const before = await page.evaluate(() => (document.querySelector("#stage") as HTMLElement).scrollTop);
  expect(before).toBeGreaterThan(100);
  await page.keyboard.press("Control+Backspace");
  const after = await page.evaluate(() => (document.querySelector("#stage") as HTMLElement).scrollTop);
  expect(after).toBeLessThan(before);
  expect(await raw(page)).toBe("here");
  await expect(page.locator("#namebox")).toHaveText("A1");

  await page.keyboard.press("Alt+Shift+7");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { border?: boolean } | null } }).__sheet.style(0, 0)?.border === true)).toBe(true);
  await page.keyboard.press("Alt+Shift+6");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { border?: boolean } | null } }).__sheet.style(0, 0)?.border === true)).toBe(false);
  expect(await raw(page)).toBe("here");

  await page.keyboard.press("Control+o");
  await expect(page.locator("#dialog")).toBeVisible();
  await expect(page.locator("#dialog h2")).toHaveText("Open");
  await page.locator("#dlg-close").click();

  await page.keyboard.press("Control+Alt+Shift+H");
  await expect(page.locator("#history")).toBeVisible();
  await expect(page.locator("#history h3")).toHaveText("Versions");

  await page.keyboard.press("Control+Shift+F");
  await expect(page.locator(".menubar")).toBeHidden();
  await page.keyboard.press("Control+Shift+F");
  await expect(page.locator(".menubar")).toBeVisible();
});

test("compact controls stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.press("Control+Shift+F");
  await expect(page.locator(".menubar")).toBeHidden();
  await page.keyboard.press("Control+Alt+Shift+H");
  await expect(page.locator("#history")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press("Control+Shift+F");
  await expect(page.locator(".menubar")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
