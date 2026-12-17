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

test("Ctrl+F finds a cell and Ctrl+H replaces it", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("alpha");
  await page.keyboard.press("Tab");
  await page.keyboard.type("beta");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 1)).toBe("beta");

  await page.keyboard.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find" });
  await expect(find).toBeVisible();
  await find.fill("beta");
  await expect(page.locator("#namebox")).toHaveText("B1");

  await page.keyboard.press("Control+h");
  const repl = page.getByRole("textbox", { name: "Replace with" });
  await expect(repl).toBeVisible();
  await repl.fill("gamma");
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect.poll(() => raw(page, 0, 1)).toBe("gamma");

  await page.keyboard.press("Escape");
  await expect(page.locator("#findbar")).toBeHidden();
  await expect(page.locator("#formula")).toBeFocused();
});

test("on a phone, Find in the Edit menu opens a box that stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.locator(".menu-btn[data-menu=edit]").click();
  await page.locator("[data-act=find]").click();
  await expect(page.getByRole("textbox", { name: "Find" })).toBeVisible();
  const box = await page.locator("#findbar").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
