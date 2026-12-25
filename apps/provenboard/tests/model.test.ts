import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BOARD_MIME,
  blankBoard,
  canonicalBoard,
  groupIntoFrame,
  makeConnector,
  makeShape,
  makeSticky,
  moveObjects,
  objectsInFrame,
  parseBoard,
  sanitizeBoard,
  serializeBoard,
  validateBoard,
} from "../src/model.ts";
import { rerouteConnectors, routeConnector } from "../src/connectors.ts";

describe("board model", () => {
  it("blank board matches the .psboard v1 schema", () => {
    const board = blankBoard("Sketch");
    assert.equal(board.v, 1);
    assert.equal(board.type, "board");
    assert.equal(board.title, "Sketch");
    assert.deepEqual(board.objects, []);
    assert.equal(validateBoard(board).ok, true);
    assert.equal(BOARD_MIME, "application/vnd.felaboard+json");
  });

  it("sanitizes unknown objects and canonical JSON is stable", () => {
    const raw = {
      v: 1,
      type: "board",
      title: "Clean",
      camera: { x: 10, y: 20, zoom: 1.5 },
      objects: [
        { type: "sticky", id: "b", x: 40, y: 40, w: 180, h: 180, z: 2, text: "Hi", fill: "#fde293", textSize: 16, author: "Ada" },
        { type: "nope", id: "x" },
        { type: "shape", id: "a", shape: "diamond", x: 10, y: 10, w: 80, h: 80, z: 1, fill: "#ffffff", stroke: "#202124", text: "", textSize: 16 },
      ],
    };
    const board = sanitizeBoard(raw);
    assert.equal(board.objects.length, 2);
    const json = canonicalBoard(board);
    const again = canonicalBoard(parseBoard(json));
    assert.equal(json, again);
    assert.ok(json.indexOf('"id":"a"') < json.indexOf('"id":"b"') || json.includes('"z":1'));
    const parsed = JSON.parse(json) as { objects: { id: string }[] };
    assert.deepEqual(
      parsed.objects.map((obj) => obj.id),
      ["a", "b"],
    );
    assert.equal(serializeBoard(board), json);
  });

  it("persists vote sessions and ballots but leaves them out of the freeze hash", () => {
    const board = blankBoard("Vote");
    const sticky = makeSticky(10, 10, 1, "Idea", "Ada Lovelace");
    sticky.votes = { "v.vote-1:ed1": 2, "v.vote-1:ed2": 1 };
    board.objects.push(sticky);
    board.voteSessions = [
      { id: "vote-1", by: "owner", budget: 3, state: "ended", anonymous: false, startedAt: 1, endedAt: 2 },
    ];
    const frozen = canonicalBoard(board);
    assert.equal(frozen.includes("voteSessions"), false);
    assert.equal(frozen.includes("v.vote-1"), false);
    const saved = serializeBoard(board);
    assert.equal(saved.includes("voteSessions"), true);
    assert.equal(saved.includes("v.vote-1:ed1"), true);
    const again = parseBoard(saved);
    assert.equal(again.voteSessions?.[0]?.id, "vote-1");
    const restored = again.objects[0];
    assert.equal(restored?.type === "sticky" && restored.votes?.["v.vote-1:ed2"], 1);
    assert.equal(canonicalBoard(again), frozen);
  });

  it("rejects a bad payload", () => {
    assert.equal(validateBoard({ v: 2, type: "board" }).ok, false);
    assert.equal(validateBoard({ v: 1, type: "deck" }).ok, false);
  });

  it("groups objects into a frame and moves them together", () => {
    const board = blankBoard();
    const sticky = makeSticky(40, 40, 1, "Note");
    const shape = makeShape("rect", 240, 40, 2);
    board.objects.push(sticky, shape);
    const frame = groupIntoFrame(board, [sticky.id, shape.id], "Sprint");
    assert.ok(frame);
    assert.equal(objectsInFrame(board, frame!.id).length, 2);
    const beforeSticky = { x: sticky.x, y: sticky.y };
    const beforeShape = { x: shape.x, y: shape.y };
    const beforeFrame = { x: frame!.x, y: frame!.y };
    moveObjects(board, [frame!.id], 30, 15);
    const movedSticky = board.objects.find((obj) => obj.id === sticky.id)!;
    const movedShape = board.objects.find((obj) => obj.id === shape.id)!;
    const movedFrame = board.objects.find((obj) => obj.id === frame!.id)!;
    assert.equal(movedSticky.x, beforeSticky.x + 30);
    assert.equal(movedSticky.y, beforeSticky.y + 15);
    assert.equal(movedShape.x, beforeShape.x + 30);
    assert.equal(movedFrame.x, beforeFrame.x + 30);
  });

  it("round-trips connectors and frames through canonical JSON", () => {
    const board = blankBoard("Flow");
    const a = makeShape("ellipse", 20, 20, 1);
    const b = makeShape("roundRect", 220, 40, 2);
    const connector = makeConnector({ t: "anchor", id: a.id, anchor: "right" }, { t: "anchor", id: b.id, anchor: "left" }, 3);
    board.objects.push(a, b, connector);
    rerouteConnectors(board);
    const again = parseBoard(serializeBoard(board));
    assert.equal(again.objects.length, 3);
    const con = again.objects.find((obj) => obj.type === "connector");
    assert.ok(con && con.type === "connector");
    assert.equal(con.from.t, "anchor");
    const routed = routeConnector(again, con);
    assert.ok(Number.isFinite(routed.from.x));
  });
});
