import { expect, test, type Page } from "playwright/test";

const GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
const NEXT = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.evaluate((src) => {
    const ed = (window as unknown as {
      __editor: {
        insertImage: (s: string, alt: string, w: number, h: number) => void;
        setSelection: (a: number, b: number) => void;
        setImageWrap: (i: number, m: string) => void;
        setImageRotation: (i: number, d: number) => void;
        setImageSize: (i: number, w: number, h: number) => void;
      };
    }).__editor;
    ed.insertImage(src, "Dot", 180, 72);
    ed.setSelection(0, 0);
    ed.setImageWrap(0, "wrap");
    ed.setImageRotation(0, 90);
    ed.setImageSize(0, 80, 40);
  }, GIF);
}

function image(page: Page): Promise<{ src?: string; iw?: number; ih?: number; rot?: number; wp?: string }> {
  return page.evaluate(() => (window as unknown as { __editor: { styleAt: (i: number) => { src?: string; iw?: number; ih?: number; rot?: number; wp?: string } } }).__editor.styleAt(0));
}

test("reset restores an image and replace changes its address", async ({ page }) => {
  await newDoc(page);
  await page.locator("#input").focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("button", { name: "Reset image" }).click();
  const reset = await image(page);
  expect(reset.iw).toBe(180);
  expect(reset.ih).toBe(72);
  expect(reset.rot).toBeFalsy();
  expect(reset.wp).toBeFalsy();
  await page.locator("#input").focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("button", { name: "Replace image" }).click();
  await page.locator("#img-replace").fill(NEXT);
  await page.locator("#img-replace-apply").click();
  expect((await image(page)).src).toBe(NEXT);
});

test("replace image fits a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await page.locator("#input").focus();
  await page.keyboard.press("Shift+F10");
  const item = page.getByRole("button", { name: "Replace image" });
  await item.scrollIntoViewIfNeeded();
  const menuBox = await item.boundingBox();
  expect(menuBox).toBeTruthy();
  expect(menuBox!.x).toBeGreaterThanOrEqual(0);
  expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(390);
  await item.click();
  const card = page.locator(".dialog-card");
  const box = await card.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
});
