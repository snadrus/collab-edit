import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openFormat(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="format"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="format"]`).click();
}

function para(page: Page): Promise<{ ind?: number; ir?: number; fi?: number }> {
  return page.evaluate(() => (window as unknown as { __editor: { paraAt: (i: number) => { ind?: number; ir?: number; fi?: number } } }).__editor.paraAt(0));
}

function lines(page: Page): Promise<{ x: number; right: number }[]> {
  return page.evaluate(() => (window as unknown as { __editor: { lineBoxes: () => { x: number; right: number }[] } }).__editor.lineBoxes());
}

async function applyIndent(page: Page, left: string, right: string, special: string, by: string): Promise<void> {
  await openFormat(page);
  await page.locator("[data-pop=format]").getByRole("button", { name: "Indentation options" }).click();
  await page.locator("#indent-left").fill(left);
  await page.locator("#indent-right").fill(right);
  await page.locator("#indent-special").selectOption(special);
  await page.locator("#indent-by").fill(by);
  await page.locator("#indent-apply").click();
}

test("indentation options set left, right, first line, and hanging", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("word ".repeat(80));
  const before = (await lines(page)).length;
  expect(before).toBeGreaterThan(1);

  await applyIndent(page, "0.5", "0", "first", "0.5");
  await expect.poll(async () => (await para(page)).fi).toBe(36);
  const first = await para(page);
  expect(first.ind).toBe(1);
  expect(first.ir).toBeUndefined();
  const firstLines = await lines(page);
  expect(firstLines[0].x).toBeGreaterThan(firstLines[1].x);
  await expect(page.locator("#sr-live")).toContainText("First line indent");

  await applyIndent(page, "0.5", "0", "hanging", "0.5");
  await expect.poll(async () => (await para(page)).fi).toBe(-36);
  const hanging = await lines(page);
  expect(hanging[0].x).toBeLessThan(hanging[1].x);

  await applyIndent(page, "0", "3", "none", "0");
  await expect.poll(async () => (await para(page)).ir).toBe(216);
  expect((await lines(page)).length).toBeGreaterThan(before);
  const cleared = await para(page);
  expect(cleared.ind).toBeUndefined();
  expect(cleared.fi).toBeUndefined();
});

test("indentation dialog stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.keyboard.type("Hello");
    await openFormat(page);
    const item = page.locator("[data-pop=format]").getByRole("button", { name: "Indentation options" });
    await item.scrollIntoViewIfNeeded();
    await item.click();
    const input = page.locator("#indent-left");
    await expect(input).toBeVisible();
    const box = await input.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.y).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(801);
    if (width <= 640) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
    await page.keyboard.press("Escape");
  }
});
