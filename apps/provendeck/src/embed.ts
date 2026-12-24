import { type Book, type Sheet, cellKey } from "../../felanumio/src/ot.ts";
import { a1ToIndex, colToIndex, displayValue, evaluate, indexToCol, type GridRead } from "../../felanumio/src/formula.ts";
import { type GridEmbedObject, type GridSnapshot, type GridSource, newId } from "./model.ts";

export const SNAPSHOT_BADGE = "Showing saved snapshot (source unavailable)";

export interface WorkbookRef {
  bookId?: string;
  path?: string;
  cid?: string;
  title: string;
  sheets: string[];
}

export interface GridHost {
  listWorkbooks(): Promise<WorkbookRef[]>;
  readWorkbook(source: GridSource): Promise<Book | null>;
}

export interface RangeBox {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export function parseRange(range: string): RangeBox | null {
  const raw = range.trim().toUpperCase();
  if (!raw) return null;
  const parts = raw.split(":");
  const start = parseA1(parts[0] || "");
  const end = parseA1(parts[1] || parts[0] || "");
  if (!start || !end) return null;
  return {
    r1: Math.min(start.r, end.r),
    c1: Math.min(start.c, end.c),
    r2: Math.max(start.r, end.r),
    c2: Math.max(start.c, end.c),
  };
}

function parseA1(token: string): { r: number; c: number } | null {
  const hit = a1ToIndex(token);
  if (hit) return hit;
  const m = /^([A-Z]+)(\d+)$/.exec(token);
  if (!m) return null;
  return { r: Number(m[2]) - 1, c: colToIndex(m[1]) };
}

export function formatRange(box: RangeBox): string {
  return indexToCol(box.c1) + (box.r1 + 1) + ":" + indexToCol(box.c2) + (box.r2 + 1);
}

function sheetOf(book: Book, name: string): Sheet | undefined {
  return book.sheets.find((sheet) => sheet.name === name) || book.sheets.find((sheet) => sheet.id === name);
}

function gridRead(book: Book): GridRead {
  return {
    raw(sheet, r, c) {
      const found = sheetOf(book, sheet);
      return found?.cells[cellKey(r, c)]?.v || "";
    },
    sheets() {
      return book.sheets.map((sheet) => sheet.name);
    },
    format(sheet, r, c) {
      return sheetOf(book, sheet)?.cells[cellKey(r, c)]?.style?.format;
    },
  };
}

function cellText(book: Book, sheet: Sheet, r: number, c: number): string {
  const raw = sheet.cells[cellKey(r, c)]?.v || "";
  if (!raw) return "";
  if (!raw.startsWith("=")) return raw;
  try {
    const value = evaluate(gridRead(book), sheet.name, raw, [], { r, c });
    return displayValue(value, sheet.cells[cellKey(r, c)]?.style?.format || "general", sheet.cells[cellKey(r, c)]?.style?.numFmt);
  } catch {
    return raw;
  }
}

export function snapshotFromBook(book: Book, sheetName: string, range: string, updatedAt = Date.now()): GridSnapshot | null {
  const sheet = sheetOf(book, sheetName);
  const box = parseRange(range);
  if (!sheet || !box) return null;
  const headers: string[] = [];
  for (let c = box.c1; c <= box.c2; c++) headers.push(cellText(book, sheet, box.r1, c));
  const rows: string[][] = [];
  for (let r = box.r1 + 1; r <= box.r2; r++) {
    const row: string[] = [];
    for (let c = box.c1; c <= box.c2; c++) row.push(cellText(book, sheet, r, c));
    rows.push(row);
  }
  if (box.r1 === box.r2) {
    return { headers, rows: [], updatedAt };
  }
  return { headers, rows, updatedAt };
}

export function emptySnapshot(updatedAt = Date.now()): GridSnapshot {
  return { headers: [], rows: [], updatedAt };
}

export function makeGridEmbed(source: GridSource, snapshot: GridSnapshot, box: { x: number; y: number; w: number; h: number; z: number }): GridEmbedObject {
  return {
    type: "grid-embed",
    id: newId("grid"),
    ...box,
    source,
    snapshot,
    mode: "live",
  };
}

export async function readLiveSnapshot(host: GridHost, source: GridSource): Promise<GridSnapshot | null> {
  try {
    const book = await host.readWorkbook(source);
    if (!book) return null;
    return snapshotFromBook(book, source.sheet, source.range);
  } catch {
    return null;
  }
}

export interface ResolvedEmbed {
  snapshot: GridSnapshot;
  live: boolean;
  badge: string;
  updatedAt: number;
}

/** Live range when the workbook is readable; otherwise the cached snapshot. */
export async function resolveEmbed(host: GridHost, obj: GridEmbedObject): Promise<ResolvedEmbed> {
  if (obj.mode === "snapshot") {
    return { snapshot: obj.snapshot, live: false, badge: SNAPSHOT_BADGE, updatedAt: obj.snapshot.updatedAt };
  }
  const live = await readLiveSnapshot(host, obj.source);
  if (live) {
    return { snapshot: live, live: true, badge: "", updatedAt: live.updatedAt };
  }
  return { snapshot: obj.snapshot, live: false, badge: SNAPSHOT_BADGE, updatedAt: obj.snapshot.updatedAt };
}

export async function refreshEmbed(host: GridHost, obj: GridEmbedObject): Promise<{ snapshot: GridSnapshot; mode: "live" | "snapshot"; live: boolean }> {
  const live = await readLiveSnapshot(host, obj.source);
  if (live) return { snapshot: live, mode: "live", live: true };
  return { snapshot: obj.snapshot, mode: "snapshot", live: false };
}

export function snapshotTable(snapshot: GridSnapshot): { headers: string[]; rows: string[][] } {
  return { headers: snapshot.headers.slice(), rows: snapshot.rows.map((row) => row.slice()) };
}

export function formatUpdatedAt(at: number): string {
  if (!at) return "";
  try {
    return new Date(at).toLocaleString();
  } catch {
    return String(at);
  }
}
