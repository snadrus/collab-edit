import { expect, test } from "playwright/test";
import { MemoryRegistry, contentCid, openVolume, type Storage } from "fil-folders";
import { Keysmith, createCredential, createPrivateStorage, defaultGroupKeyId, makeFileShare, encodeShareFragment, openCredential, volumeGroup, volumeKeyFromGroupKey } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/* User story: Andy saves "Plan.fipen" in a private ProvenStorage folder and sends me its share link. The link carries
   the file key only in the URL fragment. I open it in ProvenPen: the editor fetches the encrypted piece from the storage
   provider's gated /download/ with the link's grant, decrypts it in my browser and shows the document. */

type Api = { ready: boolean; getText: () => string };

test("a private ProvenStorage link opens the decrypted document in ProvenPen", async ({ browser }) => {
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
  const { credential } = await createCredential({ wallet: owner, sessionPrivateKey: sessionKey, chainId: 314159, groupKeyId: defaultGroupKeyId(owner.address), expires: Math.floor(Date.now() / 1000) + 3600 });
  const cred = await openCredential(sessionKey, credential);
  const storage = createPrivateStorage(inner, { target: Keysmith.writeTarget(Keysmith.grantDescriptor(cred.ref, "groupKey"), cred.groupKey, volumeGroup("v")), readKey: cred.groupKey });
  const volume = await openVolume({ storage, registry: new MemoryRegistry(owner.address), owner: owner.address, name: "v", encryption: { key: await volumeKeyFromGroupKey(cred.groupKey), perFileKeys: true } });
  const file = { title: "Plan", snapshot: { text: "Private plan for the team\n", runs: [{ n: 26, s: { h: "normal", align: "left" } }] } };
  await volume.put("/Plan.fipen", new TextEncoder().encode(JSON.stringify(file)));
  const info = await volume.fileShareInfo("/Plan.fipen");
  const share = await makeFileShare({
    issuer: { kind: "delegate", signer: cred.bearer, chain: cred.chain, parentKey: cred.groupKey },
    ref: cred.ref,
    chainId: 314159,
    network: "calibration",
    providers: ["https://sp.test"],
    piece: info.piece,
    labels: storage.labels.get(info.piece)!,
    file: { cid: info.contentCid, iv: info.iv, key: info.fileKey, name: "Plan.fipen", size: info.size },
  });
  const fragment = encodeShareFragment(share);

  const ctx = await browser.newContext();
  const seen: string[] = [];
  await ctx.route("https://sp.test/**", async (route) => {
    const req = route.request();
    seen.push(req.url() + " " + (req.headers()["authorization"] || "").slice(0, 10));
    const cid = req.url().split("/download/")[1] || "";
    if (!(req.headers()["authorization"] || "").startsWith("FOC-Grant ")) return route.fulfill({ status: 401 });
    const body = pieces.get(cid);
    return body ? route.fulfill({ status: 200, body: Buffer.from(body), headers: { "access-control-allow-origin": "*" } }) : route.fulfill({ status: 404 });
  });
  const page = await ctx.newPage();
  await page.goto("/?wire=test&name=Plan.fipen#fp=" + encodeURIComponent(fragment));
  await page.waitForFunction(() => (window as unknown as { __editor?: Api }).__editor?.ready === true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: Api }).__editor.getText())).toContain("Private plan for the team");
  expect(seen.some((s) => s.includes("/download/") && s.includes("FOC-Grant"))).toBe(true);
  expect(new URL(page.url()).hash).toContain("fp=");
  await page.screenshot({ path: "/workspace/private-trepen-guest.png" });
});
