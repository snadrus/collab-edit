import { expect, test, type Browser, type Page } from "playwright/test";

async function waitBoard(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
}

async function openOwner(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("fifolders:display-name", "Owner"));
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

async function pair(browser: Browser) {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  const link = await shareLive(owner);
  const guest = await guestCtx.newPage();
  await guest.addInitScript(() => localStorage.setItem("fifolders:display-name", "Guest"));
  await guest.goto(link);
  await waitBoard(guest);
  return { ownerCtx, guestCtx, owner, guest };
}

const ops = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem("fifolders:ops") || "{}").ops || []) as Record<string, string>[]);

test("offline chip appears while the browser is disconnected", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await openOwner(page);
  const chip = page.getByTestId("offline-chip");
  await expect(chip).toBeHidden();
  await ctx.setOffline(true);
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("Offline");
  await ctx.setOffline(false);
  await expect(chip).toBeHidden({ timeout: 15_000 });
  await ctx.close();
});

test("owner-away guest is read-only and can save a /Copies .psboard after the timeout", async ({ browser }) => {
  const { ownerCtx, guestCtx, owner, guest } = await pair(browser);
  await guest.evaluate(() => {
    (window as unknown as { __p2pCopyOfferMs: number }).__p2pCopyOfferMs = 1500;
  });
  await owner.locator("#title").fill("Sprint board");
  await owner.locator("#title").blur();
  await owner.locator('[data-tool="sticky"]').click();
  const box = await owner.locator("#viewport").boundingBox();
  expect(box).toBeTruthy();
  await owner.mouse.click(box!.x + 240, box!.y + 180);
  await owner.keyboard.type("Keep this");
  await owner.locator("#title").click();
  await expect(guest.locator(".obj.sticky")).toContainText("Keep this");

  await owner.close();
  await expect(guest.getByTestId("offline-chip")).toBeVisible({ timeout: 15_000 });
  await expect(guest.locator("#p2p-wait")).toBeVisible({ timeout: 15_000 });
  await expect(guest.locator("#p2p-wait")).toContainText("Owner is away — read-only");
  await expect(guest.locator("#role-banner")).toContainText("Owner is away — read-only");
  await expect.poll(async () => guest.evaluate(() => (window as unknown as { __board: { role: () => string } }).__board.role())).toBe("view");
  await expect.poll(async () => guest.evaluate(() => (window as unknown as { __board: { canEdit: () => boolean } }).__board.canEdit())).toBe(false);

  await guest.locator("#title").click();
  await guest.keyboard.type("Hacked");
  await expect(guest.locator("#title")).not.toHaveValue(/Hacked/);
  await guest.evaluate(() => {
    (window as unknown as { __board: { forceOp: (msg: unknown) => void } }).__board.forceOp({
      t: "obj:add",
      object: { id: "stk-away01", type: "sticky", x: 40, y: 40, w: 180, h: 180, z: 9, text: "Hacked", fill: "#fde293", textSize: 16 },
    });
  });
  await expect(guest.locator(".obj.sticky")).toHaveCount(1);
  await expect(guest.locator(".obj.sticky")).toContainText("Keep this");

  await expect(guest.locator("#p2p-copy")).toBeVisible({ timeout: 15_000 });
  await expect(guest.locator("#p2p-copy-save")).toHaveText("Save a copy to My Folders (/Copies)");
  await guest.locator("#p2p-copy-save").click();
  const op = (await ops(guest)).find((item) => item.id?.startsWith("copy:board:"));
  expect(op).toBeTruthy();
  expect(op!.path).toMatch(/^\/Copies\/.*\(my copy\)\.psboard$/);
  const file = JSON.parse(op!.content) as { tokens?: unknown; copyOf?: { doc: string }; type?: string; title?: string };
  expect(file.tokens).toBeUndefined();
  expect(file.copyOf?.doc).toMatch(/^board:/);
  expect(file.type).toBe("board");
  expect(op!.content).toContain("Keep this");

  await ownerCtx.close();
  await guestCtx.close();
});
