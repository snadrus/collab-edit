import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0));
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

async function addSecondSheet(page: Page): Promise<void> {
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await openMenu(page, "insert");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Sheet", exact: true }).click();
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("away");
  await page.keyboard.press("Enter");
}

test("hide and unhide a sheet and keep its cells", async ({ page }) => {
  await newSheet(page);
  await addSecondSheet(page);
  await page.locator("#tabs button.sheet-menu").click();
  await page.locator("#sheet-hide").click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1"]);
  expect(await raw(page)).toBe("keep");
  await openMenu(page, "view");
  await page.locator("#menubar").getByRole("button", { name: "Unhide sheet", exact: true }).click();
  await page.locator("#unhide-list").getByRole("button", { name: "Sheet2", exact: true }).click();
  await expect(page.locator("#tabs button.sheet.on")).toHaveText("Sheet2");
  expect(await raw(page)).toBe("away");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1"]);
  expect(await raw(page)).toBe("keep");
});

test("hide and unhide stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await addSecondSheet(page);
  await page.locator("#tabs button.sheet-menu").click();
  await page.locator("#sheet-hide").click();
  await expect(page.locator("#tabs button.sheet")).toHaveText(["Sheet1"]);
  await openMenu(page, "view");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Unhide sheet", exact: true }).click();
  await page.locator("#unhide-list").getByRole("button", { name: "Sheet2", exact: true }).click();
  await expect(page.locator("#tabs button.sheet.on")).toHaveText("Sheet2");
  expect(await raw(page)).toBe("away");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
