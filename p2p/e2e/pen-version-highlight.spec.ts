import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openHistory(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="file"]`);
  if (await btn.isVisible()) await btn.click();
  else {
    await page.locator("#menu-more").click();
    await page.locator(`[data-pop="more"] [data-open-menu="file"]`).click();
  }
  await page.locator("[data-pop=file]").getByRole("button", { name: "See version history" }).click();
}

function marks(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __editor: { previewMarks: () => unknown[] } }).__editor.previewMarks().length);
}

test("previewing a version highlights the text added since the previous one", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello");
  await openHistory(page);
  const item = page.locator("#history-list .history-item");
  await expect(item).toHaveCount(1);
  await item.click();
  await expect(page.locator("#history-banner")).toContainText("highlighted");
  await expect.poll(() => marks(page)).toBeGreaterThan(0);
});

test("version history stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("Hello");
    await openHistory(page);
    const panel = page.locator("#history");
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    if (width <= 640) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
    await page.locator("#history-close").click();
  }
});
