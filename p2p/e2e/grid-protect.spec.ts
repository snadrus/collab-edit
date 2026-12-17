import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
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

function raw(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(0, 0));
}

async function protectA1(page: Page): Promise<void> {
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await openMenu(page, "data");
  await page.locator("[data-act=protect]").click();
  await expect(page.locator("#protect-range")).toHaveValue("A1");
  await page.locator("#protect-save").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { protects: () => { r1: number; c1: number }[] } }).__sheet.protects().map((item) => item.r1 + "," + item.c1))).toEqual(["0,0"]);
}

test("a protected cell rejects edits until it is removed", async ({ page }) => {
  await newSheet(page);
  await protectA1(page);
  await page.locator("#protect-close").click();
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("nope");
  await page.keyboard.press("Enter");
  expect(await raw(page)).toBe("keep");
  await expect(page.locator("#valid-error")).toHaveText("This range is protected");
  await openMenu(page, "data");
  await page.locator("[data-act=protect]").click();
  await page.getByRole("button", { name: "Remove A1" }).click();
  await page.locator("#protect-close").click();
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("yes");
  await page.keyboard.press("Enter");
  expect(await raw(page)).toBe("yes");
});

test("protect range stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await protectA1(page);
  const box = await page.locator("#protect-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#protect-close").click();
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("nope");
  await page.keyboard.press("Enter");
  expect(await raw(page)).toBe("keep");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
