import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function style(page: Page): Promise<{ b?: boolean } | null> {
  return page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { b?: boolean } | null } }).__sheet.style(0, 0));
}

function raw(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0));
}

test("Alt+O bolds the cell and a second Alt+F closes File", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("menu");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Alt+o");
  const format = page.locator("[data-pop='format']");
  await expect(format).toBeVisible();
  await expect(format.locator("button").first()).toHaveClass(/menu-active/);
  await page.keyboard.press("Enter");
  expect((await style(page))?.b).toBe(true);
  expect(await raw(page)).toBe("menu");
  await page.keyboard.press("Alt+f");
  await expect(page.locator("[data-pop='file']")).toBeVisible();
  await page.keyboard.press("Alt+f");
  await expect(page.locator("[data-pop='file']")).toBeHidden();
});

test("menu access keys stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.press("Alt+h");
  const help = page.locator("[data-pop='help']");
  await expect(help).toBeVisible();
  const box = await help.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
