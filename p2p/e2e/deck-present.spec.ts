import { expect, test, type Browser, type Page } from "playwright/test";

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

async function addSecondSlide(page: Page, title: string): Promise<void> {
  await page.locator("#new-slide").click();
  await expect(page.locator(".thumb")).toHaveCount(2);
  await page.locator('[data-placeholder="title"]').click();
  await page.keyboard.type(title);
}

test("audience follows presenter, can explore, rejoin, and see the laser", async ({ browser }) => {
  const { ownerCtx, guestCtx, owner, guest } = await pair(browser);
  await owner.locator('[data-placeholder="title"]').click();
  await owner.keyboard.type("Slide A");
  await addSecondSlide(owner, "Slide B");
  await expect(guest.locator(".thumb")).toHaveCount(2);
  await guest.locator(".thumb").nth(1).click();
  await expect(guest.locator('[data-placeholder="title"]')).toContainText("Slide B");
  await guest.locator(".thumb").first().click();

  await owner.locator(".thumb").first().click();
  await owner.locator("#present").click();
  await expect(owner.locator("#present-root")).toBeVisible();
  await expect(guest.locator("#present-root")).toBeVisible();
  await expect(guest.locator("#follow-banner")).toContainText("Following presenter");
  await expect(guest.locator("#audience-canvas")).toContainText("Slide A");

  await owner.keyboard.press("ArrowRight");
  await expect(owner.locator("#present-counter")).toHaveText("2 / 2");
  await expect(guest.locator("#audience-canvas")).toContainText("Slide B");
  await expect(guest.locator("#audience-counter")).toHaveText("2 / 2");

  await guest.locator("#audience-explore").click();
  await expect(guest.locator("#rejoin-presenter")).toBeVisible();
  await guest.locator(".thumb").first().click();
  await expect(guest.locator('[data-placeholder="title"]')).toContainText("Slide A");

  await owner.keyboard.press("ArrowLeft");
  await expect(owner.locator("#present-counter")).toHaveText("1 / 2");
  await expect(guest.locator('[data-placeholder="title"]')).toContainText("Slide A");

  await guest.locator("#rejoin-presenter").click();
  await expect(guest.locator("#present-root")).toBeVisible();
  await expect(guest.locator("#audience-canvas")).toContainText("Slide A");

  await owner.locator("#present-laser-btn").click();
  const canvas = owner.locator("#present-canvas");
  const box = await canvas.boundingBox();
  expect(box).toBeTruthy();
  await owner.mouse.move(box!.x + box!.width * 0.4, box!.y + box!.height * 0.6);
  await expect(guest.locator("#audience-canvas .laser-dot")).toBeVisible();

  await owner.locator("#present-end").click();
  await expect(owner.locator("#present-root")).toBeHidden();
  await ownerCtx.close();
  await guestCtx.close();
});

test("phone remote advances slides with no horizontal overflow", async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await ctx.newPage();
  await openOwner(page);
  await page.locator("#overflow-btn").click();
  await page.locator('[data-overflow="new"]').click();
  await expect(page.locator(".thumb")).toHaveCount(2);
  await page.locator(".thumb").first().click();
  await page.locator("#present").click();
  await expect(page.locator("#phone-remote")).toBeVisible();
  await expect(page.locator("#remote-counter")).toHaveText("1 / 2");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#remote-next").click();
  await expect(page.locator("#remote-counter")).toHaveText("2 / 2");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator("#remote-notes")).toBeVisible();
  await expect(page.locator("#remote-timer")).toBeVisible();
  await page.locator("#remote-qa-btn").click();
  await expect(page.locator("#remote-qa")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await ctx.close();
});
