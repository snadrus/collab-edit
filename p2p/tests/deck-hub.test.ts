import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankDeck } from "../../apps/provendeck/src/model.ts";
import { DeckSession } from "../src/deck-hub.ts";
import { freshTokens } from "../src/roles.ts";

function sock() {
  const inbox: unknown[] = [];
  return {
    inbox,
    send(data: string) {
      inbox.push(JSON.parse(data));
    },
  };
}

describe("deck hub", () => {
  it("sequences ops and sends init plus access", () => {
    const session = DeckSession.create("deck1", { title: "Pitch", rev: 0, deck: blankDeck("Pitch"), tokens: freshTokens() });
    const ownerSock = sock();
    const owner = session.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    assert.equal(owner.role, "edit");
    assert.equal((ownerSock.inbox[0] as { t: string }).t, "init");
    assert.equal((ownerSock.inbox[1] as { t: string; role: string }).t, "access");

    const guestSock = sock();
    const guest = session.connect(guestSock, { t: "hello", sid: "guest1", name: "Guest", token: session.tokens.edit });
    assert.equal(guest.role, "edit");
    const slideId = session.server.deck.slides[0].id;
    session.handle(guest, {
      t: "op",
      reqId: 1,
      rev: 0,
      ops: [{ t: "obj:patch", slideId, objId: session.server.deck.slides[0].objects[0].id, patch: { x: 90 } }],
    });
    assert.equal(session.server.rev, 1);
    assert.equal(session.server.deck.slides[0].objects[0].x, 90);
  });

  it("comment role rejects content ops and allows comments", () => {
    const tokens = freshTokens();
    const session = DeckSession.create("deck2", { title: "Pitch", rev: 0, deck: blankDeck("Pitch"), tokens });
    session.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    const guest = session.connect(guestSock, { t: "hello", sid: "guest1", name: "Casey", token: tokens.comment });
    assert.equal(guest.role, "comment");
    const slideId = session.server.deck.slides[0].id;
    session.handle(guest, {
      t: "op",
      reqId: 1,
      rev: 0,
      ops: [{ t: "slide:update", slideId, patch: { hidden: true } }],
    });
    const reject = guestSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { reason: string };
    assert.equal(reject.reason, "comment only");
    assert.equal(session.server.rev, 0);

    session.handle(guest, { t: "comment:add", id: "cmtguest1", text: "Looks good", slide: slideId, obj: session.server.deck.slides[0].objects[0].id });
    assert.equal(session.threads.length, 1);
    session.handle(guest, { t: "comment:resolve", id: "cmtguest1", resolved: true });
    assert.equal(session.threads[0].resolved, false);
  });

  it("view role allows presence and rejects comments and edits", () => {
    const tokens = freshTokens();
    const session = DeckSession.create("deck3", { title: "Pitch", rev: 0, deck: blankDeck("Pitch"), tokens });
    const owner = session.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    const guest = session.connect(guestSock, { t: "hello", sid: "guest1", name: "Viewer", token: tokens.view });
    assert.equal(guest.role, "view");
    session.handle(guest, { t: "sel", slide: session.server.deck.slides[0].id, obj: null });
    session.handle(guest, { t: "comment:add", id: "cmtview01", text: "Nope", slide: session.server.deck.slides[0].id });
    session.handle(guest, { t: "op", reqId: 2, rev: 0, ops: [{ t: "theme:update", patch: { bg: "#000000" } }] });
    const rejects = guestSock.inbox.filter((msg) => (msg as { t: string }).t === "reject") as { reason: string }[];
    assert.equal(rejects.length >= 2, true);
    assert.equal(session.threads.length, 0);
    assert.equal(session.server.rev, 0);
    session.handle(owner, { t: "comment:add", id: "cmtowner1", text: "Owner note", slide: session.server.deck.slides[0].id });
    session.handle(owner, { t: "comment:resolve", id: "cmtowner1", resolved: true });
    assert.equal(session.threads[0].resolved, true);
  });

  it("no token keeps default edit access and guest export strips tokens", () => {
    const tokens = freshTokens();
    const session = DeckSession.create("deck4", { title: "Pitch", rev: 0, deck: blankDeck("Pitch"), tokens, access: "edit" });
    const guest = session.connect(sock(), { t: "hello", sid: "guest1", name: "Guest" });
    assert.equal(guest.role, "edit");
    const exported = JSON.parse(session.exportJson(true)) as { tokens?: unknown };
    assert.equal(exported.tokens, undefined);
    const ownerFile = JSON.parse(session.exportJson()) as { tokens?: { edit: string } };
    assert.equal(ownerFile.tokens?.edit, tokens.edit);
    assert.equal("tokens" in session.guestRecord(), false);
  });
});
