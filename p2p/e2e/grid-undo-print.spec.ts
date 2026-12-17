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

async function replaceCell(page: Page): Promise<void> {
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
}

test("toolbar undo, redo, and print", async ({ page }) => {
  await newSheet(page);
  await replaceCell(page);
  await page.locator("#undo").click();
  expect(await raw(page)).toBe("one");
  await page.locator("#redo").click();
  expect(await raw(page)).toBe("two");
  await page.locator("#print").click();
  const frame = page.frameLocator("#print-frame");
  await expect(frame.locator("td").first()).toHaveText("two");
  await page.locator("#print-cancel").click();
  await expect(page.locator("#print-box")).toBeHidden();
  expect(await raw(page)).toBe("two");
});

test("undo and print stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await replaceCell(page);
  await expect(page.locator("#undo")).toBeVisible();
  await page.locator("#undo").click();
  expect(await raw(page)).toBe("one");
  await page.locator("#print").click();
  const box = await page.locator("#print-box").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#print-cancel").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
