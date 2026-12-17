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

async function toggleFilter(page: Page): Promise<void> {
  const tool = page.locator("#filter-tool");
  if (await tool.isVisible()) {
    await tool.click();
    return;
  }
  await openMenu(page, "data");
  await page.locator("[data-act=filter]").click();
}

async function filterBig(page: Page): Promise<void> {
  for (const value of ["Qty", "4", "10", "3"]) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
  await toggleFilter(page);
  await expect(page.locator("#filter-tool")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Filter A" }).click();
  await page.getByLabel("Filter condition").selectOption("gt");
  await page.getByLabel("Condition value").fill("5");
  await expect.poll(() => heights(page)).toEqual([0, 24, 0]);
  await openMenu(page, "data");
  await page.locator("[data-act=filter-views]").click();
  await page.locator("#view-name").fill("Big");
  await page.locator("#view-save").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { views: () => { name: string }[] } }).__sheet.views().map((view) => view.name))).toEqual(["Big"]);
}

test("a named filter view can be turned off and applied again", async ({ page }) => {
  await newSheet(page);
  await filterBig(page);
  await page.locator("#view-close").click();
  await page.locator("#filter-tool").click();
  await expect.poll(() => heights(page)).toEqual([24, 24, 24]);
  await openMenu(page, "data");
  await page.locator("[data-act=filter-views]").click();
  await page.locator("#view-dialog").getByRole("button", { name: "Big", exact: true }).click();
  await expect.poll(() => heights(page)).toEqual([0, 24, 0]);
  await expect(page.locator("#filter-tool")).toHaveAttribute("aria-pressed", "true");
});

test("filter views stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await filterBig(page);
  const box = await page.locator("#view-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#view-close").click();
  await toggleFilter(page);
  await expect.poll(() => heights(page)).toEqual([24, 24, 24]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
