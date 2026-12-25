import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Hex } from "viem";
import { blankBoard, makeConnector, makeSticky } from "../../apps/provenboard/src/model.ts";
import { freezeBoard, signerFromPrivateKey } from "../../apps/provenboard/src/sign.ts";
import { verifyFreeze } from "../../apps/provenboard/src/verify.ts";
import { BoardSession, snapshotTimer, timerRemainingMs } from "../src/board-hub.ts";
import { freshTokens, permitsBoardRole } from "../src/roles.ts";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const HOST = { ensureBoardPieceCid: async () => "bafyHubPieceCid" };

function sock() {
  const inbox: unknown[] = [];
  return {
    inbox,
    send(data: string) {
      inbox.push(JSON.parse(data));
    },
  };
}

describe("permitsBoardRole", () => {
  it("lets edit mutate objects and comment, comment only comments, view only presence", () => {
    assert.equal(permitsBoardRole("edit", "obj:update"), true);
    assert.equal(permitsBoardRole("edit", "comment:resolve"), true);
    assert.equal(permitsBoardRole("edit", "preview"), true);
    assert.equal(permitsBoardRole("comment", "obj:update"), false);
    assert.equal(permitsBoardRole("comment", "comment:add"), true);
    assert.equal(permitsBoardRole("comment", "comment:resolve"), false);
    assert.equal(permitsBoardRole("comment", "sel"), true);
    assert.equal(permitsBoardRole("comment", "laser"), true);
    assert.equal(permitsBoardRole("comment", "preview"), false);
    assert.equal(permitsBoardRole("view", "sel"), true);
    assert.equal(permitsBoardRole("view", "laser"), true);
    assert.equal(permitsBoardRole("view", "comment:add"), false);
    assert.equal(permitsBoardRole("view", "obj:move"), false);
    assert.equal(permitsBoardRole("view", "follow"), true);
    assert.equal(permitsBoardRole("comment", "react"), true);
    assert.equal(permitsBoardRole("view", "chat"), true);
    assert.equal(permitsBoardRole("comment", "spotlight"), false);
    assert.equal(permitsBoardRole("view", "timer:reset"), false);
    assert.equal(permitsBoardRole("edit", "vote:cast"), true);
    assert.equal(permitsBoardRole("comment", "vote:cast"), false);
    assert.equal(permitsBoardRole("view", "vote:cast"), false);
    assert.equal(permitsBoardRole("edit", "freeze:append"), true);
    assert.equal(permitsBoardRole("edit", "freeze:restore"), true);
    assert.equal(permitsBoardRole("comment", "freeze:append"), false);
    assert.equal(permitsBoardRole("view", "freeze:restore"), false);
  });
});

describe("workshop timer remaining", () => {
  it("computes late-joiner remaining time from the hub clock", () => {
    const started = { running: true, endsAt: 10_000, remainingMs: 5_000, startedBy: "a", durationMs: 5_000 };
    assert.equal(timerRemainingMs(started, 7_000), 3_000);
    assert.equal(timerRemainingMs(started, 12_000), 0);
    const paused = { running: false, endsAt: null, remainingMs: 2_500, startedBy: "a", durationMs: 5_000 };
    assert.equal(timerRemainingMs(paused, 99_000), 2_500);
    const snap = snapshotTimer(started, 8_250);
    assert.equal(snap.remainingMs, 1_750);
    assert.equal(snap.running, true);
    const done = snapshotTimer(started, 10_500);
    assert.equal(done.remainingMs, 0);
    assert.equal(done.running, false);
  });
});

