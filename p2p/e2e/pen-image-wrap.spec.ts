import { expect, test, type Page } from "playwright/test";

const GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

type Frame = { wrap: string; x: number; y: number; w: number; h: number; lineH: number; textX: number; belowX: number };

function frames(page: Page): Promise<Frame[]> {
  return page.evaluate(() => (window as unknown as { __editor: { imageFrames: () => Frame[] } }).__editor.imageFrames());
}

async function picture(page: Page): Promise<void> {
  await page.evaluate((src) => {
    const ed = (window as unknown as { __editor: { insertImage: (src: string, alt: string, w: number, h: number) => void; setSelection: (a: number, b: number) => void } }).__editor;
    ed.insertImage(src, "Photo", 180, 72);
  }, GIF);
  await page.locator("#input").focus();
  await page.keyboard.type("alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango ".repeat(3));
  await page.evaluate(() => (window as unknown as { __editor: { setSelection: (a: number, b: number) => void } }).__editor.setSelection(0, 0));
}

async function choose(page: Page, name: string): Promise<void> {
  await page.locator("#input").focus();
  await page.keyboard.press("Shift+F10");
  const item = page.locator("#context").getByRole("button", { name, exact: true });
  await item.scrollIntoViewIfNeeded();
  await item.click();
}

test("an image can sit inline, beside the text, or on its own line", async ({ page }) => {
  await newDoc(page);
  await picture(page);
  const inline = (await frames(page))[0];
  expect(inline.wrap).toBe("inline");
  expect(inline.lineH).toBeGreaterThan(70);

  await choose(page, "Wrap text");
  await expect(page.locator("#sr-live")).toContainText("Wrap text");
  const wrapped = (await frames(page))[0];
  expect(wrapped.wrap).toBe("wrap");
  expect(wrapped.h).toBeGreaterThan(70);
  expect(wrapped.lineH).toBeLessThan(40);
  expect(wrapped.textX).toBeGreaterThan(wrapped.x + 100);
  expect(wrapped.belowX).toBeGreaterThanOrEqual(0);
  expect(wrapped.belowX).toBeLessThan(wrapped.x + 30);

  await choose(page, "Break text");
  await expect(page.locator("#sr-live")).toContainText("Break text");
  const broken = (await frames(page))[0];
  expect(broken.wrap).toBe("break");
  expect(broken.lineH).toBeGreaterThan(70);
  expect(broken.textX).toBeLessThan(broken.x + 30);
  expect(broken.belowX).toBeLessThan(broken.x + 30);

  await choose(page, "Inline");
  await expect(page.locator("#sr-live")).toContainText("Inline");
  expect((await frames(page))[0].lineH).toBeGreaterThan(70);
});

test("image wrap commands fit a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await picture(page);
  await page.locator("#input").focus();
  await page.keyboard.press("Shift+F10");
  const item = page.locator("#context").getByRole("button", { name: "Wrap text", exact: true });
  await item.scrollIntoViewIfNeeded();
  const box = await item.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await item.click();
  const wrapped = (await frames(page))[0];
  expect(wrapped.wrap).toBe("wrap");
  expect(wrapped.textX).toBeGreaterThan(wrapped.x + 80);
});
