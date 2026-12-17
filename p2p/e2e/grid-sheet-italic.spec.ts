import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
}

function styleAt(page: Page): Promise<{ b?: boolean; i?: boolean } | null> {
  return page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { b?: boolean; i?: boolean } | null } }).__sheet.style(0, 0));
}

test("a sheet can be deleted unless it is the last one, and Ctrl+I toggles italic", async ({ page }) => {
  await newSheet(page);
  await page.getByRole("button", { name: "Add sheet" }).click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1", "Sheet2"]);

  await page.getByRole("button", { name: "Sheet menu" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1"]);

  await page.getByRole("button", { name: "Sheet menu" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
  await page.keyboard.press("Escape");

  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("Hello");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Control+i");
  await expect.poll(() => styleAt(page)).toMatchObject({ i: true });
  await page.keyboard.press("Control+i");
  await expect.poll(async () => (await styleAt(page))?.i).toBe(false);
  await page.keyboard.press("Control+b");
  await expect.poll(() => styleAt(page)).toMatchObject({ b: true });
  await page.keyboard.press("Control+b");
  await expect.poll(async () => (await styleAt(page))?.b).toBe(false);
});

test("on a phone, the sheet menu opens on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.getByRole("button", { name: "Add sheet" }).click();
  await page.getByRole("button", { name: "Sheet menu" }).click();
  const menu = page.locator("#sheet-menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.y).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1"]);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
