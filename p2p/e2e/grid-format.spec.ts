import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function styleAt(page: Page): Promise<{ b?: boolean; i?: boolean; u?: boolean; strike?: boolean } | null> {
  return page.evaluate(() => (window as unknown as { __sheet: { style: (r: number, c: number) => { b?: boolean; i?: boolean; u?: boolean; strike?: boolean } | null } }).__sheet.style(0, 0));
}

test("Ctrl+U and Alt+Shift+5 toggle underline and strikethrough", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("Hello");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Control+u");
  await expect.poll(() => styleAt(page)).toMatchObject({ u: true });
  await page.keyboard.press("Control+u");
  await expect.poll(async () => (await styleAt(page))?.u).toBe(false);
  await page.keyboard.press("Alt+Shift+Digit5");
  await expect.poll(() => styleAt(page)).toMatchObject({ strike: true });
  await page.keyboard.press("Alt+Shift+Digit5");
  await expect.poll(async () => (await styleAt(page))?.strike).toBe(false);
  await page.keyboard.press("Control+b");
  await expect.poll(() => styleAt(page)).toMatchObject({ b: true });
  await page.keyboard.press("Control+b");
  await expect.poll(async () => (await styleAt(page))?.b).toBe(false);
});

test("toolbar Underline and Strikethrough toggle the selected cell", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("Hello");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.getByRole("button", { name: "Underline" }).click();
  await expect.poll(() => styleAt(page)).toMatchObject({ u: true });
  await page.getByRole("button", { name: "Strikethrough" }).click();
  await expect.poll(() => styleAt(page)).toMatchObject({ strike: true });
});

test("on a phone, underline and strikethrough stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("Hello");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  const underline = page.getByRole("button", { name: "Underline" });
  if (!(await underline.isVisible())) await page.locator("#toolbar-more").click();
  await expect(underline).toBeVisible();
  const box = await underline.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await underline.click();
  await expect.poll(() => styleAt(page)).toMatchObject({ u: true });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
