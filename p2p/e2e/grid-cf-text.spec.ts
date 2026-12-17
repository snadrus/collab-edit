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

async function column(page: Page, values: string[]): Promise<void> {
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  for (const value of values) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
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

test("text contains fills apple and leaves pear plain", async ({ page }) => {
  await newSheet(page);
  await column(page, ["apple", "pear"]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 64 }, modifiers: ["Shift"] });
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Conditional formatting" }).click();
  await page.locator("#cf-op").selectOption("contains");
  await page.locator("#cf-value").fill("app");
  await page.locator("#cf-add").click();
  await expect.poll(() => greenAt(page, 32)).toBeGreaterThan(0);
  expect(await greenAt(page, 56)).toBe(0);
});

test("is empty fills a blank cell and a formula fills the larger number", async ({ page }) => {
  await newSheet(page);
  await column(page, ["hi"]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 64 }, modifiers: ["Shift"] });
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Conditional formatting" }).click();
  await page.locator("#cf-op").selectOption("empty");
  await page.locator("#cf-add").click();
  await expect.poll(() => greenAt(page, 56)).toBeGreaterThan(0);
  expect(await greenAt(page, 32)).toBe(0);
  await page.locator("#cf-list").getByRole("button", { name: "Delete" }).click();
  await column(page, ["5", "1"]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 64 }, modifiers: ["Shift"] });
  await page.locator("#cf-op").selectOption("formula");
  await page.locator("#cf-value").fill("=A1>3");
  await page.locator("#cf-add").click();
  await expect.poll(() => greenAt(page, 32)).toBeGreaterThan(0);
  expect(await greenAt(page, 56)).toBe(0);
});

test("conditional formatting stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Conditional formatting" }).click();
  const box = await page.locator("#cf-side").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
