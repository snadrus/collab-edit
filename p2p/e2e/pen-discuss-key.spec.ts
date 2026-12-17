import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function commentOnHello(page: Page): Promise<void> {
  await page.keyboard.type("Hello");
  await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { setSelection: (a: number, b: number) => void; addComment: (text: string) => boolean } }).__editor;
    ed.setSelection(0, 5);
    ed.addComment("A note");
  });
  await page.locator("#input").focus();
}

test("Ctrl+Alt+Shift+A opens the comment at the caret", async ({ page }) => {
  await newDoc(page);
  await commentOnHello(page);
  await page.keyboard.press("Control+Alt+Shift+A");
  await expect(page.locator("#sr-live")).toContainText("Comment");
  await expect(page.locator("#notes .note")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("#notes") != null)).toBe(true);
});

test("the opened comment stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await commentOnHello(page);
    await page.keyboard.press("Control+Alt+Shift+A");
    const card = page.locator("#notes .note");
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  }
});
