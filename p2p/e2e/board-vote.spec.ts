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

async function copyRole(page: Page, id: string): Promise<string> {
  await page.locator("#share").click();
  await expect(page.locator("#share-dialog")).toBeVisible();
  await page.locator(id).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

test("BOARD-04: sticky capture, clusters, and editors-only dot voting", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const ownerCtx = await browser.newContext(perms);
  const editorCtx = await browser.newContext(perms);
  const commentCtx = await browser.newContext(perms);
  const viewCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner, "Ada Lovelace");

  const box = await owner.locator("#viewport").boundingBox();
  expect(box).toBeTruthy();
  await owner.mouse.move(box!.x + 240, box!.y + 180);
  await owner.locator("#viewport").click({ position: { x: 240, y: 180 } });
  await owner.keyboard.press("s");
  await expect(owner.locator('.obj.sticky .obj-text[contenteditable="true"]')).toBeVisible();
  await owner.keyboard.type("Idea one");
  await owner.keyboard.press("Tab");
  await expect(owner.locator(".obj.sticky")).toHaveCount(2);
  await expect(owner.locator('.obj.sticky .obj-text[contenteditable="true"]')).toBeVisible();
  await owner.keyboard.type("Idea two");
  await owner.locator("#title").click();
  await expect(owner.locator(".obj.sticky").nth(0)).toContainText("Idea one");
  await expect(owner.locator(".obj.sticky").nth(1)).toContainText("Idea two");
  await expect(owner.locator(".obj.sticky .author").first()).toHaveText("AL");
  const firstX = Number(await owner.locator(".obj.sticky").nth(0).getAttribute("data-x"));
  const secondX = Number(await owner.locator(".obj.sticky").nth(1).getAttribute("data-x"));
  const firstY = Number(await owner.locator(".obj.sticky").nth(0).getAttribute("data-y"));
  const secondY = Number(await owner.locator(".obj.sticky").nth(1).getAttribute("data-y"));
  expect(secondX).toBeGreaterThan(firstX);
  expect(secondY).toBe(firstY);

  await owner.locator('#toolbar [data-tool="select"]').click();
  const stickyA = owner.locator(".obj.sticky").nth(0);
  const stickyB = owner.locator(".obj.sticky").nth(1);
  const aBox = await stickyA.boundingBox();
  const bBox = await stickyB.boundingBox();
  await owner.mouse.click(aBox!.x + 24, aBox!.y + aBox!.height - 24);
  await owner.keyboard.down("Shift");
  await owner.mouse.click(bBox!.x + 24, bBox!.y + bBox!.height - 24);
  await owner.keyboard.up("Shift");
  await expect(owner.locator("#sel-toolbar")).toBeVisible();
  await expect(owner.locator("#sel-cluster")).toBeVisible();
  await owner.locator("#sel-cluster").click();
  await expect(owner.locator(".obj.frame")).toHaveCount(1);
  await expect(owner.locator(".obj.frame .frame-label")).toHaveText("Cluster");
  const clustered = await owner.evaluate(() => (window as unknown as { __board: { board: () => { objects: { type: string; frameId?: string; title?: string }[] } } }).__board.board());
  const frame = clustered.objects.find((obj) => obj.type === "frame");
  expect(frame?.title).toBe("Cluster");
  expect(clustered.objects.filter((obj) => obj.type === "sticky" && obj.frameId).length).toBe(2);

  const editLink = await copyRole(owner, "#copy-edit-link");
  const commentLink = await copyRole(owner, "#copy-comment-link");
  const viewLink = await copyRole(owner, "#copy-view-link");
  const editor = await editorCtx.newPage();
  await editor.addInitScript(() => localStorage.setItem("fifolders:display-name", "Bea Editor"));
  await editor.goto(editLink);
  await waitBoard(editor);
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __board: { role: () => string } }).__board.role())).toBe("edit");

  await owner.locator("#vote-btn").click();
  await expect(owner.locator("#vote-panel")).toBeVisible();
  await owner.locator("#vote-budget").fill("3");
  await owner.locator("#vote-start-btn").click();
  await expect(owner.locator("#vote-remaining")).toContainText("3 votes left");
  await expect(editor.locator(".vote-plus").first()).toBeVisible();

  const targetId = await owner.locator(".obj.sticky").nth(0).getAttribute("data-obj-id");
  expect(targetId).toBeTruthy();
  const editorSticky = editor.locator(`.obj.sticky[data-obj-id="${targetId}"]`);
  await editorSticky.locator(".vote-plus").click();
  await editorSticky.locator(".vote-plus").click();
  await editorSticky.locator(".vote-plus").click();
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __board: { remainingVotes: () => number } }).__board.remainingVotes())).toBe(0);
  await expect(editorSticky.locator(".vote-badge")).toHaveAttribute("data-vote-count", "3");
  const voteId = await editor.evaluate(() => (window as unknown as { __board: { vote: () => { id: string } | null } }).__board.vote()?.id || "");
  expect(voteId).toBeTruthy();
  await editor.evaluate(
    ({ id, obj }) => {
      (window as unknown as { __board: { forceOp: (msg: unknown) => void } }).__board.forceOp({ t: "vote:cast", id, obj, dots: 4 });
    },
    { id: voteId, obj: targetId },
  );
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __board: { lastReject: () => string } }).__board.lastReject())).toBe("vote budget exceeded");
  await expect(editorSticky.locator(".vote-badge")).toHaveAttribute("data-vote-count", "3");

  const ownerSticky = owner.locator(`.obj.sticky[data-obj-id="${targetId}"]`);
  await ownerSticky.locator(".vote-plus").click();
  await ownerSticky.locator(".vote-plus").click();
  await expect(ownerSticky.locator(".vote-badge")).toHaveAttribute("data-vote-count", "5");
  await expect(editorSticky.locator(".vote-badge")).toHaveAttribute("data-vote-count", "5");

  const commenter = await commentCtx.newPage();
  await commenter.goto(commentLink);
  await waitBoard(commenter);
  await expect.poll(async () => commenter.evaluate(() => (window as unknown as { __board: { role: () => string } }).__board.role())).toBe("comment");
  await commenter.locator("#vote-btn").click();
  await expect(commenter.locator("#vote-panel")).toBeVisible();
  await expect(commenter.locator("#vote-start-btn")).toBeHidden();
  await expect(commenter.locator(".vote-plus")).toHaveCount(0);
  await expect(commenter.locator(".vote-minus")).toHaveCount(0);
  await commenter.evaluate(
    ({ id, obj }) => {
      (window as unknown as { __board: { forceOp: (msg: unknown) => void } }).__board.forceOp({ t: "vote:cast", id, obj, dots: 1 });
    },
    { id: voteId, obj: targetId },
  );
  await expect.poll(async () => commenter.evaluate(() => (window as unknown as { __board: { lastReject: () => string } }).__board.lastReject())).toBe("comment only");

  const viewer = await viewCtx.newPage();
  await viewer.goto(viewLink);
  await waitBoard(viewer);
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __board: { role: () => string } }).__board.role())).toBe("view");
  await viewer.locator("#vote-btn").click();
  await expect(viewer.locator("#vote-start-btn")).toBeHidden();
  await expect(viewer.locator(".vote-controls")).toHaveCount(0);
  await viewer.evaluate(
    ({ id, obj }) => {
      (window as unknown as { __board: { forceOp: (msg: unknown) => void } }).__board.forceOp({ t: "vote:cast", id, obj, dots: 1 });
    },
    { id: voteId, obj: targetId },
  );
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __board: { lastReject: () => string } }).__board.lastReject())).toBe("view only");
  await expect(ownerSticky.locator(".vote-badge")).toHaveAttribute("data-vote-count", "5");

  await owner.locator("#vote-end-btn").click();
  await expect(owner.locator("#vote-results")).toBeVisible();
  await expect(owner.locator("#vote-results li").first()).toContainText("Idea one");
  await expect(owner.locator("#vote-results li").first()).toHaveAttribute("data-votes", "5");
  await expect(owner.locator(".obj.sticky.vote-top")).toHaveCount(1);
  await expect(owner.locator(`.obj.sticky[data-obj-id="${targetId}"]`)).toHaveAttribute("data-vote-top", "true");

  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.locator("#vote-btn").click();
  if (await owner.locator("#vote-panel").isHidden()) await owner.locator("#vote-btn").click();
  await expect(owner.locator("#vote-panel")).toBeVisible();
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const sheet = await owner.locator("#vote-panel").boundingBox();
  expect(sheet).toBeTruthy();
  expect(sheet!.width).toBeLessThanOrEqual(390);
  expect(sheet!.x).toBeGreaterThanOrEqual(0);

  await ownerCtx.close();
  await editorCtx.close();
  await commentCtx.close();
  await viewCtx.close();
});
