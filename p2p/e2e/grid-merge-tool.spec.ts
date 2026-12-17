import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function merges(page: Page): Promise<{ r1: number; c1: number; r2: number; c2: number }[]> {
  return page.evaluate(() => (window as unknown as { __sheet: { merges: () => { r1: number; c1: number; r2: number; c2: number }[] } }).__sheet.merges());
}

function raw(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0));
}

async function clickMerge(page: Page): Promise<void> {
  const btn = page.locator("#merge-tool");
  if (!(await btn.isVisible())) await page.locator("#toolbar-more").click();
  await btn.click();
}

async function selectBlock(page: Page): Promise<void> {
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 64 }, modifiers: ["Shift"] });
}

test("toolbar merge joins the selection and a second click splits it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("top");
  await page.keyboard.press("Enter");
  await selectBlock(page);
  await clickMerge(page);
  expect(await merges(page)).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 1 }]);
  await expect(page.locator("#merge-tool")).toHaveAttribute("aria-pressed", "true");
  expect(await raw(page)).toBe("top");
  await clickMerge(page);
  expect(await merges(page)).toEqual([]);
  await expect(page.locator("#merge-tool")).toHaveAttribute("aria-pressed", "false");
  expect(await raw(page)).toBe("top");
});

test("merge stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("top");
  await page.keyboard.press("Enter");
  await selectBlock(page);
  await clickMerge(page);
  expect(await merges(page)).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 1 }]);
  expect(await raw(page)).toBe("top");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await clickMerge(page);
  expect(await merges(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
