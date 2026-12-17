import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function text(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText());
}

async function openFormat(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="format"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="format"]`).click();
}

test("arrow keys run the third Format item", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("ab");
  await page.keyboard.press("Control+A");
  await openFormat(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator("#bold")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-pop=format]")).toBeHidden();
});

test("Right opens a submenu, Left and Escape close it", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("ab");
  await page.keyboard.press("Control+A");
  await openFormat(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "UPPERCASE" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toBe("AB");

  await openFormat(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("button", { name: "UPPERCASE" })).toBeHidden();
  await expect(page.locator("[data-pop=format]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-pop=format]")).toBeHidden();
  await page.keyboard.type("c");
  await expect.poll(() => text(page)).toBe("ABc");
});

test("Format menu keys stay on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await openFormat(page);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const item = page.locator("[data-pop=format] button.menu-active");
    await expect(item).toHaveText("Bold");
    const box = await item.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
});
