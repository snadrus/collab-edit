import { expect, test, type Page } from "playwright/test";

async function openDeck(page: Page): Promise<void> {
  await page.goto("/provendeck/");
  await page.evaluate(() => indexedDB.deleteDatabase("felarumi-p2p"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

async function titleBox(page: Page) {
  return page.locator('[data-placeholder="title"]');
}

test("desktop: edit title, arrange a rectangle, undo redo, persist across reload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDeck(page);

  const title = await titleBox(page);
  await title.click();
  await page.keyboard.type("Hello");
  await expect(title).toContainText("Hello");

  await page.locator("#insert-btn").click();
  await page.locator('[data-insert="text"]').click();
  const textBox = page.locator('.obj.text:not([data-placeholder])').last();
  await expect(textBox).toBeVisible();
  const textId = await textBox.getAttribute("data-obj-id");

  await page.locator("#insert-btn").click();
  await page.locator('[data-insert="rect"]').click();
  const rect = page.locator('.obj.shape').last();
  await expect(rect).toBeVisible();
  const rectId = await rect.getAttribute("data-obj-id");
  const before = await rect.boundingBox();
  expect(before).toBeTruthy();
  await page.mouse.move(before!.x + before!.width / 2, before!.y + before!.height / 2);
  await page.mouse.down();
  await page.mouse.move(before!.x + before!.width / 2 + 100, before!.y + before!.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Number(await page.locator(`[data-obj-id="${rectId}"]`).getAttribute("data-x"))).toBeGreaterThan(250);

  const textZ = Number(await page.locator(`[data-obj-id="${textId}"]`).getAttribute("data-z"));
  await page.locator("#arrange-btn").click();
  await page.locator('[data-arrange="back"]').click();
  const backZ = Number(await page.locator(`[data-obj-id="${rectId}"]`).getAttribute("data-z"));
  expect(backZ).toBeLessThan(textZ);

  await page.keyboard.press("Control+Z");
  const undoZ = Number(await page.locator(`[data-obj-id="${rectId}"]`).getAttribute("data-z"));
  expect(undoZ).toBeGreaterThan(backZ);

  await page.keyboard.press("Control+Shift+Z");
  const redoZ = Number(await page.locator(`[data-obj-id="${rectId}"]`).getAttribute("data-z"));
  expect(redoZ).toBe(backZ);

  await page.locator("#new-slide").click();
  await expect(page.locator(".thumb")).toHaveCount(2);
  const slide2Title = page.locator('[data-placeholder="title"]');
  await slide2Title.click();
  await page.keyboard.type("Keep me");
  await expect(slide2Title).toContainText("Keep me");
  await page.locator("#layout").selectOption("two-col");
  await expect(page.locator('[data-placeholder="title"]')).toContainText("Keep me");

  await page.locator(".thumb").first().click();
  const firstRectX = await page.locator(`[data-obj-id="${rectId}"]`).getAttribute("data-x");
  await expect(page.locator('[data-placeholder="title"]')).toContainText("Hello");

  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
  await expect(page.locator(".thumb")).toHaveCount(2);
  await expect(page.locator('[data-placeholder="title"]')).toContainText("Hello");
  await expect.poll(async () => page.locator(`[data-obj-id="${rectId}"]`).getAttribute("data-x")).toBe(firstRectX);
  await page.locator(".thumb").nth(1).click();
  await expect(page.locator('[data-placeholder="title"]')).toContainText("Keep me");
});

test("phone: no horizontal overflow, filmstrip, bottom sheet edits text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDeck(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator("#filmstrip .thumb")).toHaveCount(1);
  const film = await page.locator("#filmstrip").boundingBox();
  expect(film).toBeTruthy();
  expect(film!.width).toBeLessThanOrEqual(390);
  const canvasBox = await page.locator("#canvas").boundingBox();
  expect(canvasBox).toBeTruthy();
  expect(canvasBox!.x).toBeGreaterThanOrEqual(0);
  expect(canvasBox!.x + canvasBox!.width).toBeLessThanOrEqual(390);

  await page.locator("#filmstrip .thumb").first().click();
  const title = page.locator('[data-placeholder="title"]');
  await title.click();
  await expect(page.locator("#text-sheet")).toBeVisible();
  await page.locator("#text-sheet-input").fill("Hello");
  await page.locator("#text-sheet-done").click();
  await expect(title).toContainText("Hello");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.locator("#overflow-btn").click();
  await expect(page.locator("#overflow-pop")).toBeVisible();
  await expect(page.locator('[data-overflow="insert"]')).toBeVisible();
  await expect(page.locator('[data-overflow="layout"]')).toBeVisible();
  await expect(page.locator('[data-overflow="arrange"]')).toBeVisible();
});
