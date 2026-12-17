import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0));
}

async function addSheet(page: Page, value: string): Promise<void> {
  await page.getByRole("button", { name: "Add sheet" }).click();
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page)).toBe(value);
}

test("move left reorders the tabs and undo puts them back", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await addSheet(page, "two");
  await addSheet(page, "three");
  await page.getByRole("button", { name: "Sheet menu" }).click();
  await page.locator("#sheet-move-left").click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1", "Sheet3", "Sheet2"]);
  await expect(page.locator("#tabs button.sheet.on")).toHaveText("Sheet3");
  expect(await raw(page)).toBe("three");
  await page.getByRole("button", { name: "Sheet menu" }).click();
  await page.locator("#sheet-move-left").click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet3", "Sheet1", "Sheet2"]);
  await page.getByRole("button", { name: "Sheet menu" }).click();
  await expect(page.locator("#sheet-move-left")).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1", "Sheet3", "Sheet2"]);
  await page.getByRole("button", { name: "Sheet1", exact: true }).click();
  await expect.poll(() => raw(page)).toBe("one");
});

test("move right stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await addSheet(page, "two");
  await page.getByRole("button", { name: "Sheet1", exact: true }).click();
  await page.getByRole("button", { name: "Sheet menu" }).click();
  const menu = page.locator("#sheet-menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  await page.locator("#sheet-move-right").click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet2", "Sheet1"]);
  await expect(page.locator("#tabs button.sheet.on")).toHaveText("Sheet1");
  expect(await raw(page)).toBe("one");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
