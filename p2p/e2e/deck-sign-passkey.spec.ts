import { expect, test, type Page } from "playwright/test";
import { type Hex } from "viem";

const KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;

async function openDeck(page: Page): Promise<void> {
  await page.goto("/provendeck/");
  await page.evaluate(() => indexedDB.deleteDatabase("felarumi-p2p"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

test("passkey signer stamps Passkey, verifies, and survives a .psdeck round trip", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((key: string) => {
    (window as unknown as { __deckPasskeyKey: string }).__deckPasskeyKey = key;
  }, KEY);
  await openDeck(page);

  await page.locator('[data-placeholder="title"]').click();
  await page.keyboard.type("Passkey deck");

  await page.locator("#sign-btn").click();
  await expect(page.locator("#sign-purpose")).toHaveText("Sign this deck snapshot to prove authorship and integrity");
  await expect(page.locator("#sign-cost")).toContainText("Free");
  await page.locator("#sign-passkey").click();

  await expect(page.locator("#gold-stamp")).toHaveText("Verified");
  await page.locator("#gold-stamp").click();
  await expect(page.locator("#verify-list")).toContainText("Passkey");
  await expect(page.locator("#verify-list")).toContainText("Valid");
  await page.locator("#verify-close").click();

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#file-btn").click();
  await page.locator('[data-file="download-psdeck"]').click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).toBeTruthy();

  await page.evaluate(() => indexedDB.deleteDatabase("felarumi-p2p"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
  await page.locator("#file-btn").click();
  await page.locator('[data-file="import-psdeck"]').click();
  await page.locator("#file-deck").setInputFiles(path!);
  await expect(page.locator('[data-placeholder="title"]')).toContainText("Passkey deck");
  await expect(page.locator("#gold-stamp")).toHaveText("Verified");
  await page.locator("#gold-stamp").click();
  await expect(page.locator("#verify-list")).toContainText("Passkey");
  await expect(page.locator("#verify-list")).toContainText("Valid");
});
