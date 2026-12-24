import { expect, test, type Page } from "playwright/test";

async function openDeck(page: Page): Promise<void> {
  await page.goto("/provendeck/");
  await page.evaluate(() => indexedDB.deleteDatabase("felarumi-p2p"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

async function openHistory(page: Page): Promise<void> {
  const btn = page.locator("#history-btn");
  if (await btn.isVisible()) await btn.click();
  else {
    await page.locator("#overflow-btn").click();
    await page.locator('[data-overflow="history"]').click();
  }
  await expect(page.getByRole("heading", { name: "Version History" })).toBeVisible();
}

test("name a version, preview it, restore it, and keep history", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDeck(page);

  const title = page.locator('[data-placeholder="title"]');
  await title.click();
  await page.keyboard.type("First draft");
  await expect(title).toContainText("First draft");

  page.once("dialog", (dialog) => dialog.accept("Kickoff"));
  await openHistory(page);
  await page.locator("#name-version").click();
  await expect(page.locator("#history-list")).toContainText("Kickoff");

  await title.click();
  await page.keyboard.type(" plus edits");
  await expect(title).toContainText("First draft plus edits");

  await page.locator("[data-preview-version]").first().click();
  await expect(page.locator("#preview-banner")).toBeVisible();
  await expect(page.locator('[data-placeholder="title"]')).toContainText("First draft");
  await expect(page.locator('[data-placeholder="title"]')).not.toContainText("plus edits");

  await page.locator("#preview-restore").click();
  await expect(page.locator("#preview-banner")).toBeHidden();
  await expect(page.locator('[data-placeholder="title"]')).toContainText("First draft");
  await expect(page.locator('[data-placeholder="title"]')).not.toContainText("plus edits");

  await openHistory(page);
  await expect(page.locator("#history-list")).toContainText("Kickoff");
  await expect(page.locator("#history-list")).toContainText("Before restore");
  const count = await page.evaluate(() => (window as unknown as { __deck: { versions: () => unknown[] } }).__deck.versions().length);
  expect(count).toBeGreaterThanOrEqual(3);
});

test("phone version history is a bottom sheet with no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDeck(page);
  await openHistory(page);
  await expect(page.locator("#history-sheet")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const sheet = await page.locator("#history-sheet").boundingBox();
  expect(sheet).toBeTruthy();
  expect(sheet!.width).toBeLessThanOrEqual(390);
});
