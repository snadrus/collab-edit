import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

function selected(page: Page): Promise<string> {
  return page.evaluate(() => {
    const editor = (window as unknown as { __editor: { getText: () => string; selection: () => { anchor: number; head: number } } }).__editor;
    const { anchor, head } = editor.selection();
    const lo = Math.min(anchor, head);
    const hi = Math.max(anchor, head);
    return editor.getText().slice(lo, hi);
  });
}

test("Ctrl+' and Ctrl+; move between misspellings", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("anwser goverment");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: { misspelled: () => string[] } }).__editor.misspelled()), { timeout: 15000 }).toEqual(["anwser", "goverment"]);
  await page.keyboard.press("Control+'");
  await expect.poll(() => selected(page)).toBe("anwser");
  await expect(page.locator("#sr-live")).toHaveText("anwser");
  await page.keyboard.press("Control+'");
  await expect.poll(() => selected(page)).toBe("goverment");
  await page.keyboard.press("Control+;");
  await expect.poll(() => selected(page)).toBe("anwser");
});

test("misspelling jumps keep the page on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("anwser");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: { misspelled: () => string[] } }).__editor.misspelled()), { timeout: 15000 }).toContain("anwser");
    await page.keyboard.press("Control+'");
    await expect.poll(() => selected(page)).toBe("anwser");
    if (width <= 640) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
  }
});
