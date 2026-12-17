import { type Attrs, type Delta, CELL, ROW, chop, isBreak } from "./delta.ts";
import { type CharStyle, type Doc, paraBounds } from "./doc.ts";

export interface TableCell {
  /** Inclusive start of the cell's text. */
  start: number;
  /** Index of the following CELL, or of the row break when this is the last cell. */
  end: number;
}

export interface TableRow {
  start: number;
  /** Index of the ROW character. */
  end: number;
  cols: number;
  cells: TableCell[];
}

export function cellsOf(doc: Doc, start: number, end: number): TableCell[] {
  const cells: TableCell[] = [];
  let s = start;
  for (let i = start; i <= end; i++) {
    if (doc.text[i] === CELL) {
      cells.push({ start: s, end: i });
      s = i + 1;
    } else if (i === end) {
      cells.push({ start: s, end: i });
    }
  }
  return cells;
}

export function tableRowAt(doc: Doc, index: number): TableRow | null {
  if (!doc.text.length) return null;
  const bounds = paraBounds(doc, index);
  if (doc.text[bounds.end] !== ROW) return null;
  const cols = doc.styles[bounds.end]?.cols || cellsOf(doc, bounds.start, bounds.end).length;
  return { start: bounds.start, end: bounds.end, cols, cells: cellsOf(doc, bounds.start, bounds.end) };
}

export function tableAt(doc: Doc, index: number): TableRow[] | null {
  const row = tableRowAt(doc, index);
  if (!row) return null;
  const rows = [row];
  let s = row.start;
  while (s > 0 && doc.text[s - 1] === ROW) {
    const prev = tableRowAt(doc, s - 1);
    if (!prev) break;
    rows.unshift(prev);
    s = prev.start;
  }
  let e = row.end;
  while (e + 1 < doc.text.length) {
    const next = tableRowAt(doc, e + 1);
    if (!next) break;
    rows.push(next);
    e = next.end;
  }
  return rows;
}

function rowAttrs(cols: number, from?: CharStyle): Attrs {
  const attrs: Attrs = { h: "normal", align: "left", cols };
  if (from?.bw != null) attrs.bw = from.bw;
  if (from?.bc) attrs.bc = from.bc;
  if (from?.pad != null) attrs.pad = from.pad;
  if (from?.bg) attrs.bg = from.bg;
  if (from?.va && from.va !== "top") attrs.va = from.va;
  return attrs;
}

function paraBreakAttrs(doc: Doc, index: number): Attrs {
  const prev = doc.styles[paraBounds(doc, index).end] || {};
  const attrs: Attrs = { h: prev.h || "normal", align: prev.align || "left" };
  if (prev.list) attrs.list = prev.list;
  if (prev.lv) attrs.lv = prev.lv;
  if (prev.ind) attrs.ind = prev.ind;
  if (prev.lh) attrs.lh = prev.lh;
  if (prev.check) attrs.check = true;
  return attrs;
}

/** Insert a table as its own block. Text before the caret stays in the previous paragraph. */
export function insertTableDelta(doc: Doc, at: number, rows: number, cols: number): Delta {
  const r = Math.max(1, Math.min(8, rows | 0));
  const c = Math.max(1, Math.min(8, cols | 0));
  const chunk = CELL.repeat(c - 1) + ROW;
  let body = "";
  for (let i = 0; i < r; i++) body += chunk;
  const start = Math.max(0, Math.min(at, Math.max(0, doc.text.length - 1)));
  const needBreak = start > 0 && !isBreak(doc.text[start - 1]);
  const ops = [];
  if (start > 0) ops.push({ t: "r" as const, n: start });
  if (needBreak) ops.push({ t: "i" as const, s: "\n", a: paraBreakAttrs(doc, start) });
  ops.push({ t: "i" as const, s: body, a: rowAttrs(c) });
  if (doc.text[start] === "\n" || doc.text[start] === "\f") {
    ops.push({ t: "r" as const, n: 1, a: { h: "normal", list: null, lv: null, check: null, hr: null, cols: null } });
  }
  return chop(ops);
}

export function addRowDelta(doc: Doc, index: number): Delta | null {
  const row = tableRowAt(doc, index);
  if (!row) return null;
  const rows = tableAt(doc, index) || [row];
  const rIndex = rows.findIndex((item) => item.end === row.end);
  const chunk = CELL.repeat(Math.max(0, row.cols - 1)) + ROW;
  const at = row.end + 1;
  const ops = [];
  let cursor = 0;
  rows.forEach((item, r) => {
    const prev = parseMerges(doc.styles[item.end]?.mg);
    const next = growMerges(prev, r, rIndex + 1);
    if (mergeLabel(next) === mergeLabel(prev)) return;
    if (item.end > cursor) ops.push({ t: "r" as const, n: item.end - cursor });
    ops.push({ t: "r" as const, n: 1, a: { mg: mergeLabel(next) } });
    cursor = item.end + 1;
  });
  if (at > cursor) ops.push({ t: "r" as const, n: at - cursor });
  ops.push({ t: "i" as const, s: chunk, a: rowAttrs(row.cols, doc.styles[row.end]) });
  return chop(ops);
}

