import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function style(page: Page): Promise<{ valign?: string } | null> {
  return page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { valign?: string } | null } }).__sheet.style(0, 0));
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

/** Average y of dark pixels inside A1, in CSS pixels from the top of the cell. */
function inkCenter(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) return -1;
    const dpr = window.devicePixelRatio || 1;
    const y0 = Math.round(28 * dpr);
    const h = Math.round(16 * dpr);
    let sum = 0;
    let n = 0;
    for (let x = 52; x <= 90; x++) {
      const data = ctx.getImageData(Math.round(x * dpr), y0, 1, h).data;
      for (let i = 0; i < h; i++) {
        const p = i * 4;
        if (data[p] + data[p + 1] + data[p + 2] < 420) {
          sum += 4 + i / dpr;
          n++;
        }
      }
    }
    return n ? sum / n : -1;
  });
}

test("vertical align moves the cell text up and down", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("H");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#valign").selectOption("top");
  expect(await style(page)).toMatchObject({ valign: "top" });
  const top = await inkCenter(page);
  await page.locator("#valign").selectOption("bottom");
  expect(await style(page)).toMatchObject({ valign: "bottom" });
  const bottom = await inkCenter(page);
  expect(top).toBeGreaterThan(0);
  expect(bottom).toBeGreaterThan(top + 3);
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Align middle", exact: true }).click();
  expect(await style(page)).toMatchObject({ valign: "middle" });
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect((await style(page))?.valign).toBe("bottom");
});

test("align top stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("H");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Align top", exact: true }).click();
  expect(await style(page)).toMatchObject({ valign: "top" });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
