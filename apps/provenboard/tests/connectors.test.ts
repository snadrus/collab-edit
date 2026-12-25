import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankBoard, makeConnector, makeShape, moveObjects } from "../src/model.ts";
import { nearestAnchor, rerouteConnectors, routeConnector, snapEnd } from "../src/connectors.ts";

describe("smart connectors", () => {
  it("snaps to the nearest shape anchor", () => {
    const board = blankBoard();
    const shape = makeShape("rect", 100, 100, 1);
    board.objects.push(shape);
    const right = { x: shape.x + shape.w, y: shape.y + shape.h / 2 };
    const hit = nearestAnchor(board, { x: right.x + 4, y: right.y - 2 });
    assert.ok(hit);
    assert.equal(hit!.id, shape.id);
    assert.equal(hit!.anchor, "right");
    const end = snapEnd(board, { x: right.x + 3, y: right.y });
    assert.equal(end.t, "anchor");
    if (end.t === "anchor") assert.equal(end.anchor, "right");
    const free = snapEnd(board, { x: 10, y: 10 });
    assert.equal(free.t, "point");
  });

  it("re-routes when a connected object moves", () => {
    const board = blankBoard();
    const a = makeShape("rect", 40, 40, 1);
    const b = makeShape("ellipse", 280, 80, 2);
    const connector = makeConnector({ t: "anchor", id: a.id, anchor: "right" }, { t: "anchor", id: b.id, anchor: "left" }, 3);
    board.objects.push(a, b, connector);
    rerouteConnectors(board);
    const before = routeConnector(board, connector);
    moveObjects(board, [b.id], 50, 20);
    rerouteConnectors(board);
    const after = routeConnector(board, connector);
    assert.equal(after.from.x, before.from.x);
    assert.equal(after.to.x, before.to.x + 50);
    assert.equal(after.to.y, before.to.y + 20);
    const stored = board.objects.find((obj) => obj.id === connector.id)!;
    assert.ok(stored.w > 1);
  });
});
