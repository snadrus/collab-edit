import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankSession } from "../src/model.ts";
import { placeField } from "../src/fields.ts";
import {
  ALL_SIGNED_BANNER,
  addFieldToRequest,
  allRequestedSigned,
  declineRequest,
  markRequestSigned,
  requestForSigner,
  requestStatusLabel,
  upsertRequest,
} from "../src/requests.ts";

describe("sign requests", () => {
  it("creates and tracks pending requests for assigned fields", () => {
    const session = blankSession("Lease");
    const field = placeField(session, {
      kind: "signature",
      page: 1,
      rect: { x: 20, y: 20, w: 100, h: 40 },
      assignee: "Signer B",
      required: true,
    });
    const req = addFieldToRequest(session, field);
    assert.ok(req);
    assert.equal(req?.signer, "Signer B");
    assert.equal(req?.status, "pending");
    assert.deepEqual(req?.fields, [field.id]);
    const again = upsertRequest(session, { signer: "Signer B", fields: ["fld-extra"] });
    assert.equal(session.requests?.length, 1);
    assert.equal(again.fields.includes("fld-extra"), true);
    assert.equal(requestForSigner(session, "signer b")?.id, req?.id);
  });

  it("records a decline reason and signed completion", () => {
    const session = blankSession("Lease");
    const pending = upsertRequest(session, { signer: "Signer B", name: "Signer B", fields: ["f1"] });
    const declined = declineRequest(session, pending.id, { name: "Signer B" }, "Need a revised draft");
    assert.equal(declined.status, "declined");
    assert.equal(declined.reason, "Need a revised draft");
    assert.equal(requestStatusLabel(declined), "Declined: Need a revised draft");
    assert.equal(allRequestedSigned(session), false);

    const other = blankSession("Lease");
    upsertRequest(other, { signer: "Ada", name: "Ada" });
    upsertRequest(other, { signer: "Bea", name: "Bea" });
    markRequestSigned(other, { name: "Ada" });
    assert.equal(allRequestedSigned(other), false);
    markRequestSigned(other, { name: "Bea" });
    assert.equal(allRequestedSigned(other), true);
    assert.equal(ALL_SIGNED_BANNER, "All requested signers signed");
  });

  it("rejects a decline from someone who is not the requested signer", () => {
    const session = blankSession("Lease");
    const req = upsertRequest(session, { signer: "Signer B", name: "Signer B" });
    assert.throws(() => declineRequest(session, req.id, { name: "Owner" }, "Nope"), {
      message: "Not assigned to this signer",
    });
    assert.equal(session.requests?.[0].status, "pending");
  });
});
