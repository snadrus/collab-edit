import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function colWidth(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __sheet: { colWidth: (c: number) => number } }).__sheet.colWidth(0));
}

function rowHeight(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __sheet: { rowHeight: (r: number) => number } }).__sheet.rowHeight(0));
}

async function openMenu(page: Page, name: string): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="${name}"]`);
  const box = await btn.boundingBox();
  const vw = page.viewportSize()?.width ?? 1440;
  if (box && box.width > 0 && box.x >= -1 && box.x + box.width <= vw + 1) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-open-menu="${name}"]`).click();
}

test("column width fits the text and a typed size replaces it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Column width", exact: true }).click();
  await page.locator("#size-fit").click();
  const fitted = await colWidth(page);
  expect(fitted).toBeGreaterThan(140);
  expect(await page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0))).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Column width", exact: true }).click();
  await page.locator("#size-input").fill("60");
  await page.locator("#size-ok").click();
  expect(await colWidth(page)).toBe(60);
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect(await colWidth(page)).toBe(fitted);
});

test("row height stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("tall");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Row height", exact: true }).click();
  await page.locator("#size-input").fill("40");
  await page.locator("#size-ok").click();
  expect(await rowHeight(page)).toBe(40);
  expect(await page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0))).toBe("tall");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
