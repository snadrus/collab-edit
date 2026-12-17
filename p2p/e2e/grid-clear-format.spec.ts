import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function style(page: Page, r: number, c: number): Promise<{ b?: boolean } | null> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { style: (r: number, c: number) => { b?: boolean } | null } }).__sheet.style(r, c), [r, c]);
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

test("clear formatting keeps the values and drops the styles", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("left");
  await page.keyboard.press("Tab");
  await page.keyboard.type("right");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#bold").click();
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.locator("#bold").click();
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.down("Shift");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.up("Shift");
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Clear formatting", exact: true }).click();
  expect(await raw(page, 0, 0)).toBe("left");
  expect(await raw(page, 0, 1)).toBe("right");
  expect(await style(page, 0, 0)).toBeNull();
  expect(await style(page, 0, 1)).toBeNull();
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect(await style(page, 0, 0)).toMatchObject({ b: true });
  expect(await style(page, 0, 1)).toMatchObject({ b: true });
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.down("Shift");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.up("Shift");
  await page.keyboard.press("Control+\\");
  expect(await raw(page, 0, 0)).toBe("left");
  expect(await style(page, 0, 0)).toBeNull();
  expect(await style(page, 0, 1)).toBeNull();
});

test("clear formatting stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("kept");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#bold").click();
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Clear formatting", exact: true }).click();
  expect(await raw(page, 0, 0)).toBe("kept");
  expect(await style(page, 0, 0)).toBeNull();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
