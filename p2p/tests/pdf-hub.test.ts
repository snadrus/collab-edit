import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankSession } from "../../apps/provensign/src/model.ts";
import { PdfSessionHub } from "../src/pdf-hub.ts";
import { freshPdfTokens } from "../src/roles.ts";

function sock() {
  const inbox: unknown[] = [];
  return {
    inbox,
    send(data: string) {
      inbox.push(JSON.parse(data));
    },
  };
}

function rejects(inbox: unknown[]): { reason: string }[] {
  return inbox.filter((msg) => (msg as { t: string }).t === "reject") as { reason: string }[];
}

const sampleAnnot = {
  id: "ann-owner1",
  kind: "highlight",
  page: 1,
  rect: { x: 10, y: 20, w: 30, h: 12 },
  color: "#ffe566",
};

const sampleField = {
  id: "fld-sign1",
  kind: "signature",
  page: 1,
  rect: { x: 40, y: 50, w: 80, h: 24 },
  assignee: "Signer",
};

const sampleSig = {
  id: "sig-0001",
  signer: "0xabc",
  method: "wallet" as const,
  timestamp: 1,
  contentHash: "cd".repeat(16),
  signature: "0xsig",
  purpose: "Sign",
};

describe("pdf hub", () => {
  it("sequences annotations and sends init plus access", () => {
    const tokens = freshPdfTokens();
    const session = blankSession("Lease");
    const hub = PdfSessionHub.create("pdf1", { title: "Lease", rev: 0, session, tokens });
    const ownerSock = sock();
    const owner = hub.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    assert.equal(owner.role, "edit");
    assert.equal((ownerSock.inbox[0] as { t: string }).t, "init");
    assert.equal((ownerSock.inbox[1] as { t: string; role: string }).t, "access");
    assert.equal(typeof tokens.signer, "string");

    const guestSock = sock();
    const guest = hub.connect(guestSock, { t: "hello", sid: "guest1", name: "Guest", token: tokens.edit });
    assert.equal(guest.role, "edit");
    hub.handle(guest, { t: "annot:add", annot: sampleAnnot });
    assert.equal(hub.session.annotations.length, 1);
    assert.equal(hub.session.annotations[0].id, "ann-owner1");
  });

  it("comment role can comment and cannot annotate", () => {
    const tokens = freshPdfTokens();
    const hub = PdfSessionHub.create("pdf2", { title: "Lease", rev: 0, session: blankSession("Lease"), tokens });
    hub.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    const guest = hub.connect(guestSock, { t: "hello", sid: "guest1", name: "Casey", token: tokens.comment });
    assert.equal(guest.role, "comment");
    hub.handle(guest, { t: "annot:add", annot: sampleAnnot });
    assert.equal(rejects(guestSock.inbox)[0].reason, "comment only");
    assert.equal(hub.session.annotations.length, 0);
    hub.handle(guest, { t: "comment:add", id: "cmtguest1", text: "Looks good", page: 1, quote: "Hello" });
    assert.equal(hub.threads.length, 1);
    hub.handle(guest, { t: "comment:resolve", id: "cmtguest1", resolved: true });
    assert.equal(hub.threads[0].resolved, false);
  });

  it("view role allows presence and rejects comments and edits", () => {
    const tokens = freshPdfTokens();
    const hub = PdfSessionHub.create("pdf3", { title: "Lease", rev: 0, session: blankSession("Lease"), tokens });
    hub.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    const guest = hub.connect(guestSock, { t: "hello", sid: "guest1", name: "Viewer", token: tokens.view });
    assert.equal(guest.role, "view");
    hub.handle(guest, { t: "sel", page: 2 });
    hub.handle(guest, { t: "comment:add", id: "cmtview01", text: "Nope", page: 1 });
    hub.handle(guest, { t: "annot:add", annot: sampleAnnot });
    const reasons = rejects(guestSock.inbox).map((item) => item.reason);
    assert.equal(reasons.includes("view only"), true);
    assert.equal(hub.threads.length, 0);
    assert.equal(hub.session.annotations.length, 0);
  });

  it("signer can complete assigned fields and cannot annotate or comment", () => {
    const tokens = freshPdfTokens();
    const session = blankSession("Lease");
    session.fields.push(sampleField);
    const hub = PdfSessionHub.create("pdf4", { title: "Lease", rev: 0, session, tokens });
    hub.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    const guest = hub.connect(guestSock, { t: "hello", sid: "signer1", name: "Signer", token: tokens.signer });
    assert.equal(guest.role, "signer");
    hub.handle(guest, { t: "annot:add", annot: sampleAnnot });
    assert.equal(rejects(guestSock.inbox).at(-1)?.reason, "signer only");
    hub.handle(guest, { t: "comment:add", id: "cmtsign01", text: "Nope", page: 1 });
    assert.equal(rejects(guestSock.inbox).at(-1)?.reason, "signer only");
    hub.handle(guest, { t: "field:complete", id: "fld-sign1", value: "signed" });
    assert.equal(hub.session.fields[0].completed, true);
    hub.handle(guest, { t: "field:add", field: { ...sampleField, id: "fld-other" } });
    assert.equal(rejects(guestSock.inbox).at(-1)?.reason, "signer only");
  });

  it("locks annotations, fields, comments, and base replace after the first signature", () => {
    const tokens = freshPdfTokens();
    const session = blankSession("Lease");
    session.fields.push({ ...sampleField, assignee: "Owner" });
    const hub = PdfSessionHub.create("pdf5", { title: "Lease", rev: 0, session, tokens, base: "AAAA" });
    const ownerSock = sock();
    const owner = hub.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    hub.handle(owner, { t: "annot:add", annot: sampleAnnot });
    hub.handle(owner, { t: "comment:add", id: "cmtowner1", text: "Before sign", page: 1 });
    hub.handle(owner, { t: "sig:append", signature: sampleSig });
    assert.equal(hub.session.signatures.length, 1);
    assert.equal(hub.locked(), true);

    hub.handle(owner, { t: "annot:add", annot: { ...sampleAnnot, id: "ann-after1" } });
    hub.handle(owner, { t: "annot:update", id: "ann-owner1", annot: { ...sampleAnnot, text: "changed" } });
    hub.handle(owner, { t: "annot:delete", id: "ann-owner1" });
    hub.handle(owner, { t: "field:add", field: { ...sampleField, id: "fld-after" } });
    hub.handle(owner, { t: "field:update", id: "fld-sign1", field: { ...sampleField, label: "Nope" } });
    hub.handle(owner, { t: "field:delete", id: "fld-sign1" });
    hub.handle(owner, { t: "comment:add", id: "cmtafter1", text: "After", page: 1 });
    hub.handle(owner, { t: "comment:reply", id: "cmtowner1", replyId: "reply01", text: "Nope" });
    hub.handle(owner, { t: "base:replace", base: "BBBB" });
    const locked = rejects(ownerSock.inbox).filter((item) => item.reason === "locked after signing");
    assert.equal(locked.length >= 8, true);
    assert.equal(hub.session.annotations.length, 1);
    assert.equal(hub.session.fields.length, 1);
    assert.equal(hub.threads.length, 1);
    assert.equal(hub.base, "AAAA");

    hub.handle(owner, { t: "field:complete", id: "fld-sign1", value: "ok" });
    assert.equal(hub.session.fields[0].completed, true);
    hub.handle(owner, { t: "sig:append", signature: { ...sampleSig, id: "sig-0002" } });
    assert.equal(hub.session.signatures.length, 2);
  });
});