export function removeRowDelta(doc: Doc, index: number): Delta | null {
  const row = tableRowAt(doc, index);
  if (!row) return null;
  const rows = tableAt(doc, index) || [row];
  const rIndex = rows.findIndex((item) => item.end === row.end);
  const ops = [];
  let cursor = 0;
  rows.forEach((item, r) => {
    if (item.end >= row.end) return;
    const prev = parseMerges(doc.styles[item.end]?.mg);
    const next = shrinkMergesRow(prev, r, rIndex);
    if (mergeLabel(next) === mergeLabel(prev)) return;
    if (item.end > cursor) ops.push({ t: "r" as const, n: item.end - cursor });
    ops.push({ t: "r" as const, n: 1, a: { mg: mergeLabel(next) } });
    cursor = item.end + 1;
  });
  if (row.start > cursor) ops.push({ t: "r" as const, n: row.start - cursor });
  ops.push({ t: "d" as const, n: row.end - row.start + 1 });
  cursor = row.end + 1;
  rows.forEach((item, r) => {
    if (item.end <= row.end) return;
    const prev = parseMerges(doc.styles[item.end]?.mg);
    const next = shrinkMergesRow(prev, r, rIndex);
    if (mergeLabel(next) === mergeLabel(prev)) return;
    if (item.end > cursor) ops.push({ t: "r" as const, n: item.end - cursor });
    ops.push({ t: "r" as const, n: 1, a: { mg: mergeLabel(next) } });
    cursor = item.end + 1;
  });
  return chop(ops);
}

export function columnIndex(row: TableRow, index: number): number {
  for (let i = 0; i < row.cells.length; i++) {
    const cell = row.cells[i];
    if (index >= cell.start && index <= cell.end) return i;
  }
  return Math.max(0, row.cells.length - 1);
}

export function addColumnDelta(doc: Doc, index: number): Delta | null {
  const rows = tableAt(doc, index);
  if (!rows) return null;
  const ops = [];
  let cursor = 0;
  for (const row of rows) {
    if (row.cols >= 8) return null;
    if (row.end > cursor) ops.push({ t: "r" as const, n: row.end - cursor });
    ops.push({ t: "i" as const, s: CELL });
    ops.push({ t: "r" as const, n: 1, a: { cols: row.cols + 1 } });
    cursor = row.end + 1;
  }
  return chop(ops);
}

export function removeColumnDelta(doc: Doc, index: number): Delta | null {
  const rows = tableAt(doc, index);
  const current = tableRowAt(doc, index);
  if (!rows || !current || current.cols <= 1) return null;
  const k = Math.min(columnIndex(current, index), current.cols - 1);
  const ops = [];
  let cursor = 0;
  for (const row of rows) {
    const cell = row.cells[k];
    if (!cell) return null;
    const delFrom = k === 0 ? cell.start : cell.start - 1;
    const delTo = k === 0 && doc.text[cell.end] === CELL ? cell.end + 1 : cell.end;
    if (delFrom > cursor) ops.push({ t: "r" as const, n: delFrom - cursor });
    if (delTo > delFrom) ops.push({ t: "d" as const, n: delTo - delFrom });
    const gap = row.end - delTo;
    if (gap > 0) ops.push({ t: "r" as const, n: gap });
    const prev = parseMerges(doc.styles[row.end]?.mg);
    const next = shrinkMergesCol(prev, k);
    const attrs: Attrs = { cols: row.cols - 1 };
    if (mergeLabel(next) !== mergeLabel(prev)) attrs.mg = mergeLabel(next);
    ops.push({ t: "r" as const, n: 1, a: attrs });
    cursor = row.end + 1;
  }
  return chop(ops);
}

/** A merge that starts in one cell and covers cells to the right and below. */
export interface CellMerge {
  col: number;
  cs: number;
  rs: number;
}

export function parseMerges(raw: unknown): CellMerge[] {
  if (typeof raw !== "string" || !raw) return [];
  const out: CellMerge[] = [];
  for (const part of raw.split(";")) {
    const bits = part.split(",");
    if (bits.length !== 3) continue;
    const col = Number(bits[0]);
    const cs = Number(bits[1]);
    const rs = Number(bits[2]);
    if (!Number.isInteger(col) || !Number.isInteger(cs) || !Number.isInteger(rs)) continue;
    if (col < 0 || col > 7 || cs < 1 || cs > 8 || rs < 1 || rs > 8) continue;
    if ((cs === 1 && rs === 1) || col + cs > 8) continue;
    out.push({ col, cs, rs });
  }
  return out;
}

