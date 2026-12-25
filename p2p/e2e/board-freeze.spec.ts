import { expect, test, type Page } from "playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import { type Hex } from "viem";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const CID = "bafyMockBoardPieceCid";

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

async function installHostAndWallet(page: Page): Promise<string> {
  const address = privateKeyToAccount(KEY).address;
  await page.exposeFunction("__personalSign", async (hex: string) => {
    const raw = hex.startsWith("0x") ? hex.slice(2) : hex;
    const message = Buffer.from(raw, "hex").toString("utf8");
    return privateKeyToAccount(KEY).signMessage({ message });
  });
  await page.addInitScript(
    ({ addr, cid }: { addr: string; cid: string }) => {
      const w = window as unknown as {
        __boardHost: { ensureBoardPieceCid: (bytes: Uint8Array) => Promise<string> };
        __walletCalls: number;
        ethereum: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
      };
      w.__walletCalls = 0;
      w.__boardHost = {
        ensureBoardPieceCid: async () => cid,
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
  return address;
}

async function copyEditLink(page: Page): Promise<string> {
  await page.locator("#share").click();
  await expect(page.locator("#share-dialog")).toBeVisible();
  await page.locator("#copy-edit-link").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

test("BOARD-07: wallet freeze uploads first, restores, and owner lock blocks guest edits", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const ownerCtx = await browser.newContext(perms);
  const editorCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  const address = await installHostAndWallet(owner);
  await openOwner(owner, "Ada Lovelace");

  await owner.locator('[data-tool="sticky"]').click();
  const box = await owner.locator("#viewport").boundingBox();
  await owner.mouse.click(box!.x + 240, box!.y + 180);
  await owner.keyboard.type("Ship it");
  await owner.locator("#title").click();
  await expect(owner.locator(".obj.sticky")).toContainText("Ship it");

  await owner.locator("#freeze-btn").click();
  await expect(owner.locator("#freeze-dialog")).toBeVisible();
  await expect(owner.locator("#freeze-purpose-input")).toBeVisible();
  await expect(owner.locator("#freeze-upload")).toContainText("ProvenStorage");
  await expect(owner.locator("#freeze-upload")).toContainText("PieceCID");
  await expect(owner.locator("#freeze-cost")).toHaveText("Free — off-chain signature, no gas or transaction");
  expect(await owner.evaluate(() => (window as unknown as { __walletCalls: number }).__walletCalls)).toBe(0);

  await owner.locator("#freeze-purpose-input").fill("Design freeze");
  await owner.locator("#freeze-wallet").click();
  await expect(owner.locator("#freeze-badge")).toHaveText("Valid");
  await owner.locator("#freeze-badge").click();
  await expect(owner.locator("#freeze-panel")).toBeVisible();
  await expect(owner.locator("#freeze-list")).toContainText(address);
  await expect(owner.locator("#freeze-list")).toContainText(CID);
  await expect(owner.locator("#freeze-list")).toContainText("Wallet");
  await expect(owner.locator("#freeze-list")).toContainText("Design freeze");
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);

  await owner.locator(".obj.sticky").dblclick();
  await expect(owner.locator('.obj.sticky .obj-text[contenteditable="true"]')).toBeVisible();
  await owner.keyboard.press("End");
  await owner.keyboard.type(" plus");
  await owner.locator("#title").click();
  await expect(owner.locator(".obj.sticky")).toHaveCount(1);
  await expect(owner.locator(".obj.sticky")).toContainText("Ship it plus");
  await expect(owner.locator("#freeze-badge")).toHaveText("Modified after signing");

  await owner.locator(".freeze-restore").click();
  await expect(owner.locator(".obj.sticky")).toContainText("Ship it");
  await expect(owner.locator(".obj.sticky")).not.toContainText("plus");
  await expect(owner.locator("#freeze-badge")).toHaveText("Valid");

  const editLink = await copyEditLink(owner);
  const editor = await editorCtx.newPage();
  await editor.addInitScript(() => localStorage.setItem("fifolders:display-name", "Bea Editor"));
  await editor.goto(editLink);
  await waitBoard(editor);
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __board: { role: () => string } }).__board.role())).toBe("edit");

  await owner.locator("#freeze-lock-btn").click();
  await expect(owner.locator("#freeze-lock-btn")).toHaveText("Unlock board");
  await expect(editor.locator("#role-banner")).toHaveText("Board locked");

  const stickyId = await editor.locator(".obj.sticky").getAttribute("data-obj-id");
  await editor.evaluate((id) => {
    (window as unknown as { __board: { forceOp: (msg: unknown) => void } }).__board.forceOp({ t: "obj:update", id, patch: { text: "Hacked" } });
  }, stickyId);
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __board: { lastReject: () => string } }).__board.lastReject())).toBe("board locked");
  await expect(owner.locator(".obj.sticky")).toContainText("Ship it");
  await expect(owner.locator(".obj.sticky")).not.toContainText("Hacked");

  await owner.locator("#freeze-lock-btn").click();
  await expect(owner.locator("#freeze-lock-btn")).toHaveText("Lock board");
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __board: { locked: () => boolean } }).__board.locked())).toBe(false);
  await expect(editor.locator("#role-banner")).toBeHidden();
  await editor.locator(".obj.sticky").dblclick();
  await expect(editor.locator('.obj.sticky .obj-text[contenteditable="true"]')).toBeVisible();
  await editor.keyboard.press("End");
  await editor.keyboard.type(" unlocked");
  await editor.locator("#title").click();
  await expect(editor.locator(".obj.sticky")).toContainText("unlocked");
  await expect(owner.locator(".obj.sticky")).toContainText("unlocked");

  await ownerCtx.close();
  await editorCtx.close();
});
