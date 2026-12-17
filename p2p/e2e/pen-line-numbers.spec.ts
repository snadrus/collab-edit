import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openTools(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="tools"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="tools"]`).click();
}

/** Non-white pixels in the left margin, where a line number is painted. */
async function marginInk(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector("#pages .page canvas") as HTMLCanvasElement | null;
    if (!canvas) return 0;
    const ctx = canvas.getContext("2d");
    if (!ctx) return 0;
    const dpr = window.devicePixelRatio || 1;
    const phone = window.innerWidth <= 640;
    const x0 = phone ? 1 : 50;
    const x1 = phone ? 14 : 90;
    const y0 = phone ? 12 : 90;
    const y1 = phone ? 48 : 150;
    const data = ctx.getImageData(Math.floor(x0 * dpr), Math.floor(y0 * dpr), Math.ceil((x1 - x0) * dpr), Math.ceil((y1 - y0) * dpr)).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) ink += 1;
    }
    return ink;
  });
}

test("Tools > Line numbers paints a number in the margin and announces it", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello");
  expect(await marginInk(page)).toBe(0);
  await openTools(page);
  await page.locator("[data-pop=tools]").getByRole("button", { name: "Line numbers" }).click();
  await expect(page.locator("#sr-live")).toContainText("Line numbers");
  await expect(page.locator("[data-act=line-numbers]")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => marginInk(page)).toBeGreaterThan(8);
});

test("Line numbers stays in the menu on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await openTools(page);
    const item = page.locator("[data-pop=tools]").getByRole("button", { name: "Line numbers" });
    await item.scrollIntoViewIfNeeded();
    await expect(item).toBeVisible();
    const box = await item.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.keyboard.press("Escape");
  }
});
