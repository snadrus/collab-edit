import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

async function fillBlock(page: Page): Promise<void> {
  await page.keyboard.type("a");
  await page.keyboard.press("Tab");
  await page.keyboard.type("b");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 64 } });
  await page.keyboard.type("c");
  await page.keyboard.press("Tab");
  await page.keyboard.type("d");
  await page.keyboard.press("Enter");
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

test("File > Print shows the used range", async ({ page }) => {
  await newSheet(page);
  await fillBlock(page);
  await page.evaluate(() => {
    (window as unknown as { __printed?: boolean }).__printed = false;
    window.print = () => {
      (window as unknown as { __printed?: boolean }).__printed = true;
    };
  });
  await openMenu(page, "file");
  await page.locator("#menubar").getByRole("button", { name: "Print", exact: true }).click();
  const frame = page.frameLocator("#print-frame");
  await expect(frame.locator("tbody tr")).toHaveCount(2);
  await expect(frame.locator("tbody tr").first().locator("td")).toHaveCount(2);
  await expect(frame.locator("td").nth(0)).toHaveText("a");
  await expect(frame.locator("td").nth(1)).toHaveText("b");
  await expect(frame.locator("td").nth(2)).toHaveText("c");
  await expect(frame.locator("td").nth(3)).toHaveText("d");
  await page.locator("#print-go").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed?: boolean }).__printed)).toBe(true);
});

test("Ctrl+P opens the same print frame on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await fillBlock(page);
  await page.keyboard.press("Control+p");
  const frame = page.frameLocator("#print-frame");
  await expect(frame.locator("td")).toHaveCount(4);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > 390);
  expect(wide).toBe(false);
});
