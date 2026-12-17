import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

async function openMenu(page: Page, name: string): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="${name}"]`);
  const box = await btn.boundingBox();
  const vw = page.viewportSize()?.width ?? 1440;
  if (box && box.width > 0 && box.x >= -1 && box.x + box.width <= vw + 1) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-open-menu="${name}"]`).click();
}

async function corner(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) return [0, 0, 0];
    const dpr = window.devicePixelRatio || 1;
    const px = ctx.getImageData(Math.round(143 * dpr), Math.round(27 * dpr), 1, 1).data;
    return [px[0], px[1], px[2]];
  });
}

function isOrange(px: number[]): boolean {
  return px[0] > 200 && px[1] > 120 && px[1] < 220 && px[2] < 80;
}

async function commentOnSelection(page: Page, text: string): Promise<void> {
  await openMenu(page, "insert");
  await page.locator("#menubar, #menu-overflow").locator("[data-act=comment]").click();
  await page.getByRole("textbox", { name: "Comment" }).fill(text);
  await page.locator("#thread-list").getByRole("button", { name: "Comment", exact: true }).click();
}

test("an open comment marks the cell corner and resolve clears it", async ({ page }) => {
  await newSheet(page);
  expect(isOrange(await corner(page))).toBe(false);
  await commentOnSelection(page, "Check this");
  await expect(page.locator("#thread-list")).toContainText("Check this");
  expect(isOrange(await corner(page))).toBe(true);
  await page.locator("#thread-list").getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(page.locator("#thread-list article.note")).toHaveCount(0);
  expect(isOrange(await corner(page))).toBe(false);
});

test("a comment mark stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await commentOnSelection(page, "Phone note");
  await expect(page.locator("#thread-list")).toContainText("Phone note");
  expect(isOrange(await corner(page))).toBe(true);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
