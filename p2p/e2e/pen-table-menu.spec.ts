import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function rows(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __editor: { tableRows: () => number } }).__editor.tableRows());
}

test("the table context menu adds and removes a row", async ({ page }) => {
  await newDoc(page);
  await page.evaluate(() => (window as unknown as { __editor: { insertTable: (r: number, c: number) => void } }).__editor.insertTable(3, 3));
  await expect.poll(() => rows(page)).toBe(3);
  await page.keyboard.press("Shift+F10");
  await page.locator("#context").getByRole("button", { name: "Add row", exact: true }).click();
  await expect.poll(() => rows(page)).toBe(4);
  await page.keyboard.press("Shift+F10");
  await page.locator("#context").getByRole("button", { name: "Remove row", exact: true }).click();
  await expect.poll(() => rows(page)).toBe(3);
});

test("right-click outside a table does not offer table actions", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hello");
  await page.locator("#pages .page").first().click({ button: "right", position: { x: 90, y: 140 } });
  await expect(page.locator("#context")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add row", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cut", exact: true })).toBeVisible();
});

test("the table menu stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.evaluate(() => (window as unknown as { __editor: { insertTable: (r: number, c: number) => void } }).__editor.insertTable(2, 2));
    await page.keyboard.press("Shift+F10");
    const item = page.locator("#context").getByRole("button", { name: "Add column", exact: true });
    await expect(item).toBeVisible();
    const box = await page.locator("#context").boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
});
