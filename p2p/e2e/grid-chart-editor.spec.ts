import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

async function clickTool(page: Page, id: string): Promise<void> {
  const btn = page.locator(`#${id}`);
  const more = page.locator("#toolbar-more");
  if (!(await btn.isVisible())) await more.click();
  await btn.click();
  if ((await more.getAttribute("aria-expanded")) === "true") await page.locator(".menu-scrim").click({ position: { x: 12, y: 12 } });
}

async function seedChart(page: Page): Promise<void> {
  for (const value of ["Item", "Apples", "Pears"]) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  for (const value of ["Qty", "4", "10"]) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 88 }, modifiers: ["Shift"] });
  await clickTool(page, "chart-tool");
  await expect(page.locator("#chartbox")).toBeVisible();
  await page.locator("#chart-edit").click();
}

test("the chart editor sets title, type, range, series, axes, and color", async ({ page }) => {
  await newSheet(page);
  await seedChart(page);
  await page.locator("#chart-title").fill("Fruit");
  await page.locator("#chart-kind").selectOption("line");
  await page.locator("#chart-range").fill("A1:B3");
  await page.locator("#chart-labels").check();
  await page.locator("#chart-series").fill("Qty");
  await page.locator("#chart-x").fill("Item");
  await page.locator("#chart-y").fill("Amount");
  await page.locator("#chart-color").fill("#4285f4");
  await page.locator("#chart-save").click();
  await expect(page.locator("#chartbox h3")).toHaveText("Fruit");
  await expect(page.locator("#chart-axes")).toHaveText("Amount · Item");
  await expect(page.locator("#chart")).toHaveAttribute("data-kind", "line");
  await expect(page.locator("#chart")).toHaveAttribute("data-color", "#4285f4");
  await expect(page.locator("#chart")).toHaveAttribute("data-labels", "Apples|Pears");
  const chart = await page.evaluate(() => {
    const mark = (window as unknown as { __sheet: { charts: () => { title?: string; kind?: string; series?: { name: string }[] }[] } }).__sheet.charts()[0];
    return { title: mark.title, kind: mark.kind, series: mark.series?.[0]?.name };
  });
  expect(chart).toEqual({ title: "Fruit", kind: "line", series: "Qty" });
});

test("the chart editor stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await seedChart(page);
  const box = await page.locator("#chart-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#chart-title").fill("Phone");
  await page.locator("#chart-kind").selectOption("pie");
  await page.locator("#chart-save").click();
  await expect(page.locator("#chartbox h3")).toHaveText("Phone");
  await expect(page.locator("#chart")).toHaveAttribute("data-kind", "pie");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
