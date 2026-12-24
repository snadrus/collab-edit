import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankSession } from "../src/model.ts";
import {
  FIELD_LOCKED,
  assigneeMatches,
  canPlaceFields,
  completeField,
  defaultFieldRect,
  nextIncompleteField,
  placeField,
  signatureFieldFor,
  updateField,
} from "../src/fields.ts";

describe("signature fields", () => {
  it("places signature, initials, date, and text boxes and assigns a signer", () => {
    const session = blankSession("Lease");
    const signature = placeField(session, {
      kind: "signature",
      page: 1,
      rect: { x: 72, y: 80, w: 180, h: 48 },
      assignee: "Signer B",
      required: true,
    });
    placeField(session, {
      kind: "initials",
      page: 1,
      rect: defaultFieldRect("initials", { x: 72, y: 160 }),
      assignee: "0xabc",
      required: true,
    });
    placeField(session, { kind: "date", page: 2, rect: { x: 40, y: 40, w: 100, h: 20 }, assignee: "Signer B" });
    placeField(session, { kind: "text", page: 1, rect: { x: 40, y: 200, w: 140, h: 22 }, assignee: "Signer B", label: "Title" });
    assert.equal(session.fields.length, 4);
    assert.equal(signature.required, true);
    assert.equal(signature.assignee, "Signer B");
    assert.equal(session.fields[1].kind, "initials");
    updateField(session, signature.id, { required: false, assignee: "Casey" });
    assert.equal(session.fields[0].required, undefined);
    assert.equal(session.fields[0].assignee, "Casey");
  });

  it("blocks placement once any signature exists", () => {
    const session = blankSession("Lease");
    session.signatures.push({
      id: "sig-1",
      signer: "0xabc",
      method: "wallet",
      timestamp: 1,
      contentHash: "cd",
      signature: "0xsig",
      purpose: "Sign",
    });
    assert.equal(canPlaceFields(session), false);
    assert.throws(() => placeField(session, { kind: "signature", page: 1, rect: { x: 1, y: 1, w: 20, h: 10 } }), {
      message: FIELD_LOCKED,
    });
  });

  it("matches assignees by name or wallet and finds the next incomplete field", () => {
    const session = blankSession("Lease");
    const first = placeField(session, {
      kind: "initials",
      page: 1,
      rect: { x: 10, y: 200, w: 40, h: 20 },
      assignee: "Signer B",
      required: true,
    });
    const second = placeField(session, {
      kind: "signature",
      page: 1,
      rect: { x: 10, y: 80, w: 120, h: 40 },
      assignee: "Signer B",
      required: true,
    });
    placeField(session, {
      kind: "text",
      page: 1,
      rect: { x: 10, y: 40, w: 80, h: 20 },
      assignee: "Owner",
    });
    assert.equal(assigneeMatches("Signer B", { name: "Signer B" }), true);
    assert.equal(assigneeMatches("0xAbC", { wallet: "0xabc" }), true);
    assert.equal(assigneeMatches("Signer B", { name: "Owner" }), false);
    const who = { name: "Signer B", sid: "s1" };
    assert.equal(nextIncompleteField(session, who)?.id, first.id);
    completeField(session, first.id, who, "SB");
    assert.equal(session.fields[0].completed, true);
    assert.equal(session.fields[0].value, "SB");
    assert.equal(nextIncompleteField(session, who)?.id, second.id);
    assert.equal(signatureFieldFor(session, who)?.id, second.id);
    assert.throws(() => completeField(session, second.id, { name: "Owner" }, "nope"), {
      message: "Not assigned to this signer",
    });
  });
});
