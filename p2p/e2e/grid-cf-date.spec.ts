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

function greenAt(page: Page, y: number): Promise<number> {
  return page.evaluate((y) => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const px = canvas.getContext("2d")!.getImageData(50, y, 8, 8).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 1] > px[i] + 20 && px[i + 1] > px[i + 2]) n++;
    return n;
  }, y);
}

test("a date-before rule fills the earlier day", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("2026-01-10");
  await page.keyboard.press("Enter");
  await page.keyboard.type("2026-01-20");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 64 }, modifiers: ["Shift"] });
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Conditional formatting" }).click();
  await page.locator("#cf-op").selectOption("dateBefore");
  await page.locator("#cf-value").fill("2026-01-15");
  await page.locator("#cf-add").click();
  await expect.poll(() => greenAt(page, 32)).toBeGreaterThan(0);
  expect(await greenAt(page, 56)).toBe(0);
  await expect(page.locator("#cf-list")).toContainText("date before 2026-01-15");
});

test("a date rule stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Conditional formatting" }).click();
  await page.locator("#cf-op").selectOption("dateOn");
  const box = await page.locator("#cf-side").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
