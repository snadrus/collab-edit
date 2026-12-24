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

test("owner and guest edit different slides concurrently", async ({ browser }) => {
  const { ownerCtx, guestCtx, owner, guest } = await pair(browser);
  await owner.locator("#new-slide").click();
  await expect(owner.locator(".thumb")).toHaveCount(2);
  await expect(guest.locator(".thumb")).toHaveCount(2);

  await owner.locator(".thumb").first().click();
  await owner.locator('[data-placeholder="title"]').click();
  await owner.keyboard.type("Owner slide");

  await guest.locator(".thumb").nth(1).click();
  await guest.locator('[data-placeholder="title"]').click();
  await guest.keyboard.type("Guest slide");

  await expect(owner.locator('[data-placeholder="title"]')).toContainText("Owner slide");
  await guest.locator(".thumb").first().click();
  await expect(guest.locator('[data-placeholder="title"]')).toContainText("Owner slide");
  await owner.locator(".thumb").nth(1).click();
  await expect(owner.locator('[data-placeholder="title"]')).toContainText("Guest slide");
  await ownerCtx.close();
  await guestCtx.close();
});

test("concurrent drag on the same shape converges", async ({ browser }) => {
  const { ownerCtx, guestCtx, owner, guest } = await pair(browser);
  await owner.locator("#insert-btn").click();
  await owner.locator('[data-insert="rect"]').click();
  const rect = owner.locator(".obj.shape").last();
  await expect(rect).toBeVisible();
  const id = await rect.getAttribute("data-obj-id");
  await expect(guest.locator(`[data-obj-id="${id}"]`)).toBeVisible();

  const ownerBox = await owner.locator(`[data-obj-id="${id}"]`).boundingBox();
  const guestBox = await guest.locator(`[data-obj-id="${id}"]`).boundingBox();
  expect(ownerBox && guestBox).toBeTruthy();

  await Promise.all([
    (async () => {
      await owner.mouse.move(ownerBox!.x + 20, ownerBox!.y + 20);
      await owner.mouse.down();
      await owner.mouse.move(ownerBox!.x + 80, ownerBox!.y + 40, { steps: 6 });
      await owner.mouse.up();
    })(),
    (async () => {
      await guest.mouse.move(guestBox!.x + 24, guestBox!.y + 24);
      await guest.mouse.down();
      await guest.mouse.move(guestBox!.x + 50, guestBox!.y + 90, { steps: 6 });
      await guest.mouse.up();
    })(),
  ]);

  await expect.poll(async () => {
    const a = await owner.locator(`[data-obj-id="${id}"]`).getAttribute("data-x");
    const b = await guest.locator(`[data-obj-id="${id}"]`).getAttribute("data-x");
    const ay = await owner.locator(`[data-obj-id="${id}"]`).getAttribute("data-y");
    const by = await guest.locator(`[data-obj-id="${id}"]`).getAttribute("data-y");
    return a === b && ay === by ? a + "," + ay : "";
  }).not.toBe("");
  await ownerCtx.close();
  await guestCtx.close();
});

test("guest comments on an object, owner resolves, filmstrip shows the guest avatar", async ({ browser }) => {
  const { ownerCtx, guestCtx, owner, guest } = await pair(browser);
  await owner.locator("#new-slide").click();
  await expect(guest.locator(".thumb")).toHaveCount(2);
  await guest.locator(".thumb").nth(1).click();
  await expect(owner.locator(".thumb").nth(1).locator(".avatar")).toHaveCount(1);

  await guest.locator("#insert-btn").click();
  await guest.locator('[data-insert="rect"]').click();
  const rect = guest.locator(".obj.shape").last();
  await expect(rect).toBeVisible();
  await rect.click();
  await guest.locator("#comments-btn").click();
  await guest.locator("#comment-input").fill("Please check this shape");
  await guest.locator("#comment-form").getByRole("button", { name: "Comment", exact: true }).click();

  await owner.locator("#comments-btn").click();
  await expect(owner.locator("#comment-list")).toContainText("Please check this shape");
  await guest.locator("#comments-btn").click();
  await expect(guest.locator("#comment-list").getByRole("button", { name: "Resolve" })).toHaveCount(0);
  await owner.locator("#comment-list").getByRole("button", { name: "Resolve" }).click();
  await expect(owner.locator("#comment-list article.note")).toHaveCount(0);
  await expect(guest.locator("#comment-list article.note")).toHaveCount(0);
  await ownerCtx.close();
  await guestCtx.close();
});

test("phone comment bottom sheet and no horizontal overflow", async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await ctx.newPage();
  await openOwner(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#comments-btn").click();
  await expect(page.locator("#comment-sheet")).toBeVisible();
  await expect(page.locator("#comment-sheet #comment-input")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const avatars = await page.locator("#avatars").boundingBox();
  expect(avatars).toBeTruthy();
  expect(avatars!.x + avatars!.width).toBeLessThanOrEqual(390);
  await ctx.close();
});
