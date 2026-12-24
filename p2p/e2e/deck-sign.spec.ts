import { expect, test, type Page } from "playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import { type Hex } from "viem";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;

async function openDeck(page: Page): Promise<void> {
  await page.goto("/provendeck/");
  await page.evaluate(() => indexedDB.deleteDatabase("felarumi-p2p"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

async function installWallet(page: Page): Promise<void> {
  const address = privateKeyToAccount(KEY).address;
  await page.exposeFunction("__personalSign", async (hex: string) => {
    const raw = hex.startsWith("0x") ? hex.slice(2) : hex;
    const message = Buffer.from(raw, "hex").toString("utf8");
    return privateKeyToAccount(KEY).signMessage({ message });
  });
  await page.addInitScript((addr: string) => {
    (window as unknown as { ethereum: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum = {
      request: async (req) => {
        if (req.method === "eth_requestAccounts" || req.method === "eth_accounts") return [addr];
        if (req.method === "personal_sign") {
          const params = req.params || [];
          return (window as unknown as { __personalSign: (hex: string) => Promise<string> }).__personalSign(String(params[0]));
        }
        throw new Error(req.method);
      },
    };
  }, address);
}

test("sign with a wallet after the plain-language prompt, then detect edits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await installWallet(page);
  await openDeck(page);

  const title = page.locator('[data-placeholder="title"]');
  await title.click();
  await page.keyboard.type("Signed deck");

  await page.locator("#sign-btn").click();
  await expect(page.locator("#sign-dialog")).toBeVisible();
  await expect(page.locator("#sign-purpose")).toHaveText("Sign this deck snapshot to prove authorship and integrity");
  await expect(page.locator("#sign-cost")).toHaveText("Free — off-chain signature, no gas or transaction");
  await expect(page.locator("#gold-stamp")).toBeHidden();

  await page.locator("#sign-wallet").click();
  await expect(page.locator("#gold-stamp")).toBeVisible();
  await expect(page.locator("#gold-stamp")).toHaveText("Verified");

  await page.locator("#gold-stamp").click();
  await expect(page.locator("#verify-dialog")).toBeVisible();
  await expect(page.locator("#verify-list")).toContainText("Wallet");
  await expect(page.locator("#verify-list")).toContainText("Valid");
  await page.locator("#verify-close").click();

  await title.click();
  await page.keyboard.type(" changed");
  await expect(page.locator("#gold-stamp")).toHaveText("Modified after signing");
  await page.locator("#gold-stamp").click();
  await expect(page.locator("#verify-list")).toContainText("Modified after signing");
});
