import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function imageUrl(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { image: (r: number, c: number) => string } }).__sheet.image(0, 0));
}

async function redPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement | null;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return 0;
    const dpr = window.devicePixelRatio || 1;
    const data = ctx.getImageData(Math.floor(50 * dpr), Math.floor(26 * dpr), Math.floor(90 * dpr), Math.floor(20 * dpr)).data;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const red = data[i] ?? 0;
      const green = data[i + 1] ?? 0;
      const blue = data[i + 2] ?? 0;
      if (red > 180 && green < 80 && blue < 80) n += 1;
    }
    return n;
  });
}

async function redPicture(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 4;
    canvas.height = 4;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 4, 4);
    return canvas.toDataURL("image/png");
  });
}

test("IMAGE fits a picture in the cell", async ({ page }) => {
  await newSheet(page);
  const url = await redPicture(page);
  await page.keyboard.insertText(`=IMAGE("${url}")`);
  await page.keyboard.press("Enter");
  await expect.poll(() => imageUrl(page)).toBe(url);
  await expect.poll(() => redPixels(page)).toBeGreaterThan(8);
});

test("IMAGE stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  const url = await redPicture(page);
  await page.keyboard.insertText(`=IMAGE("${url}",2)`);
  await page.keyboard.press("Enter");
  await expect.poll(() => imageUrl(page)).toBe(url);
  await expect.poll(() => redPixels(page)).toBeGreaterThan(8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
