import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.evaluate(() => (window as unknown as { __editor: { insertTable: (r: number, c: number) => void } }).__editor.insertTable(2, 2));
  await page.locator("#input").focus();
  await page.keyboard.type("A");
  await page.keyboard.press("Tab");
  await page.keyboard.type("B");
  await page.keyboard.press("Tab");
  await page.keyboard.type("C");
  await page.keyboard.press("Tab");
  await page.keyboard.type("D");
}

function caret(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __editor: { selection: () => { head: number } } }).__editor.selection().head);
}

function indexOf(page: Page, letter: string): Promise<number> {
  return page.evaluate((ch) => (window as unknown as { __editor: { getText: () => string } }).__editor.getText().indexOf(ch), letter);
}

test("table chords jump to the end, the start, and out of the table", async ({ page }) => {
  await newDoc(page);
  await page.locator("#input").focus();
  await page.keyboard.press("Control+Alt+Shift+t");
  await page.keyboard.press("d");
  expect(await caret(page)).toBe(await indexOf(page, "D"));
  await page.keyboard.press("Control+Alt+Shift+t");
  await page.keyboard.press("s");
  expect(await caret(page)).toBe(await indexOf(page, "A"));
  await page.keyboard.press("Control+Alt+Shift+t");
  await page.keyboard.press("l");
  expect(await caret(page)).toBe(await indexOf(page, "B"));
  await page.keyboard.press("Control+Alt+Shift+t");
  await page.keyboard.press("m");
  expect(await caret(page)).toBe(await indexOf(page, "D"));
  await page.keyboard.press("Control+Alt+Shift+t");
  await page.keyboard.press("e");
  const after = await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { getText: () => string; selection: () => { head: number } } }).__editor;
    return { head: ed.selection().head, len: ed.getText().length };
  });
  expect(after.head).toBeGreaterThanOrEqual(after.len);
});

test("table chords work at a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await page.locator("#input").focus();
  await page.keyboard.press("Control+Alt+Shift+t");
  await page.keyboard.press("d");
  expect(await caret(page)).toBe(await indexOf(page, "D"));
});
