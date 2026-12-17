import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function style(page: Page, r: number, c: number): Promise<{ font?: string; size?: number } | null> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { style: (r: number, c: number) => { font?: string; size?: number } | null } }).__sheet.style(r, c), [r, c]);
}

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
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

test("the toolbar sets a cell font and size", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#font").selectOption("Georgia");
  await page.locator("#size").selectOption("18");
  expect(await raw(page, 0, 0)).toBe("hello");
  expect(await style(page, 0, 0)).toMatchObject({ font: "Georgia", size: 18 });
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect((await style(page, 0, 0))?.size).toBeUndefined();
  expect((await style(page, 0, 0))?.font).toBe("Georgia");
  await page.keyboard.press("Control+z");
  expect((await style(page, 0, 0))?.font).toBeUndefined();
});

test("format menu font and size stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Font Georgia", exact: true }).click();
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Size 18", exact: true }).click();
  expect(await raw(page, 0, 0)).toBe("hello");
  expect(await style(page, 0, 0)).toMatchObject({ font: "Georgia", size: 18 });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
