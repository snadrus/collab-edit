import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

test("Alt+O opens Format and Down three times runs the third item", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("ab");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Alt+o");
  await expect(page.locator("[data-pop=format]")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator("#bold")).toHaveAttribute("aria-pressed", "true");
});

test("Alt+F, Alt+T, and Alt+H open those menus", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.press("Alt+f");
  await expect(page.locator("[data-pop=file]")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+t");
  await expect(page.locator("[data-pop=tools]")).toBeVisible();
  await expect(page.locator(`[data-pop="tools"] [data-act="wordcount"]`)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+h");
  await expect(page.locator("[data-pop=help]")).toBeVisible();
});

test("menu access keys stay on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.press("Alt+o");
    const pop = page.locator("[data-pop=format]");
    await expect(pop).toBeVisible();
    const box = await pop.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
});
