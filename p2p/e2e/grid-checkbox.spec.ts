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

async function insertCheckbox(page: Page): Promise<void> {
  await openMenu(page, "insert");
  await page.locator("#menubar").getByRole("button", { name: "Checkbox" }).click();
}

test("insert checkbox toggles the cell", async ({ page }) => {
  await newSheet(page);
  await page.locator("#grid").click({ position: { x: 80, y: 64 }, modifiers: ["Shift"] });
  await insertCheckbox(page);
  const rules = await page.evaluate(() => (window as unknown as { __sheet: { validations: () => { check?: boolean; r2: number }[] } }).__sheet.validations());
  expect(rules.some((rule) => rule.check && rule.r2 === 1)).toBe(true);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  expect(await raw(page, 0, 0)).toBe("TRUE");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  expect(await raw(page, 0, 0)).toBe("FALSE");
  await page.locator("#grid").click({ position: { x: 80, y: 64 } });
  expect(await raw(page, 1, 0)).toBe("TRUE");
});

test("insert checkbox stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await insertCheckbox(page);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  expect(await raw(page, 0, 0)).toBe("TRUE");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  expect(await raw(page, 0, 0)).toBe("FALSE");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
