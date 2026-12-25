import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankBoard, groupIntoFrame, makeSticky } from "../src/model.ts";
import { castVote, endVote, objectVoteTotal, remainingDots, startVote, voteResults } from "../src/voting.ts";

describe("dot voting", () => {
  it("enforces a per-editor budget and allows removing dots", () => {
    const board = blankBoard();
    const sticky = makeSticky(20, 20, 1, "A");
    board.objects.push(sticky);
    const started = startVote(board, { by: "owner", budget: 3 });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.equal(castVote(board, "ed1", { id: started.session.id, obj: sticky.id, dots: 3 }).ok, true);
    const over = castVote(board, "ed1", { id: started.session.id, obj: sticky.id, dots: 4 });
    assert.equal(over.ok, false);
    if (!over.ok) assert.equal(over.error, "vote budget exceeded");
    assert.equal(objectVoteTotal(sticky, started.session.id), 3);
    assert.equal(castVote(board, "ed1", { id: started.session.id, obj: sticky.id, dots: 2 }).ok, true);
    assert.equal(remainingDots(board, started.session, "ed1"), 1);
  });

  it("rejects votes outside a frame scope", () => {
    const board = blankBoard();
    const inside = makeSticky(40, 40, 1, "In");
    const outside = makeSticky(400, 40, 2, "Out");
    board.objects.push(inside, outside);
    const frame = groupIntoFrame(board, [inside.id], "Sprint");
    assert.ok(frame);
    const started = startVote(board, { by: "owner", budget: 3, scope: frame!.id });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const blocked = castVote(board, "ed1", { id: started.session.id, obj: outside.id, dots: 1 });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.error, "outside vote scope");
    assert.equal(castVote(board, "ed1", { id: started.session.id, obj: inside.id, dots: 1 }).ok, true);
  });

  it("keeps per-session ballot keys so two sessions and two editors both count", () => {
    const board = blankBoard();
    const sticky = makeSticky(20, 20, 1, "A");
    board.objects.push(sticky);
    const first = startVote(board, { by: "owner", budget: 3, id: "vote-a" });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(castVote(board, "ed1", { id: "vote-a", obj: sticky.id, dots: 2 }).ok, true);
    assert.equal(castVote(board, "ed2", { id: "vote-a", obj: sticky.id, dots: 1 }).ok, true);
    assert.equal(objectVoteTotal(sticky, "vote-a"), 3);
    assert.equal(sticky.votes?.["v.vote-a:ed1"], 2);
    assert.equal(sticky.votes?.["v.vote-a:ed2"], 1);
    assert.equal(endVote(board, "vote-a").ok, true);
    const second = startVote(board, { by: "owner", budget: 3, id: "vote-b" });
    assert.equal(second.ok, true);
    assert.equal(castVote(board, "ed1", { id: "vote-b", obj: sticky.id, dots: 3 }).ok, true);
    assert.equal(objectVoteTotal(sticky, "vote-a"), 3);
    assert.equal(objectVoteTotal(sticky, "vote-b"), 3);
    const ended = board.voteSessions!.find((session) => session.id === "vote-b")!;
    const ranked = voteResults(board, ended);
    assert.equal(ranked[0]?.votes, 3);
  });
});
