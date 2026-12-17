import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { insertEquation: (src: string) => void; setSelection: (a: number, b: number) => void } }).__editor;
    ed.insertEquation("E=mc^2");
    ed.setSelection(0, 0);
  });
}

test("the equation bar adds a symbol to the selected equation", async ({ page }) => {
  await newDoc(page);
  const bar = page.locator("#eq-tools");
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Pi" }).click();
  await bar.getByRole("button", { name: "Superscript" }).click();
  await bar.getByRole("button", { name: "Alpha" }).click();
  await bar.getByRole("button", { name: "Less or equal" }).click();
  await bar.getByRole("button", { name: "Right arrow", exact: true }).click();
  const label = await page.evaluate(() => (window as unknown as { __editor: { styleAt: (i: number) => { label?: string } } }).__editor.styleAt(0).label);
  expect(label).toContain("\\pi");
  expect(label).toContain("^{}");
  expect(label).toContain("\\alpha");
  expect(label).toContain("\\leq");
  expect(label).toContain("\\rightarrow");
  expect(label).toContain("E=mc^2");
});

test("the equation bar fits a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  const bar = page.locator("#eq-tools");
  await bar.scrollIntoViewIfNeeded();
  const box = await bar.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await expect(bar.getByRole("button", { name: "Fraction" })).toBeVisible();
});
