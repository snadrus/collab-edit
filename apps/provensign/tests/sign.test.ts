import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Hex } from "viem";
import { blankSession, bytesEqual } from "../src/model.ts";
import { appendSignatureUpdate } from "../src/pdf-sign-write.ts";
import { makeSamplePdf } from "../src/sample-pdf.ts";
import {
  NO_HOST_NOTICE,
  SIGN_COST,
  SIGN_PURPOSE,
  addSignature,
  passkeySignerFromPrf,
  pdfSignMessage,
  prevSignaturesSha256,
  recoverPdfSigner,
  signPdf,
  signerFromPrivateKey,
} from "../src/sign.ts";
import { verifyPdf } from "../src/verify.ts";

const KEY_A = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const KEY_B = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const HOST = { ensureBasePieceCid: async () => "bafybasepiececid" };

describe("pdf signatures", () => {
  it("requires an upload-first basePieceCid and never invents one", async () => {
    const base = await makeSamplePdf();
    const session = blankSession("Lease");
    await assert.rejects(() => signPdf(session, base, signerFromPrivateKey(KEY_A, "wallet"), { timestamp: 1 }, null), {
      message: NO_HOST_NOTICE,
    });
    assert.equal(session.basePieceCid, undefined);
  });

  it("signs and verifies wallet and passkey personal_sign round-trips", async () => {
    const base = await makeSamplePdf();
    const session = blankSession("Lease");
    const wallet = signerFromPrivateKey(KEY_A, "wallet", "Ada");
    const first = await signPdf(session, base, wallet, { timestamp: 10, purpose: SIGN_PURPOSE }, HOST);
    assert.equal(first.method, "wallet");
    assert.equal(first.basePieceCid, "bafybasepiececid");
    assert.equal(session.basePieceCid, "bafybasepiececid");
    const message = pdfSignMessage({
      baseSha256: first.baseSha256!,
      baseLength: first.baseLength!,
      basePieceCid: first.basePieceCid!,
      prevSignaturesSha256: first.prevSignaturesSha256!,
      purpose: first.purpose,
      signer: first.signer,
      timestamp: first.timestamp,
    });
    assert.equal((await recoverPdfSigner(message, first.signature)).toLowerCase(), wallet.address.toLowerCase());
    const written = await appendSignatureUpdate(base, first, base.length);
    first.revisionEnd = written.revisionEnd;
    addSignature(session, first);

    const prf = new Uint8Array(32).fill(7);
    const passkey = passkeySignerFromPrf(prf, "Passkey user");
    const second = await signPdf(session, base, passkey, { timestamp: 11, purpose: "Counter-sign" }, HOST);
    assert.equal(second.method, "passkey");
    assert.equal(second.prevSignaturesSha256, prevSignaturesSha256(session.signatures));
    const again = await appendSignatureUpdate(written.bytes, second, base.length);
    second.revisionEnd = again.revisionEnd;
    addSignature(session, second);

    const verified = await verifyPdf(again.bytes);
    assert.equal(verified.status, "Valid");
    assert.equal(verified.signers[0].status, "Valid");
    assert.equal(verified.signers[1].status, "Valid");
    assert.equal(verified.signers[0].record.method, "wallet");
    assert.equal(verified.signers[1].record.method, "passkey");
    assert.equal(verified.basePieceCid, "bafybasepiececid");
  });

  it("preserves unsigned base bytes when appending a signature update", async () => {
    const base = await makeSamplePdf();
    const session = blankSession();
    const stored = await signPdf(session, base, signerFromPrivateKey(KEY_A, "wallet"), { timestamp: 1 }, HOST);
    const written = await appendSignatureUpdate(base, stored, base.length);
    assert.equal(written.bytes.length > base.length, true);
    assert.equal(bytesEqual(written.bytes.subarray(0, base.length), base), true);
    assert.equal(written.revisionEnd, written.bytes.length);
    const text = new TextDecoder("latin1").decode(written.bytes);
    assert.match(text, /\/Type \/ProvenSign/);
    assert.match(text, /\/Subtype \/Stamp/);
    assert.match(text, /\/T \(ProvenSign\)/);
    assert.match(text, /\/SubFilter \/proven.personal_sign/);
    assert.match(text, /\/Prev /);
  });

  it("states the purpose and zero cost in plain language", () => {
    assert.equal(SIGN_PURPOSE, "Approve & sign");
    assert.equal(SIGN_COST, "Free — off-chain signature, no gas or transaction");
  });
});
