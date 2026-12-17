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

function style(page: Page, r: number, c: number): Promise<{ border?: boolean; bt?: boolean; br?: boolean; bb?: boolean; bl?: boolean } | null> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { style: (r: number, c: number) => { border?: boolean; bt?: boolean; br?: boolean; bb?: boolean; bl?: boolean } | null } }).__sheet.style(r, c), [r, c]);
}

test("the border menu draws the outside of a range", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.locator("#border").click();
  await page.locator("#border-pop").getByRole("menuitem", { name: "Outer border" }).click();
  await expect.poll(() => style(page, 0, 0)).toEqual({ bt: true, bl: true });
  expect(await style(page, 0, 1)).toEqual({ bt: true, br: true });
  expect(await style(page, 1, 0)).toEqual({ bb: true, bl: true });
  expect(await style(page, 1, 1)).toEqual({ bb: true, br: true });
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#border").click();
  await page.locator("#border-pop").getByRole("menuitem", { name: "All borders" }).click();
  await expect.poll(() => style(page, 0, 0)).toEqual({ border: true });
  expect(await style(page, 0, 1)).toEqual({ bt: true, br: true });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.locator("#border").click();
  await page.locator("#border-pop").getByRole("menuitem", { name: "Inner borders" }).click();
  await expect.poll(() => style(page, 0, 0)).toEqual({ br: true, bb: true });
  expect(await style(page, 0, 1)).toEqual({ bb: true });
  expect(await style(page, 1, 0)).toEqual({ br: true });
  expect(await style(page, 1, 1)).toBeNull();
});

test("Alt+Shift adds one side and clear removes it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.press("Alt+Shift+Digit1");
  await expect.poll(() => style(page, 0, 0)).toEqual({ bt: true });
  await page.keyboard.press("Alt+Shift+Digit2");
  await expect.poll(() => style(page, 0, 0)).toEqual({ bt: true, br: true });
  await page.keyboard.press("Alt+Shift+Digit6");
  await expect.poll(() => style(page, 0, 0)).toBeNull();
  await page.keyboard.press("Control+z");
  await expect.poll(() => style(page, 0, 0)).toEqual({ bt: true, br: true });
});

test("a phone can set the top border", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "format");
  await page.locator("[data-pop=format] [data-act=border-top]").click();
  await expect.poll(() => style(page, 0, 0)).toEqual({ bt: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#toolbar-more").click();
  await page.locator("#border").click();
  await expect(page.locator("#border-pop")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
