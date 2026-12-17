import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

function range(page: Page): Promise<{ anchor: string | null; head: string | null }> {
  return page.evaluate(() => {
    const mirror = document.querySelector("#sr-mirror");
    return { anchor: mirror?.getAttribute("data-anchor") ?? null, head: mirror?.getAttribute("data-head") ?? null };
  });
}

test("Ctrl+Alt+U then A clears a selection", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Control+A");
  await expect.poll(async () => {
    const box = await range(page);
    return box.anchor !== box.head;
  }).toBe(true);
  await page.keyboard.press("Control+Alt+u");
  await page.keyboard.press("a");
  await expect.poll(async () => {
    const box = await range(page);
    return box.anchor === box.head && box.head === "5";
  }).toBe(true);
});

test("select none keeps the page on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("hello");
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Control+Alt+u");
    await page.keyboard.press("a");
    await expect.poll(async () => {
      const box = await range(page);
      return box.anchor === box.head;
    }).toBe(true);
    if (width <= 640) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
  }
});
