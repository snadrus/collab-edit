import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankBoard, makeConnector, makeShape, makeSticky, makeStroke, makeText } from "../src/model.ts";
import { rerouteConnectors } from "../src/connectors.ts";
import { exportJson, exportPdf, exportSvg, importBoard } from "../src/export.ts";

function sample() {
  const board = blankBoard("Export");
  const sticky = makeSticky(40, 40, 1, "Hello");
  const rect = makeShape("rect", 240, 40, 2);
  const round = makeShape("roundRect", 240, 160, 3);
  const ellipse = makeShape("ellipse", 40, 240, 4);
  const diamond = makeShape("diamond", 240, 260, 5);
  const text = makeText(40, 400, 6, "Caption");
  const pen = makeStroke("pen", [{ x: 20, y: 20 }, { x: 60, y: 50 }, { x: 90, y: 30 }], 7, "#202124");
  const marker = makeStroke("marker", [{ x: 20, y: 80 }, { x: 80, y: 90 }], 8, "#fbbc04");
  const connector = makeConnector({ t: "anchor", id: rect.id, anchor: "right" }, { t: "anchor", id: ellipse.id, anchor: "top" }, 9);
  board.objects.push(sticky, rect, round, ellipse, diamond, text, pen, marker, connector);
  rerouteConnectors(board);
  return board;
}

describe("board export", () => {
  it("writes SVG with every object type", () => {
    const svg = exportSvg(sample());
    assert.match(svg, /^<\?xml /);
    assert.match(svg, /<svg /);
    assert.match(svg, /Hello/);
    assert.match(svg, /Caption/);
    assert.match(svg, /<path /);
    assert.match(svg, /<line /);
  });

  it("writes canonical .psboard JSON and restores every object", () => {
    const board = sample();
    const json = exportJson(board);
    const again = importBoard(json);
    assert.equal(again.title, "Export");
    assert.equal(again.objects.length, board.objects.length);
    const types = again.objects.map((obj) => obj.type).sort();
    assert.deepEqual(types, ["connector", "shape", "shape", "shape", "shape", "sticky", "stroke", "stroke", "text"]);
    const shapes = again.objects.filter((obj) => obj.type === "shape").map((obj) => (obj.type === "shape" ? obj.shape : ""));
    assert.deepEqual(shapes.sort(), ["diamond", "ellipse", "rect", "roundRect"]);
  });

  it("writes a PDF that starts with %PDF", () => {
    const bytes = exportPdf(sample());
    const text = new TextDecoder("latin1").decode(bytes);
    assert.equal(text.startsWith("%PDF"), true);
    assert.ok(bytes.length > 100);
    assert.match(text, /%%EOF/);
  });
});
