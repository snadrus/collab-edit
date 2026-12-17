import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

function markers(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __editor: { listMarkers: () => string[] } }).__editor.listMarkers());
}

test("restart numbering starts the current item over, and continue picks up again", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("One");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Two");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Three");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Control+Shift+7");
  await expect.poll(() => markers(page)).toEqual(["1.", "2.", "3."]);

  await page.keyboard.press("Shift+F10");
  await page.locator("#context").getByRole("button", { name: "Restart numbering" }).click();
  await page.locator("#list-start").fill("1");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect.poll(() => markers(page)).toEqual(["1.", "2.", "1."]);

  await page.keyboard.press("Shift+F10");
  await page.locator("#context").getByRole("button", { name: "Continue numbering" }).click();
  await expect.poll(() => markers(page)).toEqual(["1.", "2.", "3."]);
});

test("restart numbering stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("One");
    await page.keyboard.press("Control+Shift+7");
    await page.keyboard.press("Shift+F10");
    const item = page.locator("#context").getByRole("button", { name: "Restart numbering" });
    await item.scrollIntoViewIfNeeded();
    const menu = await item.boundingBox();
    expect(menu).toBeTruthy();
    expect(menu!.x).toBeGreaterThanOrEqual(-1);
    expect(menu!.x + menu!.width).toBeLessThanOrEqual(width + 1);
    await item.click();
    const input = page.locator("#list-start");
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
