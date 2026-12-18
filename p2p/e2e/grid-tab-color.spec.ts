import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
}

function tabShadow(page: Page): Promise<string> {
  return page.locator("#tabs button.sheet.on").evaluate((el) => getComputedStyle(el).boxShadow);
}

test("the sheet menu colors the tab and undo clears it", async ({ page }) => {
  await newSheet(page);
  await page.getByRole("button", { name: "Sheet menu" }).click();
  await page.getByRole("button", { name: "Green", exact: true }).click();
  await expect.poll(() => tabShadow(page)).toContain("24, 128, 56");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  await expect.poll(() => tabShadow(page)).toBe("none");
});

test("tab color stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.getByRole("button", { name: "Sheet menu" }).click();
  const menu = page.locator("#sheet-menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  await page.getByRole("button", { name: "Blue", exact: true }).click();
  await expect.poll(() => tabShadow(page)).toContain("26, 115, 232");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
