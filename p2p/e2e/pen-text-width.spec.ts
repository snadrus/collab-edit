import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function pickWidth(page: Page, act: string): Promise<void> {
  const direct = page.locator("#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu=view]");
  if (await direct.isVisible()) await direct.click();
  else {
    await page.locator("#menu-more").click();
    await page.locator("[data-pop=more] [data-open-menu=view]").click();
  }
  await page.locator("[data-pop=view] .sub-label", { hasText: "Text width" }).click();
  await page.locator(`[data-pop=view] [data-act=${act}]`).click();
}

function pageWidth(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __editor: { page: () => { textWidth: string; pageless: boolean } } }).__editor.page().textWidth);
}

function lineRight(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __editor: { lineBoxes: () => { right: number }[] } }).__editor.lineBoxes()[0].right);
}

test("narrow and wide pageless text use different line widths", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("One long sentence that has to wrap once the column gets narrow enough to matter.");
  await pickWidth(page, "text-narrow");
  expect(await pageWidth(page)).toBe("narrow");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)))));
  const narrow = await lineRight(page);
  await pickWidth(page, "text-wide");
  expect(await pageWidth(page)).toBe("wide");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)))));
  const wide = await lineRight(page);
  expect(narrow).toBeLessThan(580);
  expect(wide).toBeGreaterThan(narrow + 80);
});

test("text width fits a phone menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  const direct = page.locator("#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu=view]");
  if (await direct.isVisible()) await direct.click();
  else {
    await page.locator("#menu-more").click();
    await page.locator("[data-pop=more] [data-open-menu=view]").click();
  }
  const label = page.locator("[data-pop=view] .sub-label", { hasText: "Text width" });
  await label.scrollIntoViewIfNeeded();
  const box = await label.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await label.click();
  await page.locator("[data-pop=view] [data-act=text-narrow]").click();
  expect(await pageWidth(page)).toBe("narrow");
});
