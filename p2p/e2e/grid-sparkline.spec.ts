import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function spark(page: Page, r: number, c: number): Promise<{ nums: number[]; kind: string } | null> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { spark: (r: number, c: number) => { nums: number[]; kind: string } | null } }).__sheet.spark(r, c), [r, c]);
}

function display(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(r, c), [r, c]);
}

async function greenPixels(page: Page, x: number, y: number, w: number, h: number): Promise<number> {
  return page.evaluate(([x, y, w, h]) => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement | null;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return 0;
    const dpr = window.devicePixelRatio || 1;
    const data = ctx.getImageData(Math.floor(x * dpr), Math.floor(y * dpr), Math.max(1, Math.floor(w * dpr)), Math.max(1, Math.floor(h * dpr))).data;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const red = data[i] ?? 0;
      const green = data[i + 1] ?? 0;
      const blue = data[i + 2] ?? 0;
      if (green > 70 && green > red + 20 && green > blue + 20) n += 1;
    }
    return n;
  }, [x, y, w, h]);
}

test("a sparkline draws the range as a line", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("=SPARKLINE(A1:A3)");
  await page.keyboard.press("Enter");
  await expect.poll(() => spark(page, 0, 1)).toEqual({ nums: [1, 4, 2], kind: "line" });
  expect(await display(page, 0, 1)).toBe("");
  await expect.poll(() => greenPixels(page, 150, 26, 80, 20)).toBeGreaterThan(8);
});

test("a bar sparkline stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("2");
  await page.keyboard.press("Tab");
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 64 } });
  await page.keyboard.type('=SPARKLINE(A1:B1,"bar")');
  await page.keyboard.press("Enter");
  await expect.poll(() => spark(page, 1, 0)).toEqual({ nums: [2, 9], kind: "bar" });
  expect(await display(page, 1, 0)).toBe("");
  await expect.poll(() => greenPixels(page, 50, 50, 80, 20)).toBeGreaterThan(8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
