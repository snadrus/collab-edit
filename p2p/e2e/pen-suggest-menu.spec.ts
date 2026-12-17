import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

test("Suggest edits in the context menu switches to suggesting", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hi");
  await page.keyboard.press("Shift+F10");
  await page.locator("#context").getByRole("button", { name: "Suggest edits", exact: true }).click();
  await expect(page.locator("#mode")).toHaveValue("suggest");
  await expect(page.locator("#mode-banner")).toContainText("Suggesting");
  await page.keyboard.type(" there");
  await expect(page.locator(".note.suggest")).toContainText("there");
});

test("the Suggest edits item stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.press("Shift+F10");
    const item = page.locator("#context").getByRole("button", { name: "Suggest edits", exact: true });
    await expect(item).toBeVisible();
    const box = await page.locator("#context").boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
});
