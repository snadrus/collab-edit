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

async function restoreEarlierVersion(page: Page): Promise<void> {
  await newSheet(page);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("one");

  page.once("dialog", (dialog) => dialog.accept("Checkpoint"));
  await page.locator(".menu-btn[data-menu=file]").click();
  await page.locator("[data-act=namever]").click();

  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 0)).toBe("two");

  await page.locator(".menu-btn[data-menu=file]").click();
  await page.locator("[data-act=history]").click();
  await page.getByRole("button", { name: /Checkpoint/ }).click();
  await expect(page.locator("#banner")).toContainText("Previewing");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(page.locator("#banner")).toBeHidden();
  await expect.poll(() => raw(page, 0, 0)).toBe("one");
}

test("restoring a previewed version puts that sheet back", async ({ page }) => {
  await restoreEarlierVersion(page);
});

test("on a phone, Restore this version stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await restoreEarlierVersion(page);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
