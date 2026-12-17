import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.keyboard.type("Hello");
  await page.evaluate(() => (window as unknown as { __editor: { setMode: (m: string) => void } }).__editor.setMode("suggest"));
  await page.locator("#input").focus();
  await page.keyboard.type(" there");
}

async function openReview(page: Page, act: string): Promise<void> {
  const direct = page.locator("#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu=tools]");
  if (await direct.isVisible()) await direct.click();
  else {
    await page.locator("#menu-more").click();
    await page.locator("[data-pop=more] [data-open-menu=tools]").click();
  }
  await page.locator("[data-pop=tools] .sub-label", { hasText: "Review suggested edits" }).click();
  await page.locator(`[data-pop=tools] [data-act=${act}]`).click();
}

test("previewing a rejection does not change the document until Apply", async ({ page }) => {
  await newDoc(page);
  await openReview(page, "preview-reject");
  await expect(page.locator("#suggest-preview-title")).toHaveText("Preview of rejecting every suggestion");
  const during = await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { previewText: () => string | null; getText: () => string } }).__editor;
    return { preview: ed.previewText(), live: ed.getText() };
  });
  expect(during.preview).not.toContain("there");
  expect(during.live).toContain("there");
  await page.locator("#suggest-back").click();
  await expect(page.locator("#suggest-preview")).toBeHidden();
  const after = await page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText());
  expect(after).toContain("there");
  await openReview(page, "preview-reject");
  await page.locator("#suggest-apply").click();
  await expect(page.locator("#suggest-preview")).toBeHidden();
  const applied = await page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText());
  expect(applied).not.toContain("there");
  expect(applied).toContain("Hello");
});

test("the suggestion preview bar fits a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await openReview(page, "preview-accept");
  const bar = page.locator("#suggest-preview");
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const preview = await page.evaluate(() => (window as unknown as { __editor: { previewText: () => string | null } }).__editor.previewText());
  expect(preview).toContain("there");
});
