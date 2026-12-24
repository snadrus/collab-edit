import { expect, test, type Page } from "playwright/test";

async function waitDeck(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

async function openOwner(page: Page): Promise<void> {
  await page.goto("/provendeck/?wire=test");
  await waitDeck(page);
  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitDeck(page);
}

async function copyRole(page: Page, id: string): Promise<string> {
  await page.locator("#share").click();
  await expect(page.getByText("Edit link", { exact: true })).toBeVisible();
  await expect(page.getByText("Comment link", { exact: true })).toBeVisible();
  await expect(page.getByText("View link", { exact: true })).toBeVisible();
  await page.locator(id).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

test("Share shows Edit, Comment, and View links", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  await openOwner(page);
  await page.locator("#share").click();
  await expect(page.locator("#copy-link")).toBeVisible();
  await expect(page.getByText("Edit link", { exact: true })).toBeVisible();
  await expect(page.getByText("Comment link", { exact: true })).toBeVisible();
  await expect(page.getByText("View link", { exact: true })).toBeVisible();
  await expect(page.locator("#copy-edit-link")).toBeVisible();
  await expect(page.locator("#copy-comment-link")).toBeVisible();
  await expect(page.locator("#copy-view-link")).toBeVisible();
  await ctx.close();
});

test("Comment-link guest cannot edit and a forced edit op is rejected", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  await owner.locator('[data-placeholder="title"]').click();
  await owner.keyboard.type("Locked");
  await expect(owner.locator('[data-placeholder="title"]')).toContainText("Locked");
  const link = await copyRole(owner, "#copy-comment-link");
  expect(new URL(link).hash).toContain("r=");
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await waitDeck(guest);
  await expect.poll(async () => guest.evaluate(() => (window as unknown as { __deck: { role: () => string } }).__deck.role())).toBe("comment");
  await guest.locator('[data-placeholder="title"]').click();
  await guest.keyboard.type("Hacked");
  await expect(owner.locator('[data-placeholder="title"]')).toContainText("Locked");
  await expect(owner.locator('[data-placeholder="title"]')).not.toContainText("Hacked");

  const rejects: string[] = [];
  guest.on("console", () => undefined);
  await guest.evaluate(() => {
    const deck = (window as unknown as { __deck: { deck: () => { slides: { id: string; objects: { id: string }[] }[] }; forceOp: (ops: unknown[]) => void } }).__deck;
    const slide = deck.deck().slides[0];
    deck.forceOp([{ t: "obj:patch", slideId: slide.id, objId: slide.objects[0].id, patch: { x: 12 } }]);
  });
  await expect(owner.locator('[data-placeholder="title"]')).toContainText("Locked");
  const x = await owner.evaluate(() => {
    const deck = (window as unknown as { __deck: { deck: () => { slides: { objects: { x: number }[] }[] } } }).__deck.deck();
    return deck.slides[0].objects[0].x;
  });
  expect(x).not.toBe(12);

  await guest.locator("#comments-btn").click();
  await guest.locator("#comment-input").fill("Comment only");
  await guest.locator("#comment-form").getByRole("button", { name: "Comment", exact: true }).click();
  await owner.locator("#comments-btn").click();
  await expect(owner.locator("#comment-list")).toContainText("Comment only");
  void rejects;
  await ownerCtx.close();
  await guestCtx.close();
});

test("View-link guest cannot edit or comment", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  const link = await copyRole(owner, "#copy-view-link");
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await waitDeck(guest);
  await expect.poll(async () => guest.evaluate(() => (window as unknown as { __deck: { role: () => string } }).__deck.role())).toBe("view");
  await guest.locator('[data-placeholder="title"]').click();
  await guest.keyboard.type("Nope");
  await expect(owner.locator('[data-placeholder="title"]')).not.toContainText("Nope");
  await guest.locator("#comments-btn").click();
  await guest.locator("#comment-input").fill("Should not land");
  await guest.locator("#comment-form").getByRole("button", { name: "Comment", exact: true }).click();
  await owner.locator("#comments-btn").click();
  await expect(owner.locator("#comment-list")).not.toContainText("Should not land");
  await ownerCtx.close();
  await guestCtx.close();
});
