import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Hex } from "viem";
import { blankSession, bytesEqual } from "../src/model.ts";
import { appendSignatureUpdate } from "../src/pdf-sign-write.ts";
import { writeIncremental } from "../src/pdf-write.ts";
import { makeSamplePdf } from "../src/sample-pdf.ts";
import { addSignature, signPdf, signerFromPrivateKey } from "../src/sign.ts";
import { TAMPERED, parseProvenSignRecords, verifyPdf } from "../src/verify.ts";

const KEY_A = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const KEY_B = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const HOST = { ensureBasePieceCid: async () => "bafybasepiececid" };

async function signedPdf(keys: Hex[] = [KEY_A]): Promise<{ base: Uint8Array; bytes: Uint8Array }> {
  const base = await makeSamplePdf();
  const session = blankSession("Lease");
  let current = base;
  for (let i = 0; i < keys.length; i++) {
    const stored = await signPdf(session, base, signerFromPrivateKey(keys[i], i ? "passkey" : "wallet"), { timestamp: 10 + i }, HOST);
    const written = await appendSignatureUpdate(current, stored, base.length);
    stored.revisionEnd = written.revisionEnd;
    addSignature(session, stored);
    current = written.bytes;
  }
  return { base, bytes: current };
}

describe("pdf verification", () => {
  it("keeps earlier signatures valid after a later signature update", async () => {
    const { base, bytes } = await signedPdf([KEY_A, KEY_B]);
    assert.equal(bytesEqual(bytes.subarray(0, base.length), base), true);
    const parsed = parseProvenSignRecords(bytes);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].revisionEnd < parsed[1].revisionEnd, true);
    const verified = await verifyPdf(bytes);
    assert.equal(verified.status, "Valid");
    assert.equal(verified.signers[0].status, "Valid");
    assert.equal(verified.signers[1].status, "Valid");
    assert.equal(verified.baseLength, base.length);
    assert.equal(verified.basePieceCid, "bafybasepiececid");
  });

  it("allows ProvenSign annotation updates that were written before the first signature", async () => {
    const base = await makeSamplePdf();
    const session = blankSession("Lease");
    session.annotations.push({
      id: "ann-hl",
      kind: "highlight",
      page: 1,
      rect: { x: 72, y: 690, w: 180, h: 24 },
      text: "Hello ProvenSign",
    });
    session.baseLength = base.length;
    const annotated = await writeIncremental(base, session);
    const stored = await signPdf(session, base, signerFromPrivateKey(KEY_A, "wallet"), { timestamp: 3 }, HOST);
    const written = await appendSignatureUpdate(annotated, stored, base.length);
    const verified = await verifyPdf(written.bytes);
    assert.equal(verified.status, "Valid");
    assert.equal(bytesEqual(written.bytes.subarray(0, base.length), base), true);
  });

  it("verifies offline from hashes and records basePieceCid", async () => {
    const { bytes } = await signedPdf();
    const verified = await verifyPdf(bytes);
    assert.equal(verified.status, "Valid");
    assert.equal(verified.tampered, false);
    assert.equal(verified.basePieceCid, "bafybasepiececid");
    assert.equal(new TextDecoder("latin1").decode(bytes.subarray(0, 5)), "%PDF-");
  });

  it("detects a flipped base byte", async () => {
    const { bytes } = await signedPdf();
    const tampered = bytes.slice();
    tampered[20] = tampered[20] ^ 0xff;
    const verified = await verifyPdf(tampered);
    assert.equal(verified.status, TAMPERED);
    assert.equal(verified.tampered, true);
  });

  it("detects trailing garbage", async () => {
    const { bytes } = await signedPdf();
    const tampered = new Uint8Array(bytes.length + 5);
    tampered.set(bytes);
    tampered.set(new TextEncoder().encode("JUNK\n"), bytes.length);
    const verified = await verifyPdf(tampered);
    assert.equal(verified.status, TAMPERED);
  });

  it("detects an injected non-signature object", async () => {
    const { bytes } = await signedPdf();
    const extra = new TextEncoder().encode("\n99 0 obj\n<< /Type /Action /S /JavaScript >>\nendobj\n");
    const tampered = new Uint8Array(bytes.length + extra.length);
    tampered.set(bytes);
    tampered.set(extra, bytes.length);
    const verified = await verifyPdf(tampered);
    assert.equal(verified.status, TAMPERED);
  });

  it("detects a removed or reordered signature record", async () => {
    const { bytes } = await signedPdf([KEY_A, KEY_B]);
    const text = new TextDecoder("latin1").decode(bytes);
    const removed = text.replace(/\/Type \/ProvenSign/, "/Type /GoneSign");
    const removedBytes = Uint8Array.from(removed, (ch) => ch.charCodeAt(0) & 0xff);
    const removedResult = await verifyPdf(removedBytes);
    assert.notEqual(removedResult.status, "Valid");

    const parsed = parseProvenSignRecords(bytes);
    const swapped = [parsed[1].record, parsed[0].record];
    const reordered = text
      .replace(parsed[0].record.signature, "SIGPLACEHOLDER0")
      .replace(parsed[1].record.signature, parsed[0].record.signature)
      .replace("SIGPLACEHOLDER0", parsed[1].record.signature);
    const reorderedBytes = Uint8Array.from(reordered, (ch) => ch.charCodeAt(0) & 0xff);
    const reorderedResult = await verifyPdf(reorderedBytes);
    assert.notEqual(reorderedResult.status, "Valid");
    assert.equal(swapped.length, 2);
  });
});
