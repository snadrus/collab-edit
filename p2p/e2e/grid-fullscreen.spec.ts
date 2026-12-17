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

async function fullScreen(page: Page): Promise<void> {
  await openMenu(page, "view");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Full screen", exact: true }).click();
}

function isFull(page: Page): Promise<boolean> {
  return page.evaluate(() => !!document.fullscreenElement);
}

test("full screen enters and leaves", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("stay");
  await page.keyboard.press("Enter");
  await fullScreen(page);
  await expect.poll(() => isFull(page)).toBe(true);
  await expect(page.locator("[data-act=fullscreen]")).toHaveAttribute("aria-pressed", "true");
  await fullScreen(page);
  await expect.poll(() => isFull(page)).toBe(false);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  expect(await page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0))).toBe("stay");
});

test("full screen stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await fullScreen(page);
  await expect.poll(() => isFull(page)).toBe(true);
  await fullScreen(page);
  await expect.poll(() => isFull(page)).toBe(false);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
