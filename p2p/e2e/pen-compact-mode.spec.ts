import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

test("Ctrl+Shift+F toggles compact mode", async ({ page }) => {
  await newDoc(page);
  await expect(page.locator(".menubar")).toBeVisible();
  await page.keyboard.press("Control+Shift+F");
  await expect(page.locator("body")).toHaveClass(/compact/);
  await expect(page.locator(".menubar")).toBeHidden();
  await expect(page.locator("#sr-live")).toContainText("Compact mode");
  await page.keyboard.press("Control+Shift+F");
  await expect(page.locator("body")).not.toHaveClass(/compact/);
  await expect(page.locator(".menubar")).toBeVisible();
  await expect(page.locator("#sr-live")).toContainText("Full menus");
});

test("compact mode toggles on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.press("Control+Shift+F");
    await expect(page.locator(".menubar")).toBeHidden();
    const pageBox = await page.locator("#pages .page").first().boundingBox();
    expect(pageBox).toBeTruthy();
    expect(pageBox!.width).toBeGreaterThan(200);
    await page.keyboard.press("Control+Shift+F");
    await expect(page.locator(".menubar")).toBeVisible();
    const bar = await page.locator(".menubar").boundingBox();
    expect(bar).toBeTruthy();
    expect(bar!.x).toBeGreaterThanOrEqual(-1);
    expect(bar!.width).toBeLessThanOrEqual(width + 1);
  }
});
