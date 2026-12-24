import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
}

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
}

async function copyRole(page: Page, id: string, close: string): Promise<string> {
  await page.locator("#share").click();
  await expect(page.getByText("Edit link", { exact: true })).toBeVisible();
  await expect(page.getByText("Comment link", { exact: true })).toBeVisible();
  await expect(page.getByText("View link", { exact: true })).toBeVisible();
  await page.locator(id).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator(close).click();
  return link;
}

test("ProvenPen Edit, Comment, and View role links are enforced by the hub", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const commentCtx = await browser.newContext(perms);
  const viewCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await newDoc(owner);
  await owner.locator("#share").click();
  await expect(pageCopyLink(owner)).toBeVisible();
  await owner.locator("#dialog-close").click();

  const commentLink = await copyRole(owner, "#copy-comment-link", "#dialog-close");
  const commenter = await commentCtx.newPage();
  await commenter.goto(commentLink);
  await commenter.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await expect.poll(async () => commenter.evaluate(() => (window as unknown as { __editor: { role: () => string } }).__editor.role())).toBe("comment");
  await commenter.evaluate(() => (window as unknown as { __editor: { insertText: (text: string) => void } }).__editor.insertText("Nope"));
  await expect.poll(async () => owner.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText())).not.toContain("Nope");
  await commenter.evaluate(() => {
    (window as unknown as { __p2p?: { send?: (msg: unknown) => void } }).__p2p?.send?.({
      t: "op",
      reqId: 99,
      rev: 0,
      commands: [{ is: "forced" }],
    });
  });
  await expect.poll(async () => owner.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText())).not.toContain("forced");

  const viewLink = await copyRole(owner, "#copy-view-link", "#dialog-close");
  const viewer = await viewCtx.newPage();
  await viewer.goto(viewLink);
  await viewer.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __editor: { role: () => string } }).__editor.role())).toBe("view");
  await viewer.evaluate(() => (window as unknown as { __editor: { insertText: (text: string) => void } }).__editor.insertText("View"));
  await expect.poll(async () => owner.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText())).not.toContain("View");

  const editLink = await copyRole(owner, "#copy-edit-link", "#dialog-close");
  const editCtx = await browser.newContext(perms);
  const editor = await editCtx.newPage();
  await editor.goto(editLink);
  await editor.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __editor: { role: () => string } }).__editor.role())).toBe("edit");
  await editor.evaluate(() => (window as unknown as { __editor: { insertText: (text: string) => void } }).__editor.insertText("Edited"));
  await expect.poll(async () => owner.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText())).toContain("Edited");

  await ownerCtx.close();
  await commentCtx.close();
  await viewCtx.close();
  await editCtx.close();
});

test("ProvenGrid Edit, Comment, and View role links are enforced by the hub", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const commentCtx = await browser.newContext(perms);
  const viewCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await newSheet(owner);
  const commentLink = await copyRole(owner, "#copy-comment-link", "#dlg-close");
  const commenter = await commentCtx.newPage();
  await commenter.goto(commentLink);
  await commenter.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true);
  await expect.poll(async () => commenter.evaluate(() => (window as unknown as { __sheet: { role: () => string } }).__sheet.role())).toBe("comment");
  await commenter.evaluate(() => (window as unknown as { __sheet: { setCell: (r: number, c: number, v: string) => void } }).__sheet.setCell(0, 0, "Nope"));
  await expect.poll(async () => owner.evaluate(() => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(0, 0))).not.toBe("Nope");
  await commenter.evaluate(() => {
    (window as unknown as { __p2p?: { send?: (msg: unknown) => void } }).__p2p?.send?.({
      t: "op",
      reqId: 77,
      rev: 0,
      delta: { ops: [{ t: "set", sheet: "s1", r: 0, c: 0, v: "forced" }] },
    });
  });
  await expect.poll(async () => owner.evaluate(() => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(0, 0))).not.toBe("forced");

  const viewLink = await copyRole(owner, "#copy-view-link", "#dlg-close");
  const viewer = await viewCtx.newPage();
  await viewer.goto(viewLink);
  await viewer.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true);
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __sheet: { role: () => string } }).__sheet.role())).toBe("view");
  await viewer.evaluate(() => (window as unknown as { __sheet: { setCell: (r: number, c: number, v: string) => void } }).__sheet.setCell(0, 0, "View"));
  await expect.poll(async () => owner.evaluate(() => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(0, 0))).not.toBe("View");

  const editLink = await copyRole(owner, "#copy-edit-link", "#dlg-close");
  const editCtx = await browser.newContext(perms);
  const editor = await editCtx.newPage();
  await editor.goto(editLink);
  await editor.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true);
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __sheet: { role: () => string } }).__sheet.role())).toBe("edit");
  await editor.evaluate(() => (window as unknown as { __sheet: { setCell: (r: number, c: number, v: string) => void } }).__sheet.setCell(0, 0, "Edited"));
  await expect.poll(async () => owner.evaluate(() => (window as unknown as { __sheet: { display: (r: number, c: number) => string } }).__sheet.display(0, 0))).toBe("Edited");

  await ownerCtx.close();
  await commentCtx.close();
  await viewCtx.close();
  await editCtx.close();
});

function pageCopyLink(page: Page) {
  return page.locator("#copy-link");
}
