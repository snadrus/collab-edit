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

async function column(page: Page, x: number, values: string[]): Promise<void> {
  await page.locator("#grid").click({ position: { x, y: 40 } });
  for (const value of values) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
}

async function sortByTwo(page: Page): Promise<void> {
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 108 }, modifiers: ["Shift"] });
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Sort range...", exact: true }).click();
  await page.locator("#sort-col-1").selectOption("0");
  await page.locator("#sort-dir-1").selectOption("az");
  await page.locator("#sort-col-2").selectOption("1");
  await page.locator("#sort-dir-2").selectOption("az");
  await page.locator("#sort-ok").click();
}

test("sort range uses a second column when the first one ties", async ({ page }) => {
  await newSheet(page);
  await column(page, 80, ["name", "ada", "ada", "bea"]);
  await column(page, 180, ["score", "2", "1", "3"]);
  await sortByTwo(page);
  expect(await raw(page, 0, 0)).toBe("name");
  expect(await raw(page, 1, 0)).toBe("ada");
  expect(await raw(page, 1, 1)).toBe("1");
  expect(await raw(page, 2, 0)).toBe("ada");
  expect(await raw(page, 2, 1)).toBe("2");
  expect(await raw(page, 3, 0)).toBe("bea");
  expect(await raw(page, 3, 1)).toBe("3");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect(await raw(page, 1, 1)).toBe("2");
  expect(await raw(page, 2, 1)).toBe("1");
});

test("a two-column sort stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await column(page, 80, ["name", "ada", "ada", "bea"]);
  await column(page, 180, ["score", "2", "1", "3"]);
  await sortByTwo(page);
  expect(await raw(page, 1, 1)).toBe("1");
  expect(await raw(page, 2, 1)).toBe("2");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
