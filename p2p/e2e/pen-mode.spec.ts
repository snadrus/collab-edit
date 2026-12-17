import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await page.locator("#pages .page").first().click({ position: { x: 200, y: 150 } });
}

async function text(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText());
}

test("Editing, Suggesting, and Viewing are a visible control, and Z and X switch modes", async ({ page }) => {
  await newDoc(page);
  const mode = page.locator("#mode");
  await expect(mode).toBeVisible();
  await expect(mode).toHaveValue("edit");
  await expect(mode.locator("option:checked")).toHaveText("Editing");
  await expect(page.locator("#mode-banner")).toBeHidden();

  await mode.selectOption("suggest");
  await expect(page.locator("#mode-banner")).toContainText("Suggesting");
  await page.locator("#pages .page").first().click({ position: { x: 200, y: 150 } });
  await page.keyboard.type("Noted");
  await expect(page.locator(".note.suggest")).toContainText("Noted");

  await mode.selectOption("view");
  await expect(page.locator("#mode-banner")).toContainText("read-only");
  const frozen = await text(page);
  await page.locator("#pages .page").first().click({ position: { x: 200, y: 180 } });
  await page.keyboard.type("nope");
  await expect.poll(() => text(page)).toBe(frozen);

  await mode.selectOption("edit");
  await expect(page.locator("#mode-banner")).toBeHidden();
  await page.locator("#pages .page").first().click({ position: { x: 200, y: 180 } });
  await page.keyboard.type("ok");
  await expect.poll(() => text(page)).toContain("ok");
  const quotes = await page.evaluate(() =>
    (window as unknown as { __editor: { suggestions: () => { quote: string }[] } }).__editor.suggestions().map((card) => card.quote),
  );
  expect(quotes.join(" ")).not.toContain("ok");

  await page.locator("#pages .page").first().click({ position: { x: 220, y: 200 } });
  await mode.selectOption("view");
  await page.keyboard.press("Control+Alt+Shift+X");
  await expect(mode).toHaveValue("suggest");
  await page.keyboard.press("Control+Alt+Shift+Z");
  await expect(mode).toHaveValue("edit");
  await page.keyboard.press("Control+Alt+Shift+X");
  await expect(mode).toHaveValue("suggest");
});

test("on a phone the mode control is in More tools and in the View menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await expect(page.locator("#toolbar-more")).toBeVisible();
  await expect(page.locator("#toolbar #mode")).toHaveCount(0);

  await page.locator("#toolbar-more").click();
  const overflowMode = page.locator("#toolbar-more-pop #mode");
  await expect(overflowMode).toBeVisible();
  await overflowMode.selectOption("suggest");
  await expect(page.locator("#mode-banner")).toContainText("Suggesting");
  await page.locator(".menu-scrim").click({ position: { x: 12, y: 12 } });

  await page.locator(".menu-btn[data-menu=view]").click();
  await page.locator("[data-act=mode-view]").click();
  await expect(page.locator("#mode-banner")).toContainText("read-only");
  await page.locator(".menu-btn[data-menu=view]").click();
  await page.locator("[data-act=mode-edit]").click();
  await expect(page.locator("#mode-banner")).toBeHidden();

  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
