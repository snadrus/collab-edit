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

async function fill3(page: Page): Promise<void> {
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await page.keyboard.type("6");
  await page.keyboard.press("Enter");
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
}

test("Ctrl+X cuts a range and Ctrl+Z restores it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Control+x");
  await page.locator("#grid").click({ position: { x: 290, y: 40 } });
  await page.keyboard.press("Control+v");
  await expect.poll(() => raw(page, 0, 2)).toBe("a");
  await expect.poll(() => raw(page, 1, 2)).toBe("b");
  await expect.poll(() => raw(page, 0, 0)).toBe("");
  await expect.poll(() => raw(page, 1, 0)).toBe("");
  await page.keyboard.press("Control+z");
  await expect.poll(() => raw(page, 0, 0)).toBe("a");
  await expect.poll(() => raw(page, 1, 0)).toBe("b");
});

test("Ctrl+A, Shift+Space, and Ctrl+Space select what Delete clears", async ({ page }) => {
  await newSheet(page);
  await fill3(page);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) await expect.poll(() => raw(page, r, c)).toBe("");

  await fill3(page);
  await page.locator("#grid").click({ position: { x: 180, y: 64 } });
  await page.keyboard.press("Shift+Space");
  await page.keyboard.press("Delete");
  await expect.poll(() => raw(page, 1, 0)).toBe("");
  await expect.poll(() => raw(page, 1, 1)).toBe("");
  await expect.poll(() => raw(page, 1, 2)).toBe("");
  await expect.poll(() => raw(page, 0, 1)).toBe("2");
  await expect.poll(() => raw(page, 2, 1)).toBe("8");

  await page.locator("#grid").click({ position: { x: 180, y: 64 } });
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 64 } });
  await page.keyboard.press("Control+Space");
  await page.keyboard.press("Delete");
  await expect.poll(() => raw(page, 0, 1)).toBe("");
  await expect.poll(() => raw(page, 1, 1)).toBe("");
  await expect.poll(() => raw(page, 2, 1)).toBe("");
  await expect.poll(() => raw(page, 0, 0)).toBe("1");
  await expect.poll(() => raw(page, 0, 2)).toBe("3");
});

test("F2 edits the cell without clearing it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("F2");
  await page.keyboard.type("!");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("hello!");
});

test("Insert row below and Ctrl+Alt+- put the row back, and formulas follow", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("=A2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "insert");
  await page.locator("#menubar [data-act=insrowbelow]").click();
  await expect.poll(() => raw(page, 1, 0)).toBe("");
  await expect.poll(() => raw(page, 2, 0)).toBe("2");
  await expect.poll(() => raw(page, 0, 1)).toBe("=A3");

  await page.locator("#grid").click({ position: { x: 80, y: 64 } });
  await page.keyboard.press("Shift+Space");
  await page.keyboard.press("Control+Alt+-");
  await expect.poll(() => raw(page, 1, 0)).toBe("2");
  await expect.poll(() => raw(page, 0, 1)).toBe("=A2");
});

test("the cell menu inserts a row above, and Shift+F10 opens the same menu", async ({ page }) => {
  await newSheet(page);
  await page.locator("#grid").click({ position: { x: 180, y: 64 } });
  await page.keyboard.type("was");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ button: "right", position: { x: 180, y: 64 } });
  const item = page.locator("#cell-menu [data-act=insrow]");
  await expect(item).toBeVisible();
  await item.click();
  await expect.poll(() => raw(page, 2, 1)).toBe("was");
  await expect.poll(() => raw(page, 1, 1)).toBe("");

  await page.locator("#grid").click({ position: { x: 180, y: 88 } });
  await page.keyboard.press("Shift+F10");
  await expect(page.locator("#cell-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#cell-menu")).toBeHidden();
  await expect(page.locator("#formula")).toBeFocused();
});

test("on a phone the cell menu stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.press("Shift+F10");
  const item = page.locator("#cell-menu [data-act=insrow]");
  await expect(item).toBeVisible();
  const box = await item.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
