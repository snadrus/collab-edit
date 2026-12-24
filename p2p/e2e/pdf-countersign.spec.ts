import { expect, test, type Browser, type Page } from "playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import { type Hex } from "viem";
import { makeSamplePdf } from "../../apps/provensign/src/sample-pdf.ts";

const KEY_A = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const KEY_B = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const CID = "bafyMockPdfPieceCid";

async function waitPdf(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
}

async function openSample(page: Page): Promise<void> {
  const bytes = Buffer.from(await makeSamplePdf());
  await page.locator("#file-pdf").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#page-indicator")).toHaveText(/Page 1 of \d+/);
  await expect(page.locator(".page[data-page='1'] canvas")).toBeVisible();
}

async function installHostAndWallet(page: Page, key: Hex): Promise<void> {
  const address = privateKeyToAccount(key).address;
  await page.exposeFunction("__personalSign", async (hex: string) => {
    const raw = hex.startsWith("0x") ? hex.slice(2) : hex;
    const message = Buffer.from(raw, "hex").toString("utf8");
    return privateKeyToAccount(key).signMessage({ message });
  });
  await page.addInitScript(
    ({ addr, cid }: { addr: string; cid: string }) => {
      const w = window as unknown as {
        __pdfHost: { ensureBasePieceCid: (bytes: Uint8Array) => Promise<string> };
        ethereum: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
      };
      w.__pdfHost = { ensureBasePieceCid: async () => cid };
      w.ethereum = {
        request: async (req) => {
          if (req.method === "eth_requestAccounts" || req.method === "eth_accounts") return [addr];
          if (req.method === "personal_sign") {
            const params = req.params || [];
            return (window as unknown as { __personalSign: (hex: string) => Promise<string> }).__personalSign(String(params[0]));
          }
          throw new Error(req.method);
        },
      };
    },
    { addr: address, cid: CID },
  );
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

async function placeAssignedField(page: Page, kind: string, assignee: string, dx: number, dy: number): Promise<void> {
  await page.locator("#place-fields").click();
  await page.locator("#field-kind").selectOption(kind);
  const box = await page.locator(".page[data-page='1']").boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + dx, box!.y + dy);
  await page.mouse.down();
  await page.mouse.move(box!.x + dx + 120, box!.y + dy + 36, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("#place-dialog")).toBeVisible();
  await page.locator("#place-assignee").fill(assignee);
  await page.locator("#place-required").check();
  await page.locator("#place-save").click();
  await expect(page.locator("#place-dialog")).toBeHidden();
}

async function signWithWallet(page: Page): Promise<void> {
  await page.locator("#sign-btn").click();
  await expect(page.locator("#sign-dialog")).toBeVisible();
  await expect(page.locator("#sign-cost")).toHaveText("Free — off-chain signature, no gas or transaction");
  await page.locator("#sign-wallet").click();
  await expect(page.locator("#status")).toHaveText("Signed");
}

async function verifyValid(page: Page, count: number): Promise<void> {
  await page.locator("#verify-btn").click();
  await expect(page.locator("#verify-overall")).toHaveText("Valid");
  await expect(page.locator("#verify-list .signer-row")).toHaveCount(count);
  await expect(page.locator("#verify-list")).toContainText("Valid");
  if (await page.locator("#verify-close").isVisible()) await page.locator("#verify-close").click();
}

async function pair(browser: Browser) {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext({ ...perms, viewport: { width: 1280, height: 800 } });
  const signerCtx = await browser.newContext({ ...perms, viewport: { width: 1280, height: 800 } });
  const owner = await ownerCtx.newPage();
  const signer = await signerCtx.newPage();
  await owner.addInitScript(() => localStorage.setItem("fifolders:display-name", "Owner"));
  await signer.addInitScript(() => localStorage.setItem("fifolders:display-name", "Signer B"));
  await installHostAndWallet(owner, KEY_A);
  await installHostAndWallet(signer, KEY_B);
  await openOwner(owner);
  return { ownerCtx, signerCtx, owner, signer };
}

