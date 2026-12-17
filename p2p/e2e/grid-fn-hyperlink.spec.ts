import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function display(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(r, c), [r, c]);
}

function link(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { link: (r: number, c: number) => string } }).__sheet.link(r, c), [r, c]);
}

test("a hyperlink formula shows its label and opens on the second click", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type('=HYPERLINK("https://example.com","Docs")');
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 0, 0)).toBe("Docs");
  await expect.poll(() => link(page, 0, 0)).toBe("https://example.com");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  const popup = page.waitForEvent("popup");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  const opened = await popup;
  expect(opened.url()).toContain("example.com");
  await opened.close();
});

test("a hyperlink formula stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type('=HYPERLINK("https://example.com","Docs")');
  await page.keyboard.press("Enter");
  await expect.poll(() => display(page, 0, 0)).toBe("Docs");
  await expect.poll(() => link(page, 0, 0)).toBe("https://example.com");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
