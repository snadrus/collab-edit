import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openFormat(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="format"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="format"]`).click();
}

test("Format > Bullet style sets the glyph and Enter keeps it", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("One");
  await openFormat(page);
  await page.locator("[data-pop=format]").getByRole("button", { name: "Bullet style" }).click();
  await page.locator("#dialog-body").getByRole("button", { name: "✓" }).click();
  await expect(page.locator("#sr-live")).toContainText("Bullet ✓");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Two");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: { listMarkers: () => string[] } }).__editor.listMarkers())).toEqual(["✓", "✓"]);
});

test("the bullet style picker stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await openFormat(page);
    const item = page.locator("[data-pop=format]").getByRole("button", { name: "Bullet style" });
    await item.scrollIntoViewIfNeeded();
    await item.click();
    const glyph = page.locator("#dialog-body").getByRole("button", { name: "✓" });
    await expect(glyph).toBeVisible();
    const box = await glyph.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
  }
});
