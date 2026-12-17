import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
}

test("match case and a regular expression find and replace", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("Cat");
  await page.keyboard.press("Tab");
  await page.keyboard.type("cat");
  await page.keyboard.press("Enter");
  await expect.poll(() => raw(page, 0, 1)).toBe("cat");

  await page.keyboard.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find" });
  await find.fill("cat");
  await expect(page.locator("#namebox")).toHaveText("A1");
  await page.getByRole("checkbox", { name: "Match case" }).check();
  await expect(page.locator("#namebox")).toHaveText("B1");
  await page.getByRole("checkbox", { name: "Match case" }).uncheck();
  await page.getByRole("checkbox", { name: "Regex" }).check();
  await find.fill("C.t");
  await expect(page.locator("#namebox")).toHaveText("A1");

  await page.keyboard.press("Control+h");
  await page.getByRole("textbox", { name: "Replace with" }).fill("dog");
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect.poll(() => raw(page, 0, 0)).toBe("dog");
  expect(await raw(page, 0, 1)).toBe("cat");
});

test("find options stay on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.keyboard.type("Cat");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("checkbox", { name: "Match case" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Regex" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Regex" }).check();
  await page.getByRole("textbox", { name: "Find" }).fill("C.t");
  await expect(page.locator("#namebox")).toHaveText("A1");
  const box = await page.locator("#findbar").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
