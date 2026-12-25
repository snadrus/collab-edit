import { expect, test, type Page } from "playwright/test";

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

async function remainingOf(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __board: { timer: () => { remainingMs: number } } }).__board.timer().remainingMs);
}

test("timer sync, cursor chat, reactions, and phone workshop layout", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const aCtx = await browser.newContext(perms);
  const bCtx = await browser.newContext(perms);
  const cCtx = await browser.newContext(perms);
  const a = await aCtx.newPage();
  await openOwner(a, "A");
  const link = await shareLive(a);
  const b = await bCtx.newPage();
  await b.addInitScript(() => localStorage.setItem("fifolders:display-name", "B"));
  await b.goto(link);
  await waitBoard(b);

  await a.locator("#timer-btn").click();
  await expect(a.locator("#timer-pop")).toBeVisible();
  await a.locator('[data-timer-preset="60"]').click();
  await a.locator("#timer-btn").click();
  await expect(a.locator("#timer-display")).toBeVisible();
  await expect(b.locator("#timer-display")).toBeVisible();
  await expect.poll(async () => Math.abs((await remainingOf(a)) - (await remainingOf(b)))).toBeLessThan(1500);
  await expect.poll(async () => remainingOf(a)).toBeGreaterThan(50_000);

  await a.waitForTimeout(1200);
  const c = await cCtx.newPage();
  await c.addInitScript(() => localStorage.setItem("fifolders:display-name", "C"));
  await c.goto(link);
  await waitBoard(c);
  await expect(c.locator("#timer-display")).toBeVisible();
  await expect.poll(async () => Math.abs((await remainingOf(a)) - (await remainingOf(c)))).toBeLessThan(1500);
  await expect.poll(async () => remainingOf(c)).toBeLessThan(59_500);

  const bBox = await b.locator("#viewport").boundingBox();
  expect(bBox).toBeTruthy();
  await b.mouse.move(bBox!.x + 320, bBox!.y + 240);
  await b.locator("#viewport").click({ position: { x: 320, y: 240 } });
  await b.keyboard.press("/");
  await expect(b.locator("#cursor-chat")).toBeVisible();
  await b.locator("#cursor-chat-input").fill("Need a decision");
  await b.keyboard.press("Enter");
  await expect(a.locator(".cursor-chat")).toContainText("Need a decision");
  const chat = a.locator(".cursor-chat");
  const cursor = a.locator('.peer-cursor .peer-name', { hasText: "B" });
  await expect(cursor).toBeVisible();
  const chatBox = await chat.boundingBox();
  const cursorBox = await a.locator(".peer-cursor").filter({ hasText: "B" }).boundingBox();
  expect(chatBox && cursorBox).toBeTruthy();
  expect(Math.abs(chatBox!.x - cursorBox!.x)).toBeLessThan(120);
  expect(Math.abs(chatBox!.y - cursorBox!.y)).toBeLessThan(120);
  await expect(a.locator(".cursor-chat")).toHaveCount(0, { timeout: 8000 });

  await b.locator("#react-btn").click();
  await expect(b.locator("#react-pop")).toBeVisible();
  await b.locator('[data-react="🎉"]').click();
  await expect(a.locator('.float-react[data-emoji="🎉"]')).toBeVisible();
  await expect(b.locator('.float-react[data-emoji="🎉"]')).toBeVisible();
  await expect(c.locator('.float-react[data-emoji="🎉"]')).toBeVisible();

  await a.locator("#people-btn").click();
  await expect(a.locator("#participants")).toBeVisible();
  await expect(a.locator("#participants-list")).toContainText("A");
  await expect(a.locator("#participants-list")).toContainText("B");

  await a.setViewportSize({ width: 390, height: 844 });
  await b.setViewportSize({ width: 390, height: 844 });
  if (await a.locator("#participants").isHidden()) await a.locator("#people-btn").click();
  await expect(a.locator("#participants")).toBeVisible();
  expect(await a.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await b.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (await a.locator("#timer-pop").isHidden()) await a.locator("#timer-btn").click();
  await expect(a.locator("#timer-pop")).toBeVisible();
  expect(await a.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (await a.locator("#react-pop").isHidden()) await a.locator("#react-btn").click();
  await expect(a.locator("#react-pop")).toBeVisible();
  expect(await a.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const panel = await a.locator("#participants").boundingBox();
  expect(panel).toBeTruthy();
  expect(panel!.width).toBeLessThanOrEqual(390);

  await aCtx.close();
  await bCtx.close();
  await cCtx.close();
});