export function mergeLabel(list: CellMerge[]): string | null {
  const parts = list.filter((m) => m.cs > 1 || m.rs > 1).map((m) => `${m.col},${m.cs},${m.rs}`);
  return parts.length ? parts.join(";") : null;
}

function growMerges(list: CellMerge[], origin: number, insertAt: number): CellMerge[] {
  return list.map((m) => (insertAt > origin && insertAt < origin + m.rs ? { ...m, rs: Math.min(8, m.rs + 1) } : m));
}

function shrinkMergesRow(list: CellMerge[], origin: number, deleted: number): CellMerge[] {
  const out: CellMerge[] = [];
  for (const m of list) {
    if (deleted === origin) continue;
    if (deleted > origin && deleted < origin + m.rs) {
      const rs = m.rs - 1;
      if (rs >= 1 && (rs > 1 || m.cs > 1)) out.push({ ...m, rs });
      continue;
    }
    out.push(m);
  }
  return out;
}

function shrinkMergesCol(list: CellMerge[], k: number): CellMerge[] {
  const out: CellMerge[] = [];
  for (const m of list) {
    if (k < m.col) out.push({ ...m, col: m.col - 1 });
    else if (k >= m.col + m.cs) out.push(m);
    else {
      const cs = m.cs - 1;
      if (cs >= 1 && (cs > 1 || m.rs > 1)) out.push({ ...m, cs });
    }
  }
  return out;
}

function mergesAt(doc: Doc, rows: TableRow[], r: number): CellMerge[] {
  return parseMerges(doc.styles[rows[r].end]?.mg);
}

function covering(doc: Doc, rows: TableRow[], r: number, c: number): { origin: number; merge: CellMerge } | null {
  for (let i = 0; i <= r; i++) {
    for (const merge of mergesAt(doc, rows, i)) {
      if (c >= merge.col && c < merge.col + merge.cs && r < i + merge.rs) return { origin: i, merge };
    }
  }
  return null;
}

function focusCell(rows: TableRow[], index: number): { r: number; c: number } | null {
  for (let r = 0; r < rows.length; r++) {
    if (index < rows[r].start || index > rows[r].end) continue;
    const c = rows[r].cells.findIndex((cell) => index >= cell.start && index <= cell.end);
    if (c >= 0) return { r, c };
  }
  return null;
}

function selectionHits(rows: TableRow[], lo: number, hi: number): { r: number; c: number }[] {
  const hits: { r: number; c: number }[] = [];
  for (let r = 0; r < rows.length; r++) {
    rows[r].cells.forEach((cell, c) => {
      if (lo <= cell.end && hi >= cell.start) hits.push({ r, c });
    });
  }
  return hits;
}

function fullRect(hits: { r: number; c: number }[]): { r0: number; r1: number; c0: number; c1: number } | null {
  if (hits.length < 2) return null;
  const r0 = Math.min(...hits.map((h) => h.r));
  const r1 = Math.max(...hits.map((h) => h.r));
  const c0 = Math.min(...hits.map((h) => h.c));
  const c1 = Math.max(...hits.map((h) => h.c));
  const seen = new Set(hits.map((h) => `${h.r},${h.c}`));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (!seen.has(`${r},${c}`)) return null;
  return { r0, r1, c0, c1 };
}

function expandRect(doc: Doc, rows: TableRow[], r: number, c: number, down: boolean): { r0: number; r1: number; c0: number; c1: number } | null {
  const cov = covering(doc, rows, r, c);
  const r0 = cov ? cov.origin : r;
  const c0 = cov ? cov.merge.col : c;
  const cs = cov ? cov.merge.cs : 1;
  const rs = cov ? cov.merge.rs : 1;
  if (!down && c0 + cs < rows[r0].cols) return { r0, r1: r0 + rs - 1, c0, c1: c0 + cs };
  if (r0 + rs < rows.length) return { r0, r1: r0 + rs, c0, c1: c0 + cs - 1 };
  return null;
}

function overlaps(origin: number, m: CellMerge, rect: { r0: number; r1: number; c0: number; c1: number }): boolean {
  const r1 = origin + m.rs - 1;
  const c1 = m.col + m.cs - 1;
  return !(r1 < rect.r0 || origin > rect.r1 || c1 < rect.c0 || m.col > rect.c1);
}

