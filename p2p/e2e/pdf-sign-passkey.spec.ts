import { expect, test, type Page } from "playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import { type Hex } from "viem";
import { makeSamplePdf } from "../../apps/provensign/src/sample-pdf.ts";

const KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const CID = "bafyMockPasskeyPiece";

async function openSign(page: Page): Promise<void> {
  await page.goto("/provensign/");
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
}

async function openSample(page: Page): Promise<void> {
  const bytes = Buffer.from(await makeSamplePdf());
  await page.locator("#file-pdf").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#page-indicator")).toHaveText(/Page 1 of \d+/);
}

test("passkey bridge signs and verifies to the derived secp256k1 address", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const address = privateKeyToAccount(KEY).address;
  await page.exposeFunction("__passkeySign", async (message: string) => {
    return privateKeyToAccount(KEY).signMessage({ message });
  });
  await page.addInitScript(
    ({ addr, cid }: { addr: string; cid: string }) => {
      const w = window as unknown as {
        __passkeyCalls: number;
        __pdfHost: {
          ensureBasePieceCid: () => Promise<string>;
          passkeyAddress: () => string;
          signPasskeyMessage: (message: string) => Promise<string>;
        };
      };
      w.__passkeyCalls = 0;
      w.__pdfHost = {
        ensureBasePieceCid: async () => cid,
        passkeyAddress: () => addr,
        signPasskeyMessage: async (message: string) => {
          w.__passkeyCalls += 1;
          return (window as unknown as { __passkeySign: (message: string) => Promise<string> }).__passkeySign(message);
        },
      };
    },
    { addr: address, cid: CID },
  );
  await openSign(page);
  await openSample(page);

  await page.locator("#sign-btn").click();
  await expect(page.locator("#sign-dialog")).toBeVisible();
  await expect(page.locator("#sign-purpose")).toHaveText("Approve & sign");
  await expect(page.locator("#sign-cost")).toHaveText("Free — off-chain signature, no gas or transaction");
  expect(await page.evaluate(() => (window as unknown as { __passkeyCalls: number }).__passkeyCalls)).toBe(0);

  await page.locator("#sign-passkey").click();
  await expect(page.locator(".gold-stamp-mark")).toHaveCount(1);
  await expect(page.locator("#status")).toHaveText("Signed");

  await page.locator("#verify-btn").click();
  await expect(page.locator("#verify-overall")).toHaveText("Valid");
  await expect(page.locator("#verify-list")).toContainText("Passkey");
  await expect(page.locator("#verify-list")).toContainText(address);
  await expect(page.locator("#verify-cid")).toHaveText(CID);

  const recovered = await page.evaluate(async () => {
    const api = (window as unknown as { __pdf: { verify: () => Promise<{ signers: { record: { signer: string; method: string } }[] }> } }).__pdf;
    const result = await api.verify();
    return result.signers[0]?.record;
  });
  expect(recovered?.method).toBe("passkey");
  expect(recovered?.signer.toLowerCase()).toBe(address.toLowerCase());
});
