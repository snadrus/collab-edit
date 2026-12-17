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

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
}

test("shift cells left closes the gap and undo puts it back", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("10");
  await page.keyboard.press("Tab");
  await page.keyboard.type("20");
  await page.keyboard.press("Tab");
  await page.keyboard.type("30");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await openMenu(page, "edit");
  await page.locator("[data-pop=edit] [data-act=shift-left]").click();
  await expect.poll(() => raw(page, 0, 0)).toBe("10");
  await expect.poll(() => raw(page, 0, 1)).toBe("30");
  expect(await raw(page, 0, 2)).toBe("");
  await page.keyboard.press("Control+z");
  await expect.poll(() => raw(page, 0, 1)).toBe("20");
  expect(await raw(page, 0, 2)).toBe("30");
});

test("shift cells up rewrites a formula that pointed at the moved cell", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 84 } });
  await page.keyboard.type("=A3");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 60 } });
  await page.locator("#grid").click({ button: "right", position: { x: 80, y: 60 } });
  await page.locator("#cell-menu").getByRole("menuitem", { name: "Shift cells up" }).click();
  await expect.poll(() => raw(page, 0, 0)).toBe("1");
  await expect.poll(() => raw(page, 1, 0)).toBe("3");
  expect(await raw(page, 2, 0)).toBe("");
  expect(await raw(page, 2, 1)).toBe("=A2");
});

test("shift cells right moves a formula onto the cell it now points at", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("4");
  await page.keyboard.press("Tab");
  await page.keyboard.type("=A1");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "insert");
  await page.locator("[data-pop=insert] [data-act=shift-right]").click();
  await expect.poll(() => raw(page, 0, 1)).toBe("4");
  expect(await raw(page, 0, 0)).toBe("");
  expect(await raw(page, 0, 2)).toBe("=B1");
});

test("shift cells down stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ button: "right", position: { x: 80, y: 40 } });
  await page.locator("#cell-menu").getByRole("menuitem", { name: "Shift cells down" }).click();
  await expect.poll(() => raw(page, 1, 0)).toBe("8");
  expect(await raw(page, 2, 0)).toBe("9");
  expect(await raw(page, 0, 0)).toBe("");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
