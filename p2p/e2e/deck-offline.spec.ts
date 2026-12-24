import { expect, test, type Browser, type Page } from "playwright/test";

async function waitDeck(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

async function openOwner(page: Page): Promise<string> {
  await page.goto("/provendeck/?wire=test");
  await waitDeck(page);
  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitDeck(page);
  return page.url();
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
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  const link = await shareLive(owner);
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await waitDeck(guest);
  return { ownerCtx, guestCtx, owner, guest };
}

const ops = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem("fifolders:ops") || "{}").ops || []) as Record<string, string>[]);

test("offline edits queue locally, show the Offline chip, and sync after reconnect", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await openOwner(page);
  const chip = page.getByTestId("offline-chip");
  await expect(chip).toBeHidden();

  await ctx.setOffline(true);
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("Offline — changes queued locally");

  await page.locator('[data-placeholder="title"]').click();
  await page.keyboard.type("Queued title");
  await expect(page.locator('[data-placeholder="title"]')).toContainText("Queued title");
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __deck: { queued: () => boolean } }).__deck.queued())).toBe(true);
  await expect(page.locator("#status")).toContainText("Offline — changes queued locally");

  await ctx.setOffline(false);
  await expect(chip).toBeHidden({ timeout: 15_000 });
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __deck: { queued: () => boolean } }).__deck.queued())).toBe(false);
  await expect(page.locator('[data-placeholder="title"]')).toContainText("Queued title");
  await expect(page.locator("#status")).toHaveText(/Saved|Live|Synced/);
  await ctx.close();
});

test("owner-away guest is read-only and can save a token-stripped /Copies copy after the timeout", async ({ browser }) => {
  const { ownerCtx, guestCtx, owner, guest } = await pair(browser);
  await guest.evaluate(() => {
    (window as unknown as { __p2pCopyOfferMs: number }).__p2pCopyOfferMs = 1500;
  });
  await owner.locator('[data-placeholder="title"]').click();
  await owner.keyboard.type("Shared deck");
  await expect(guest.locator('[data-placeholder="title"]')).toContainText("Shared deck");

  await owner.close();
  await expect(guest.locator("#p2p-wait")).toBeVisible({ timeout: 15_000 });
  await expect(guest.locator("#p2p-wait")).toContainText("Owner is away — read-only");
  await expect(guest.locator("#role-banner")).toContainText("Owner is away — read-only");
  await expect.poll(async () => guest.evaluate(() => (window as unknown as { __deck: { role: () => string } }).__deck.role())).toBe("view");

  await guest.locator('[data-placeholder="title"]').click();
  await guest.keyboard.type("Hacked");
  await expect(guest.locator('[data-placeholder="title"]')).not.toContainText("Hacked");

  await expect(guest.locator("#p2p-copy")).toBeVisible({ timeout: 15_000 });
  await expect(guest.locator("#p2p-copy-save")).toHaveText("Save a copy to My Folders (/Copies)");
  await guest.locator("#p2p-copy-save").click();
  const op = (await ops(guest)).find((item) => item.id?.startsWith("copy:deck:"));
  expect(op).toBeTruthy();
  expect(op!.path).toMatch(/^\/Copies\/.*\(my copy\)\.psdeck$/);
  const file = JSON.parse(op!.content) as { tokens?: unknown; deck?: { share?: unknown }; copyOf?: { doc: string } };
  expect(file.tokens).toBeUndefined();
  expect(file.deck?.share).toBeUndefined();
  expect(JSON.stringify(file)).not.toMatch(/"tokens"/);
  expect(file.copyOf?.doc).toMatch(/^deck:/);
  expect(op!.content).toContain("Shared deck");

  await ownerCtx.close();
  await guestCtx.close();
});
