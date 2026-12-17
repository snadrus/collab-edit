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

test("paste values drops the formula and the bold", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.press("Control+b");
  await page.keyboard.type("=A1*2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.press("Control+c");
  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await page.keyboard.press("Control+Shift+V");
  expect(await raw(page, 0, 2)).toBe("4");
  const bold = await page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { b?: boolean } | null } }).__sheet.style(0, 2)?.b);
  expect(bold).not.toBe(true);
});

test("transposed paste turns a row into a column", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("a");
  await page.keyboard.press("Tab");
  await page.keyboard.type("b");
  await page.keyboard.press("Tab");
  await page.keyboard.type("c");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Control+c");
  await page.locator("#grid").click({ position: { x: 486, y: 40 } });
  await openMenu(page, "edit");
  await page.locator("#menubar").getByRole("button", { name: "Paste transposed" }).click();
  expect(await raw(page, 0, 4)).toBe("a");
  expect(await raw(page, 1, 4)).toBe("b");
  expect(await raw(page, 2, 4)).toBe("c");
});

test("Ctrl+D fills formulas down and Ctrl+Enter fills the selection", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("=A1*2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Control+d");
  expect(await raw(page, 1, 1)).toBe("=A2*2");
  expect(await display(page, 1, 1)).toBe("4");
  expect(await raw(page, 2, 1)).toBe("=A3*2");
  expect(await display(page, 2, 1)).toBe("6");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.type("x");
  await page.keyboard.press("Control+Enter");
  expect(await raw(page, 0, 0)).toBe("x");
  expect(await raw(page, 0, 1)).toBe("x");
  expect(await raw(page, 1, 0)).toBe("x");
  expect(await raw(page, 1, 1)).toBe("x");
});

test("Ctrl+; inserts today's date", async ({ page }) => {
  await newSheet(page);
  const today = await page.evaluate(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  });
  await page.keyboard.press("Control+Semicolon");
  expect(await display(page, 0, 0)).toBe(today);
  const format = await page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { format?: string } | null } }).__sheet.style(0, 0)?.format);
  expect(format).toBe("date");
});

test("paste special stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Control+c");
  await openMenu(page, "edit");
  const item = page.locator("#menubar").getByRole("button", { name: "Paste values only" });
  await expect(item).toBeVisible();
  await item.click();
  expect(await raw(page, 0, 0)).toBe("a");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
