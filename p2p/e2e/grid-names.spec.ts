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

async function column(page: Page, x: number, values: string[]): Promise<void> {
  await page.locator("#grid").click({ position: { x, y: 40 } });
  for (const value of values) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
}

test("a named range is summed and undo removes the name", async ({ page }) => {
  await newSheet(page);
  await column(page, 80, ["2", "3"]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 64 }, modifiers: ["Shift"] });
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Named ranges", exact: true }).click();
  await page.locator("#name-input").fill("Total");
  await page.locator("#name-ok").click();
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("=SUM(Total)");
  await page.keyboard.press("Enter");
  expect(await display(page, 0, 1)).toBe("5");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("=Total");
  await page.keyboard.press("Enter");
  expect(await display(page, 0, 1)).toBe("#NAME?");
});

test("a one-cell name stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Named ranges", exact: true }).click();
  await expect(page.locator("#name-dialog")).toBeVisible();
  await page.locator("#name-input").fill("Price");
  await page.locator("#name-ok").click();
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("=Price");
  await page.keyboard.press("Enter");
  expect(await display(page, 0, 1)).toBe("4");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
