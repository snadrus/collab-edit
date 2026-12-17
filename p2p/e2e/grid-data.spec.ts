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
  const btn = page.locator(`.menu-btn[data-menu="${name}"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-open-menu="${name}"]`).click();
}

test("Data sorts the sheet by the current column", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("beta");
  await page.keyboard.press("Enter");
  await page.keyboard.type("alpha");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("beta");
  await expect.poll(() => raw(page, 1, 0)).toBe("alpha");
  await expect.poll(() => raw(page, 0, 1)).toBe("one");
  await expect.poll(() => raw(page, 1, 1)).toBe("two");

  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "data");
  await page.locator("[data-act=sort-az]").click();
  await expect.poll(() => raw(page, 0, 0)).toBe("alpha");
  await expect.poll(() => raw(page, 0, 1)).toBe("two");
  await expect.poll(() => raw(page, 1, 0)).toBe("beta");

  await openMenu(page, "data");
  await page.locator("[data-act=sort-za]").click();
  await expect.poll(() => raw(page, 0, 0)).toBe("beta");
  await expect.poll(() => raw(page, 0, 1)).toBe("one");
});

test("a filter on the header row hides the other values", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("Kind");
  await page.keyboard.press("Enter");
  await page.keyboard.type("apple");
  await page.keyboard.press("Enter");
  await page.keyboard.type("pear");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 2, 0)).toBe("pear");

  await openMenu(page, "data");
  await page.locator("[data-act=filter]").click();
  await page.getByRole("button", { name: "Filter A" }).click();
  await page.getByRole("checkbox", { name: "pear" }).uncheck();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { painted: () => string[] } }).__sheet.painted().join("\n"))).not.toContain("pear");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { painted: () => string[] } }).__sheet.painted().join("\n"))).toContain("apple");

  await openMenu(page, "data");
  await page.locator("[data-act=filter]").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { painted: () => string[] } }).__sheet.painted().join("\n"))).toContain("pear");
});

test("View freezes one row and one column, and Help lists shortcuts", async ({ page }) => {
  await newSheet(page);
  await openMenu(page, "view");
  await page.locator("[data-act=freeze1r]").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { freeze: () => { r: number; c: number } } }).__sheet.freeze())).toEqual({ r: 1, c: 0 });
  await openMenu(page, "view");
  await page.locator("[data-act=freeze1c]").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { freeze: () => { r: number; c: number } } }).__sheet.freeze())).toEqual({ r: 1, c: 1 });

  await page.keyboard.press("Control+/");
  const dialog = page.locator("#dialog");
  await expect(dialog).toContainText("Keyboard shortcuts");
  await expect(dialog).toContainText("Ctrl+F");
  await expect(dialog).toContainText("Alt+Shift+5");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  await openMenu(page, "help");
  await page.locator("[data-act=shortcuts]").click();
  await expect(dialog).toContainText("Keyboard shortcuts");
});

test("on a phone, Data, View, and Help stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "data");
  const filter = page.locator("[data-act=filter]");
  await expect(filter).toBeVisible();
  const box = await filter.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await filter.click();
  await expect(page.getByRole("button", { name: "Filter A" })).toBeVisible();
  await openMenu(page, "help");
  await expect(page.locator("[data-act=shortcuts]")).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
