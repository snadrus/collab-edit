import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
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

test("zoom scales the grid and a click still hits the right cell", async ({ page }) => {
  await newSheet(page);
  await page.locator("#zoom").selectOption("1.5");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("left");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 0)).toBe("left");
  expect(await raw(page, 0, 1)).toBe("");
  await openMenu(page, "view");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Zoom 100%", exact: true }).click();
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("right");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 1)).toBe("right");
});

test("zoom stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "view");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Zoom 50%", exact: true }).click();
  await page.locator("#grid").click({ position: { x: 30, y: 18 } });
  await page.keyboard.type("half");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 0)).toBe("half");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