describe("board hub", () => {
  it("sequences ops, sends init plus access, and rejects duplicate ids", () => {
    const session = BoardSession.create("board1", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens: freshTokens() });
    const ownerSock = sock();
    const owner = session.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    assert.equal(owner.role, "edit");
    assert.equal((ownerSock.inbox[0] as { t: string }).t, "init");
    assert.equal((ownerSock.inbox[1] as { t: string; role: string }).t, "access");
    const sticky = makeSticky(40, 40, 1, "A");
    session.handle(owner, { t: "obj:add", object: sticky });
    assert.equal(session.rev, 1);
    assert.equal(session.board.objects.length, 1);
    session.handle(owner, { t: "obj:add", object: sticky });
    const reject = ownerSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { error: string };
    assert.equal(reject.error, "duplicate id");
  });

  it("keeps concurrent edits to different keys and objects, LWW on the same key", () => {
    const session = BoardSession.create("board2", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens: freshTokens() });
    const owner = session.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guest = session.connect(sock(), { t: "hello", sid: "guest1", name: "Guest", token: session.tokens.edit });
    const a = makeSticky(10, 10, 1, "A");
    const b = makeSticky(200, 10, 2, "B");
    session.handle(owner, { t: "obj:add", object: a });
    session.handle(owner, { t: "obj:add", object: b });
    session.handle(owner, { t: "obj:update", id: a.id, patch: { fill: "#a7ffeb" } });
    session.handle(guest, { t: "obj:update", id: a.id, patch: { text: "Hello" } });
    session.handle(guest, { t: "obj:move", id: b.id, x: 260, y: 80 });
    const left = session.board.objects.find((obj) => obj.id === a.id)!;
    const right = session.board.objects.find((obj) => obj.id === b.id)!;
    assert.equal(left.type === "sticky" && left.fill, "#a7ffeb");
    assert.equal(left.type === "sticky" && left.text, "Hello");
    assert.equal(right.x, 260);
    assert.equal(right.y, 80);
    session.handle(owner, { t: "obj:move", ids: [a.id], dx: 15, dy: 0 });
    session.handle(guest, { t: "obj:move", ids: [a.id], dx: 40, dy: 5 });
    const moved = session.board.objects.find((obj) => obj.id === a.id)!;
    assert.equal(moved.x, 10 + 15 + 40);
    assert.equal(moved.y, 10 + 5);
  });

  it("lets delete win over a concurrent update and detaches connectors", () => {
    const session = BoardSession.create("board3", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens: freshTokens() });
    const owner = session.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guest = session.connect(sock(), { t: "hello", sid: "guest1", name: "Guest", token: session.tokens.edit });
    const a = makeSticky(10, 10, 1, "A");
    const b = makeSticky(220, 10, 2, "B");
    const conn = makeConnector({ t: "anchor", id: a.id, anchor: "right" }, { t: "anchor", id: b.id, anchor: "left" }, 3);
    session.handle(owner, { t: "obj:add", object: a });
    session.handle(owner, { t: "obj:add", object: b });
    session.handle(owner, { t: "conn:add", object: conn });
    session.handle(guest, { t: "obj:update", id: a.id, patch: { fill: "#ffffff" } });
    session.handle(owner, { t: "obj:delete", ids: [a.id] });
    session.handle(guest, { t: "obj:update", id: a.id, patch: { text: "gone" } });
    assert.equal(session.board.objects.some((obj) => obj.id === a.id), false);
    const leftover = session.board.objects.find((obj) => obj.id === conn.id);
    assert.ok(leftover && leftover.type === "connector");
    if (leftover && leftover.type === "connector") {
      assert.equal(leftover.from.t, "point");
      assert.equal(leftover.to.t, "anchor");
    }
  });

  it("hub-sequences z-order and reparent, and a frame move carries children", () => {
    const session = BoardSession.create("board4", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens: freshTokens() });
    const owner = session.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const a = makeSticky(40, 40, 1, "A");
    const b = makeSticky(80, 80, 2, "B");
    session.handle(owner, { t: "obj:add", object: a });
    session.handle(owner, { t: "obj:add", object: b });
    session.handle(owner, { t: "obj:order", ids: [a.id], where: "front" });
    const za = session.board.objects.find((obj) => obj.id === a.id)!.z;
    const zb = session.board.objects.find((obj) => obj.id === b.id)!.z;
    assert.equal(za > zb, true);
    session.handle(owner, {
      t: "obj:add",
      object: { type: "frame", id: "frm-test-01", x: 0, y: 0, w: 320, h: 240, z: 0, title: "Frame", order: 1 },
    });
    session.handle(owner, { t: "obj:reparent", ids: [a.id, b.id], frame: "frm-test-01" });
    assert.equal(session.board.objects.find((obj) => obj.id === a.id)!.frameId, "frm-test-01");
    const before = session.board.objects.find((obj) => obj.id === a.id)!;
    const start = { x: before.x, y: before.y };
    session.handle(owner, { t: "obj:move", ids: ["frm-test-01"], dx: 30, dy: 12 });
    const after = session.board.objects.find((obj) => obj.id === a.id)!;
    assert.equal(after.x, start.x + 30);
    assert.equal(after.y, start.y + 12);
  });

  it("comment role rejects object mutations and view rejects comments; resolve is owner-only", () => {
    const tokens = freshTokens();
    const session = BoardSession.create("board5", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens });
    const owner = session.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const sticky = makeSticky(20, 20, 1, "A");
    session.handle(owner, { t: "obj:add", object: sticky });
    const commentSock = sock();
    const commenter = session.connect(commentSock, { t: "hello", sid: "c1", name: "Casey", token: tokens.comment });
    assert.equal(commenter.role, "comment");
    session.handle(commenter, { t: "obj:update", id: sticky.id, patch: { text: "Hacked" } });
    const reject = commentSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { reason: string };
    assert.equal(reject.reason, "comment only");
    session.handle(commenter, { t: "comment:add", id: "cmtguest1", text: "Looks good", x: 30, y: 30, obj: sticky.id });
    assert.equal(session.threads.length, 1);
    session.handle(commenter, { t: "comment:resolve", id: "cmtguest1", resolved: true });
    assert.equal(session.threads[0].resolved, false);
    const editSock = sock();
    const editor = session.connect(editSock, { t: "hello", sid: "e1", name: "Editor", token: tokens.edit });
    session.handle(editor, { t: "comment:resolve", id: "cmtguest1", resolved: true });
    const ownerOnly = editSock.inbox.find((msg) => (msg as { t: string; reason?: string }).t === "reject" && (msg as { reason?: string }).reason === "owner only") as { reason: string };
    assert.equal(ownerOnly.reason, "owner only");
    assert.equal(session.threads[0].resolved, false);
    const viewSock = sock();
    const viewer = session.connect(viewSock, { t: "hello", sid: "v1", name: "Viewer", token: tokens.view });
    session.handle(viewer, { t: "comment:add", id: "cmtview01", text: "Nope", x: 10, y: 10 });
    const viewReject = viewSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { reason: string };
    assert.equal(viewReject.reason, "view only");
    session.handle(owner, { t: "comment:resolve", id: "cmtguest1", resolved: true });
    assert.equal(session.threads[0].resolved, true);
  });

  it("enforces spotlight and timer as edit-only and allows follow, chat, and react for every role", () => {
    const tokens = freshTokens();
    const session = BoardSession.create("board6", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens });
    const ownerSock = sock();
    const owner = session.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const commentSock = sock();
    const commenter = session.connect(commentSock, { t: "hello", sid: "c1", name: "Casey", token: tokens.comment });
    const viewSock = sock();
    const viewer = session.connect(viewSock, { t: "hello", sid: "v1", name: "Viewer", token: tokens.view });

    session.handle(commenter, { t: "spotlight", view: { x: 10, y: 20, zoom: 1.2 } });
    assert.equal((commentSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { reason: string }).reason, "comment only");
    session.handle(viewer, { t: "spotlight", view: { x: 10, y: 20, zoom: 1.2 } });
    assert.equal((viewSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { reason: string }).reason, "view only");
    session.handle(viewer, { t: "timer:start", seconds: 30 });
    assert.equal((viewSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { reason: string }).reason, "view only");
    session.handle(commenter, { t: "timer:pause" });
    assert.equal((commentSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { reason: string }).reason, "comment only");

    session.handle(viewer, { t: "follow", sid: "owner1" });
    session.handle(commenter, { t: "chat", text: "hello from comment" });
    session.handle(viewer, { t: "react", emoji: "🎉" });
    assert.equal(session.conns.find((item) => item.sid === "v1")?.follow, "owner1");
    assert.equal(ownerSock.inbox.some((msg) => (msg as { t: string; text?: string }).t === "chat" && (msg as { text?: string }).text === "hello from comment"), true);
    assert.equal(ownerSock.inbox.some((msg) => (msg as { t: string; emoji?: string }).t === "react" && (msg as { emoji?: string }).emoji === "🎉"), true);

    session.handle(owner, { t: "spotlight", view: { x: 40, y: 50, zoom: 1.5 } });
    assert.equal(viewSock.inbox.some((msg) => (msg as { t: string }).t === "spotlight"), true);
    session.handle(owner, { t: "timer:start", seconds: 12 });
    assert.equal(session.timer.running, true);
    const lateSock = sock();
    session.connect(lateSock, { t: "hello", sid: "late1", name: "Late", token: tokens.view });
    const init = lateSock.inbox.find((msg) => (msg as { t: string }).t === "init") as { timer: { remainingMs: number; running: boolean } };
    assert.equal(init.timer.running, true);
    assert.equal(init.timer.remainingMs <= 12_000, true);
    assert.equal(init.timer.remainingMs > 10_000, true);
  });

  it("clamps chat to 80 characters, rate-limits react, and never stores workshop state on the board", () => {
    const session = BoardSession.create("board7", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens: freshTokens() });
    const ownerSock = sock();
    const owner = session.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const guestSock = sock();
    const guest = session.connect(guestSock, { t: "hello", sid: "g1", name: "Guest", token: session.tokens.edit });
    const long = "x".repeat(120);
    session.handle(guest, { t: "chat", text: long });
    const chat = ownerSock.inbox.find((msg) => (msg as { t: string }).t === "chat") as { text: string };
    assert.equal(chat.text.length, 80);
    session.handle(guest, { t: "react", emoji: "👍" });
    session.handle(guest, { t: "react", emoji: "❤️" });
    const reacts = ownerSock.inbox.filter((msg) => (msg as { t: string }).t === "react");
    assert.equal(reacts.length, 1);
    session.handle(owner, { t: "timer:start", seconds: 9 });
    session.handle(owner, { t: "follow", sid: "g1" });
    const saved = session.guestRecord();
    const raw = JSON.stringify(saved);
    assert.equal(raw.includes("timer"), false);
    assert.equal(raw.includes("hello"), false);
    assert.equal(session.board.objects.length, 0);
    assert.equal("timer" in saved, false);
  });

  it("enforces editor-only votes, budget, frame scope, and per-session ballots", () => {
    const tokens = freshTokens();
    const session = BoardSession.create("board8", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens });
    const owner = session.connect(sock(), { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const editorSock = sock();
    const editor = session.connect(editorSock, { t: "hello", sid: "ed1", name: "Editor", token: tokens.edit });
    const editor2 = session.connect(sock(), { t: "hello", sid: "ed2", name: "Editor Two", token: tokens.edit });
    const commentSock = sock();
    const commenter = session.connect(commentSock, { t: "hello", sid: "c1", name: "Casey", token: tokens.comment });
    const viewSock = sock();
    const viewer = session.connect(viewSock, { t: "hello", sid: "v1", name: "Viewer", token: tokens.view });

    const inside = makeSticky(40, 40, 1, "In");
    const outside = makeSticky(420, 40, 2, "Out");
    session.handle(owner, { t: "obj:add", object: inside });
    session.handle(owner, { t: "obj:add", object: outside });
    session.handle(owner, {
      t: "obj:add",
      object: { type: "frame", id: "frm-vote-01", x: 0, y: 0, w: 280, h: 240, z: 0, title: "Sprint", order: 1 },
    });
    session.handle(owner, { t: "obj:reparent", ids: [inside.id], frame: "frm-vote-01" });

    session.handle(commenter, { t: "vote:start", budget: 3 });
    assert.equal((commentSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { reason: string }).reason, "comment only");
    session.handle(viewer, { t: "vote:cast", id: "vote1", obj: inside.id, dots: 1 });
    assert.equal((viewSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { reason: string }).reason, "view only");
    session.handle(commenter, { t: "vote:end", id: "vote1" });
    assert.equal((commentSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { reason: string }).reason, "comment only");

    session.handle(owner, { t: "vote:start", id: "vote-scope", budget: 3, scope: "frm-vote-01" });
    session.handle(editor, { t: "vote:cast", id: "vote-scope", obj: outside.id, dots: 1 });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { error: string }).error, "outside vote scope");
    session.handle(editor, { t: "vote:cast", id: "vote-scope", obj: inside.id, dots: 3 });
    session.handle(editor, { t: "vote:cast", id: "vote-scope", obj: inside.id, dots: 4 });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { error: string }).error, "vote budget exceeded");
    session.handle(editor2, { t: "vote:cast", id: "vote-scope", obj: inside.id, dots: 2 });
    const voted = session.board.objects.find((obj) => obj.id === inside.id)!;
    assert.equal(voted.votes?.["v.vote-scope:ed1"], 3);
    assert.equal(voted.votes?.["v.vote-scope:ed2"], 2);
    session.handle(owner, { t: "vote:end", id: "vote-scope" });

    session.handle(owner, { t: "vote:start", id: "vote-two", budget: 3 });
    session.handle(editor, { t: "vote:cast", id: "vote-two", obj: inside.id, dots: 1 });
    const again = session.board.objects.find((obj) => obj.id === inside.id)!;
    assert.equal(again.votes?.["v.vote-scope:ed1"], 3);
    assert.equal(again.votes?.["v.vote-two:ed1"], 1);
    const saved = session.guestRecord();
    assert.equal(saved.board.voteSessions?.some((item) => item.id === "vote-two" && item.state === "open"), true);
    assert.equal(saved.board.objects.find((obj) => obj.id === inside.id)?.votes?.["v.vote-scope:ed2"], 2);
  });

  it("accepts a signed freeze with pieceCid, rejects bad signatures, restores snapshots, and owner-locks the board", async () => {
    const tokens = freshTokens();
    const session = BoardSession.create("board9", { title: "Sketch", rev: 0, board: blankBoard("Sketch"), tokens });
    const ownerSock = sock();
    const owner = session.connect(ownerSock, { t: "hello", sid: "owner1", name: "Owner", owner: true });
    const editorSock = sock();
    const editor = session.connect(editorSock, { t: "hello", sid: "ed1", name: "Editor", token: tokens.edit });
    const commentSock = sock();
    const commenter = session.connect(commentSock, { t: "hello", sid: "c1", name: "Casey", token: tokens.comment });
    const sticky = makeSticky(20, 20, 1, "Frozen");
    await session.handle(owner, { t: "obj:add", object: sticky });

    await session.handle(commenter, { t: "freeze:append", freeze: { id: "nope" } });
    assert.equal((commentSock.inbox.find((msg) => (msg as { t: string }).t === "reject") as { reason: string }).reason, "comment only");

    const freeze = await freezeBoard(session.board, signerFromPrivateKey(KEY, "wallet", "Ada"), { timestamp: 42, purpose: "Ship" }, HOST);
    await session.handle(editor, { t: "freeze:append", freeze: { ...freeze, pieceCid: "" } });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { error: string }).error, "pieceCid required");

    const noCid = { ...freeze, pieceCid: "x" };
    await session.handle(editor, { t: "freeze:append", freeze: noCid });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { error: string }).error, "invalid signature");

    await session.handle(editor, { t: "freeze:append", freeze: { ...freeze, signature: "0x" + "11".repeat(65) } });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { error: string }).error, "invalid signature");

    await session.handle(editor, { t: "freeze:append", freeze });
    assert.equal(session.board.freezes?.length, 1);
    assert.equal(session.board.freezes?.[0]?.pieceCid, "bafyHubPieceCid");
    assert.equal(await verifyFreeze(session.board, session.board.freezes![0]!), "Valid");

    await session.handle(editor, { t: "obj:update", id: sticky.id, patch: { text: "Changed" } });
    assert.equal(await verifyFreeze(session.board, session.board.freezes![0]!), "Modified after signing");

    await session.handle(commenter, { t: "freeze:restore", id: freeze.id });
    assert.equal((commentSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { reason: string }).reason, "comment only");
    await session.handle(editor, { t: "freeze:restore", id: freeze.id });
    const restored = session.board.objects.find((obj) => obj.id === sticky.id);
    assert.equal(restored?.type === "sticky" && restored.text, "Frozen");
    assert.equal(await verifyFreeze(session.board, session.board.freezes![0]!), "Valid");

    await session.handle(editor, { t: "board:lock", locked: true });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { reason: string }).reason, "owner only");
    await session.handle(owner, { t: "board:lock", locked: true });
    assert.equal(session.board.lockedByOwner, true);
    await session.handle(editor, { t: "obj:update", id: sticky.id, patch: { text: "Nope" } });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { reason: string }).reason, "board locked");
    await session.handle(editor, { t: "title", title: "Hacked" });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { reason: string }).reason, "board locked");
    await session.handle(editor, { t: "freeze:restore", id: freeze.id });
    assert.equal((editorSock.inbox.filter((msg) => (msg as { t: string }).t === "reject").at(-1) as { reason: string }).reason, "board locked");
    await session.handle(owner, { t: "obj:update", id: sticky.id, patch: { text: "Owner edit" } });
    assert.equal(session.board.objects.find((obj) => obj.id === sticky.id)?.type === "sticky" && session.board.objects.find((obj) => obj.id === sticky.id)?.text, "Owner edit");
    await session.handle(owner, { t: "board:lock", locked: false });
    assert.equal(session.board.lockedByOwner, undefined);
    await session.handle(editor, { t: "obj:update", id: sticky.id, patch: { text: "Unlocked" } });
    const unlocked = session.board.objects.find((obj) => obj.id === sticky.id);
    assert.equal(unlocked?.type === "sticky" && unlocked.text, "Unlocked");
  });
});
