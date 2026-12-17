import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function commentOnSelection(page: Page, text: string): Promise<void> {
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Control+Alt+M");
  const form = page.locator(".note.composer");
  await form.locator("textarea").fill(text);
  await form.getByRole("button", { name: "Comment", exact: true }).click();
}

test("adding a comment is announced when screen reader support is on", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hello");
  await commentOnSelection(page, "note one");
  await expect(page.locator("#sr-live")).toHaveText("Comment added");
  await expect(page.locator(".note[data-thread]")).toContainText("note one");

  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.keyboard.press("Control+Alt+Z");
  await expect(page.locator("#sr-live")).toHaveText("Screen reader support off");
  await page.evaluate(() => (window as unknown as { __editor: { addComment: (text: string) => boolean } }).__editor.addComment("quiet"));
  await expect(page.locator("#sr-live")).toHaveText("Screen reader support off");
});

test("the comment form stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("hello");
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Control+Alt+M");
    const form = page.locator(".note.composer");
    await form.locator("textarea").fill("note");
    const button = form.getByRole("button", { name: "Comment", exact: true });
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    if (width <= 640) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
    await button.click();
    await expect(page.locator("#sr-live")).toHaveText("Comment added");
  }
});
