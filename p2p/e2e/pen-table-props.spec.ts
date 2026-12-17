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

type Look = { bw: number; bc: string; pad: number; bg: string; va: string };
type Frame = Look & { x: number; y: number; w: number; h: number; textX: number; baseline: number };

function looks(page: Page): Promise<Look[]> {
  return page.evaluate(() => (window as unknown as { __editor: { tableLooks: () => Look[] } }).__editor.tableLooks());
}

function frame(page: Page): Promise<Frame | null> {
  return page.evaluate(() => (window as unknown as { __editor: { tableFrame: () => Frame | null } }).__editor.tableFrame());
}

async function applyProps(page: Page): Promise<void> {
  await openFormat(page);
  const item = page.locator("[data-pop=format]").getByRole("button", { name: "Table properties" });
  await item.scrollIntoViewIfNeeded();
  await item.click();
  await page.locator("#table-bw").fill("4");
  await page.locator("#table-bc").fill("#cc0000");
  await page.locator("#table-pad").fill("20");
  await page.locator("#table-bg-on").check();
  await page.locator("#table-bg").fill("#fff3cd");
  await page.locator("#table-va").selectOption("middle");
  await page.locator("#table-props-apply").click();
}

test("table properties set border, padding, alignment, and color on every row", async ({ page }) => {
  await newDoc(page);
  await page.evaluate(() => (window as unknown as { __editor: { insertTable: (r: number, c: number) => void } }).__editor.insertTable(2, 2));
  await page.keyboard.type("Hello");
  await applyProps(page);
  await expect(page.locator("#sr-live")).toContainText("Table properties");

  const rows = await looks(page);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toEqual({ bw: 4, bc: "#cc0000", pad: 20, bg: "#fff3cd", va: "middle" });
  expect(rows[1]).toEqual(rows[0]);

  const box = await frame(page);
  expect(box).toBeTruthy();
  expect(box!.textX).toBe(box!.x + box!.pad);
  expect(box!.baseline).toBeGreaterThan(box!.y + 16);
  expect(box!.bg).toBe("#fff3cd");

  const fill = await page.evaluate(() => {
    const canvas = document.querySelector("#pages .page canvas") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    const cell = (window as unknown as { __editor: { tableFrame: () => Frame } }).__editor.tableFrame();
    const dpr = window.devicePixelRatio || 1;
    const px = Math.round((cell.x + cell.bw + 6) * dpr);
    const py = Math.round((cell.y + cell.bw + 6) * dpr);
    const pixel = ctx!.getImageData(px, py, 1, 1).data;
    return [pixel[0], pixel[1], pixel[2]];
  });
  expect(fill).toEqual([255, 243, 205]);

  await page.locator("#row-add").click();
  const added = await looks(page);
  expect(added).toHaveLength(3);
  expect(added.every((row) => row.bg === "#fff3cd" && row.bw === 4 && row.va === "middle")).toBe(true);
});

test("table properties dialog stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    await page.evaluate(() => (window as unknown as { __editor: { insertTable: (r: number, c: number) => void } }).__editor.insertTable(2, 2));
    await openFormat(page);
    const item = page.locator("[data-pop=format]").getByRole("button", { name: "Table properties" });
    await item.scrollIntoViewIfNeeded();
    await item.click();
    const input = page.locator("#table-bw");
    await expect(input).toBeVisible();
    const box = await input.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    const apply = page.locator("#table-props-apply");
    await expect(apply).toBeVisible();
    const applyBox = await apply.boundingBox();
    expect(applyBox).toBeTruthy();
    expect(applyBox!.y + applyBox!.height).toBeLessThanOrEqual(800 + 1);
  }
});
