import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

type Merge = { row: number; col: number; cs: number; rs: number };
type Cell = { row: number; x: number; y: number; w: number; h: number; cover: boolean; rs: number };

function merges(page: Page): Promise<Merge[]> {
  return page.evaluate(() => (window as unknown as { __editor: { tableMerges: () => Merge[] } }).__editor.tableMerges());
}

function cells(page: Page): Promise<Cell[]> {
  return page.evaluate(() => (window as unknown as { __editor: { tableCells: () => Cell[] } }).__editor.tableCells());
}

async function boundaryInk(page: Page, x: number, y: number): Promise<number> {
  return page.evaluate(({ x, y }) => {
    const canvas = document.querySelector("#pages .page canvas") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    const pixel = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
    return pixel[0];
  }, { x, y });
}

test("merge cells joins across and down, and unmerge restores the grid", async ({ page }) => {
  await newDoc(page);
  await page.evaluate(() => (window as unknown as { __editor: { insertTable: (r: number, c: number) => void } }).__editor.insertTable(2, 2));
  const before = await cells(page);
  const top = before.find((cell) => cell.row === 0 && !cell.cover)!;
  const seamX = top.x + top.w;
  const seamY = top.y + top.h / 2;
  expect(await boundaryInk(page, seamX, seamY)).toBeLessThan(210);

  await page.locator("#cell-merge").click();
  await expect(page.locator("#sr-live")).toContainText("Cells merged");
  expect(await merges(page)).toEqual([{ row: 0, col: 0, cs: 2, rs: 1 }]);
  const across = await cells(page);
  const wide = across.find((cell) => cell.row === 0 && !cell.cover)!;
  expect(wide.w).toBeGreaterThan(top.w * 1.8);
  expect(across.filter((cell) => cell.row === 0 && !cell.cover)).toHaveLength(1);
  expect(await boundaryInk(page, seamX, seamY)).toBeGreaterThan(240);

  await page.locator("#cell-unmerge").click();
  await expect(page.locator("#sr-live")).toContainText("Cells unmerged");
  expect(await merges(page)).toEqual([]);
  const restored = await cells(page);
  expect(restored.find((cell) => cell.row === 0 && !cell.cover)!.w).toBeLessThan(top.w * 1.2);
  expect(await boundaryInk(page, seamX, seamY)).toBeLessThan(210);

  await page.locator("#cell-merge-down").click();
  await expect(page.locator("#sr-live")).toContainText("Cells merged");
  expect(await merges(page)).toEqual([{ row: 0, col: 0, cs: 1, rs: 2 }]);
  const down = await cells(page);
  expect(down.find((cell) => cell.row === 0 && !cell.cover)!.rs).toBe(2);
  expect(down.find((cell) => cell.row === 1 && cell.cover)).toBeTruthy();
  const ruleY = top.y + top.h;
  expect(await boundaryInk(page, top.x + 12, ruleY)).toBeGreaterThan(240);
  expect(await boundaryInk(page, top.x + top.w + 12, ruleY)).toBeLessThan(210);
});

test("merge controls fit a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await page.evaluate(() => (window as unknown as { __editor: { insertTable: (r: number, c: number) => void } }).__editor.insertTable(2, 2));
  const merge = page.locator("#cell-merge");
  await merge.scrollIntoViewIfNeeded();
  await merge.click();
  await expect(page.locator("#sr-live")).toContainText("Cells merged");
  const box = await merge.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(await merges(page)).toEqual([{ row: 0, col: 0, cs: 2, rs: 1 }]);

  const menu = page.locator("#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu=format]");
  if (await menu.isVisible()) await menu.click();
  else {
    await page.locator("#menu-more").click();
    await page.locator(`[data-pop="more"] [data-open-menu="format"]`).click();
  }
  const item = page.locator("[data-pop=format]").getByRole("button", { name: "Unmerge cells", exact: true });
  await item.scrollIntoViewIfNeeded();
  const itemBox = await item.boundingBox();
  expect(itemBox).toBeTruthy();
  expect(itemBox!.x + itemBox!.width).toBeLessThanOrEqual(390);
  await item.click();
  expect(await merges(page)).toEqual([]);
});
