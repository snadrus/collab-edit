import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { authorInitials, clusterStickies, dropSticky, nextStickyBeside } from "../src/brainstorm.ts";
import { blankBoard, objectsInFrame } from "../src/model.ts";

describe("brainstorm capture and clusters", () => {
  it("builds author initials from a display name", () => {
    assert.equal(authorInitials("Ada Lovelace"), "AL");
    assert.equal(authorInitials("Owner"), "OW");
    assert.equal(authorInitials("  Bea  Guest "), "BG");
    assert.equal(authorInitials(""), "");
  });

  it("places the next sticky beside the one just committed", () => {
    const board = blankBoard();
    const first = dropSticky(board, { x: 200, y: 200 }, "Ada Lovelace");
    first.text = "One";
    const second = nextStickyBeside(board, first, "Ada Lovelace");
    assert.equal(second.x, first.x + first.w + 16);
    assert.equal(second.y, first.y);
    assert.equal(second.author, "Ada Lovelace");
    assert.equal(board.objects.length, 2);
  });

  it("clusters selected stickies into a labeled frame", () => {
    const board = blankBoard();
    const a = dropSticky(board, { x: 80, y: 80 }, "Ada");
    const b = dropSticky(board, { x: 400, y: 260 }, "Bea");
    const c = dropSticky(board, { x: 120, y: 420 }, "Cy");
    a.text = "A";
    b.text = "B";
    c.text = "C";
    const frame = clusterStickies(board, [a.id, b.id, c.id], "Cluster");
    assert.ok(frame);
    assert.equal(frame!.title, "Cluster");
    assert.equal(frame!.type, "frame");
    assert.equal(objectsInFrame(board, frame!.id).length, 3);
    const kids = objectsInFrame(board, frame!.id);
    const xs = [...new Set(kids.map((obj) => obj.x))].sort((left, right) => left - right);
    assert.equal(xs.length, 2);
    assert.equal(xs[1]! - xs[0]!, 196);
    for (const kid of kids) assert.equal(kid.frameId, frame!.id);
  });
});
