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

function spacing(page: Page): Promise<{ sb: number; sa: number }> {
  return page.evaluate(() => (window as unknown as { __editor: { spacing: () => { sb: number; sa: number } } }).__editor.spacing());
}

test("Format adds and removes space before and after a paragraph", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello");
  await openFormat(page);
  await page.locator("[data-act=space-before]").click();
  await expect.poll(() => spacing(page)).toMatchObject({ sb: 10 });
  await expect(page.locator("#sr-live")).toContainText("Space before");
  await expect(page.locator("[data-act=space-before]")).toHaveText("Remove space before paragraph");

  await openFormat(page);
  await page.locator("[data-act=space-before]").click();
  await expect.poll(() => spacing(page)).toMatchObject({ sb: 0 });
  await expect(page.locator("#sr-live")).toContainText("Space before removed");

  await openFormat(page);
  await page.locator("[data-act=space-after]").click();
  await expect.poll(() => spacing(page)).toMatchObject({ sa: 10 });
  await expect(page.locator("#sr-live")).toContainText("Space after");
});

test("paragraph spacing items stay on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await openFormat(page);
    const item = page.locator("[data-act=space-before]");
    await item.scrollIntoViewIfNeeded();
    await expect(item).toBeVisible();
    const box = await item.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
  }
});
