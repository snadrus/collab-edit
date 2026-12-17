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

test("merge all writes to A1 and unmerge restores the cells", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("top");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 64 }, modifiers: ["Shift"] });
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Merge all" }).click();
  const merged = await page.evaluate(() => (window as unknown as { __sheet: { merges: () => { r1: number; c1: number; r2: number; c2: number }[] } }).__sheet.merges());
  expect(merged).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 1 }]);
  await page.keyboard.press("Control+z");
  const undone = await page.evaluate(() => (window as unknown as { __sheet: { merges: () => unknown[] } }).__sheet.merges());
  expect(undone).toEqual([]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 64 }, modifiers: ["Shift"] });
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Merge all" }).click();
  await page.keyboard.type("X");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 0)).toBe("X");
  expect(await raw(page, 0, 1)).toBe("");
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Unmerge" }).click();
  const cleared = await page.evaluate(() => (window as unknown as { __sheet: { merges: () => unknown[] } }).__sheet.merges());
  expect(cleared).toEqual([]);
  expect(await raw(page, 0, 0)).toBe("X");
  expect(await raw(page, 1, 1)).toBe("");
});

test("freezing one row keeps it visible after scrolling", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("Stay");
  await page.keyboard.press("Enter");
  await openMenu(page, "view");
  await page.locator("#menubar").getByRole("button", { name: "1 row", exact: true }).click();
  const frozen = await page.evaluate(() => (window as unknown as { __sheet: { freeze: () => { r: number; c: number } } }).__sheet.freeze());
  expect(frozen.r).toBe(1);
  await page.evaluate(() => (window as unknown as { __sheet: { scrollToRow: (r: number) => void; painted: () => string[] } }).__sheet.scrollToRow(200));
  const painted = await page.evaluate(() => (window as unknown as { __sheet: { painted: () => string[] } }).__sheet.painted());
  expect(painted).toContain("Stay");
  await openMenu(page, "view");
  await page.locator("#menubar").getByRole("button", { name: "No rows" }).click();
  const cleared = await page.evaluate(() => (window as unknown as { __sheet: { freeze: () => { r: number } } }).__sheet.freeze());
  expect(cleared.r).toBe(0);
  await page.evaluate(() => (window as unknown as { __sheet: { scrollToRow: (r: number) => void } }).__sheet.scrollToRow(200));
  const later = await page.evaluate(() => (window as unknown as { __sheet: { painted: () => string[] } }).__sheet.painted());
  expect(later).not.toContain("Stay");
});

test("Ctrl+K inserts a link that opens", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.press("Control+k");
  await page.locator("#cell-dialog-body").fill("https://example.com");
  await page.locator("#cell-dialog-ok").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { link: (r: number, c: number) => string } }).__sheet.link(0, 0))).toBe("https://example.com");
  const blue = await page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const row = canvas.getContext("2d")!.getImageData(52, 28, 70, 20).data;
    let n = 0;
    for (let i = 0; i < row.length; i += 4) if (row[i + 2] > 120 && row[i + 2] > row[i] + 40) n++;
    return n;
  });
  expect(blue).toBeGreaterThan(0);
  const popup = page.waitForEvent("popup");
  await page.locator("#grid").click({ position: { x: 80, y: 40 }, modifiers: ["Control"] });
  const opened = await popup;
  expect(opened.url()).toContain("example.com");
  await opened.close();
});

test("a note shows a corner and a hover popup", async ({ page }) => {
  await newSheet(page);
  await page.locator("#grid").click({ position: { x: 180, y: 64 } });
  await page.keyboard.press("Shift+F2");
  await page.locator("#cell-dialog-body").fill("bring a pen");
  await page.locator("#cell-dialog-ok").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sheet: { note: (r: number, c: number) => string } }).__sheet.note(1, 1))).toBe("bring a pen");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  const dark = await page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const row = canvas.getContext("2d")!.getImageData(230, 49, 16, 10).data;
    let n = 0;
    for (let i = 0; i < row.length; i += 4) if (row[i] < 60 && row[i + 1] < 60 && row[i + 2] < 60) n++;
    return n;
  });
  expect(dark).toBeGreaterThan(0);
  await page.locator("#grid").hover({ position: { x: 180, y: 64 } });
  await expect(page.locator("#note-pop")).toHaveText("bring a pen");
});

test("link dialog stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "insert");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Link", exact: true }).click();
  const box = await page.locator("#cell-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
