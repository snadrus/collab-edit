import { expect, test, type Page } from "playwright/test";

const NAMES = ["Ann", "Bob", "Cara", "Dan"];

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function column(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const raw = (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw;
    return [0, 1, 2, 3, 4].map((r) => raw(r, 0));
  });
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

async function fillColumn(page: Page): Promise<void> {
  for (const name of ["Title", ...NAMES]) {
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
  }
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.down("Shift");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.up("Shift");
}

async function randomize(page: Page): Promise<void> {
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Randomize range", exact: true }).click();
}

test("randomize range shuffles the body and keeps the header", async ({ page }) => {
  await newSheet(page);
  await fillColumn(page);
  let order = await column(page);
  let next = order;
  for (let i = 0; i < 12; i++) {
    await randomize(page);
    next = await column(page);
    if (next.slice(1).join() !== order.slice(1).join()) break;
    order = next;
  }
  expect(next[0]).toBe("Title");
  expect([...next.slice(1)].sort()).toEqual([...NAMES].sort());
  expect(next.slice(1).join()).not.toBe(order.slice(1).join());
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect(await column(page)).toEqual(order);
});

test("randomize range stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await fillColumn(page);
  let order = await column(page);
  let next = order;
  for (let i = 0; i < 12; i++) {
    await randomize(page);
    next = await column(page);
    if (next.slice(1).join() !== order.slice(1).join()) break;
    order = next;
  }
  expect(next[0]).toBe("Title");
  expect([...next.slice(1)].sort()).toEqual([...NAMES].sort());
  expect(next.slice(1).join()).not.toBe(order.slice(1).join());
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
