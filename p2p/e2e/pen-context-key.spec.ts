import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

test("Ctrl+Shift+X opens the context menu", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hi");
  await page.keyboard.press("Control+Shift+X");
  await expect(page.locator("#context").getByRole("button", { name: "Cut", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("the context menu opened from the keyboard stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.press("Control+Shift+X");
    const menu = page.locator("#context");
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
