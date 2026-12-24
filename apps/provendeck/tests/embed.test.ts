import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyBook, emptySheet } from "../../felanumio/src/ot.ts";
import {
  SNAPSHOT_BADGE,
  formatRange,
  parseRange,
  makeGridEmbed,
  refreshEmbed,
  resolveEmbed,
  snapshotFromBook,
  type GridHost,
} from "../src/embed.ts";

function sampleBook() {
  const book = emptyBook();
  const sheet = book.sheets[0];
  sheet.cells["0,0"] = { v: "Region" };
  sheet.cells["0,1"] = { v: "Sales" };
  sheet.cells["1,0"] = { v: "West" };
  sheet.cells["1,1"] = { v: "12" };
  sheet.cells["2,0"] = { v: "East" };
  sheet.cells["2,1"] = { v: "=B2+3" };
  return book;
}

describe("grid embed", () => {
  it("parses A1 ranges and snapshots a live sheet", () => {
    assert.deepEqual(parseRange("A1:B3"), { r1: 0, c1: 0, r2: 2, c2: 1 });
    assert.equal(formatRange({ r1: 0, c1: 0, r2: 2, c2: 1 }), "A1:B3");
    const snap = snapshotFromBook(sampleBook(), "Sheet1", "A1:B3", 10);
    assert.ok(snap);
    assert.deepEqual(snap.headers, ["Region", "Sales"]);
    assert.deepEqual(snap.rows[0], ["West", "12"]);
    assert.equal(snap.rows[1][0], "East");
    assert.equal(snap.rows[1][1], "15");
    assert.equal(snap.updatedAt, 10);
  });

  it("refreshes from a live source and stores the snapshot", async () => {
    const book = sampleBook();
    const host: GridHost = {
      async listWorkbooks() {
        return [{ bookId: "b1", title: "Sales", sheets: ["Sheet1"] }];
      },
      async readWorkbook() {
        return book;
      },
    };
    const obj = makeGridEmbed({ bookId: "b1", sheet: "Sheet1", range: "A1:B2" }, { headers: [], rows: [], updatedAt: 0 }, { x: 0, y: 0, w: 100, h: 80, z: 1 });
    const refreshed = await refreshEmbed(host, obj);
    assert.equal(refreshed.live, true);
    assert.equal(refreshed.mode, "live");
    assert.deepEqual(refreshed.snapshot.headers, ["Region", "Sales"]);
    assert.deepEqual(refreshed.snapshot.rows, [["West", "12"]]);
    book.sheets[0].cells["1,1"] = { v: "99" };
    const again = await refreshEmbed(host, { ...obj, snapshot: refreshed.snapshot });
    assert.deepEqual(again.snapshot.rows, [["West", "99"]]);
  });

  it("falls back to the cached snapshot when the source is unreadable", async () => {
    const cached = snapshotFromBook(sampleBook(), "Sheet1", "A1:B2", 5)!;
    const obj = makeGridEmbed({ bookId: "missing", sheet: "Sheet1", range: "A1:B2" }, cached, { x: 0, y: 0, w: 100, h: 80, z: 1 });
    const host: GridHost = {
      async listWorkbooks() {
        return [];
      },
      async readWorkbook() {
        return null;
      },
    };
    const resolved = await resolveEmbed(host, obj);
    assert.equal(resolved.live, false);
    assert.equal(resolved.badge, SNAPSHOT_BADGE);
    assert.deepEqual(resolved.snapshot.headers, ["Region", "Sales"]);
    const refreshed = await refreshEmbed(host, obj);
    assert.equal(refreshed.live, false);
    assert.equal(refreshed.mode, "snapshot");
    assert.deepEqual(refreshed.snapshot.rows, cached.rows);
  });

  it("ignores unused empty sheets without throwing", () => {
    const book = emptyBook();
    book.sheets.push(emptySheet("s2", "Other"));
    assert.equal(snapshotFromBook(book, "Missing", "A1:B2"), null);
  });
});
