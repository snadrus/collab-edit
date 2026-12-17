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

async function split(page: Page, sep: string): Promise<void> {
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Split text to columns" }).click();
  await page.locator("#split-sep").selectOption(sep);
  await page.locator("#split-ok").click();
  await expect(page.locator("#split-dialog")).toBeHidden();
}

test("split text to columns writes the pieces and undo puts them back", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("north,east,south");
  await page.keyboard.press("Enter");
  await page.keyboard.type("west,south");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 64 }, modifiers: ["Shift"] });
  await split(page, ",");
  expect(await raw(page, 0, 0)).toBe("north");
  expect(await raw(page, 0, 1)).toBe("east");
  expect(await raw(page, 0, 2)).toBe("south");
  expect(await raw(page, 1, 0)).toBe("west");
  expect(await raw(page, 1, 1)).toBe("south");
  await page.keyboard.press("Control+z");
  expect(await raw(page, 0, 0)).toBe("north,east,south");
  expect(await raw(page, 0, 1)).toBe("");
  expect(await raw(page, 1, 1)).toBe("");

  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await page.keyboard.type("red;blue");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await split(page, "auto");
  expect(await raw(page, 0, 3)).toBe("red");
  expect(await raw(page, 0, 4)).toBe("blue");
});

test("split text to columns stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("a,b");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Split text to columns" }).click();
  const box = await page.locator("#split-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await page.locator("#split-sep").selectOption(",");
  await page.locator("#split-ok").click();
  expect(await raw(page, 0, 0)).toBe("a");
  expect(await raw(page, 0, 1)).toBe("b");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
