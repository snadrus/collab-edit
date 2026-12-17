import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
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

function shown(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(r, c), [r, c]);
}

async function custom(page: Page, pattern: string): Promise<void> {
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "format");
  await page.locator("[data-pop=format] [data-act=numfmt]").click();
  await page.locator("#fmt-pattern").fill(pattern);
  await page.locator("#fmt-ok").click();
}

test("a custom pattern groups thousands and a date pattern rewrites a date", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("1234.5");
  await page.keyboard.press("Enter");
  await custom(page, "#,##0.00");
  await expect.poll(() => shown(page, 0, 0)).toBe("1,234.50");
  await page.keyboard.press("Control+z");
  await expect.poll(() => shown(page, 0, 0)).toBe("1234.5");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("2026-01-05");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await openMenu(page, "format");
  await page.locator("[data-pop=format] [data-act=numfmt]").click();
  await page.locator("#fmt-pattern").fill("dd/mm/yyyy");
  await page.locator("#fmt-ok").click();
  await expect.poll(() => shown(page, 0, 1)).toBe("05/01/2026");
});

test("a custom currency wraps negatives", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("-12.5");
  await page.keyboard.press("Enter");
  await custom(page, "€#,##0.00;(€#,##0.00)");
  await expect.poll(() => shown(page, 0, 0)).toBe("(€12.50)");
});

test("custom number format stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await custom(page, "0.00");
  await expect.poll(() => shown(page, 0, 0)).toBe("8.00");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
