import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

function caret(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __editor: { selection: () => { head: number } } }).__editor.selection().head);
}

test("navigation chords jump to a link, a list, a comment, and an image", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello");
  await page.evaluate(() => (window as unknown as { __editor: { setSelection: (a: number, b: number) => void } }).__editor.setSelection(0, 5));
  await page.locator("#input").focus();
  await page.keyboard.press("Control+k");
  await page.locator("#link-url").fill("https://example.com");
  await page.locator("#link-apply").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Item");
  await page.keyboard.press("Control+Shift+Digit8");
  await page.keyboard.press("Enter");
  await page.keyboard.type("After");
  await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { setSelection: (a: number, b: number) => void; addComment: (text: string) => boolean } }).__editor;
    ed.setSelection(0, 5);
    ed.addComment("A note");
  });
  const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
  await page.evaluate((src) => {
    const ed = (window as unknown as { __editor: { getText: () => string; setSelection: (a: number, b: number) => void; insertImage: (s: string, alt: string, w: number, h: number) => void } }).__editor;
    const end = ed.getText().length;
    ed.setSelection(end, end);
    ed.insertImage(src, "Dot", 40, 40);
  }, gif);
  await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { getText: () => string; setSelection: (a: number, b: number) => void } }).__editor;
    const end = ed.getText().length;
    ed.setSelection(end, end);
  });
  await page.locator("#input").focus();
  await page.keyboard.press("Control+Alt+p");
  await page.keyboard.press("l");
  expect(await caret(page)).toBe(0);
  await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { getText: () => string; setSelection: (a: number, b: number) => void } }).__editor;
    const end = ed.getText().length;
    ed.setSelection(end, end);
  });
  await page.locator("#input").focus();
  await page.keyboard.press("Control+Alt+p");
  await page.keyboard.press("c");
  expect(await caret(page)).toBe(0);
  await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { getText: () => string; setSelection: (a: number, b: number) => void } }).__editor;
    const end = ed.getText().length;
    ed.setSelection(end, end);
  });
  await page.locator("#input").focus();
  await page.keyboard.press("Control+Alt+p");
  await page.keyboard.press("o");
  const onList = await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { selection: () => { head: number }; paraAt: (i: number) => { list?: string } } }).__editor;
    return ed.paraAt(ed.selection().head).list === "bullet";
  });
  expect(onList).toBe(true);
  await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { getText: () => string; setSelection: (a: number, b: number) => void } }).__editor;
    const end = ed.getText().length;
    ed.setSelection(end, end);
  });
  await page.locator("#input").focus();
  await page.keyboard.press("Control+Alt+p");
  await page.keyboard.press("g");
  const onImage = await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { selection: () => { head: number }; styleAt: (i: number) => { embed?: string } } }).__editor;
    return ed.styleAt(ed.selection().head).embed === "img";
  });
  expect(onImage).toBe(true);
});

async function openHelp(page: Page): Promise<void> {
  const direct = page.locator("#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu=help]");
  if (await direct.isVisible()) await direct.click();
  else {
    await page.locator("#menu-more").click();
    await page.locator("[data-pop=more] [data-open-menu=help]").click();
  }
  await page.locator("[data-pop=help] [data-act=help]").click();
}

test("Help explains the jumps that exist", async ({ page }) => {
  await newDoc(page);
  await openHelp(page);
  await expect(page.locator("#dialog-title")).toHaveText("Help");
  await expect(page.locator("#dialog-body")).toContainText("Ctrl+Alt+N");
  await expect(page.locator("#dialog-body")).toContainText("not separate pages");
});

test("the Help dialog fits a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await openHelp(page);
  const card = page.locator(".dialog-card");
  const box = await card.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await expect(page.locator("#dialog-body")).toContainText("Ctrl+Alt+P");
});
