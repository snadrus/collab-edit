import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  REDACT_LABEL,
  blankSession,
  parseSession,
  sanitizeAnnotation,
  serializeSession,
  sha256Hex,
  validateSession,
} from "../src/model.ts";

describe("pdf model", () => {
  it("blank session matches the ProvenSign v1 schema", () => {
    const session = blankSession("Lease");
    assert.equal(session.v, 1);
    assert.equal(session.type, "pdf");
    assert.equal(session.title, "Lease");
    assert.deepEqual(session.annotations, []);
    assert.deepEqual(session.fields, []);
    assert.deepEqual(session.threads, []);
    assert.deepEqual(session.signatures, []);
    assert.equal(validateSession(session).ok, true);
  });

  it("round-trips JSON and keeps Phase 2–4 fields", () => {
    const session = blankSession("Contract");
    session.baseSha256 = "ab".repeat(32);
    session.baseLength = 1200;
    session.basePieceCid = "bafybase";
    session.annotations.push({
      id: "ann-1",
      kind: "redact-mark",
      page: 1,
      rect: { x: 10, y: 20, w: 30, h: 12 },
      text: REDACT_LABEL,
    });
    session.fields.push({ id: "f1", kind: "signature", page: 1, rect: { x: 1, y: 2, w: 3, h: 4 } });
    session.threads.push({
      id: "thread1",
      sid: "owner1",
      name: "Owner",
      color: "#2196f3",
      text: "Please review",
      ts: 1,
      quote: "Hello",
      resolved: false,
      replies: [],
      page: 1,
    });
    session.signatures.push({
      id: "s1",
      signer: "0xabc",
      method: "wallet",
      timestamp: 1,
      contentHash: "cd",
      signature: "0xsig",
      purpose: "Sign",
      basePieceCid: "bafybase",
    });
    session.requests = [{ id: "r1", signer: "Signer B", status: "pending", fields: ["f1"] }];
    const again = parseSession(serializeSession(session));
    assert.equal(again.title, "Contract");
    assert.equal(again.basePieceCid, "bafybase");
    assert.equal(again.annotations[0].kind, "redact-mark");
    assert.equal(again.signatures[0].basePieceCid, "bafybase");
    assert.equal(again.requests?.[0].id, "r1");
    assert.equal(validateSession({ v: 1, type: "deck" }).ok, false);
  });

  it("rejects unknown annotation kinds", () => {
    assert.equal(sanitizeAnnotation({ id: "x", kind: "stamp", page: 1, rect: { x: 0, y: 0, w: 1, h: 1 } }), null);
    assert.equal(sanitizeAnnotation({ id: "x", kind: "highlight", page: 1, rect: { x: 0, y: 0, w: 1, h: 1 } })?.kind, "highlight");
  });

  it("hashes bytes with SHA-256", async () => {
    const hash = await sha256Hex(new TextEncoder().encode("provensign"));
    assert.equal(hash.length, 64);
    assert.match(hash, /^[0-9a-f]+$/);
  });
});
