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

async function dataItem(page: Page, name: string): Promise<void> {
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name, exact: true }).click();
}

async function column(page: Page, x: number, values: string[]): Promise<void> {
  await page.locator("#grid").click({ position: { x, y: 40 } });
  for (const value of values) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
}

test("remove duplicates, trim whitespace, and cleanup suggestions", async ({ page }) => {
  await newSheet(page);
  await column(page, 80, ["red", "red", "blue"]);
  await column(page, 180, ["1", "1", "2"]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await dataItem(page, "Remove duplicates");
  expect(await raw(page, 0, 0)).toBe("red");
  expect(await raw(page, 0, 1)).toBe("1");
  expect(await raw(page, 1, 0)).toBe("");
  expect(await raw(page, 1, 1)).toBe("");
  expect(await raw(page, 2, 0)).toBe("blue");
  expect(await raw(page, 2, 1)).toBe("2");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect(await raw(page, 1, 0)).toBe("red");
  expect(await raw(page, 1, 1)).toBe("1");

  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await page.keyboard.type("  hello   world  ");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await dataItem(page, "Trim whitespace");
  expect(await raw(page, 0, 2)).toBe("hello world");

  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await page.keyboard.type("  x  ");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await dataItem(page, "Cleanup suggestions");
  await expect(page.locator("#cleanup-note")).toContainText("extra spaces");
  await page.locator("#cleanup-trim").click();
  expect(await raw(page, 0, 3)).toBe("x");
});

test("cleanup suggestions stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("  x  ");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await dataItem(page, "Cleanup suggestions");
  const box = await page.locator("#cleanup-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await page.locator("#cleanup-trim").click();
  expect(await raw(page, 0, 0)).toBe("x");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
