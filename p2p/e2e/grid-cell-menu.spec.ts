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

async function cellMenu(page: Page, x: number, y: number, name: string): Promise<void> {
  await page.locator("#grid").click({ position: { x, y } });
  await page.locator("#grid").click({ button: "right", position: { x, y } });
  await page.locator("#cell-menu").getByRole("menuitem", { name }).click();
}

test("the cell menu pastes values and format", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Control+b");
  await cellMenu(page, 80, 40, "Copy");
  await cellMenu(page, 180, 40, "Paste values only");
  await expect.poll(() => raw(page, 0, 1)).toBe("hello");
  const pasted = await page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { b?: boolean } | null } }).__sheet.style(0, 1));
  expect(pasted?.b).toBeFalsy();
  await cellMenu(page, 280, 40, "Paste format only");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { b?: boolean } | null } }).__sheet.style(0, 2)?.b === true)).toBe(true);
  expect(await raw(page, 0, 2)).toBe("");
  await cellMenu(page, 80, 40, "Clear formatting");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { b?: boolean } | null } }).__sheet.style(0, 0)?.b === true)).toBe(false);
  expect(await raw(page, 0, 0)).toBe("hello");
});

test("the cell menu adds a note, a link, and a row", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await cellMenu(page, 80, 40, "Note");
  await page.locator("#cell-dialog-body").fill("remember");
  await page.locator("#cell-dialog-ok").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { note: (r: number, c: number) => string } }).__sheet.note(0, 0))).toBe("remember");
  await cellMenu(page, 80, 40, "Insert link");
  await page.locator("#cell-dialog-body").fill("https://example.com");
  await page.locator("#cell-dialog-ok").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { link: (r: number, c: number) => string } }).__sheet.link(0, 0))).toBe("https://example.com");
  expect(await raw(page, 0, 0)).toBe("keep");
  await cellMenu(page, 80, 40, "Insert row above");
  await expect.poll(() => raw(page, 1, 0)).toBe("keep");
  expect(await raw(page, 0, 0)).toBe("");
});

test("the cell menu opens conditional formatting and data validation", async ({ page }) => {
  await newSheet(page);
  await cellMenu(page, 80, 40, "Conditional formatting");
  await expect(page.locator("#cf-side")).toBeVisible();
  await page.locator("#cf-side").getByRole("button", { name: "Close" }).click();
  await cellMenu(page, 80, 40, "Data validation");
  await expect(page.locator("#valid-dialog")).toBeVisible();
});

test("the cell menu stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ button: "right", position: { x: 80, y: 40 } });
  await expect(page.locator("#cell-menu")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#cell-menu").getByRole("menuitem", { name: "Note" }).click();
  await page.locator("#cell-dialog-body").fill("on the phone");
  await page.locator("#cell-dialog-ok").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { note: (r: number, c: number) => string } }).__sheet.note(0, 0))).toBe("on the phone");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
