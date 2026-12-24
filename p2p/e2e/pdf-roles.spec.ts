import { expect, test, type Page } from "playwright/test";
import { makeSamplePdf } from "../../apps/provensign/src/sample-pdf.ts";

async function waitPdf(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
}

async function openSample(page: Page): Promise<void> {
  const bytes = Buffer.from(await makeSamplePdf());
  await page.locator("#file-pdf").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#page-indicator")).toHaveText(/Page 1 of \d+/);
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

async function copyRole(page: Page, id: string): Promise<string> {
  await page.locator("#share").click();
  await expect(page.getByText("Edit link", { exact: true })).toBeVisible();
  await expect(page.getByText("Comment link", { exact: true })).toBeVisible();
  await expect(page.getByText("View link", { exact: true })).toBeVisible();
  await expect(page.getByText("Signer link", { exact: true })).toBeVisible();
  await page.locator(id).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

test("Share shows Edit, Comment, View, and Signer links", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  await openOwner(page);
  await page.locator("#share").click();
  await expect(page.locator("#copy-link")).toBeVisible();
  await expect(page.getByText("Signer link", { exact: true })).toBeVisible();
  await expect(page.locator("#copy-signer-link")).toBeVisible();
  await ctx.close();
});

test("View link has no Comment or Annotate UI and the hub rejects forced edits", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const viewCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  const link = await copyRole(owner, "#copy-view-link");
  const viewer = await viewCtx.newPage();
  await viewer.goto(link);
  await waitPdf(viewer);
  await expect(viewer.locator(".page[data-page='1'] canvas")).toBeVisible();
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __pdf: { role: () => string } }).__pdf.role())).toBe("view");
  await expect(viewer.locator('[data-tool="highlight"]')).toBeHidden();
  await expect(viewer.locator("#comment-form")).toBeHidden();
  await viewer.evaluate(() => {
    (window as unknown as { __pdf: { send: (msg: unknown) => void } }).__pdf.send({
      t: "annot:add",
      annot: { id: "ann-forced1", kind: "highlight", page: 1, rect: { x: 10, y: 10, w: 20, h: 10 } },
    });
  });
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __pdf: { rejects: () => { reason: string }[] } }).__pdf.rejects().map((item) => item.reason))).toContain("view only");
  await expect(owner.locator(".annot-highlight")).toHaveCount(0);
  await ownerCtx.close();
  await viewCtx.close();
});

test("Signer link cannot annotate and the hub rejects forced annot:add", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const signCtx = await browser.newContext(perms);
  const commentCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  const signerLink = await copyRole(owner, "#copy-signer-link");
  const signer = await signCtx.newPage();
  await signer.goto(signerLink);
  await waitPdf(signer);
  await expect(signer.locator(".page[data-page='1'] canvas")).toBeVisible();
  await expect.poll(async () => signer.evaluate(() => (window as unknown as { __pdf: { role: () => string } }).__pdf.role())).toBe("signer");
  await expect(signer.locator('[data-tool="highlight"]')).toBeHidden();
  await expect(signer.locator("#comment-form")).toBeHidden();
  await signer.evaluate(() => {
    (window as unknown as { __pdf: { send: (msg: unknown) => void } }).__pdf.send({
      t: "annot:add",
      annot: { id: "ann-signer1", kind: "highlight", page: 1, rect: { x: 12, y: 12, w: 24, h: 10 } },
    });
  });
  await expect.poll(async () => signer.evaluate(() => (window as unknown as { __pdf: { rejects: () => { reason: string }[] } }).__pdf.rejects().map((item) => item.reason))).toContain("signer only");
  await expect(owner.locator(".annot-highlight")).toHaveCount(0);

  const commentLink = await copyRole(owner, "#copy-comment-link");
  const commenter = await commentCtx.newPage();
  await commenter.goto(commentLink);
  await waitPdf(commenter);
  await expect.poll(async () => commenter.evaluate(() => (window as unknown as { __pdf: { role: () => string } }).__pdf.role())).toBe("comment");
  await commenter.evaluate(() => {
    (window as unknown as { __pdf: { send: (msg: unknown) => void } }).__pdf.send({
      t: "annot:add",
      annot: { id: "ann-comm01", kind: "rect", page: 1, rect: { x: 8, y: 8, w: 16, h: 16 } },
    });
  });
  await expect(owner.locator(".annot-rect")).toHaveCount(0);

  await ownerCtx.close();
  await signCtx.close();
  await commentCtx.close();
});
