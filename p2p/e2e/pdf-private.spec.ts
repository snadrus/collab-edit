import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "playwright/test";
import { MemoryRegistry, contentCid, openVolume, type Storage } from "fil-folders";
import { Keysmith, createCredential, createPrivateStorage, defaultGroupKeyId, makeFileShare, encodeShareFragment, openCredential, volumeGroup, volumeKeyFromGroupKey } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { type Hex } from "viem";
import { makeSamplePdf } from "../../apps/provensign/src/sample-pdf.ts";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const CID = "bafyMockPdfPieceCid";

async function waitPdf(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
}

function storageDump(page: Page): Promise<string> {
  return page.evaluate(() => {
    const rows: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) || "";
      rows.push("local:" + key + "=" + (localStorage.getItem(key) || ""));
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i) || "";
      rows.push("session:" + key + "=" + (sessionStorage.getItem(key) || ""));
    }
    return rows.join("\n");
  });
}

async function assertNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390);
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

async function privatePdfLink(): Promise<{ fragment: string; pieces: Map<string, Uint8Array> }> {
  const owner = privateKeyToAccount(generatePrivateKey());
  const pieces = new Map<string, Uint8Array>();
  const inner: Storage = {
    async put(data) {
      const bytes = data as Uint8Array;
      const pieceCid = await contentCid(bytes);
      pieces.set(pieceCid, bytes);
      return { pieceCid, size: bytes.byteLength };
    },
    async get(cid) {
      return pieces.get(cid)!;
    },
  };
  const sessionKey = generatePrivateKey();
  const { credential } = await createCredential({
    wallet: owner,
    sessionPrivateKey: sessionKey,
    chainId: 314159,
    groupKeyId: defaultGroupKeyId(owner.address),
    expires: Math.floor(Date.now() / 1000) + 3600,
  });
  const cred = await openCredential(sessionKey, credential);
  const storage = createPrivateStorage(inner, {
    target: Keysmith.writeTarget(Keysmith.grantDescriptor(cred.ref, "groupKey"), cred.groupKey, volumeGroup("v")),
    readKey: cred.groupKey,
  });
  const volume = await openVolume({
    storage,
    registry: new MemoryRegistry(owner.address),
    owner: owner.address,
    name: "v",
    encryption: { key: await volumeKeyFromGroupKey(cred.groupKey), perFileKeys: true },
  });
  await volume.put("/Lease.pdf", await makeSamplePdf());
  const info = await volume.fileShareInfo("/Lease.pdf");
  const share = await makeFileShare({
    issuer: { kind: "delegate", signer: cred.bearer, chain: cred.chain, parentKey: cred.groupKey },
    ref: cred.ref,
    chainId: 314159,
    network: "calibration",
    providers: ["https://sp.test"],
    piece: info.piece,
    labels: storage.labels.get(info.piece)!,
    file: { cid: info.contentCid, iv: info.iv, key: info.fileKey, name: "Lease.pdf", size: info.size },
  });
  return { fragment: encodeShareFragment(share), pieces };
}

async function assertAxe(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const critical = results.violations.filter((item) => item.impact === "critical");
  expect(critical.map((item) => item.id)).toEqual([]);
}

test("a private #fp= PDF opens at 390×844, signs, and keeps fragments out of storage", async ({ browser }) => {
  const { fragment, pieces } = await privatePdfLink();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await ctx.route("https://sp.test/**", async (route) => {
    const req = route.request();
    const cid = req.url().split("/download/")[1] || "";
    if (!(req.headers()["authorization"] || "").startsWith("FOC-Grant ")) return route.fulfill({ status: 401 });
    const body = pieces.get(cid);
    return body ? route.fulfill({ status: 200, body: Buffer.from(body), headers: { "access-control-allow-origin": "*" } }) : route.fulfill({ status: 404 });
  });
  const page = await ctx.newPage();
  await installHostAndWallet(page);
  await page.goto("/provensign/?wire=test&name=Lease.pdf#fp=" + encodeURIComponent(fragment));
  await waitPdf(page);
  await expect(page.locator(".page[data-page='1'] canvas")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#page-indicator-phone")).toBeVisible();
  await expect(page.locator("#page-indicator-phone")).toHaveText(/Page 1 of \d+/);
  await expect(page.locator("#toolbar")).toBeVisible();
  const toolbar = await page.locator("#toolbar").boundingBox();
  expect(toolbar).toBeTruthy();
  expect(toolbar!.y).toBeGreaterThan(700);
  await assertNoOverflow(page);

  const text = page.locator(".page[data-page='1'] .textLayer span").filter({ hasText: "Hello ProvenSign" }).first();
  await expect(text).toBeVisible();
  await text.selectText();
  await page.locator('[data-tool="highlight"]').click();
  await expect(page.locator(".annot-highlight")).toHaveCount(1);

  await page.locator("#comments-btn").click();
  await expect(page.locator("#comment-sheet")).toBeVisible();
  await expect(page.locator("#comment-sheet")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.locator("#comment-sheet-close").click();
  await expect(page.locator("#comment-sheet")).toBeHidden();

  await page.locator("#sign-btn").click();
  await expect(page.locator("#sign-dialog")).toBeVisible();
  await page.locator("#sign-wallet").click();
  await expect(page.locator(".gold-stamp-mark")).toHaveCount(1);
  await page.locator("#verify-btn").click();
  await expect(page.locator("#sign-sheet")).toBeVisible();
  await expect(page.locator("#verify-overall")).toHaveText("Valid");
  await assertNoOverflow(page);

  expect(new URL(page.url()).hash).toContain("fp=");
  const stored = await storageDump(page);
  expect(stored).not.toContain("#fp=");
  expect(stored).not.toContain("fp=");
  expect(stored).not.toContain(fragment.slice(0, 24));
  expect(stored).not.toMatch(/(?:^|[&\n])r=/);

  const copy = await page.locator("body").innerText();
  expect(copy.toLowerCase()).not.toContain("drive");

  await assertAxe(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await assertAxe(page);
  await ctx.close();
});

test("ProvenSign desktop axe reports no critical violations", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/provensign/?wire=test");
  await waitPdf(page);
  const bytes = Buffer.from(await makeSamplePdf());
  await page.locator("#file-pdf").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator(".page[data-page='1'] canvas")).toBeVisible();
  await assertAxe(page);
});
