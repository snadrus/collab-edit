import assert from "node:assert/strict";
import { test } from "node:test";
import { PDF_COPY_EXT, copyExt, copyFile, copyTitle, queueCopy } from "../src/guest-copy.ts";
import { BOARD_EXT, DECK_EXT, GRID_EXT, PEN_EXT } from "../src/folder-save.ts";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
}

test("copyExt keeps existing kinds and adds pdf and board", () => {
  assert.equal(copyExt("doc"), PEN_EXT);
  assert.equal(copyExt("book"), GRID_EXT);
  assert.equal(copyExt("deck"), DECK_EXT);
  assert.equal(copyExt("pdf"), PDF_COPY_EXT);
  assert.equal(copyExt("board"), BOARD_EXT);
  assert.equal(PDF_COPY_EXT, ".pdf");
  assert.equal(BOARD_EXT, ".psboard");
});

test("pdf guest copies strip share secrets and queue under /Copies", () => {
  const store = memoryStorage();
  (globalThis as unknown as { localStorage: Storage }).localStorage = store;
  const origin = { doc: "pdf:room1", owner: "Ada", baseRev: 2, by: "Guest", at: 1 };
  const raw = JSON.stringify({
    kind: "provensign-copy",
    title: "Lease",
    tokens: { edit: "secret-token" },
    share: "nope",
    session: { title: "Lease" },
    file: "JVBERi0=",
  });
  const content = copyFile({ raw, title: "Lease", rev: 2, dirty: true }, origin);
  const parsed = JSON.parse(content) as { tokens?: unknown; share?: unknown; copyOf?: { doc: string }; file?: string };
  assert.equal(parsed.tokens, undefined);
  assert.equal(parsed.share, undefined);
  assert.equal(parsed.copyOf?.doc, "pdf:room1");
  assert.equal(parsed.file, "JVBERi0=");
  assert.equal(copyTitle("Lease"), "Lease (my copy)");
  const path = queueCopy("pdf", "room1", content, "Lease");
  assert.equal(path, "/Copies/Lease (my copy).pdf");
  const ops = JSON.parse(store.getItem("fifolders:ops") || "{}") as { ops: { id: string; path: string }[] };
  assert.equal(ops.ops[0]?.id, "copy:pdf:room1");
  assert.equal(ops.ops[0]?.path, "/Copies/Lease (my copy).pdf");
});

test("board guest copies strip share secrets and queue under /Copies", () => {
  const store = memoryStorage();
  (globalThis as unknown as { localStorage: Storage }).localStorage = store;
  const origin = { doc: "board:room1", owner: "Ada", baseRev: 2, by: "Guest", at: 1 };
  const raw = JSON.stringify({
    v: 1,
    type: "board",
    title: "Sprint",
    tokens: { edit: "secret-token" },
    share: "nope",
    objects: [],
  });
  const content = copyFile({ raw, title: "Sprint", rev: 2, dirty: true }, origin);
  const parsed = JSON.parse(content) as { tokens?: unknown; share?: unknown; copyOf?: { doc: string }; type?: string };
  assert.equal(parsed.tokens, undefined);
  assert.equal(parsed.share, undefined);
  assert.equal(parsed.copyOf?.doc, "board:room1");
  assert.equal(parsed.type, "board");
  assert.equal(copyTitle("Sprint"), "Sprint (my copy)");
  const path = queueCopy("board", "room1", content, "Sprint");
  assert.equal(path, "/Copies/Sprint (my copy).psboard");
  const ops = JSON.parse(store.getItem("fifolders:ops") || "{}") as { ops: { id: string; path: string }[] };
  assert.equal(ops.ops[0]?.id, "copy:board:room1");
  assert.equal(ops.ops[0]?.path, "/Copies/Sprint (my copy).psboard");
});
