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

test("a comment can be assigned and the assignment can be cleared", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hello");
  await commentOnSelection(page, "note one");
  const card = page.locator(".note[data-thread]");
  await expect(card).toContainText("note one");
  await card.getByRole("button", { name: "Assign" }).click();
  await page.locator("#assign-name").fill("Ada");
  await page.locator("#assign-apply").click();
  await expect(card).toContainText("Assigned to Ada");
  await expect(page.locator("#sr-live")).toHaveText("Assigned to Ada");

  await card.getByRole("button", { name: "Assign" }).click();
  await page.locator("#assign-name").fill("");
  await page.locator("#assign-apply").click();
  await expect(card).not.toContainText("Assigned to");
  await expect(page.locator("#sr-live")).toHaveText("Assignment cleared");
});

test("the assign field stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("hello");
    await commentOnSelection(page, "note");
    const button = page.locator(".note[data-thread]").getByRole("button", { name: "Assign" });
    await button.scrollIntoViewIfNeeded();
    await button.click();
    const input = page.locator("#assign-name");
    await expect(input).toBeVisible();
    const box = await input.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    if (width <= 640) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
    await page.keyboard.press("Escape");
  }
});