test("owner places fields, signs, and Signer B counter-signs with Next field", async ({ browser }) => {
  const { ownerCtx, signerCtx, owner, signer } = await pair(browser);
  await placeAssignedField(owner, "signature", "Signer B", 80, 420);
  await placeAssignedField(owner, "initials", "Signer B", 80, 470);
  await placeAssignedField(owner, "date", "Signer B", 220, 470);
  await placeAssignedField(owner, "text", "Signer B", 80, 520);
  await owner.locator("#fields-btn").click();
  await expect(owner.locator("#field-list")).toContainText("Signer B");
  await expect(owner.locator("#request-list")).toContainText("Pending");

  await signWithWallet(owner);
  await expect(owner.locator(".gold-stamp-mark")).toHaveCount(1);
  await verifyValid(owner, 1);

  await owner.locator("#fields-btn").click();
  await owner.locator("#copy-signer-fields").click();
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain("r=");

  await signer.goto(link);
  await waitPdf(signer);
  await expect(signer.locator(".page[data-page='1'] canvas")).toBeVisible();
  await expect.poll(async () => signer.evaluate(() => (window as unknown as { __pdf: { role: () => string } }).__pdf.role())).toBe("signer");
  await verifyValid(signer, 1);
  await expect(signer.locator("#next-field")).toBeVisible();

  signer.on("dialog", (dialog) => dialog.accept(dialog.type() === "prompt" ? "SB" : undefined));
  for (let i = 0; i < 6; i++) {
    const pending = await signer.evaluate(() => {
      const api = (window as unknown as { __pdf: { fields: () => { assignee?: string; completed?: boolean; kind: string }[] } }).__pdf;
      return api.fields().filter((field) => field.assignee === "Signer B" && field.kind !== "signature" && !field.completed).length;
    });
    if (!pending) break;
    await expect(signer.locator("#next-field")).toBeVisible();
    await signer.locator("#next-field").click();
  }
  await expect(signer.locator("#next-field")).toBeVisible();
  await signer.locator("#next-field").click();
  if (!(await signer.locator("#sign-dialog").isVisible())) {
    await signer.locator("#sign-btn").click();
  }
  await expect(signer.locator("#sign-dialog")).toBeVisible();
  await signer.locator("#sign-wallet").click();
  await expect(signer.locator("#status")).toHaveText("Signed");
  await expect(signer.locator(".gold-stamp-mark")).toHaveCount(2);
  await expect(owner.locator(".gold-stamp-mark")).toHaveCount(2);
  await expect(owner.locator("#complete-banner")).toHaveText("All requested signers signed");
  await expect(signer.locator("#complete-banner")).toHaveText("All requested signers signed");
  await verifyValid(owner, 2);
  await verifyValid(signer, 2);

  await owner.reload();
  await waitPdf(owner);
  await expect(owner.locator(".page[data-page='1'] canvas")).toBeVisible();
  await verifyValid(owner, 2);
  await signer.reload();
  await waitPdf(signer);
  await expect(signer.locator(".page[data-page='1'] canvas")).toBeVisible();
  await verifyValid(signer, 2);
  await expect(owner.locator("#complete-banner")).toHaveText("All requested signers signed");

  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
  await owner.setViewportSize({ width: 390, height: 844 });
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await owner.locator("#fields-btn").click();
  await expect(owner.locator("#fields-sheet")).toBeVisible();
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await ownerCtx.close();
  await signerCtx.close();
});

test("decline flow records the reason and updates status to declined", async ({ browser }) => {
  const { ownerCtx, signerCtx, owner, signer } = await pair(browser);
  await placeAssignedField(owner, "signature", "Signer B", 90, 430);
  await owner.locator("#share").click();
  await owner.locator("#copy-signer-link").click();
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.locator("#share-close").click();

  await signer.goto(link);
  await waitPdf(signer);
  await expect.poll(async () => signer.evaluate(() => (window as unknown as { __pdf: { role: () => string } }).__pdf.role())).toBe("signer");
  await signer.locator("#fields-btn").click();
  await signer.locator("#decline-btn").click();
  await expect(signer.locator("#decline-dialog")).toBeVisible();
  await signer.locator("#decline-reason").fill("Need a revised draft");
  await signer.locator("#decline-confirm").click();
  await expect(signer.locator("#request-list")).toContainText("Declined: Need a revised draft");
  await owner.locator("#fields-btn").click();
  await expect(owner.locator("#request-list")).toContainText("Declined: Need a revised draft");
  await expect(owner.locator("#request-list .request-row")).toHaveAttribute("data-status", "declined");

  await ownerCtx.close();
  await signerCtx.close();
});

test("flipping one base byte marks both signatures as changed after signing", async ({ browser }) => {
  const { ownerCtx, signerCtx, owner, signer } = await pair(browser);
  await placeAssignedField(owner, "signature", "Signer B", 80, 420);
  await signWithWallet(owner);
  await owner.locator("#fields-btn").click();
  await owner.locator("#copy-signer-fields").click();
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await signer.goto(link);
  await waitPdf(signer);
  await expect(signer.locator("#next-field")).toBeVisible();
  await signer.locator("#next-field").click();
  await expect(signer.locator("#sign-dialog")).toBeVisible();
  await signer.locator("#sign-wallet").click();
  await expect(signer.locator(".gold-stamp-mark")).toHaveCount(2);
  await verifyValid(owner, 2);

  await owner.evaluate(() => (window as unknown as { __pdf: { flipBaseByte: () => void } }).__pdf.flipBaseByte());
  await owner.locator("#verify-btn").click();
  await expect(owner.locator("#verify-overall")).toHaveText("This PDF changed after it was signed");
  await expect(owner.locator("#verify-list .signer-row")).toHaveCount(2);
  await expect(owner.locator("#verify-list .signer-row").nth(0)).toContainText("This PDF changed after it was signed");
  await expect(owner.locator("#verify-list .signer-row").nth(1)).toContainText("This PDF changed after it was signed");

  await ownerCtx.close();
  await signerCtx.close();
});
