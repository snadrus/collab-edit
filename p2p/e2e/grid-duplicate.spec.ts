import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
}

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
}

async function duplicateSheet(page: Page): Promise<void> {
  await newSheet(page);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("Hello");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Side");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("Hello");

  await page.getByRole("button", { name: "Sheet menu" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1", "Copy of Sheet1"]);
  await expect(page.locator("#tabs button.sheet.on")).toHaveText("Copy of Sheet1");
  await expect.poll(() => raw(page, 0, 0)).toBe("Hello");
  await expect.poll(() => raw(page, 0, 1)).toBe("Side");

  await page.getByRole("button", { name: "Sheet1", exact: true }).click();
  await expect.poll(() => raw(page, 0, 0)).toBe("Hello");
  await expect.poll(() => raw(page, 0, 1)).toBe("Side");
}

test("Duplicate on the sheet tab copies the sheet and its cells", async ({ page }) => {
  await duplicateSheet(page);
});

test("on a phone, Duplicate stays on screen", async ({ page }) => {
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
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1", "Copy of Sheet1"]);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
