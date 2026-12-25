import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "playwright/test";
import { MemoryRegistry, contentCid, openVolume, type Storage } from "fil-folders";
import { Keysmith, createCredential, createPrivateStorage, defaultGroupKeyId, makeFileShare, encodeShareFragment, openCredential, volumeGroup, volumeKeyFromGroupKey } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { blankBoard, makeSticky, serializeBoard } from "../../apps/provenboard/src/model.ts";

async function waitBoard(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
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

async function privateBoardLink(): Promise<{ fragment: string; pieces: Map<string, Uint8Array> }> {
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
  const board = blankBoard("Private board");
  board.objects = [makeSticky(80, 80, 1, "Secret sticky", "Ada")];
  await volume.put("/Plan.psboard", new TextEncoder().encode(serializeBoard(board)));
  const info = await volume.fileShareInfo("/Plan.psboard");
  const share = await makeFileShare({
    issuer: { kind: "delegate", signer: cred.bearer, chain: cred.chain, parentKey: cred.groupKey },
    ref: cred.ref,
    chainId: 314159,
    network: "calibration",
    providers: ["https://sp.test"],
    piece: info.piece,
    labels: storage.labels.get(info.piece)!,
    file: { cid: info.contentCid, iv: info.iv, key: info.fileKey, name: "Plan.psboard", size: info.size },
  });
  return { fragment: encodeShareFragment(share), pieces };
}

async function assertAxe(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter((item) => item.impact === "critical" || item.impact === "serious");
  expect(blocking.map((item) => item.id + ": " + item.help)).toEqual([]);
}

test("a private #fp= board opens at 390×844 and keeps fragments out of storage", async ({ browser }) => {
  const { fragment, pieces } = await privateBoardLink();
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
  await page.goto("/provenboard/?wire=test&name=Plan.psboard#fp=" + encodeURIComponent(fragment));
  await waitBoard(page);
  await expect(page.locator(".obj.sticky")).toContainText("Secret sticky", { timeout: 20_000 });
  await expect(page.locator("#title")).toHaveValue(/Private board|Plan/);
  await expect(page.locator("#phone-bar")).toBeVisible();
  await expect(page.locator('[data-phone-tool="select"]')).toBeVisible();
  await expect(page.locator('[data-phone-tool="sticky"]')).toBeVisible();
  await expect(page.locator('[data-phone-tool="shape"]')).toBeVisible();
  await expect(page.locator('[data-phone-tool="pen"]')).toBeVisible();
  await expect(page.locator('[data-phone-tool="comment"]')).toBeVisible();
  await expect(page.locator("#more-btn")).toBeVisible();
  const bar = await page.locator("#phone-bar").boundingBox();
  expect(bar).toBeTruthy();
  expect(bar!.y).toBeGreaterThan(700);
  await assertNoOverflow(page);

  await page.locator("#more-btn").click();
  await expect(page.locator("#more-sheet")).toBeVisible();
  await expect(page.locator("#more-sheet")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.locator('[data-more="comments"]').click();
  await expect(page.locator("#comments")).toBeVisible();
  await expect(page.locator("#comments")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.locator("#comments-close").click();

  await page.locator("#more-btn").click();
  await page.locator('[data-more="people"]').click();
  await expect(page.locator("#participants")).toBeVisible();
  await expect(page.locator("#participants")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.locator("#participants-close").click();

  await page.locator("#more-btn").click();
  await page.locator('[data-more="vote"]').click();
  await expect(page.locator("#vote-panel")).toBeVisible();
  await expect(page.locator("#vote-panel")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.locator("#vote-close").click();

  await page.locator("#more-btn").click();
  await page.locator('[data-more="timer"]').click();
  await expect(page.locator("#timer-pop")).toBeVisible();
  await expect(page.locator("#timer-pop")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#timer-pop")).toBeHidden();

  await page.locator("#more-btn").click();
  await page.locator('[data-more="frames"]').click();
  await expect(page.locator("#frames-sheet")).toBeVisible();
  await expect(page.locator("#frames-sheet")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.locator("#frames-sheet-close").click();

  await page.locator("#more-btn").click();
  await page.locator('[data-more="freeze-history"]').click();
  await expect(page.locator("#freeze-sheet")).toBeVisible();
  await assertNoOverflow(page);
  await page.keyboard.press("Escape");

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
  await waitBoard(page);
  await assertAxe(page);
  await ctx.close();
});

test("ProvenBoard desktop and phone axe reports no serious violations", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/provenboard/?wire=test");
  await waitBoard(page);
  await assertAxe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await assertAxe(page);
  await assertNoOverflow(page);
});
