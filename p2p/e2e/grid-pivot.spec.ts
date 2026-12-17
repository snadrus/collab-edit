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

async function seed(page: Page): Promise<void> {
  for (const value of ["Fruit", "Apple", "Pear", "Apple"]) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  for (const value of ["Qty", "2", "5", "3"]) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 112 }, modifiers: ["Shift"] });
  await openMenu(page, "insert");
  await page.locator("[data-act=pivot]").click();
}

function grid(page: Page): Promise<string[][]> {
  return page.evaluate(() => {
    const sheet = (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet;
    return [0, 1, 2].map((r) => [0, 1].map((c) => sheet.raw(r, c)));
  });
}

test("a pivot sums one column for each row label", async ({ page }) => {
  await newSheet(page);
  await seed(page);
  await expect(page.locator("#pivot-row")).toHaveValue("0");
  await expect(page.locator("#pivot-value")).toHaveValue("1");
  await page.locator("#pivot-create").click();
  await expect(page.locator("#tabs")).toContainText("Pivot");
  await expect.poll(() => grid(page)).toEqual([
    ["Fruit", "SUM of Qty"],
    ["Apple", "5"],
    ["Pear", "5"],
  ]);
});

test("a pivot can split sums across columns and filter rows", async ({ page }) => {
  await newSheet(page);
  const columns = [
    ["Fruit", "Apple", "Pear", "Apple", "Apple"],
    ["Region", "East", "East", "West", "East"],
    ["Status", "keep", "drop", "keep", "keep"],
    ["Qty", "2", "9", "3", "4"],
  ];
  for (let c = 0; c < columns.length; c++) {
    await page.locator("#grid").click({ position: { x: 80 + c * 100, y: 40 } });
    for (const value of columns[c]) {
      await page.keyboard.type(value);
      await page.keyboard.press("Enter");
    }
  }
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 380, y: 136 }, modifiers: ["Shift"] });
  await openMenu(page, "insert");
  await page.locator("[data-act=pivot]").click();
  await page.locator("#pivot-row").selectOption({ label: "Fruit" });
  await page.locator("#pivot-col").selectOption({ label: "Region" });
  await page.locator("#pivot-value").selectOption({ label: "Qty" });
  await page.locator("#pivot-filter").selectOption({ label: "Status" });
  await page.locator("#pivot-filter-value").fill("keep");
  await page.locator("#pivot-create").click();
  await expect.poll(() => page.evaluate(() => {
    const sheet = (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet;
    return [0, 1].map((r) => [0, 1, 2].map((c) => sheet.raw(r, c)));
  })).toEqual([
    ["Fruit", "East", "West"],
    ["Apple", "6", "3"],
  ]);
});

test("the pivot dialog stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await seed(page);
  const box = await page.locator("#pivot-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#pivot-create").click();
  await expect.poll(() => grid(page)).toEqual([
    ["Fruit", "SUM of Qty"],
    ["Apple", "5"],
    ["Pear", "5"],
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
