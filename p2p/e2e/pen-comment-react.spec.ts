import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.keyboard.type("Hello");
  await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { setSelection: (a: number, b: number) => void; addComment: (text: string) => boolean } }).__editor;
    ed.setSelection(0, 5);
    ed.addComment("A note");
  });
}

function thumb(page: Page) {
  return page.locator("#notes .note-react[aria-label^='👍']");
}

test("a comment can take an emoji reaction and remove it", async ({ page }) => {
  await newDoc(page);
  const button = thumb(page);
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(button).toContainText("1");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect(button).toHaveText("👍");
});

test("comment reactions fit a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  const button = thumb(page);
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await button.click();
  await expect(button).toContainText("1");
});
