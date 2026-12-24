import { expect, test, type Browser, type Page } from "playwright/test";
import { makeSamplePdf } from "../../apps/provensign/src/sample-pdf.ts";

async function waitPdf(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
}

async function openSample(page: Page): Promise<void> {
  const bytes = Buffer.from(await makeSamplePdf());
  await page.locator("#file-pdf").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#page-indicator")).toHaveText(/Page 1 of \d+/);
  await expect(page.locator(".page[data-page='1'] canvas")).toBeVisible();
}

async function openOwner(page: Page): Promise<void> {
  await page.goto("/provensign/?wire=test");
  await waitPdf(page);
  await openSample(page);
  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitPdf(page);
  await expect(page.locator(".page[data-page='1'] canvas")).toBeVisible();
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
  await waitPdf(guest);
  await expect(guest.locator(".page[data-page='1'] canvas")).toBeVisible();
  return { ownerCtx, guestCtx, owner, guest };
}

test("owner and editor annotations sync live", async ({ browser }) => {
  const { ownerCtx, guestCtx, owner, guest } = await pair(browser);
  const text = owner.locator(".page[data-page='1'] .textLayer span").filter({ hasText: "Hello ProvenSign" }).first();
  await text.selectText();
  await owner.locator('[data-tool="highlight"]').click();
  await expect(owner.locator(".annot-highlight")).toHaveCount(1);
  await expect(guest.locator(".annot-highlight")).toHaveCount(1);

  await guest.locator('[data-tool="note"]').click();
  const pageBox = await guest.locator(".page[data-page='1']").boundingBox();
  expect(pageBox).toBeTruthy();
  await guest.mouse.click(pageBox!.x + 90, pageBox!.y + 140);
  await expect(guest.locator(".annot-note")).toHaveCount(1);
  await expect(owner.locator(".annot-note")).toHaveCount(1);
  await ownerCtx.close();
  await guestCtx.close();
});

test("reviewer comments on a page selection; owner replies and resolves", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const reviewCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  await owner.locator("#share").click();
  await owner.locator("#copy-comment-link").click();
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.locator("#share-close").click();

  const reviewer = await reviewCtx.newPage();
  await reviewer.goto(link);
  await waitPdf(reviewer);
  await expect(reviewer.locator(".page[data-page='1'] canvas")).toBeVisible();
  await expect.poll(async () => reviewer.evaluate(() => (window as unknown as { __pdf: { role: () => string } }).__pdf.role())).toBe("comment");

  const text = reviewer.locator(".page[data-page='1'] .textLayer span").filter({ hasText: "Hello ProvenSign" }).first();
  await text.selectText();
  await reviewer.locator("#comments-btn").click();
  await reviewer.locator("#comment-input").fill("Please check this heading");
  await reviewer.locator("#comment-form").getByRole("button", { name: "Comment", exact: true }).click();

  await owner.locator("#comments-btn").click();
  await expect(owner.locator("#comment-list")).toContainText("Please check this heading");
  owner.once("dialog", (dialog) => dialog.accept("Looks good"));
  await owner.locator("#comment-list").getByRole("button", { name: "Reply", exact: true }).click();
  await expect(owner.locator("#comment-list")).toContainText("Looks good");
  await reviewer.locator("#comments-btn").click();
  await expect(reviewer.locator("#comment-list")).toContainText("Looks good");
  await expect(reviewer.locator("#comment-list").getByRole("button", { name: "Resolve" })).toHaveCount(0);
  await owner.locator("#comment-list").getByRole("button", { name: "Resolve" }).click();
  await expect(owner.locator("#comment-list article.note")).toHaveCount(0);
  await expect(reviewer.locator("#comment-list article.note")).toHaveCount(0);
  await ownerCtx.close();
  await reviewCtx.close();
});

test("phone comments open in a bottom sheet with no horizontal overflow", async ({ browser }) => {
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
  await ctx.close();
});
