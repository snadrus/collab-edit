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

test("Only show named versions hides the unnamed ones", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello");
  await page.evaluate(() => (window as unknown as { __editor: { nameVersion: (label: string) => Promise<number> } }).__editor.nameVersion("Draft"));
  await page.keyboard.type(" more");
  await openHistory(page);
  const items = page.locator("#history-list .history-item");
  await expect(items).toHaveCount(2);
  await page.locator("#history-named").check();
  await expect(page.locator("#sr-live")).toContainText("Named versions");
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("Draft");
});

test("the named-version filter stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await openHistory(page);
    const box = await page.locator("#history-named").boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.locator("#history-close").click();
  }
});
