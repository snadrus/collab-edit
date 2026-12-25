import { expect, test, type Page } from "playwright/test";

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

async function copyRole(page: Page, id: string): Promise<string> {
  await page.locator("#share").click();
  await expect(page.getByText("Edit link", { exact: true })).toBeVisible();
  await expect(page.getByText("Comment link", { exact: true })).toBeVisible();
  await expect(page.getByText("View link", { exact: true })).toBeVisible();
  await expect(page.getByText("Signer link", { exact: true })).toHaveCount(0);
  await page.locator(id).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

test("Share shows Edit, Comment, and View links with role tokens", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"], viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await openOwner(page);
  await page.locator("#share").click();
  await expect(page.locator("#copy-link")).toBeVisible();
  await expect(page.getByText("Edit link", { exact: true })).toBeVisible();
  await expect(page.getByText("Comment link", { exact: true })).toBeVisible();
  await expect(page.getByText("View link", { exact: true })).toBeVisible();
  await page.locator("#copy-comment-link").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).hash).toContain("r=");
  await ctx.close();
});

test("Comment link cannot edit objects and hub rejects forced obj:update", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  await owner.locator('[data-tool="sticky"]').click();
  const box = await owner.locator("#viewport").boundingBox();
  await owner.mouse.click(box!.x + 220, box!.y + 180);
  await owner.keyboard.type("Locked");
  await owner.locator("#title").click();
  await expect(owner.locator(".obj.sticky")).toContainText("Locked");
  const id = await owner.locator(".obj.sticky").getAttribute("data-obj-id");
  const link = await copyRole(owner, "#copy-comment-link");
  expect(new URL(link).hash).toContain("r=");
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await waitBoard(guest);
  await expect.poll(async () => guest.evaluate(() => (window as unknown as { __board: { role: () => string } }).__board.role())).toBe("comment");
  await expect(guest.locator('[data-tool="sticky"]')).toBeHidden();
  await guest.evaluate((objId) => {
    (window as unknown as { __board: { forceOp: (msg: unknown) => void } }).__board.forceOp({ t: "obj:update", id: objId, patch: { text: "Hacked" } });
  }, id);
  await expect.poll(async () => guest.evaluate(() => (window as unknown as { __board: { lastReject: () => string } }).__board.lastReject())).toBe("comment only");
  await expect(owner.locator(".obj.sticky")).toContainText("Locked");
  await expect(owner.locator(".obj.sticky")).not.toContainText("Hacked");
  await ownerCtx.close();
  await guestCtx.close();
});

test("View link hub rejects comment:add and comment pin moves with sticky", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const ownerCtx = await browser.newContext(perms);
  const commentCtx = await browser.newContext(perms);
  const viewCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  await owner.locator('[data-tool="sticky"]').click();
  const box = await owner.locator("#viewport").boundingBox();
  await owner.mouse.click(box!.x + 240, box!.y + 200);
  await owner.keyboard.type("Note");
  await owner.locator("#title").click();
  await expect(owner.locator(".obj.sticky")).toHaveCount(1);

  const viewLink = await copyRole(owner, "#copy-view-link");
  const viewer = await viewCtx.newPage();
  await viewer.goto(viewLink);
  await waitBoard(viewer);
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __board: { role: () => string } }).__board.role())).toBe("view");
  await viewer.evaluate(() => {
    (window as unknown as { __board: { forceOp: (msg: unknown) => void } }).__board.forceOp({
      t: "comment:add",
      id: "cmtview01",
      text: "Should not land",
      x: 40,
      y: 40,
    });
  });
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __board: { lastReject: () => string } }).__board.lastReject())).toBe("view only");
  await owner.locator("#comments-btn").click();
  await expect(owner.locator("#comment-list")).not.toContainText("Should not land");

  const commentLink = await copyRole(owner, "#copy-comment-link");
  const guest = await commentCtx.newPage();
  await guest.goto(commentLink);
  await waitBoard(guest);
  await guest.locator('[data-tool="comment"]').click();
  const sticky = guest.locator(".obj.sticky").first();
  const stickyBox = await sticky.boundingBox();
  await guest.mouse.click(stickyBox!.x + 30, stickyBox!.y + 30);
  await guest.locator("#comment-input").fill("Please check this sticky");
  await guest.locator("#comment-form").getByRole("button", { name: "Comment", exact: true }).click();
  await expect(owner.locator(".comment-pin")).toHaveCount(1);
  const pinBefore = await owner.locator(".comment-pin").boundingBox();
  const ownerSticky = owner.locator(".obj.sticky").first();
  const moveBox = await ownerSticky.boundingBox();
  await owner.locator('#toolbar [data-tool="select"]').click();
  await owner.mouse.move(moveBox!.x + 24, moveBox!.y + moveBox!.height - 24);
  await owner.mouse.down();
  await owner.mouse.move(moveBox!.x + 104, moveBox!.y + moveBox!.height + 36, { steps: 8 });
  await owner.mouse.up();
  await expect.poll(async () => {
    const pin = await owner.locator(".comment-pin").boundingBox();
    return pin && pinBefore ? Math.round(pin.x - pinBefore.x) : 0;
  }).not.toBe(0);

  await owner.locator("#comments-btn").click();
  await expect(owner.locator("#comment-list")).toContainText("Please check this sticky");
  await guest.locator("#comments-btn").click();
  guest.once("dialog", (dialog) => dialog.accept("On it"));
  await guest.locator("#comment-list").getByRole("button", { name: "Reply" }).click();
  await expect(owner.locator("#comment-list")).toContainText("On it");
  await expect(guest.locator("#comment-list").getByRole("button", { name: "Resolve" })).toHaveCount(0);
  await owner.locator("#comment-list").getByRole("button", { name: "Resolve" }).click();
  await expect(owner.locator(".comment-pin")).toHaveCount(0);

  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.locator("#more-btn").click();
  await owner.locator('[data-more="comments"]').click();
  await expect(owner.locator("#comments")).toBeVisible();
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await ownerCtx.close();
  await commentCtx.close();
  await viewCtx.close();
});
