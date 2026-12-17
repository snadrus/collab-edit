import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openWordCount(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="tools"]`);
  if (await btn.isVisible()) {
    await btn.click();
  } else {
    await page.locator("#menu-more").click();
    await page.locator(`[data-pop="more"] [data-open-menu="tools"]`).click();
  }
  await page.locator(`[data-pop="tools"] [data-act="wordcount"]`).click();
}

test("display word count while typing updates from 0 to 2", async ({ page }) => {
  await newDoc(page);
  await openWordCount(page);
  const box = page.getByRole("checkbox", { name: "Display word count while typing" });
  await box.check();
  const chip = page.locator("#word-count-live");
  await expect(chip).toHaveText("0 words");
  await page.keyboard.press("Escape");
  await expect(page.locator("#dialog")).toBeHidden();
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.keyboard.type("a b");
  await expect(chip).toHaveText("2 words");
});

test("the word count chip stays on screen on a phone and at 720px", async ({ page }) => {
  await newDoc(page);
  await openWordCount(page);
  await page.getByRole("checkbox", { name: "Display word count while typing" }).check();
  await page.keyboard.press("Escape");
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    const chip = page.locator("#word-count-live");
    await expect(chip).toBeVisible();
    const box = await chip.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
