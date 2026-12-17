import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openFile(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="file"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="file"]`).click();
}

async function textOf(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText());
}

test("Make a copy opens the same text in a new document", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hello copy");
  await expect.poll(() => textOf(page)).toContain("hello copy");
  await openFile(page);
  const popupPromise = page.waitForEvent("popup");
  await page.locator(`[data-pop="file"] [data-act="makecopy"]`).click();
  const popup = await popupPromise;
  await popup.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await expect.poll(() => textOf(popup)).toContain("hello copy");
  await expect(popup).toHaveTitle(/Copy of/);
});

test("Make a copy stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("x");
    await openFile(page);
    const item = page.locator(`[data-pop="file"] [data-act="makecopy"]`);
    await expect(item).toBeVisible();
    const box = await item.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
});
