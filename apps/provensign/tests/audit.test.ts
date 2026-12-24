import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Hex } from "viem";
import {
  auditFromVerify,
  auditSummaryJson,
  auditSummaryPdf,
  declinesFromRequests,
} from "../src/audit.ts";
import { blankSession } from "../src/model.ts";
import { appendSignatureUpdate } from "../src/pdf-sign-write.ts";
import { makeSamplePdf } from "../src/sample-pdf.ts";
import { addSignature, signPdf, signerFromPrivateKey } from "../src/sign.ts";
import { TAMPERED, verifyPdf } from "../src/verify.ts";

const KEY_A = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const KEY_B = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const HOST = { ensureBasePieceCid: async () => "bafybasepiececid" };

async function signedPdf(): Promise<{ bytes: Uint8Array; sha: string }> {
  const base = await makeSamplePdf();
  const session = blankSession("Lease");
  let current = base;
  const keys: { key: Hex; method: "wallet" | "passkey"; name: string }[] = [
    { key: KEY_A, method: "wallet", name: "Ada" },
    { key: KEY_B, method: "passkey", name: "Bea" },
  ];
  for (let i = 0; i < keys.length; i++) {
    const stored = await signPdf(
      session,
      base,
      signerFromPrivateKey(keys[i].key, keys[i].method, keys[i].name),
      { timestamp: 10 + i, name: keys[i].name, purpose: "Approve & sign" },
      HOST,
    );
    const written = await appendSignatureUpdate(current, stored, base.length);
    stored.revisionEnd = written.revisionEnd;
    addSignature(session, stored);
    current = written.bytes;
  }
  const verified = await verifyPdf(current);
  return { bytes: current, sha: verified.baseSha256 };
}

describe("audit summary export", () => {
  it("writes a one-page PDF starting with %PDF that lists file metadata and signers", async () => {
    const { bytes, sha } = await signedPdf();
    const verified = await verifyPdf(bytes);
    const summary = auditFromVerify(verified, "lease.pdf", [], "2026-12-24T00:00:00.000Z");
    const pdf = auditSummaryPdf(summary);
    const text = new TextDecoder("latin1").decode(pdf);
    assert.equal(text.startsWith("%PDF"), true);
    assert.match(text, /lease\.pdf/);
    assert.match(text, new RegExp(sha));
    assert.match(text, /Ada/);
    assert.match(text, /Bea/);
    assert.match(text, /Wallet/);
    assert.match(text, /Passkey/);
    assert.match(text, /bafybasepiececid/);
    assert.match(text, /%%EOF/);
  });

  it("writes JSON with the same structured fields", async () => {
    const { bytes, sha } = await signedPdf();
    const verified = await verifyPdf(bytes);
    const declines = declinesFromRequests([
      { id: "req-1", signer: "0xabc", name: "Cy", status: "declined", fields: [], reason: "Need a revision" },
    ]);
    const summary = auditFromVerify(verified, "lease.pdf", declines, "2026-12-24T00:00:00.000Z");
    const parsed = JSON.parse(auditSummaryJson(summary)) as typeof summary;
    assert.equal(parsed.fileName, "lease.pdf");
    assert.equal(parsed.baseSha256, sha);
    assert.equal(parsed.baseLength, verified.baseLength);
    assert.equal(parsed.basePieceCid, "bafybasepiececid");
    assert.equal(parsed.byteIntegrity, "intact");
    assert.equal(parsed.status, "Valid");
    assert.equal(parsed.signers.length, 2);
    assert.equal(parsed.signers[0].name, "Ada");
    assert.equal(parsed.signers[0].method, "Wallet");
    assert.equal(parsed.signers[1].method, "Passkey");
    assert.equal(parsed.declines[0].reason, "Need a revision");
  });
});

describe("offline and tampered verification for audit", () => {
  it("verifies a signed PDF from hashes with no network", async () => {
    const { bytes } = await signedPdf();
    const verified = await verifyPdf(bytes);
    assert.equal(verified.status, "Valid");
    assert.equal(verified.tampered, false);
    assert.equal(verified.signers.every((row) => row.status === "Valid"), true);
    assert.equal(verified.basePieceCid, "bafybasepiececid");
  });

  it("marks a tampered PDF as changed after signing", async () => {
    const { bytes } = await signedPdf();
    const tampered = bytes.slice();
    tampered[20] ^= 0xff;
    const verified = await verifyPdf(tampered);
    assert.equal(verified.status, TAMPERED);
    assert.equal(verified.tampered, true);
    const summary = auditFromVerify(verified, "lease.pdf");
    assert.equal(summary.byteIntegrity, "changed");
    assert.equal(summary.status, TAMPERED);
    assert.equal(summary.signers[0].status, TAMPERED);
  });
});
