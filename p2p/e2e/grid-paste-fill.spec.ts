import { expect, test, type Page } from "playwright/test";

type Style = { b?: boolean; format?: string } | null;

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

function style(page: Page, r: number, c: number): Promise<Style> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { style: (r: number, c: number) => Style } }).__sheet.style(r, c), [r, c]);
}

async function openEdit(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="edit"]`);
  const box = await btn.boundingBox();
  const vw = page.viewportSize()?.width ?? 1440;
  if (box && box.width > 0 && box.x >= -1 && box.x + box.width <= vw + 1) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-open-menu="edit"]`).click();
}

test("Ctrl+Shift+V pastes values only and Paste special can transpose", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("5");
  await page.keyboard.press("Tab");
  await page.keyboard.type("=A1*2");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.press("Control+b");
  await page.keyboard.press("Control+c");
  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await page.keyboard.press("Control+Shift+V");
  await expect.poll(() => raw(page, 0, 2)).toBe("10");
  await expect.poll(() => display(page, 0, 2)).toBe("10");
  expect((await style(page, 0, 2))?.b).toBeFalsy();

  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.press("Control+c");
  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await page.keyboard.press("Control+Alt+V");
  await expect.poll(() => raw(page, 0, 3)).toBe("keep");
  expect((await style(page, 0, 3))?.b).toBe(true);

  await page.locator("#grid").click({ position: { x: 80, y: 88 } });
  await page.keyboard.type("a");
  await page.keyboard.press("Tab");
  await page.keyboard.type("b");
  await page.keyboard.press("Tab");
  await page.keyboard.type("c");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 88 } });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Control+c");
  await page.locator("#grid").click({ position: { x: 480, y: 88 } });
  await openEdit(page);
  await page.getByRole("button", { name: "Paste special" }).hover();
  await page.getByRole("button", { name: "Transposed" }).click();
  await expect.poll(() => raw(page, 2, 4)).toBe("a");
  await expect.poll(() => raw(page, 3, 4)).toBe("b");
  await expect.poll(() => raw(page, 4, 4)).toBe("c");
});

test("Ctrl+D, Ctrl+R, and Ctrl+Enter fill cells", async ({ page }) => {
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
  await expect.poll(() => raw(page, 1, 1)).toBe("=A2*2");
  await expect.poll(() => display(page, 1, 1)).toBe("4");
  await expect.poll(() => raw(page, 2, 1)).toBe("=A3*2");
  await expect.poll(() => display(page, 2, 1)).toBe("6");

  await page.locator("#grid").click({ position: { x: 80, y: 112 } });
  await page.keyboard.type("z");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 112 } });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Control+r");
  await expect.poll(() => raw(page, 3, 1)).toBe("z");
  await expect.poll(() => raw(page, 3, 2)).toBe("z");

  await page.locator("#grid").click({ position: { x: 80, y: 160 } });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.type("x");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => raw(page, 5, 0)).toBe("x");
  await expect.poll(() => raw(page, 5, 1)).toBe("x");
  await expect.poll(() => raw(page, 6, 0)).toBe("x");
  await expect.poll(() => raw(page, 6, 1)).toBe("x");
});

test("Ctrl+; inserts today's date and Ctrl+Shift+; inserts the time", async ({ page }) => {
  await newSheet(page);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  await page.keyboard.press("Control+;");
  await expect.poll(() => display(page, 0, 0)).toBe(day);
  expect(await style(page, 0, 0)).toMatchObject({ format: "date" });
  expect(await raw(page, 0, 0)).not.toMatch(/^=/);

  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.press("Control+Shift+;");
  await expect.poll(() => display(page, 0, 1)).toContain(day);
  await expect.poll(() => display(page, 0, 1)).toContain(":");
  expect((await style(page, 0, 1))?.format).toBe("date");
});

test("Paste special stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newSheet(page);
    await openEdit(page);
    const label = page.getByRole("button", { name: "Paste special" });
    await expect(label).toBeVisible();
    if (width <= 640) await label.click();
    else await label.hover();
    const item = page.getByRole("button", { name: "Transposed" });
    await expect(item).toBeVisible();
    const box = await item.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
});
