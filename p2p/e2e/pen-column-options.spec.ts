import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openFormat(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="format"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="format"]`).click();
}

async function openColumnOptions(page: Page): Promise<void> {
  await openFormat(page);
  const columns = page.locator("[data-pop=format] .sub-label").filter({ hasText: "Columns" });
  await columns.hover();
  const item = page.locator("[data-act=column-options]");
  if (!(await item.isVisible())) {
    await columns.click();
  }
  await item.click();
}

type Frame = { gap: number; line: boolean; gutters: { x: number; line: boolean }[] };

function frame(page: Page): Promise<Frame> {
  return page.evaluate(() => (window as unknown as { __editor: { columnFrame: () => Frame } }).__editor.columnFrame());
}

/** Pixels near x that are not white. The column rule is light gray. */
async function gutterInk(page: Page, x: number): Promise<number> {
  return page.evaluate((at) => {
    const canvas = document.querySelector("#pages .page canvas") as HTMLCanvasElement | null;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return 0;
    const dpr = window.devicePixelRatio || 1;
    const y0 = 90;
    const y1 = 160;
    const data = ctx.getImageData(Math.floor((at - 1) * dpr), Math.floor(y0 * dpr), Math.ceil(3 * dpr), Math.ceil((y1 - y0) * dpr)).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 250 || data[i + 1] < 250 || data[i + 2] < 250) ink += 1;
    }
    return ink;
  }, x);
}

test("Column options sets the spacing and can hide the line", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello world in two columns");
  await page.evaluate(() => (window as unknown as { __editor: { setColumns: (n: number) => void } }).__editor.setColumns(2));
  const before = await frame(page);
  expect(before.line).toBe(true);
  expect(before.gutters.length).toBeGreaterThan(0);
  expect(before.gutters[0].line).toBe(true);
  expect(await gutterInk(page, before.gutters[0].x)).toBeGreaterThan(0);

  await openColumnOptions(page);
  await page.locator("#col-gap").fill("40");
  await page.locator("#col-line").uncheck();
  await page.locator("#col-apply").click();
  await expect(page.locator("#dialog")).toBeHidden();
  await expect(page.locator("#sr-live")).toContainText("No column line");
  const after = await frame(page);
  expect(after.gap).toBe(40);
  expect(after.line).toBe(false);
  expect(after.gutters.every((gutter) => gutter.line === false)).toBe(true);
  expect(await gutterInk(page, after.gutters[0].x)).toBe(0);
});

test("column options stay on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await openColumnOptions(page);
    const input = page.locator("#col-gap");
    await expect(input).toBeVisible();
    const box = await input.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
  }
});
