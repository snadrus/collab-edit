import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyDoc, emptyDoc } from "../src/shared/doc.ts";
import { addRowDelta, insertTableDelta, mergeCellsDelta, parseMerges, removeColumnDelta, removeRowDelta, tableAt, unmergeCellsDelta } from "../src/shared/table.ts";

function table(rows = 2, cols = 2) {
  return applyDoc(emptyDoc(), insertTableDelta(emptyDoc(), 0, rows, cols));
}

function merges(doc: ReturnType<typeof table>) {
  const rows = tableAt(doc, 0) || [];
  return rows.flatMap((row, r) => parseMerges(doc.styles[row.end]?.mg).map((m) => ({ row: r, ...m })));
}

describe("table cell merge", () => {
  it("merges right and unmerges without dropping the grid", () => {
    let doc = table();
    const rows = tableAt(doc, 0)!;
    doc = applyDoc(doc, mergeCellsDelta(doc, rows[0].cells[0].start, rows[0].cells[0].start)!);
    assert.deepEqual(merges(doc), [{ row: 0, col: 0, cs: 2, rs: 1 }]);
    assert.equal(tableAt(doc, 0)!.length, 2);
    assert.equal(tableAt(doc, 0)![0].cols, 2);
    doc = applyDoc(doc, unmergeCellsDelta(doc, 0)!);
    assert.deepEqual(merges(doc), []);
    assert.equal(tableAt(doc, 0)![0].cols, 2);
  });

  it("joins text from the covered cell into the origin", () => {
    let doc = table();
    const row = tableAt(doc, 0)![0];
    doc = applyDoc(doc, { ops: [{ t: "i", s: "A" }] });
    const shifted = tableAt(doc, 0)![0];
    doc = applyDoc(doc, { ops: [{ t: "r", n: shifted.cells[1].start }, { t: "i", s: "B" }] });
    doc = applyDoc(doc, mergeCellsDelta(doc, 0, 0)!);
    assert.match(doc.text, /^AB\u001c/);
    assert.equal(parseMerges(doc.styles[tableAt(doc, 0)![0].end]?.mg)[0].cs, 2);
    assert.ok(row);
  });

  it("merges down across rows and grows when a row is inserted inside the span", () => {
    let doc = table();
    doc = applyDoc(doc, mergeCellsDelta(doc, 0, 0, "down")!);
    assert.deepEqual(merges(doc), [{ row: 0, col: 0, cs: 1, rs: 2 }]);
    doc = applyDoc(doc, addRowDelta(doc, 0)!);
    assert.deepEqual(merges(doc), [{ row: 0, col: 0, cs: 1, rs: 3 }]);
    assert.equal(tableAt(doc, 0)!.length, 3);
    const middle = tableAt(doc, 0)![1];
    doc = applyDoc(doc, removeRowDelta(doc, middle.start)!);
    assert.deepEqual(merges(doc), [{ row: 0, col: 0, cs: 1, rs: 2 }]);
  });

  it("shrinks a horizontal merge when its covered column is removed", () => {
    let doc = table();
    doc = applyDoc(doc, mergeCellsDelta(doc, 0, 0)!);
    const covered = tableAt(doc, 0)![0].cells[1];
    doc = applyDoc(doc, removeColumnDelta(doc, covered.start)!);
    assert.deepEqual(merges(doc), []);
    assert.equal(tableAt(doc, 0)![0].cols, 1);
  });
});
