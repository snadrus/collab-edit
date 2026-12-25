import { readFileSync } from "node:fs";
import { expect, test, type Page } from "playwright/test";

async function openBoard(page: Page): Promise<void> {
  await page.goto("/provenboard/");
  await page.evaluate(() => localStorage.removeItem("board:local"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
}

async function clickCanvas(page: Page, x: number, y: number): Promise<void> {
  const box = await page.locator("#viewport").boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(box!.x + x, box!.y + y);
}

async function dragCanvas(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const box = await page.locator("#viewport").boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + from.x, box!.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box!.x + to.x, box!.y + to.y, { steps: 8 });
  await page.mouse.up();
}

async function dump(page: Page) {
  return page.evaluate(() => (window as unknown as { __board: { board: () => { objects: { id: string; type: string; shape?: string; x: number; y: number; text?: string; kind?: string; from?: unknown; to?: unknown }[] } } }).__board.board());
}

test("BOARD-01: canvas tools, connectors, frames, zoom, export, and phone layout", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openBoard(page);

  await page.locator('[data-tool="sticky"]').click();
  await clickCanvas(page, 220, 180);
  await expect(page.locator('.obj.sticky .obj-text[contenteditable="true"]')).toBeVisible();
  await page.keyboard.type("Note A");
  await page.locator("#title").click();

  await page.locator('[data-tool="sticky"]').click();
  await clickCanvas(page, 480, 180);
  await expect(page.locator('.obj.sticky .obj-text[contenteditable="true"]')).toBeVisible();
  await page.keyboard.type("Note B");
  await page.locator("#title").click();

  for (const [tool, x, y] of [
    ["rect", 220, 380],
    ["roundRect", 420, 380],
    ["ellipse", 620, 380],
    ["diamond", 820, 380],
  ] as const) {
    await page.locator(`[data-tool="${tool}"]`).click();
    await clickCanvas(page, x, y);
  }

  await page.locator('[data-tool="text"]').click();
  await clickCanvas(page, 220, 540);
  await page.keyboard.type("Caption");
  await page.locator("#title").click();

  await page.locator('[data-tool="pen"]').click();
  await dragCanvas(page, { x: 180, y: 620 }, { x: 260, y: 660 });
  await page.locator('[data-tool="marker"]').click();
  await dragCanvas(page, { x: 280, y: 620 }, { x: 360, y: 670 });

  await expect(page.locator('.obj.sticky')).toHaveCount(2);
  await expect(page.locator(".obj.sticky").nth(0)).toContainText("Note A");
  await expect(page.locator(".obj.sticky").nth(1)).toContainText("Note B");
  await expect(page.locator(".obj.text")).toContainText("Caption");
  await expect(page.locator('.obj.shape[data-shape="rect"]')).toHaveCount(1);
  await expect(page.locator('.obj.shape[data-shape="roundRect"]')).toHaveCount(1);
  await expect(page.locator('.obj.shape[data-shape="ellipse"]')).toHaveCount(1);
  await expect(page.locator('.obj.shape[data-shape="diamond"]')).toHaveCount(1);
  await expect(page.locator(".obj.text")).toHaveCount(1);

  const rect = page.locator('.obj.shape[data-shape="rect"]');
  const ellipse = page.locator('.obj.shape[data-shape="ellipse"]');
  const rectBox = await rect.boundingBox();
  const ellipseBox = await ellipse.boundingBox();
  expect(rectBox && ellipseBox).toBeTruthy();

  await page.locator('[data-tool="connector"]').click();
  await page.mouse.move(rectBox!.x + rectBox!.width, rectBox!.y + rectBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(ellipseBox!.x, ellipseBox!.y + ellipseBox!.height / 2, { steps: 10 });
  await page.mouse.up();

  const connector = page.locator('.obj.connector');
  await expect(connector).toHaveCount(1);
  await expect(connector).toHaveAttribute("data-from-anchor", "right");
  await expect(connector).toHaveAttribute("data-to-anchor", "left");
  const beforeToX = Number(await connector.getAttribute("data-to-x"));

  await page.locator('[data-tool="select"]').click();
  const moveBox = await ellipse.boundingBox();
  await page.mouse.move(moveBox!.x + moveBox!.width / 2, moveBox!.y + moveBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(moveBox!.x + moveBox!.width / 2 + 80, moveBox!.y + moveBox!.height / 2 + 20, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Number(await page.locator(".obj.connector").getAttribute("data-to-x"))).not.toBe(beforeToX);

  await page.locator('[data-tool="frame"]').click();
  await dragCanvas(page, { x: 160, y: 120 }, { x: 520, y: 260 });
  await expect(page.locator(".obj.frame")).toHaveCount(1);
  await expect(page.locator("#frames-list .frame-item")).toHaveCount(1);

  const stickyA = page.locator(".obj.sticky").first();
  const stickyBefore = await stickyA.getAttribute("data-x");
  const frame = page.locator(".obj.frame");
  const frameBox = await frame.boundingBox();
  await page.locator('[data-tool="select"]').click();
  await page.mouse.move(frameBox!.x + 12, frameBox!.y + 12);
  await page.mouse.down();
  await page.mouse.move(frameBox!.x + 52, frameBox!.y + 42, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => page.locator(".obj.sticky").first().getAttribute("data-x")).not.toBe(stickyBefore);

  const zoomBefore = await page.locator("#zoom-label").textContent();
  await page.keyboard.press("Shift+1");
  await expect.poll(async () => page.locator("#zoom-label").textContent()).not.toBe("");
  const fitted = await page.evaluate(() => (window as unknown as { __board: { camera: () => { zoom: number } } }).__board.camera().zoom);
  expect(fitted).toBeGreaterThan(0);

  await expect(page.locator("#minimap")).toBeVisible();
  await page.locator("#minimap-toggle").click();
  await expect(page.locator("#minimap")).toBeHidden();
  await page.locator("#minimap-toggle").click();
  await expect(page.locator("#minimap")).toBeVisible();

  const beforeExport = await dump(page);
  expect(beforeExport.objects.length).toBeGreaterThanOrEqual(10);

  await page.locator("#export-btn").click();
  const pngWait = page.waitForEvent("download");
  await page.locator('#export-pop [data-export="png"]').click();
  expect((await pngWait).suggestedFilename()).toMatch(/\.png$/);

  await page.locator("#export-btn").click();
  const svgWait = page.waitForEvent("download");
  await page.locator('#export-pop [data-export="svg"]').click();
  const svgFile = await svgWait;
  expect(svgFile.suggestedFilename()).toMatch(/\.svg$/);
  expect(readFileSync((await svgFile.path())!, "utf8")).toContain("<svg");

  await page.locator("#export-btn").click();
  const pdfWait = page.waitForEvent("download");
  await page.locator('#export-pop [data-export="pdf"]').click();
  const pdfFile = await pdfWait;
  expect(pdfFile.suggestedFilename()).toMatch(/\.pdf$/);
  expect(readFileSync((await pdfFile.path())!).subarray(0, 4).toString()).toBe("%PDF");

  await page.locator("#export-btn").click();
  const jsonWait = page.waitForEvent("download");
  await page.locator('#export-pop [data-export="json"]').click();
  const jsonFile = await jsonWait;
  expect(jsonFile.suggestedFilename()).toMatch(/\.psboard$/);
  const raw = readFileSync((await jsonFile.path())!, "utf8");
  const parsed = JSON.parse(raw) as { type: string; objects: unknown[] };
  expect(parsed.type).toBe("board");
  expect(parsed.objects.length).toBe(beforeExport.objects.length);

  await page.evaluate(() => localStorage.removeItem("board:local"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
  await page.locator("#file-board").setInputFiles({ name: "Board.psboard", mimeType: "application/vnd.felaboard+json", buffer: Buffer.from(raw) });
  await expect.poll(async () => (await dump(page)).objects.length).toBe(beforeExport.objects.length);
  const restored = await dump(page);
  expect(restored.objects.filter((obj) => obj.type === "sticky")).toHaveLength(2);
  expect(restored.objects.filter((obj) => obj.type === "shape")).toHaveLength(4);
  expect(restored.objects.filter((obj) => obj.type === "connector")).toHaveLength(1);
  expect(restored.objects.filter((obj) => obj.type === "frame")).toHaveLength(1);
  expect(restored.objects.filter((obj) => obj.type === "stroke")).toHaveLength(2);
  expect(zoomBefore).toBeTruthy();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator("#phone-bar")).toBeVisible();
  await expect(page.locator('[data-phone-tool="select"]')).toBeVisible();
  await expect(page.locator('[data-phone-tool="sticky"]')).toBeVisible();
  await expect(page.locator('[data-phone-tool="shape"]')).toBeVisible();
  await expect(page.locator('[data-phone-tool="pen"]')).toBeVisible();
  await page.locator("#more-btn").click();
  await expect(page.locator("#more-sheet")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const copy = await page.locator("body").innerText();
  expect(copy.toLowerCase()).not.toContain("drive");
});
