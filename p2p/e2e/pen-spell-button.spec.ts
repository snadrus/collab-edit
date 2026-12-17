import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openSpell(page: Page): Promise<void> {
  const btn = page.locator("#spell");
  if (!(await btn.isVisible())) await page.locator("#toolbar-more").click();
  await btn.click();
}

test("the toolbar spelling button opens suggestions for a misspelling", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("anwser ");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: { misspelled: () => string[] } }).__editor.misspelled())).toContain("anwser");
  await openSpell(page);
  await expect(page.locator("#dialog")).toContainText("anwser");
  await page.locator("#dialog-body").getByRole("button", { name: "Ignore" }).click();
  await expect(page.locator("#dialog")).toBeHidden();
});

test("the spelling button stays reachable on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("Hello");
    await openSpell(page);
    const dialog = page.locator("#dialog");
    await expect(dialog).toBeVisible();
    const box = await dialog.locator(".dialog-card").boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
  }
});
