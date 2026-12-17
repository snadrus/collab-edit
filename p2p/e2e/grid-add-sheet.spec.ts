import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function names(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __sheet: { sheetNames: () => string[] } }).__sheet.sheetNames());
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

test("insert sheet and Shift+F11 add a sheet and switch to it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await openMenu(page, "insert");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Sheet", exact: true }).click();
  await expect(page.locator("#tabs button.sheet.on")).toHaveText("Sheet2");
  expect(await names(page)).toEqual(["Sheet1", "Sheet2"]);
  await page.keyboard.press("Shift+F11");
  await expect(page.locator("#tabs button.sheet.on")).toHaveText("Sheet3");
  expect(await names(page)).toEqual(["Sheet1", "Sheet2", "Sheet3"]);
  await page.locator("#tabs button.sheet", { hasText: "Sheet1" }).click();
  expect(await page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0))).toBe("keep");
});

test("insert sheet stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "insert");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Sheet", exact: true }).click();
  await expect(page.locator("#tabs button.sheet.on")).toHaveText("Sheet2");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
