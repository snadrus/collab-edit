import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openHelp(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="help"]`);
  const box = await btn.boundingBox();
  const vw = page.viewportSize()?.width ?? 390;
  if (box && box.width > 0 && box.x >= -1 && box.x + box.width <= vw + 1) {
    await btn.click();
    return;
  }
  const more = page.locator("#menu-more");
  await more.click();
  await page.locator(`[data-pop="more"] [data-open-menu="help"]`).click();
}

test("Ctrl+/ lists shortcuts and Ctrl+Alt+Shift+H opens version history", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.press("Control+/");
  const dialog = page.locator("#dialog");
  await expect(dialog).toBeVisible();
  await expect(page.locator("#dialog-title")).toHaveText("Keyboard shortcuts");
  await expect(dialog).toContainText("Ctrl+Alt+Shift+H");
  await expect(dialog).toContainText("Ctrl+/");
  await page.locator("#dialog-close").click();
  await expect(dialog).toBeHidden();

  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.keyboard.press("Control+Alt+Shift+H");
  await expect(page.locator("#history")).toBeVisible();
  await expect(page.locator("#history")).toContainText("Version history");
});

test("on a phone, Keyboard shortcuts stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await openHelp(page);
  const item = page.locator('[data-act="shortcuts"]').last();
  await expect(item).toBeVisible();
  const box = await item.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await item.click();
  await expect(page.locator("#dialog-title")).toHaveText("Keyboard shortcuts");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
