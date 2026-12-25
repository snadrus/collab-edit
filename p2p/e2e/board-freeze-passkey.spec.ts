import { expect, test, type Page } from "playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import { type Hex } from "viem";

const KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const CID = "bafyMockPasskeyBoardCid";

async function waitBoard(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
}

async function openOwner(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("fifolders:display-name", "Passkey Owner"));
  await page.goto("/provenboard/?wire=test");
  await waitBoard(page);
  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitBoard(page);
}

test("passkey freeze via bridge uploads first, records pieceCid, and verifies Valid", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const address = privateKeyToAccount(KEY).address;
  await page.exposeFunction("__passkeySign", async (message: string) => {
    return privateKeyToAccount(KEY).signMessage({ message });
  });
  await page.addInitScript(
    ({ addr, cid }: { addr: string; cid: string }) => {
      const w = window as unknown as { __passkeyCalls: number; __boardHostChannel?: BroadcastChannel };
      w.__passkeyCalls = 0;
      const channel = new BroadcastChannel("fifolders-ops");
      w.__boardHostChannel = channel;
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { boardHost?: string; nonce?: string; message?: string } | null;
        if (!data || typeof data.boardHost !== "string" || typeof data.nonce !== "string") return;
        if (data.boardHost === "ensure-board") {
          channel.postMessage({ boardHost: "ensure-board", nonce: data.nonce, pieceCid: cid });
          return;
        }
        if (data.boardHost === "passkey-address") {
          channel.postMessage({ boardHost: "passkey-address", nonce: data.nonce, address: addr, name: "Passkey" });
          return;
        }
        if (data.boardHost === "passkey-sign" && data.message) {
          w.__passkeyCalls += 1;
          void (window as unknown as { __passkeySign: (message: string) => Promise<string> }).__passkeySign(data.message).then((signature) => {
            channel.postMessage({ boardHost: "passkey-sign", nonce: data.nonce, address: addr, signature, name: "Passkey" });
          });
        }
      };
    },
    { addr: address, cid: CID },
  );
  await openOwner(page);

  await page.locator('[data-tool="sticky"]').click();
  const box = await page.locator("#viewport").boundingBox();
  await page.mouse.click(box!.x + 220, box!.y + 180);
  await page.keyboard.type("Passkey freeze");
  await page.locator("#title").click();

  await page.locator("#freeze-btn").click();
  await expect(page.locator("#freeze-dialog")).toBeVisible();
  await expect(page.locator("#freeze-cost")).toHaveText("Free — off-chain signature, no gas or transaction");
  await expect(page.locator("#freeze-upload")).toContainText("ProvenStorage");
  expect(await page.evaluate(() => (window as unknown as { __passkeyCalls: number }).__passkeyCalls)).toBe(0);

  await page.locator("#freeze-passkey").click();
  await expect(page.locator("#freeze-badge")).toHaveText("Valid");
  await page.locator("#freeze-badge").click();
  await expect(page.locator("#freeze-panel")).toBeVisible();
  await expect(page.locator("#freeze-list")).toContainText("Passkey");
  await expect(page.locator("#freeze-list")).toContainText(address);
  await expect(page.locator("#freeze-list")).toContainText(CID);

  const recovered = await page.evaluate(() => {
    const board = (window as unknown as { __board: { board: () => { freezes?: { signer: string; method: string; pieceCid: string }[] } } }).__board.board();
    return board.freezes?.[0];
  });
  expect(recovered?.method).toBe("passkey");
  expect(recovered?.signer.toLowerCase()).toBe(address.toLowerCase());
  expect(recovered?.pieceCid).toBe(CID);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#more-btn").click();
  await page.locator('[data-more="freeze"]').click();
  await expect(page.locator("#freeze-dialog")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#freeze-close").click();
  await page.locator("#freeze-badge").click();
  await expect(page.locator("#freeze-sheet")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const copy = await page.locator("body").innerText();
  expect(copy.toLowerCase()).not.toContain("drive");
});
