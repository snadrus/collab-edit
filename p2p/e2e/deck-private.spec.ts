import { expect, test, type Page } from "playwright/test";
import { MemoryRegistry, contentCid, openVolume, type Storage } from "fil-folders";
import { Keysmith, createCredential, createPrivateStorage, defaultGroupKeyId, makeFileShare, encodeShareFragment, openCredential, volumeGroup, volumeKeyFromGroupKey } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { blankDeck, emptyText, serializeDeck } from "../../apps/provendeck/src/model.ts";

async function waitDeck(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

function storageDump(page: Page): Promise<string> {
  return page.evaluate(() => {
    const rows: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) || "";
      rows.push(key + "=" + (localStorage.getItem(key) || ""));
    }
    return rows.join("\n");
  });
}

async function assertNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390);
}

async function privateDeckLink(): Promise<{ fragment: string; pieces: Map<string, Uint8Array> }> {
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
  const deck = blankDeck("Private pitch");
  const title = deck.slides[0].objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
  if (title && title.type === "text") title.text = emptyText("Secret slides");
  await volume.put("/Plan.psdeck", new TextEncoder().encode(serializeDeck(deck)));
  const info = await volume.fileShareInfo("/Plan.psdeck");
  const share = await makeFileShare({
    issuer: { kind: "delegate", signer: cred.bearer, chain: cred.chain, parentKey: cred.groupKey },
    ref: cred.ref,
    chainId: 314159,
    network: "calibration",
    providers: ["https://sp.test"],
    piece: info.piece,
    labels: storage.labels.get(info.piece)!,
    file: { cid: info.contentCid, iv: info.iv, key: info.fileKey, name: "Plan.psdeck", size: info.size },
  });
  return { fragment: encodeShareFragment(share), pieces };
}

test("a private #fp= .psdeck link opens and shares without leaking keys into localStorage", async ({ browser }) => {
  const { fragment, pieces } = await privateDeckLink();
  const ctx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.route("https://sp.test/**", async (route) => {
    const req = route.request();
    const cid = req.url().split("/download/")[1] || "";
    if (!(req.headers()["authorization"] || "").startsWith("FOC-Grant ")) return route.fulfill({ status: 401 });
    const body = pieces.get(cid);
    return body ? route.fulfill({ status: 200, body: Buffer.from(body), headers: { "access-control-allow-origin": "*" } }) : route.fulfill({ status: 404 });
  });
  const page = await ctx.newPage();
  await page.goto("/provendeck/?wire=test&name=Plan.psdeck#fp=" + encodeURIComponent(fragment));
  await waitDeck(page);
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __deck: { text: (p: string) => string } }).__deck.text("title"))).toContain("Secret slides");
  expect(new URL(page.url()).hash).toContain("fp=");
  const stored = await storageDump(page);
  expect(stored).not.toContain("fp=");
  expect(stored).not.toContain(fragment.slice(0, 24));
  expect(stored).not.toMatch(/(?:^|[&\n])r=/);

  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitDeck(page);
  await page.locator("#share").click();
  await expect(page.locator("#share-dialog")).toBeVisible();
  await expect(page.locator("#copy-private-link")).toBeVisible();
  await page.locator("#copy-private-link").click();
  const shared = await page.evaluate(() => navigator.clipboard.readText());
  expect(shared).toContain("fp=");
  const afterShare = await storageDump(page);
  expect(afterShare).not.toContain("fp=");
  expect(afterShare).not.toContain(fragment.slice(0, 24));
  expect(afterShare).not.toMatch(/felarumi-secret:[^\n]*fp=/);
  await ctx.close();
});

test("ProvenDeck phone views stay within 390×844 and keep keyboard/ARIA affordances", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/provendeck/?wire=test");
  await waitDeck(page);
  await assertNoOverflow(page);
  const canvasBox = await page.locator("#canvas").boundingBox();
  expect(canvasBox).toBeTruthy();
  expect(canvasBox!.x).toBeGreaterThanOrEqual(0);
  expect(canvasBox!.x + canvasBox!.width).toBeLessThanOrEqual(390);
  expect(canvasBox!.y).toBeGreaterThanOrEqual(0);
  expect(canvasBox!.y).toBeLessThan(844);
  await expect(page.locator('[data-placeholder="title"]')).toBeVisible();
  await expect(page.locator("#filmstrip")).toHaveAttribute("role", "listbox");
  await expect(page.locator("#filmstrip .thumb").first()).toHaveAttribute("aria-label", "Slide 1");
  await expect(page.locator("#canvas")).toHaveAttribute("aria-label", "Slide canvas");

  await page.locator("#filmstrip").focus();
  await page.keyboard.press("ArrowDown");
  await page.locator('[data-placeholder="title"]').focus();
  await page.keyboard.press("Tab");
  await expect(page.locator('[data-placeholder="body"]')).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#notes")).toBeFocused();
  await expect(page.locator("body")).not.toContainText("drive");
  await expect(page.locator("body")).not.toContainText("Drive");

  await page.locator("#comments-btn").click();
  await expect(page.locator("#comment-sheet")).toBeVisible();
  await expect(page.locator("#comment-sheet")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#comment-sheet")).toBeHidden();

  await page.locator("#overflow-btn").click();
  await page.locator('[data-overflow="history"]').click();
  await expect(page.locator("#history-sheet")).toBeVisible();
  await expect(page.locator("#history-sheet")).toHaveAttribute("aria-label", "Version History");
  await assertNoOverflow(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#history-sheet")).toBeHidden();

  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitDeck(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#share").click();
  await expect(page.locator("#share-dialog")).toBeVisible();
  await expect(page.locator("#share-dialog")).toHaveAttribute("role", "dialog");
  await assertNoOverflow(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#share-dialog")).toBeHidden();

  await page.locator("#overflow-btn").click();
  await page.locator('[data-overflow="sign"]').click();
  await expect(page.locator("#sign-dialog")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Sign this deck" })).toBeVisible();
  await assertNoOverflow(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#sign-dialog")).toBeHidden();

  await page.locator("#present").click();
  await expect(page.locator("#phone-remote")).toBeVisible();
  await expect(page.locator("#phone-remote")).toHaveAttribute("aria-label", "Presenter Phone Remote");
  await expect(page.locator("#remote-next")).toHaveAttribute("aria-label", "Next slide");
  await assertNoOverflow(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(page.locator("#present-root")).toBeHidden();

  const copy = await page.locator("body").innerText();
  expect(copy.toLowerCase()).not.toContain("drive");
});
