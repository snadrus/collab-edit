import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

test("Show resolved brings a resolved comment back", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Control+A");
  await page.evaluate(() => (window as unknown as { __editor: { addComment: (text: string) => boolean } }).__editor.addComment("note one"));
  const card = page.locator(".note[data-thread]");
  await expect(card).toContainText("note one");
  await card.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.locator("#show-resolved").check();
  await expect(page.locator(".note[data-thread]")).toContainText("note one");
  await expect(page.locator(".note[data-thread]").getByRole("button", { name: "Reopen", exact: true })).toBeVisible();
});

test("Show resolved stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    const filter = page.locator("#show-resolved");
    await filter.scrollIntoViewIfNeeded();
    const box = await filter.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    if (width <= 640) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
  }
});
