import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "playwright/test";

async function waitBoard(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
}

async function openOwner(page: Page, name: string): Promise<void> {
  await page.addInitScript((who) => localStorage.setItem("fifolders:display-name", who), name);
  await page.goto("/provenboard/?wire=test");
  await waitBoard(page);
  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitBoard(page);
}

async function shareLive(page: Page): Promise<string> {
  await page.locator("#share").click();
  await expect(page.locator("#share-dialog")).toBeVisible();
  await page.locator("#copy-link").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

async function clickCanvas(page: Page, x: number, y: number): Promise<void> {
  const box = await page.locator("#viewport").boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(box!.x + x, box!.y + y);
}

test("three peers see cursors, badges, drag preview, stroke preview, and laser", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const aCtx = await browser.newContext(perms);
  const bCtx = await browser.newContext(perms);
  const cCtx = await browser.newContext(perms);
  const a = await aCtx.newPage();
  await openOwner(a, "Ada Lovelace");
  const link = await shareLive(a);
  const b = await bCtx.newPage();
  await b.addInitScript(() => localStorage.setItem("fifolders:display-name", "Bea Guest"));
  await b.goto(link);
  await waitBoard(b);
  const c = await cCtx.newPage();
  await c.addInitScript(() => localStorage.setItem("fifolders:display-name", "Cy Guest"));
  await c.goto(link);
  await waitBoard(c);

  await a.locator('#toolbar [data-tool="sticky"]').click();
  const aBox = await a.locator("#viewport").boundingBox();
  expect(aBox).toBeTruthy();
  await a.mouse.move(aBox!.x + 240, aBox!.y + 180);
  await expect(b.locator('.peer-cursor[data-sid] .peer-name', { hasText: "Ada Lovelace" })).toBeVisible();
  await expect(b.locator('.peer-cursor[data-peer-tool="sticky"] .peer-tool')).toContainText("sticky");

  await clickCanvas(a, 240, 180);
  await expect(a.locator(".obj.sticky")).toHaveCount(1);
  await expect(b.locator(".obj.sticky")).toHaveCount(1);
  await a.locator("#title").click();
  await a.locator('#toolbar [data-tool="select"]').click();
  const sticky = a.locator(".obj.sticky").first();
  const stickyBox = await sticky.boundingBox();
  expect(stickyBox).toBeTruthy();
  await a.mouse.move(stickyBox!.x + 20, stickyBox!.y + 20);
  await a.mouse.down();
  await a.mouse.move(stickyBox!.x + 90, stickyBox!.y + 70, { steps: 6 });
  await expect(b.locator(".peer-halo")).toHaveCount(1);
  await expect(b.locator(".peer-halo-name")).toContainText("Ada Lovelace");
  await expect(b.locator(".peer-preview")).toHaveCount(1);
  await a.mouse.up();
  await expect(b.locator(".obj.sticky")).toHaveCount(1);

  await a.locator('#toolbar [data-tool="pen"]').click();
  await a.mouse.move(aBox!.x + 180, aBox!.y + 360);
  await a.mouse.down();
  await a.mouse.move(aBox!.x + 280, aBox!.y + 400, { steps: 8 });
  await expect(c.locator(".peer-stroke-preview")).toHaveCount(1);
  await a.mouse.up();

  await a.locator('#toolbar [data-tool="laser"]').click();
  await a.mouse.move(aBox!.x + 300, aBox!.y + 220);
  await a.mouse.down();
  await a.mouse.move(aBox!.x + 360, aBox!.y + 260, { steps: 6 });
  await expect(b.locator(".laser-trail")).toHaveCount(1);
  await a.mouse.up();

  await a.locator("#export-btn").click();
  const jsonWait = a.waitForEvent("download");
  await a.locator('#export-pop [data-export="json"]').click();
  const jsonFile = await jsonWait;
  const raw = readFileSync((await jsonFile.path())!, "utf8");
  expect(raw).not.toContain("peer-cursor");
  expect(raw).not.toContain('"sel"');
  const parsed = JSON.parse(raw) as { type: string; objects: { type?: string; author?: string }[] };
  expect(parsed.type).toBe("board");
  expect(parsed.objects.some((obj) => obj.type === "sticky" && obj.author === "Ada Lovelace")).toBe(true);

  await a.setViewportSize({ width: 390, height: 844 });
  await b.setViewportSize({ width: 390, height: 844 });
  expect(await a.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await b.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await aCtx.close();
  await bCtx.close();
  await cCtx.close();
});
