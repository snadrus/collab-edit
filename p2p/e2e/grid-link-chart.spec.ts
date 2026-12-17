import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function linkOf(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { link: (r: number, c: number) => string } }).__sheet.link(0, 0));
}

function raw(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0));
}

function chartCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __sheet: { charts: () => unknown[] } }).__sheet.charts().length);
}

async function clickTool(page: Page, id: string): Promise<void> {
  const btn = page.locator(`#${id}`);
  if (!(await btn.isVisible())) await page.locator("#toolbar-more").click();
  await btn.click();
}

test("toolbar link and chart", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("Docs");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await clickTool(page, "link-tool");
  await page.locator("#cell-dialog-text").fill("Docs");
  await page.locator("#cell-dialog-body").fill("https://example.com/docs");
  await page.locator("#cell-dialog-ok").click();
  expect(await raw(page)).toBe("Docs");
  expect(await linkOf(page)).toBe("https://example.com/docs");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 64 }, modifiers: ["Shift"] });
  await clickTool(page, "chart-tool");
  expect(await chartCount(page)).toBe(1);
  await expect(page.locator("#chartbox")).toBeVisible();
});

test("link and chart stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("Phone");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await clickTool(page, "link-tool");
  const box = await page.locator("#cell-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#cell-dialog-body").fill("https://example.com/m");
  await page.locator("#cell-dialog-ok").click();
  expect(await linkOf(page)).toBe("https://example.com/m");
  expect(await raw(page)).toBe("Phone");
  await clickTool(page, "chart-tool");
  expect(await chartCount(page)).toBe(1);
  await expect(page.locator("#chartbox")).toBeVisible();
  const chart = await page.locator("#chartbox").boundingBox();
  expect(chart).toBeTruthy();
  expect(chart!.x).toBeGreaterThanOrEqual(-1);
  expect(chart!.x + chart!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
