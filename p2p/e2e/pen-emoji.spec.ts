import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openInsert(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="insert"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="insert"]`).click();
}

test("Insert > Emoji inserts the chosen character", async ({ page }) => {
  await newDoc(page);
  await openInsert(page);
  await page.locator("[data-pop=insert]").getByRole("button", { name: "Emoji" }).click();
  await page.locator("#dialog-body").getByRole("button", { name: "😀" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText())).toContain("😀");
  await expect(page.locator("#sr-live")).toContainText("😀");
});

test("the emoji picker stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await openInsert(page);
    const item = page.locator("[data-pop=insert]").getByRole("button", { name: "Emoji" });
    await item.scrollIntoViewIfNeeded();
    await item.click();
    const face = page.locator("#dialog-body").getByRole("button", { name: "😀" });
    await expect(face).toBeVisible();
    const box = await face.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
  }
});
