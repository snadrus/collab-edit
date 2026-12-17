import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function display(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(r, c), [r, c]);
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

async function formatCell(page: Page, x: number, value: string, format: string): Promise<void> {
  await page.locator("#grid").click({ position: { x, y: 40 } });
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x, y: 40 } });
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: format, exact: true }).click();
}

test("scientific, accounting, time, and duration formats show on the grid", async ({ page }) => {
  await newSheet(page);
  await formatCell(page, 80, "1234", "Scientific");
  await expect.poll(() => display(page, 0, 0)).toBe("1.23E+03");
  await formatCell(page, 180, "-1234.5", "Accounting");
  await expect.poll(() => display(page, 0, 1)).toBe("$ (1,234.50)");
  await formatCell(page, 280, "-50", "Financial");
  await expect.poll(() => display(page, 0, 2)).toBe("($50.00)");
  await formatCell(page, 380, "0.5", "Time");
  await expect.poll(() => display(page, 0, 3)).toBe("12:00:00");
  await formatCell(page, 480, "1.5", "Duration");
  await expect.poll(() => display(page, 0, 4)).toBe("36:00:00");
});

test("a scientific format stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await formatCell(page, 80, "1234", "Scientific");
  await expect.poll(() => display(page, 0, 0)).toBe("1.23E+03");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
