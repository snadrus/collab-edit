import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function fill(page: Page, r: number): Promise<string | undefined> {
  return page.evaluate((r) => (window as unknown as { __sheet: { style: (r: number, c: number) => { fill?: string } | null } }).__sheet.style(r, 0)?.fill, r);
}

function raw(page: Page, r: number): Promise<string> {
  return page.evaluate((r) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, 0), r);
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

async function selectFour(page: Page): Promise<void> {
  for (const name of ["Ann", "Bob", "Cara", "Dan"]) {
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
  }
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.up("Shift");
}

test("alternating colors paint the selection and keep the values", async ({ page }) => {
  await newSheet(page);
  await selectFour(page);
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Alternating colors", exact: true }).click();
  await page.locator("#band-ok").click();
  expect(await fill(page, 0)).toBe("#d2e3fc");
  expect(await fill(page, 1)).toBe("#e8f0fe");
  expect(await fill(page, 2)).toBe("#fef7e0");
  expect(await fill(page, 3)).toBe("#e8f0fe");
  expect(await raw(page, 0)).toBe("Ann");
  expect(await raw(page, 3)).toBe("Dan");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect(await fill(page, 0)).toBeUndefined();
  expect(await raw(page, 1)).toBe("Bob");
});

test("alternating colors stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await selectFour(page);
  await openMenu(page, "format");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Alternating colors", exact: true }).click();
  await page.locator("#band-ok").click();
  expect(await fill(page, 0)).toBe("#d2e3fc");
  expect(await fill(page, 1)).toBe("#e8f0fe");
  expect(await raw(page, 2)).toBe("Cara");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
