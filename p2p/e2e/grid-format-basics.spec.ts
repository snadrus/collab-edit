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

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
}

function style(page: Page, r: number, c: number): Promise<Record<string, unknown> | null> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { style: (r: number, c: number) => Record<string, unknown> | null } }).__sheet.style(r, c), [r, c]);
}

async function clickTool(page: Page, selector: string): Promise<void> {
  const el = page.locator(selector);
  const box = await el.boundingBox();
  const vw = page.viewportSize()?.width ?? 1440;
  const vh = page.viewportSize()?.height ?? 900;
  const onScreen = box && box.width > 0 && box.x >= -1 && box.y >= -1 && box.x + box.width <= vw + 1 && box.y + box.height <= vh + 1;
  if (!onScreen) await page.locator("#toolbar-more").click();
  await el.click();
}

test("Ctrl+U draws an underline on the canvas", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("Hello");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Control+u");
  await expect.poll(() => style(page, 0, 0)).toMatchObject({ u: true });
  const dark = await page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) return 0;
    const row = ctx.getImageData(50, 40, 80, 8).data;
    let n = 0;
    for (let i = 0; i < row.length; i += 4) if (row[i] < 80 && row[i + 1] < 80 && row[i + 2] < 80) n++;
    return n;
  });
  expect(dark).toBeGreaterThan(0);
});

test("percent format and clear formatting", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("0.5");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Control+b");
  await page.locator("#color").evaluate((el) => {
    const input = el as HTMLInputElement;
    input.value = "#ff0000";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.keyboard.press("Control+Shift+Digit5");
  await expect.poll(() => display(page, 0, 0)).toBe("50%");
  await page.keyboard.press("Control+\\");
  await expect.poll(() => display(page, 0, 0)).toBe("0.5");
  await expect.poll(() => style(page, 0, 0)).toBeNull();
});

test("increase decimal shows three places", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("1.5");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await clickTool(page, "#dec-up");
  await clickTool(page, "#dec-up");
  await expect.poll(() => display(page, 0, 0)).toBe("1.500");
});

test("wrap grows the row and keeps the text in column A", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("one two three four five six seven eight nine ten eleven twelve");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  const wrap = page.locator("#wrap");
  const box = await wrap.boundingBox();
  const vw = page.viewportSize()?.width ?? 1440;
  if (!box || box.x + box.width > vw + 1) await page.locator("#toolbar-more").click();
  await wrap.selectOption("wrap");
  const height = await page.evaluate(() => (window as unknown as { __sheet: { rowHeight: (r: number) => number } }).__sheet.rowHeight(0));
  expect(height).toBeGreaterThan(24);
  expect(await raw(page, 0, 1)).toBe("");
  const spilled = await page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) return 1;
    const row = ctx.getImageData(160, 30, 40, 16).data;
    let n = 0;
    for (let i = 0; i < row.length; i += 4) if (row[i] < 80 && row[i + 1] < 80 && row[i + 2] < 80) n++;
    return n;
  });
  expect(spilled).toBe(0);
});

test("paint format copies style and leaves the value", async ({ page }) => {
  await newSheet(page);
  await page.locator("#grid").click({ position: { x: 296, y: 84 } });
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("src");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Control+b");
  await page.locator("#color").evaluate((el) => {
    const input = el as HTMLInputElement;
    input.value = "#ff0000";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await clickTool(page, "#paint");
  await page.locator("#grid").click({ position: { x: 296, y: 84 } });
  await expect.poll(() => style(page, 2, 2)).toMatchObject({ b: true, color: "#ff0000" });
  expect(await raw(page, 2, 2)).toBe("keep");
});

test("formatting controls stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("1.5");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await clickTool(page, "#dec-up");
  await expect.poll(() => display(page, 0, 0)).toBe("1.50");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
