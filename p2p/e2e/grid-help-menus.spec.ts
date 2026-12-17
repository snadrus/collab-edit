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

test("Ctrl+/ lists Ctrl+B, and Alt+/ runs Freeze up to here", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.press("Control+/");
  await expect(page.locator("#dialog")).toContainText("Ctrl+B");
  await page.keyboard.press("Escape");
  await page.locator("#grid").click({ position: { x: 180, y: 64 } });
  await page.keyboard.press("Alt+/");
  await page.locator("#menu-search-q").fill("freeze");
  await page.keyboard.press("Enter");
  const frozen = await page.evaluate(() => (window as unknown as { __sheet: { freeze: () => { r: number; c: number } } }).__sheet.freeze());
  expect(frozen).toEqual({ r: 1, c: 1 });
});

test("Ctrl+` shows the formula and then the value", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("=A1*2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.press("Control+`");
  await expect.poll(() => display(page, 0, 1)).toBe("=A1*2");
  await page.keyboard.press("Control+`");
  await expect.poll(() => display(page, 0, 1)).toBe("4");
});

test("arrow keys run the third File item", async ({ page }) => {
  await newSheet(page);
  await openMenu(page, "file");
  const download = page.waitForEvent("download");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
});

test("sheet keys move between tabs and insert a sheet", async ({ page }) => {
  await newSheet(page);
  await page.getByRole("button", { name: "Add sheet" }).click();
  await page.locator("button.sheet", { hasText: "Sheet1" }).click();
  await page.keyboard.press("Control+Shift+PageDown");
  await expect(page.locator("button.sheet.on")).toHaveText("Sheet2");
  await page.keyboard.press("Shift+F11");
  await expect(page.locator("button.sheet")).toHaveCount(3);
});

test("menu search stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.press("Alt+/");
  const box = await page.locator("#menu-search").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
