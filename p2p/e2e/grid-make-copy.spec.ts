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

async function openMenu(page: Page, name: string): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="${name}"]`);
  const box = await btn.boundingBox();
  const vw = page.viewportSize()?.width ?? 1440;
  if (box && box.width > 0 && box.x >= -1 && box.x + box.width <= vw + 1) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-open-menu="${name}"]`).click();
}

async function makeCopy(page: Page): Promise<void> {
  const before = page.url();
  await openMenu(page, "file");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Make a copy" }).click();
  await page.waitForFunction((url) => location.href !== url, before);
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true);
}

test("make a copy opens a new spreadsheet with the same values", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("hello");
  await makeCopy(page);
  await expect(page.locator("#title")).toHaveValue("Copy of Untitled spreadsheet");
  await expect.poll(() => raw(page, 0, 0)).toBe("hello");
});

test("make a copy stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("hello");
  await makeCopy(page);
  await expect.poll(() => raw(page, 0, 0)).toBe("hello");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
