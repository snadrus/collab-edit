import { readFileSync } from "node:fs";
import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

test("File > Download as PDF writes the sheet as a PDF", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("alpha");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0))).toBe("alpha");
  const downloadPromise = page.waitForEvent("download");
  await page.locator(".menu-btn[data-menu=file]").click();
  await page.locator("[data-act=pdf]").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  expect(download.suggestedFilename()).not.toMatch(/\.psgrid$/);
  const text = readFileSync(await download.path(), "latin1");
  expect(text.startsWith("%PDF")).toBe(true);
  expect(text).toContain("alpha");
});

test("on a phone, Download as PDF stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.locator(".menu-btn[data-menu=file]").click();
  const item = page.locator("[data-act=pdf]");
  await expect(item).toBeVisible();
  const box = await item.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
