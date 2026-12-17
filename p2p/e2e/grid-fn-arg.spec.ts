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

test("the formula hint marks the argument at the caret", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("=IF(");
  const hint = page.locator("#fn-arg");
  await expect(hint).toBeVisible();
  await expect(hint.locator(".on")).toHaveText("condition");
  await page.keyboard.type("SUM(");
  await expect(hint.locator(".on")).toHaveText("range");
  await page.keyboard.type("1),");
  await expect(hint.locator(".on")).toHaveText("if_true");
  await page.keyboard.type("2,");
  await expect(hint.locator(".on")).toHaveText("if_false");
  await page.keyboard.type("3)");
  await page.keyboard.press("Enter");
  await expect(hint).toBeHidden();
  expect(await raw(page, 0, 0)).toBe("=IF(SUM(1),2,3)");
});

test("a formula argument hint stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("=IF(1,");
  const hint = page.locator("#fn-arg");
  await expect(hint).toBeVisible();
  await expect(hint.locator(".on")).toHaveText("if_true");
  const box = await hint.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
