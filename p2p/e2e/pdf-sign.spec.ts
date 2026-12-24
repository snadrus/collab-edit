import { expect, test, type Page } from "playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import { type Hex } from "viem";
import { makeSamplePdf } from "../../apps/provensign/src/sample-pdf.ts";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const CID = "bafyMockPdfPieceCid";

async function openSign(page: Page): Promise<void> {
  await page.goto("/provensign/");
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
}

async function openSample(page: Page): Promise<void> {
  const bytes = Buffer.from(await makeSamplePdf());
  await page.locator("#file-pdf").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#page-indicator")).toHaveText(/Page 1 of \d+/);
  await expect(page.locator(".page[data-page='1'] canvas")).toBeVisible();
}

async function installHostAndWallet(page: Page): Promise<void> {
  const address = privateKeyToAccount(KEY).address;
  await page.exposeFunction("__personalSign", async (hex: string) => {
    const raw = hex.startsWith("0x") ? hex.slice(2) : hex;
    const message = Buffer.from(raw, "hex").toString("utf8");
    return privateKeyToAccount(KEY).signMessage({ message });
  });
  await page.addInitScript(
    ({ addr, cid }: { addr: string; cid: string }) => {
      const w = window as unknown as {
        __pdfHost: { ensureBasePieceCid: (bytes: Uint8Array) => Promise<string> };
        __walletCalls: number;
        ethereum: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
      };
      w.__walletCalls = 0;
      w.__pdfHost = {
        ensureBasePieceCid: async () => cid,
      };
      w.ethereum = {
        request: async (req) => {
          w.__walletCalls += 1;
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

test("wallet sign shows the plain-language prompt first, then locks the PDF", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await installHostAndWallet(page);
  await openSign(page);
  await openSample(page);

  await page.locator("#sign-btn").click();
  await expect(page.locator("#sign-dialog")).toBeVisible();
  await expect(page.locator("#sign-purpose")).toHaveText("Approve & sign");
  await expect(page.locator("#sign-upload")).toBeVisible();
  await expect(page.locator("#sign-upload")).toContainText("Filecoin");
  await expect(page.locator("#sign-cost")).toHaveText("Free — off-chain signature, no gas or transaction");
  expect(await page.evaluate(() => (window as unknown as { __walletCalls: number }).__walletCalls)).toBe(0);
  await expect(page.locator(".gold-stamp-mark")).toHaveCount(0);

  await page.locator("#sign-wallet").click();
  await expect(page.locator(".gold-stamp-mark")).toHaveCount(1);
  await expect(page.locator("#status")).toHaveText("Signed");
  await expect(page.locator("#role-banner")).toHaveText("Locked after signing");

  await page.locator("#verify-btn").click();
  await expect(page.locator("#signatures")).toBeVisible();
  await expect(page.locator("#verify-overall")).toHaveText("Valid");
  await expect(page.locator("#verify-sha")).not.toHaveText("");
  await expect(page.locator("#verify-cid")).toHaveText(CID);
  await expect(page.locator("#verify-list")).toContainText("Wallet");
  await expect(page.locator("#verify-list")).toContainText("Valid");

  await expect(page.locator('[data-tool="highlight"]')).toBeHidden();
  await expect(page.locator('[data-tool="redact-mark"]')).toBeHidden();
  await expect(page.locator("#comment-form")).toBeHidden();
  await page.locator("#comments-btn").click();
  await expect(page.locator("#comment-form")).toBeHidden();

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#verify-btn").click();
  await expect(page.locator("#sign-sheet")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