type MergeEvent =
  | { at: number; kind: "ins"; s: string }
  | { at: number; kind: "del"; n: number }
  | { at: number; kind: "attr"; a: Attrs };

function deltaFrom(events: MergeEvent[]): Delta | null {
  events.sort((a, b) => a.at - b.at || (a.kind === "ins" ? -1 : a.kind === "del" ? 0 : 1) - (b.kind === "ins" ? -1 : b.kind === "del" ? 0 : 1));
  const ops = [];
  let cursor = 0;
  for (const ev of events) {
    if (ev.at < cursor) continue;
    if (ev.at > cursor) ops.push({ t: "r" as const, n: ev.at - cursor });
    cursor = ev.at;
    if (ev.kind === "ins") ops.push({ t: "i" as const, s: ev.s });
    else if (ev.kind === "del") {
      ops.push({ t: "d" as const, n: ev.n });
      cursor += ev.n;
    } else {
      ops.push({ t: "r" as const, n: 1, a: ev.a });
      cursor += 1;
    }
  }
  const delta = chop(ops);
  return delta.ops.length ? delta : null;
}

function applyRect(doc: Doc, rows: TableRow[], rect: { r0: number; r1: number; c0: number; c1: number }): Delta | null {
  const { r0, r1, c0, c1 } = rect;
  for (let r = r0; r <= r1; r++) if (!rows[r] || c1 >= rows[r].cols) return null;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const cov = covering(doc, rows, r, c);
      if (!cov) continue;
      const m = cov.merge;
      const inside = cov.origin >= r0 && cov.origin + m.rs - 1 <= r1 && m.col >= c0 && m.col + m.cs - 1 <= c1;
      if (!inside) return null;
    }
  }
  const same = covering(doc, rows, r0, c0);
  if (same && same.origin === r0 && same.merge.col === c0 && same.merge.cs === c1 - c0 + 1 && same.merge.rs === r1 - r0 + 1) return null;
  const events: MergeEvent[] = [];
  const origin = rows[r0].cells[c0];
  const parts: string[] = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (r === r0 && c === c0) continue;
      const cell = rows[r].cells[c];
      const slice = doc.text.slice(cell.start, cell.end);
      if (slice) parts.push(slice);
      if (cell.end > cell.start) events.push({ at: cell.start, kind: "del", n: cell.end - cell.start });
    }
  }
  if (parts.length) events.push({ at: origin.end, kind: "ins", s: parts.join("") });
  for (let r = 0; r < rows.length; r++) {
    const list = mergesAt(doc, rows, r);
    const kept = list.filter((m) => !overlaps(r, m, rect));
    if (r === r0) kept.push({ col: c0, cs: c1 - c0 + 1, rs: r1 - r0 + 1 });
    kept.sort((a, b) => a.col - b.col);
    const label = mergeLabel(kept);
    if (label === mergeLabel(list)) continue;
    events.push({ at: rows[r].end, kind: "attr", a: { mg: label } });
  }
  return deltaFrom(events);
}

/** Join the selected rectangle. A caret merges to the right, then downward. */
export function mergeCellsDelta(doc: Doc, anchor: number, head: number, dir: "selection" | "down" = "selection"): Delta | null {
  const lo = Math.min(anchor, head);
  const hi = Math.max(anchor, head);
  const rows = tableAt(doc, dir === "down" ? head : lo);
  if (!rows) return null;
  if (dir === "down") {
    const hit = focusCell(rows, head);
    if (!hit) return null;
    const rect = expandRect(doc, rows, hit.r, hit.c, true);
    return rect ? applyRect(doc, rows, rect) : null;
  }
  const rect = lo === hi ? null : fullRect(selectionHits(rows, lo, hi));
  if (rect) return applyRect(doc, rows, rect);
  const hit = focusCell(rows, lo);
  if (!hit) return null;
  const grown = expandRect(doc, rows, hit.r, hit.c, false);
  return grown ? applyRect(doc, rows, grown) : null;
}

/** Drop the merge that covers the caret. Text stays in the origin cell. */
export function unmergeCellsDelta(doc: Doc, index: number): Delta | null {
  const rows = tableAt(doc, index);
  if (!rows) return null;
  const hit = focusCell(rows, index);
  if (!hit) return null;
  const cov = covering(doc, rows, hit.r, hit.c);
  if (!cov) return null;
  const list = mergesAt(doc, rows, cov.origin).filter((m) => !(m.col === cov.merge.col && m.cs === cov.merge.cs && m.rs === cov.merge.rs));
  const at = rows[cov.origin].end;
  const ops = [];
  if (at > 0) ops.push({ t: "r" as const, n: at });
  ops.push({ t: "r" as const, n: 1, a: { mg: mergeLabel(list) } });
  return chop(ops);
}
