import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([rr, cc]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(rr, cc), [r, c]);
}

function shown(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([rr, cc]) => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(rr, cc), [r, c]);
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

async function openFunctions(page: Page): Promise<void> {
  const btn = page.locator("#fn-sigma");
  if (!(await btn.isVisible())) await page.locator("#toolbar-more").click();
  await btn.click();
  await expect(page.locator("#sigma-pop")).toBeVisible();
}

test("functions sum the cells above, average a selection, and start an empty formula", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("10");
  await page.keyboard.press("Enter");
  await page.keyboard.type("20");
  await page.keyboard.press("Enter");
  await openFunctions(page);
  await page.locator("#sigma-pop").getByRole("menuitem", { name: "SUM", exact: true }).click();
  expect(await raw(page, 2, 0)).toBe("=SUM(A1:A2)");
  expect(await shown(page, 2, 0)).toBe("30");
  await page.locator("#formula").click();
  await page.keyboard.press("Control+z");
  expect(await raw(page, 2, 0)).toBe("");

  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 60 } });
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 60 }, modifiers: ["Shift"] });
  await openMenu(page, "insert");
  await page.locator("#menubar").getByRole("button", { name: "Function", exact: true }).click();
  await page.locator("#sigma-pop").getByRole("menuitem", { name: "AVERAGE", exact: true }).click();
  expect(await raw(page, 2, 1)).toBe("=AVERAGE(B1:B2)");
  expect(await shown(page, 2, 1)).toBe("6");

  await page.locator("#grid").click({ position: { x: 80, y: 130 } });
  await openFunctions(page);
  await page.locator("#sigma-pop").getByRole("menuitem", { name: "MIN", exact: true }).click();
  await expect(page.locator("#formula")).toHaveValue("=MIN()");
  await expect(page.locator("#fn-arg")).toBeVisible();
  expect(await page.locator("#formula").evaluate((el) => (el as HTMLInputElement).selectionStart)).toBe(5);
  expect(await raw(page, 4, 0)).toBe("");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  expect(await raw(page, 4, 0)).toBe("");
});

test("functions stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await openFunctions(page);
  const box = await page.locator("#sigma-pop").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#sigma-pop").getByRole("menuitem", { name: "SUM", exact: true }).click();
  expect(await raw(page, 2, 0)).toBe("=SUM(A1:A2)");
  expect(await shown(page, 2, 0)).toBe("5");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
