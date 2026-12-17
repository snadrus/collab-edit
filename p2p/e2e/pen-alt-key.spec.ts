import { expect, test, type Page } from "playwright/test";

const GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

function imageAlt(page: Page): Promise<string> {
  return page.evaluate(() => {
    const ed = (window as unknown as { __editor: { styleAt: (i: number) => { embed?: string; alt?: string } } }).__editor;
    for (let i = 0; i < 8; i++) {
      const style = ed.styleAt(i);
      if (style?.embed === "img") return style.alt || "";
    }
    return "";
  });
}

test("Ctrl+Alt+Y edits the alt text of the image at the caret", async ({ page }) => {
  await newDoc(page);
  await page.evaluate((src) => {
    (window as unknown as { __editor: { insertImage: (s: string, alt: string, w: number, h: number) => void } }).__editor.insertImage(src, "dot", 40, 40);
  }, GIF);
  await page.locator("#input").focus();
  await page.keyboard.press("Control+Alt+Y");
  await expect(page.locator("#dialog-title")).toHaveText("Alt text");
  await expect(page.locator("#sr-live")).toContainText("Alt text");
  await page.locator("#alt-text").fill("A dot");
  await page.locator("#alt-apply").click();
  await expect(page.locator("#dialog")).toBeHidden();
  await expect.poll(() => imageAlt(page)).toBe("A dot");
});

test("the alt text dialog stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.evaluate((src) => {
      (window as unknown as { __editor: { insertImage: (s: string, alt: string, w: number, h: number) => void } }).__editor.insertImage(src, "dot", 40, 40);
    }, GIF);
    await page.locator("#input").focus();
    await page.keyboard.press("Control+Alt+Y");
    const input = page.locator("#alt-text");
    await expect(input).toBeVisible();
    const box = await input.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
  }
});
