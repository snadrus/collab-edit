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

async function copyRole(page: Page, id: string): Promise<string> {
  await page.locator("#share").click();
  await expect(page.locator("#share-dialog")).toBeVisible();
  await page.locator(id).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

const ops = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem("fifolders:ops") || "{}").ops || []) as Record<string, string>[]);

async function assertReadOnly(page: Page): Promise<void> {
  await expect(page.getByTestId("offline-chip")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#p2p-wait")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#p2p-wait")).toContainText("Owner is away — read-only");
  await expect(page.locator("#role-banner")).toContainText("Owner is away — read-only");
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __pdf: { role: () => string } }).__pdf.role())).toBe("view");
  await expect(page.locator('[data-tool="highlight"]')).toBeHidden();
  await expect(page.locator("#comment-form")).toBeHidden();
  await page.evaluate(() => {
    (window as unknown as { __pdf: { send: (msg: unknown) => void } }).__pdf.send({
      t: "annot:add",
      annot: { id: "ann-away01", kind: "highlight", page: 1, rect: { x: 10, y: 10, w: 20, h: 10 } },
    });
  });
}

test("owner offline chip appears while the browser is disconnected", async ({ browser }) => {
  const ctx = await browser.newContext();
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

test("owner-away guest and signer are read-only and can save a /Copies PDF after the timeout", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const signerCtx = await browser.newContext(perms);
  await guestCtx.addInitScript(() => {
    (window as unknown as { __p2pCopyOfferMs: number }).__p2pCopyOfferMs = 1500;
  });
  await signerCtx.addInitScript(() => {
    (window as unknown as { __p2pCopyOfferMs: number }).__p2pCopyOfferMs = 1500;
  });

  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  const guestLink = await copyRole(owner, "#copy-link");
  const signerLink = await copyRole(owner, "#copy-signer-link");

  const guest = await guestCtx.newPage();
  await guest.goto(guestLink);
  await waitPdf(guest);
  await expect(guest.locator(".page[data-page='1'] canvas")).toBeVisible();

  const signer = await signerCtx.newPage();
  await signer.goto(signerLink);
  await waitPdf(signer);
  await expect(signer.locator(".page[data-page='1'] canvas")).toBeVisible();
  await expect.poll(async () => signer.evaluate(() => (window as unknown as { __pdf: { role: () => string } }).__pdf.role())).toBe("signer");

  await owner.close();
  await assertReadOnly(guest);
  await assertReadOnly(signer);
  await signer.locator("#sign-btn").click();
  await expect(signer.locator("#sign-dialog")).toBeHidden();

  await expect(guest.locator("#p2p-copy")).toBeVisible({ timeout: 15_000 });
  await expect(guest.locator("#p2p-copy-save")).toHaveText("Save a copy to My Folders (/Copies)");
  await guest.locator("#p2p-copy-save").click();
  const guestOp = (await ops(guest)).find((item) => item.id?.startsWith("copy:pdf:"));
  expect(guestOp).toBeTruthy();
  expect(guestOp!.path).toMatch(/^\/Copies\/.*\(my copy\)\.pdf$/);
  const guestFile = JSON.parse(guestOp!.content) as { tokens?: unknown; copyOf?: { doc: string }; file?: string };
  expect(guestFile.tokens).toBeUndefined();
  expect(guestFile.copyOf?.doc).toMatch(/^pdf:/);
  expect(guestFile.file).toBeTruthy();

  await expect(signer.locator("#p2p-copy")).toBeVisible({ timeout: 15_000 });
  await signer.locator("#p2p-copy-save").click();
  const signerOp = (await ops(signer)).find((item) => item.id?.startsWith("copy:pdf:"));
  expect(signerOp).toBeTruthy();
  expect(signerOp!.path).toMatch(/^\/Copies\/.*\(my copy\)\.pdf$/);

  await ownerCtx.close();
  await guestCtx.close();
  await signerCtx.close();
});
