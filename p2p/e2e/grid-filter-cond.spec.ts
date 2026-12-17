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

function heights(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const sheet = (window as unknown as { __sheet: { rowHeight: (r: number) => number } }).__sheet;
    return [1, 2, 3].map((r) => sheet.rowHeight(r));
  });
}

test("greater than keeps only the larger numbers", async ({ page }) => {
  await newSheet(page);
  for (const value of ["Qty", "4", "10", "3"]) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
  await openMenu(page, "data");
  await page.locator("[data-act=filter]").click();
  await page.getByRole("button", { name: "Filter A" }).click();
  await page.getByLabel("Filter condition").selectOption("gt");
  await page.getByLabel("Condition value").fill("5");
  await expect.poll(() => heights(page)).toEqual([0, 24, 0]);
});

test("a filter condition stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("Qty");
  await page.keyboard.press("Enter");
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await openMenu(page, "data");
  await page.locator("[data-act=filter]").click();
  await page.getByRole("button", { name: "Filter A" }).click();
  const pop = page.locator("#filter-pop");
  await expect(pop).toBeVisible();
  const box = await pop.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
