import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
}

test("typing a prefix offers another value from the column", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("apple");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ap");
  const pop = page.locator("#col-pop");
  await expect(pop).toBeVisible();
  await expect(pop).toContainText("apple");
  await page.keyboard.press("Enter");
  expect(await raw(page, 1, 0)).toBe("apple");
  await page.locator("#grid").click({ position: { x: 80, y: 88 } });
  await page.keyboard.type("zz");
  await expect(pop).toBeHidden();
  await page.keyboard.press("Enter");
  expect(await raw(page, 2, 0)).toBe("zz");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect(await raw(page, 2, 0)).toBe("");
});

test("column suggestions stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("apple");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ap");
  const pop = page.locator("#col-pop");
  await expect(pop).toBeVisible();
  const box = await pop.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await page.keyboard.press("Enter");
  expect(await raw(page, 1, 0)).toBe("apple");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
