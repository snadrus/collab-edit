import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function head(page: Page): Promise<string> {
  return page.locator("#sr-mirror").getAttribute("data-head") as Promise<string>;
}

test("Ctrl+Alt+N and P then H or 2 move between headings", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Intro");
  await page.keyboard.press("Control+Alt+1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("body");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Later");
  await page.keyboard.press("Control+Alt+2");
  await page.keyboard.press("Control+Alt+p");
  await page.keyboard.press("h");
  await expect.poll(() => head(page)).toBe("0");
  await page.keyboard.press("Control+Alt+n");
  await page.keyboard.press("2");
  await expect.poll(() => page.evaluate(() => {
    const at = Number(document.querySelector("#sr-mirror")?.getAttribute("data-head"));
    return (window as unknown as { __editor: { getText: () => string } }).__editor.getText().slice(at, at + 5);
  })).toBe("Later");
});

test("heading jumps keep the page on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("Intro");
    await page.keyboard.press("Control+Alt+1");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Later");
    await page.keyboard.press("Control+Alt+1");
    await page.keyboard.press("Control+Alt+p");
    await page.keyboard.press("h");
    await expect.poll(() => head(page)).toBe("0");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  }
});
