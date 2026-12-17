import { expect, test, type Page } from "playwright/test";

async function openFontMenu(page: Page): Promise<void> {
  const font = page.locator("#font");
  if (!(await font.isVisible())) {
    await page.getByRole("button", { name: "More tools" }).click();
    await expect(font).toBeVisible();
  }
}

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

test("More fonts adds a face and the next text uses it", async ({ page }) => {
  await newDoc(page);
  await page.locator("#font").selectOption("__more__");
  const search = page.getByRole("searchbox", { name: "Search fonts" });
  await search.fill("gar");
  await expect(page.getByRole("option", { name: "Garamond" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Arial" })).toHaveCount(0);
  await page.getByRole("option", { name: "Garamond" }).click();
  await expect(page.locator("#sr-live")).toHaveText("Garamond");
  await expect(page.locator("#font")).toHaveValue("Garamond");
  await page.keyboard.type("Hi");
  await expect.poll(() => page.evaluate(() => {
    const editor = (window as unknown as { __editor: { styleAt: (index: number) => { font?: string } } }).__editor;
    return editor.styleAt(0).font;
  })).toBe("Garamond");
});

test("the font dialog stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await openFontMenu(page);
    await page.locator("#font").selectOption("__more__");
    const search = page.getByRole("searchbox", { name: "Search fonts" });
    await expect(search).toBeVisible();
    const box = await search.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
    await expect(page.locator("#dialog")).toBeHidden();
  }
});
