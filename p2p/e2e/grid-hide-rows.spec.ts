import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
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

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
}

function rowHeight(page: Page, r: number): Promise<number> {
  return page.evaluate((r) => (window as unknown as { __sheet: { rowHeight: (r: number) => number } }).__sheet.rowHeight(r), r);
}

function colWidth(page: Page, c: number): Promise<number> {
  return page.evaluate((c) => (window as unknown as { __sheet: { colWidth: (c: number) => number } }).__sheet.colWidth(c), c);
}

test("the row header hides a row and undo brings it back", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await page.keyboard.type("gone");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ button: "right", position: { x: 20, y: 60 } });
  await page.locator("#header-menu").getByRole("menuitem", { name: "Hide" }).click();
  await expect.poll(() => rowHeight(page, 1)).toBe(0);
  expect(await raw(page, 1, 0)).toBe("gone");
  expect(await rowHeight(page, 0)).toBeGreaterThan(0);
  await page.keyboard.press("Control+z");
  await expect.poll(() => rowHeight(page, 1)).toBeGreaterThan(0);
});

test("the column header hides a column and view brings it back", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("left");
  await page.keyboard.press("Tab");
  await page.keyboard.type("right");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ button: "right", position: { x: 180, y: 10 } });
  await page.locator("#header-menu").getByRole("menuitem", { name: "Hide" }).click();
  await expect.poll(() => colWidth(page, 1)).toBe(0);
  expect(await raw(page, 0, 1)).toBe("right");
  await openMenu(page, "view");
  await page.locator("[data-pop=view] [data-act=unhide-cols]").click();
  await expect.poll(() => colWidth(page, 1)).toBeGreaterThan(0);
});

test("hiding a row stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("phone");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ button: "right", position: { x: 20, y: 40 } });
  await expect(page.locator("#header-menu")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#header-menu").getByRole("menuitem", { name: "Hide" }).click();
  await expect.poll(() => rowHeight(page, 0)).toBe(0);
  expect(await raw(page, 0, 0)).toBe("phone");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
