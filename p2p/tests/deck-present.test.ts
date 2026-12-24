import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankDeck, makeSlide } from "../../apps/provendeck/src/model.ts";
import { DeckSession } from "../src/deck-hub.ts";
import { freshTokens } from "../src/roles.ts";
import { permitsRole } from "../src/roles.ts";

function sock() {
  const inbox: unknown[] = [];
  return {
    inbox,
    send(data: string) {
      inbox.push(JSON.parse(data));
    },
  };
}

function last(inbox: unknown[], t: string) {
  return [...inbox].reverse().find((msg) => (msg as { t: string }).t === t) as Record<string, unknown> | undefined;
}

describe("deck present", () => {
  it("lets view and comment guests ask and vote", () => {
    assert.equal(permitsRole("view", "qa:ask"), true);
    assert.equal(permitsRole("view", "qa:vote"), true);
    assert.equal(permitsRole("comment", "qa:ask"), true);
    assert.equal(permitsRole("view", "present:start"), false);
    assert.equal(permitsRole("view", "qa:pin"), false);
  });

  it("broadcasts present start, slide follow-me, laser, and end", () => {
    const deck = blankDeck("Pitch");
    deck.slides.push(makeSlide("title-body"));
    const session = DeckSession.create("deckp1", { title: "Pitch", rev: 0, deck, tokens: freshTokens() });
    const ownerSock = sock();
    const owner = session.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    session.connect(guestSock, { t: "hello", sid: "guest1", name: "Guest", token: session.tokens.view });
    const first = session.server.deck.slides[0].id;
    const second = session.server.deck.slides[1].id;

    session.handle(owner, { t: "present:start", slideId: first, presenterSid: "owner1" });
    const start = last(guestSock.inbox, "present:start") as { slideId: string; presenterSid: string };
    assert.equal(start.slideId, first);
    assert.equal(start.presenterSid, "owner1");
    assert.equal(session.presenting, true);

    session.handle(owner, { t: "present:slide", slideId: second });
    assert.equal((last(guestSock.inbox, "present:slide") as { slideId: string }).slideId, second);
    assert.equal(session.presentSlideId, second);

    session.handle(owner, { t: "present:laser", x: 0.25, y: 0.8, active: true });
    const laser = last(guestSock.inbox, "present:laser") as { x: number; y: number; active: boolean };
    assert.equal(laser.x, 0.25);
    assert.equal(laser.y, 0.8);
    assert.equal(laser.active, true);

    session.handle(owner, { t: "present:end" });
    assert.equal((last(guestSock.inbox, "present:end") as { t: string }).t, "present:end");
    assert.equal(session.presenting, false);
  });

  it("enforces Q&A open/close, pin, dismiss, and upvote dedup", () => {
    const session = DeckSession.create("deckp2", { title: "Pitch", rev: 0, deck: blankDeck("Pitch"), tokens: freshTokens() });
    const ownerSock = sock();
    const owner = session.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    const guest = session.connect(guestSock, { t: "hello", sid: "guest1", name: "Viewer", token: session.tokens.view });
    session.handle(owner, { t: "present:start", slideId: session.server.deck.slides[0].id });

    session.handle(guest, { t: "qa:ask", text: "Too early" });
    assert.equal((last(guestSock.inbox, "reject") as { reason: string }).reason, "Q&A closed");
    assert.equal(session.questions.length, 0);

    session.handle(owner, { t: "qa:state", open: true });
    assert.equal((last(guestSock.inbox, "qa:state") as { open: boolean }).open, true);

    session.handle(guest, { t: "qa:ask", text: "What is the timeline?" });
    assert.equal(session.questions.length, 1);
    const qid = session.questions[0].id;

    session.handle(guest, { t: "qa:vote", qid });
    assert.equal(session.questions[0].votes, 1);
    session.handle(guest, { t: "qa:vote", qid });
    assert.equal(session.questions[0].votes, 0);
    session.handle(guest, { t: "qa:vote", qid });
    assert.equal(session.questions[0].votes, 1);
    assert.deepEqual(session.questions[0].voters, ["guest1"]);

    session.handle(owner, { t: "qa:pin", qid });
    assert.equal(session.pinnedQid, qid);
    assert.equal((last(guestSock.inbox, "qa:pin") as { qid: string }).qid, qid);

    session.handle(owner, { t: "qa:unpin" });
    assert.equal(session.pinnedQid, null);

    session.handle(owner, { t: "qa:pin", qid });
    session.handle(owner, { t: "qa:dismiss", qid });
    assert.equal(session.questions[0].dismissed, true);
    assert.equal(session.pinnedQid, null);
    assert.equal((last(guestSock.inbox, "qa:dismiss") as { qid: string }).qid, qid);

    session.handle(owner, { t: "qa:state", open: false });
    session.handle(guest, { t: "qa:ask", text: "After close" });
    assert.equal((last(guestSock.inbox, "reject") as { reason: string }).reason, "Q&A closed");
  });

  it("rejects a fourth question from the same peer within a minute", () => {
    const session = DeckSession.create("deckp3", { title: "Pitch", rev: 0, deck: blankDeck("Pitch"), tokens: freshTokens() });
    const owner = session.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    const guest = session.connect(guestSock, { t: "hello", sid: "guest1", name: "Viewer", token: session.tokens.view });
    session.handle(owner, { t: "present:start", slideId: session.server.deck.slides[0].id });
    session.handle(owner, { t: "qa:state", open: true });
    session.handle(guest, { t: "qa:ask", text: "One" });
    session.handle(guest, { t: "qa:ask", text: "Two" });
    session.handle(guest, { t: "qa:ask", text: "Three" });
    assert.equal(session.questions.length, 3);
    session.handle(guest, { t: "qa:ask", text: "Four" });
    assert.equal(session.questions.length, 3);
    assert.equal((last(guestSock.inbox, "reject") as { reason: string }).reason, "rate limit");
  });
});
