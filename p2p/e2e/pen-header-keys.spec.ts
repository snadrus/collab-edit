import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

test("Ctrl+Alt+O opens the header and Ctrl+Alt+Shift+O opens the footer", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.press("Control+Alt+O");
  await expect(page.locator("#dialog-title")).toHaveText("Header");
  await expect(page.locator("#sr-live")).toContainText("Header");
  await page.locator("#hf-main").fill("Running head");
  await page.locator("#hf-apply").click();
  await expect(page.locator("#dialog")).toBeHidden();

  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.keyboard.press("Control+Alt+Shift+O");
  await expect(page.locator("#dialog-title")).toHaveText("Footer");
  await expect(page.locator("#hf-main")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("header and footer dialogs stay on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.press("Control+Alt+O");
    const input = page.locator("#hf-main");
    await expect(input).toBeVisible();
    const box = await input.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
  }
});
