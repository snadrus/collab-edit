import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openHistory(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="file"]`);
  if (await btn.isVisible()) await btn.click();
  else {
    await page.locator("#menu-more").click();
    await page.locator(`[data-pop="more"] [data-open-menu="file"]`).click();
  }
  await page.locator("[data-pop=file]").getByRole("button", { name: "See version history" }).click();
}

function text(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText());
}

test("Make a copy of a version opens that version's text", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello");
  await page.evaluate(() => (window as unknown as { __editor: { nameVersion: (label: string) => Promise<number> } }).__editor.nameVersion("Draft"));
  await page.keyboard.type(" MORE");
  await openHistory(page);
  await page.locator("#history-list .history-item", { hasText: "Draft" }).click();
  await expect(page.locator("#history-copy")).toBeVisible();
  const popupPromise = page.waitForEvent("popup");
  await page.locator("#history-copy").click();
  await expect(page.locator("#sr-live")).toContainText("Copy created");
  const popup = await popupPromise;
  await popup.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  const copied = await text(popup);
  expect(copied).toContain("Hello");
  expect(copied).not.toContain("MORE");
});

test("Make a copy stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("Hello");
    await openHistory(page);
    await page.locator("#history-list .history-item").first().click();
    const button = page.locator("#history-copy");
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.locator("#history-close").click();
  }
});
