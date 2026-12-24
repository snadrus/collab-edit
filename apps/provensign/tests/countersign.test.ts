import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Hex } from "viem";
import { blankSession, bytesEqual } from "../src/model.ts";
import { placeField } from "../src/fields.ts";
import { appendSignatureUpdate } from "../src/pdf-sign-write.ts";
import { makeSamplePdf } from "../src/sample-pdf.ts";
import { addSignature, prevSignaturesSha256, signPdf, signerFromPrivateKey } from "../src/sign.ts";
import { TAMPERED, verifyPdf } from "../src/verify.ts";

const KEY_A = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const KEY_B = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const HOST = { ensureBasePieceCid: async () => "bafybasepiececid" };

describe("two-party counter-signing", () => {
  it("chains prevSignaturesSha256, keeps both Valid, and flags a flipped base byte", async () => {
    const base = await makeSamplePdf();
    const session = blankSession("Lease");
    const fieldA = placeField(session, {
      kind: "signature",
      page: 1,
      rect: { x: 72, y: 80, w: 180, h: 48 },
      assignee: "Signer A",
      required: true,
    });
    const fieldB = placeField(session, {
      kind: "signature",
      page: 1,
      rect: { x: 320, y: 80, w: 180, h: 48 },
      assignee: "Signer B",
      required: true,
    });

    const signerA = signerFromPrivateKey(KEY_A, "wallet", "Signer A");
    const first = await signPdf(session, base, signerA, { timestamp: 10, page: fieldA.page, rect: fieldA.rect, name: "Signer A" }, HOST);
    const writtenA = await appendSignatureUpdate(base, first, base.length);
    first.revisionEnd = writtenA.revisionEnd;
    addSignature(session, first);
    assert.equal(bytesEqual(writtenA.bytes.subarray(0, base.length), base), true);

    const signerB = signerFromPrivateKey(KEY_B, "wallet", "Signer B");
    const second = await signPdf(session, base, signerB, { timestamp: 11, page: fieldB.page, rect: fieldB.rect, name: "Signer B" }, HOST);
    assert.equal(second.basePieceCid, first.basePieceCid);
    assert.equal(second.prevSignaturesSha256, prevSignaturesSha256(session.signatures));
    const writtenB = await appendSignatureUpdate(writtenA.bytes, second, base.length);
    second.revisionEnd = writtenB.revisionEnd;
    addSignature(session, second);
    assert.equal(bytesEqual(writtenB.bytes.subarray(0, base.length), base), true);
    assert.equal(writtenB.bytes.length > writtenA.bytes.length, true);

    const verified = await verifyPdf(writtenB.bytes);
    assert.equal(verified.status, "Valid");
    assert.equal(verified.signers[0].status, "Valid");
    assert.equal(verified.signers[1].status, "Valid");
    assert.equal(verified.signers[1].record.prevSignaturesSha256, prevSignaturesSha256([verified.signers[0].record]));

    const again = await verifyPdf(writtenB.bytes);
    assert.equal(again.status, "Valid");
    assert.equal(again.signers.every((row) => row.status === "Valid"), true);

    const tampered = writtenB.bytes.slice();
    tampered[24] = tampered[24] ^ 0xff;
    const broken = await verifyPdf(tampered);
    assert.equal(broken.status, TAMPERED);
    assert.equal(broken.tampered, true);
    assert.equal(broken.signers.length, 2);
  });
});
