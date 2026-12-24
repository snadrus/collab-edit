import { avatarInnerHtml, learnWallet, myWallet, refreshIdentity, resolveDisplayName, selfPerson, showSelfIdentity, watchWallet } from "../../../src/shared/person.ts";
import { mountOfflineChip } from "../../../src/shared/offline.ts";
import { hostBase, routePath, shareLink, withKeptQuery } from "../../../p2p/src/host-base.ts";
import { appendRoleShareRows, liveShareLink, roleTokenFromHash } from "../../../p2p/src/roles.ts";
import { caretColor, selectionColor } from "../../../packages/core/src/presence.ts";
import { hexAlpha } from "../../../packages/core/src/palette.ts";
import { a1ToIndex, applyNumFmt, canonicalNumber, cycleRefAt, displayValue, evaluate, formatSerial, indexToCol, nowSerial, parseTyped, shiftFormula, shiftFormulaCells, shiftFormulaStructure, todaySerial, type GridRead } from "./formula.ts";
import { bookOds, bookXlsx, chartPoints, convertField, defaultImportOptions, detectSeparator, importBytes, parseDelimited, parseHtmlTable, sheetCsv, sheetPdf, sheetPrintHtml, sheetTsv, uniqueComments, type ImportOptions } from "./import.ts";
import { type Book, type Cell, type CellStyle, type CfRule, type ChartMark, type ChartSeries, type FilterView, type GridOp, type Merge, type Protection, type Sheet, type Validation, cellKey } from "./ot.ts";
import { GridClient } from "./sync.ts";
import type { Thread } from "../../../packages/core/src/threads.ts";

const BASE_HEAD_W = 46;
const BASE_HEAD_H = 24;
let zoom = 1;
let HEAD_W = BASE_HEAD_W;
let HEAD_H = BASE_HEAD_H;
const DEFAULT_W = 100;
const DEFAULT_H = 24;

interface Remote {
  sid: string;
  name: string;
  color: string;
  sheet: string;
  r: number;
  c: number;
  r2: number;
  c2: number;
}

function bookUrl(id: string): string {
  let hash = "";
  try {
    const path = routePath();
    const here =
      path === "/sheets/b/" + id ||
      path.startsWith("/sheets/b/" + id + "/") ||
      path === "/b/" + id ||
      path.startsWith("/b/" + id + "/");
    hash = (here ? location.hash.replace(/^#/, "") : "") || localStorage.getItem("felarumi-secret:book:" + id) || "";
  } catch {
    hash = "";
  }
  const base = hostBase();
  const prefix = base.endsWith("/felanumio") || base.endsWith("/provengrid") || base.endsWith("/tregrid") || base.endsWith("/figrid") ? base : base + "/sheets";
  return withKeptQuery(prefix + "/b/" + id, hash);
}

const sid = sessionStorage.getItem("felanumio-sid") || crypto.randomUUID().replace(/-/g, "").slice(0, 16);
sessionStorage.setItem("felanumio-sid", sid);
const displayName = () => resolveDisplayName();
const identityReady = learnWallet().then(() => refreshIdentity(myWallet()));

function boot(): void {
  const path = routePath();
  const bookPath = path.match(/^\/(?:sheets\/)?b\/([A-Za-z0-9_-]+)/);
  const tokenPath = path.match(/^\/(?:sheets\/)?([vce])\/([A-Za-z0-9_-]+)/);
  if (tokenPath) {
    void fetch("/api/books/open/" + tokenPath[2])
      .then((res) => res.json())
      .then((body: { id?: string }) => {
        if (body.id) {
          const p2p = (window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__;
          location.replace(p2p ? bookUrl(body.id) : "/sheets/b/" + body.id + "?s=" + tokenPath[2]);
        }
        else location.replace("/sheets");
      });
    return;
  }
  if (bookPath) mount(bookPath[1], new URLSearchParams(location.search).get("s") || "");
  else mountHome();
}

function mountHome(): void {
  (document.querySelector("#home") as HTMLElement).hidden = false;
  const recent = document.querySelector("#recent") as HTMLElement;
  void fetch("/api/books")
    .then((res) => res.json())
    .then((rows: { id: string; title: string }[]) => {
      recent.innerHTML = "";
      for (const row of rows) {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = bookUrl(row.id);
        a.textContent = row.title;
        li.appendChild(a);
        recent.appendChild(li);
      }
    });
  document.querySelector("#blank")!.addEventListener("click", () => {
    void fetch("/api/books", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
      .then((res) => res.json())
      .then((body: { id: string }) => {
        location.href = withPrivateTail(bookUrl(body.id));
      });
  });
}

function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function quoteField(value: string, sep: string): string {
  if (value.includes('"') || value.includes("\n") || value.includes("\r") || value.includes(sep)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function mixHex(a: string, b: string, t: number): string {
  const parse = (hex: string) => {
    const h = hex.replace("#", "");
    return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
  };
  const pa = parse(a);
  const pb = parse(b);
  return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * Math.min(1, Math.max(0, t))).toString(16).padStart(2, "0")).join("");
}

function mount(id: string, share: string): void {
  (document.querySelector("#app") as HTMLElement).hidden = false;
  const client = new GridClient(sid);
  const canvas = document.querySelector("#grid") as HTMLCanvasElement;
  const sizer = document.querySelector("#sizer") as HTMLElement;
  const stage = document.querySelector("#stage") as HTMLElement;
  const formula = document.querySelector("#formula") as HTMLTextAreaElement;
  const namebox = document.querySelector("#namebox") as HTMLElement;
  const title = document.querySelector("#title") as HTMLInputElement;
  const valid = document.querySelector("#valid") as HTMLSelectElement;
  let ws: WebSocket | null = null;
  let role = "edit";
  let sheetIndex = 0;
  let showFormulas = false;
  let showGridlines = true;
  let anchor = { r: 0, c: 0 };
  let head = { r: 0, c: 0 };
  /** "row" / "col" after Shift+Space or Ctrl+Space, so insert and delete act on the whole row or column. */
  let selAxis: "cell" | "row" | "col" = "cell";
  /** 1 after the first Ctrl+A (used range), 2 after the second (the whole sheet). */
  let allStage = 0;
  let scrollX = 0;
  let scrollY = 0;
  let editing = false;
  let remotes: Remote[] = [];
  let threads: Thread[] = [];
  let selfColor = "#0f9d58";
  let preview: Book | null = null;
  let previewRev: number | null = null;
  let sizeVersion = 0;
  let prefixKey = "";
  let prefixR: number[] = [0];
  let prefixC: number[] = [0];
  let lastFrame = 0;
  let lastPainted: string[] = [];
  let viewW = 800;
  let viewH = 600;
  let tileEpoch = "";
  const tileCache = new Map<string, { canvas: HTMLCanvasElement; texts: string[]; w: number; h: number }>();
  const TILE_R = 4;
  const TILE_C = 4;
  const canEdit = () => role === "edit" && !preview;

  const book = () => preview || client.view();
  const sheet = (): Sheet => book().sheets[Math.min(sheetIndex, book().sheets.length - 1)] || book().sheets[0];
  const reader = (): GridRead => ({
    sheets: () => book().sheets.map((item) => item.name),
    raw: (name, r, c) => book().sheets.find((item) => item.name === name)?.cells[cellKey(r, c)]?.v || "",
    format: (name, r, c) => book().sheets.find((item) => item.name === name)?.cells[cellKey(r, c)]?.style?.format,
    token: () => book(),
    names: (name) => book().sheets.find((item) => item.name === name)?.names || [],
  });

  const send = (msg: unknown) => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  /** Browser tab reads "<title> - ProvenGrid", like "<title> - Google Sheets". */
  const syncTabTitle = () => { document.title = (title.value.trim() || "Untitled spreadsheet") + " - ProvenGrid"; };
  syncTabTitle();
  // Local undo/redo for cell edits (values and styles), like Sheets' Ctrl+Z / Ctrl+Y. Row/column/sheet
  // changes (ours or a peer's) shift coordinates, so they clear the history rather than undo the wrong cell.
  type UndoStep = { undo: GridOp[]; redo: GridOp[] };
  let undoStack: UndoStep[] = [];
  let redoStack: UndoStep[] = [];
  const clearHistory = () => { undoStack = []; redoStack = []; };
  const inverseOf = (ops: GridOp[]): GridOp[] | null => {
    const out: GridOp[] = [];
    for (const op of ops) {
      if (op.t === "merge") {
        const target = book().sheets.find((item) => item.id === op.sheet);
        out.unshift({ t: "merge", sheet: op.sheet, merges: (target?.merges || []).map((merge) => ({ ...merge })) });
        continue;
      }
      if (op.t === "names") {
        const target = book().sheets.find((item) => item.id === op.sheet);
        out.unshift({ t: "names", sheet: op.sheet, names: (target?.names || []).map((item) => ({ ...item })) });
        continue;
      }
      if (op.t === "views") {
        const target = book().sheets.find((item) => item.id === op.sheet);
        out.unshift({ t: "views", sheet: op.sheet, views: (target?.views || []).map((view) => ({ ...view, allow: view.allow.map((item) => ({ col: item.col, values: [...item.values] })), cond: view.cond.map((item) => ({ ...item })) })) });
        continue;
      }
      if (op.t === "protect") {
        const target = book().sheets.find((item) => item.id === op.sheet);
        out.unshift({ t: "protect", sheet: op.sheet, protects: (target?.protects || []).map((item) => ({ ...item })) });
        continue;
      }
      if (op.t === "hide") {
        const target = book().sheets.find((item) => item.id === op.sheet);
        out.unshift({ t: "hide", sheet: op.sheet, hideRows: [...(target?.hideR || [])], hideCols: [...(target?.hideC || [])] });
        continue;
      }
      if (op.t === "addsheet") {
        out.unshift({ t: "delsheet", sheet: op.sheet });
        continue;
      }
      if (op.t === "movesheet") {
        out.unshift({ t: "movesheet", sheet: op.sheet, order: book().sheets.map((item) => item.id) });
        continue;
      }
      if (op.t === "resize" && op.index != null) {
        const target = book().sheets.find((item) => item.id === op.sheet);
        const prev = op.axis === "col" ? target?.colW[String(op.index)] : target?.rowH[String(op.index)];
        out.unshift({ t: "resize", sheet: op.sheet, axis: op.axis, index: op.index, size: prev || 0 });
        continue;
      }
      if (op.t === "hidesheet") {
        const target = book().sheets.find((item) => item.id === op.sheet);
        out.unshift({ t: "hidesheet", sheet: op.sheet, hidden: !!target?.hidden });
        continue;
      }
      if (op.t === "sheetcolor") {
        const target = book().sheets.find((item) => item.id === op.sheet);
        out.unshift({ t: "sheetcolor", sheet: op.sheet, color: target?.color || "" });
        continue;
      }
      if (op.t === "valid" || op.t === "cfrule") {
        const target = book().sheets.find((item) => item.id === op.sheet);
        if (op.t === "valid") out.unshift({ t: "valid", sheet: op.sheet, validations: (target?.validations || []).map((rule) => ({ ...rule, list: [...rule.list] })) });
        else out.unshift({ t: "cfrule", sheet: op.sheet, rules: (target?.rules || []).map((rule) => ({ ...rule })) });
        continue;
      }
      if (op.t !== "set" || op.r == null || op.c == null) return null;
      const target = book().sheets.find((item) => item.id === op.sheet);
      const prev = target?.cells[cellKey(op.r, op.c)];
      const back: GridOp = { t: "set", sheet: op.sheet, r: op.r, c: op.c };
      if ("v" in op) back.v = prev?.v ?? null;
      if ("style" in op) back.style = prev?.style ? { ...prev.style } : null;
      if ("link" in op) back.link = prev?.link ?? null;
      if ("note" in op) back.note = prev?.note ?? null;
      out.unshift(back);
    }
    return out;
  };
  const send0 = (ops: GridOp[]) => {
    sizeVersion++;
    const wire = client.push({ ops });
    if (wire) send({ t: "op", reqId: wire.reqId, rev: wire.baseRev, delta: wire.delta });
    paint();
  };
  const undoRedo = (redo: boolean) => {
    if (!canEdit()) return;
    const step = (redo ? redoStack : undoStack).pop();
    if (!step) return;
    (redo ? undoStack : redoStack).push(step);
    const ops = redo ? step.redo : step.undo;
    const first = ops[0];
    if (first?.r != null && first.c != null) { anchor = { r: first.r, c: first.c }; head = { ...anchor }; }
    send0(ops);
  };
  const cellIsProtected = (id: string, r: number, c: number): boolean => {
    const target = book().sheets.find((item) => item.id === id);
    return (target?.protects || []).some((item) => r >= item.r1 && r <= item.r2 && c >= item.c1 && c <= item.c2);
  };
  const submit = (ops: GridOp[]) => {
    if (!canEdit() || !ops.length) return;
    if (ops.some((op) => op.t === "set" && op.r != null && op.c != null && cellIsProtected(op.sheet, op.r, op.c))) {
      const err = document.querySelector("#valid-error") as HTMLElement | null;
      if (err) {
        err.hidden = false;
        err.textContent = "This range is protected";
      }
      const hit = ops.find((op) => op.t === "set" && op.r === head.r && op.c === head.c);
      if (hit) formula.value = sheet().cells[cellKey(head.r, head.c)]?.v || "";
      return;
    }
    const inverse = inverseOf(ops);
    if (inverse) {
      undoStack.push({ undo: inverse, redo: ops });
      if (undoStack.length > 200) undoStack.shift();
      redoStack = [];
    } else clearHistory();
    sizeVersion++;
    const wire = client.push({ ops });
    if (wire) send({ t: "op", reqId: wire.reqId, rev: wire.baseRev, delta: wire.delta });
    paint();
  };
  const styleOf = (): CellStyle => sheet().cells[cellKey(head.r, head.c)]?.style || {};
  type BorderKind = "all" | "inner" | "outer" | "top" | "right" | "bottom" | "left" | "none";
  function cellEdges(style: CellStyle | undefined): { t: boolean; r: boolean; b: boolean; l: boolean } {
    if (style?.border) return { t: true, r: true, b: true, l: true };
    return { t: !!style?.bt, r: !!style?.br, b: !!style?.bb, l: !!style?.bl };
  }
  function styleWithEdges(prev: CellStyle | undefined, add: { t: boolean; r: boolean; b: boolean; l: boolean }, mode: "add" | "replace"): CellStyle | null {
    const cur = mode === "add" ? cellEdges(prev) : { t: false, r: false, b: false, l: false };
    const next = { t: cur.t || add.t, r: cur.r || add.r, b: cur.b || add.b, l: cur.l || add.l };
    const out: CellStyle = { ...(prev || {}) };
    delete out.border;
    delete out.bt;
    delete out.br;
    delete out.bb;
    delete out.bl;
    if (next.t && next.r && next.b && next.l) out.border = true;
    else {
      if (next.t) out.bt = true;
      if (next.r) out.br = true;
      if (next.b) out.bb = true;
      if (next.l) out.bl = true;
    }
    return Object.keys(out).length ? out : null;
  }
  function wantedEdges(kind: BorderKind, r: number, c: number, box: { r1: number; c1: number; r2: number; c2: number }): { t: boolean; r: boolean; b: boolean; l: boolean } {
    if (kind === "none") return { t: false, r: false, b: false, l: false };
    if (kind === "all") return { t: true, r: true, b: true, l: true };
    if (kind === "inner") return { t: false, r: c < box.c2, b: r < box.r2, l: false };
    const edge = kind === "outer";
    return {
      t: (edge || kind === "top") && r === box.r1,
      r: (edge || kind === "right") && c === box.c2,
      b: (edge || kind === "bottom") && r === box.r2,
      l: (edge || kind === "left") && c === box.c1,
    };
  }
  function applyBorders(kind: BorderKind, mode: "add" | "replace"): void {
    if (!canEdit()) return;
    if (editing) commitFormula();
    const box = bounds();
    const s = sheet();
    const ops: GridOp[] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      for (let c = box.c1; c <= box.c2; c++) {
        const prev = s.cells[cellKey(r, c)];
        const style = styleWithEdges(prev?.style, wantedEdges(kind, r, c, box), mode);
        if (JSON.stringify(style) === JSON.stringify(prev?.style || null)) continue;
        ops.push({ t: "set", sheet: s.id, r, c, style });
      }
    }
    if (ops.length) submit(ops);
    formula.focus();
  }
  function strokeCellFrame(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, style: CellStyle | undefined, grid: boolean): void {
    const edges = cellEdges(style);
    const dark = edges.t || edges.r || edges.b || edges.l;
    if (!dark && !grid) return;
    if (grid) {
      ctx.strokeStyle = "#e1e3e1";
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    }
    if (!dark) return;
    ctx.strokeStyle = "#202124";
    ctx.beginPath();
    if (edges.t) { ctx.moveTo(x, y + 0.5); ctx.lineTo(x + w, y + 0.5); }
    if (edges.b) { ctx.moveTo(x, y + h - 0.5); ctx.lineTo(x + w, y + h - 0.5); }
    if (edges.l) { ctx.moveTo(x + 0.5, y); ctx.lineTo(x + 0.5, y + h); }
    if (edges.r) { ctx.moveTo(x + w - 0.5, y); ctx.lineTo(x + w - 0.5, y + h); }
    ctx.stroke();
  }
  const setStyle = (patch: CellStyle) => {
    submit([{ t: "set", sheet: sheet().id, r: head.r, c: head.c, style: { ...styleOf(), ...patch } }]);
    if (patch.format) {
      const sel = document.querySelector("#format") as HTMLSelectElement | null;
      if (sel && [...sel.options].some((option) => option.value === patch.format)) sel.value = patch.format;
    }
    syncFontControls();
  };

  let brush: CellStyle | null = null;
  let filterOn = false;
  const filterAllow = new Map<number, Set<string>>();
  const filterCond = new Map<number, { op: "gt" | "lt" | "contains"; text: string }>();
  function rowPassesFilter(s: Sheet, r: number): boolean {
    if (!filterOn || r === 0) return true;
    const cols = new Set<number>([...filterAllow.keys(), ...filterCond.keys()]);
    for (const col of cols) {
      const v = s.cells[cellKey(r, col)]?.v || "";
      const allow = filterAllow.get(col);
      if (allow && !allow.has(v)) return false;
      const cond = filterCond.get(col);
      if (!cond) continue;
      if (cond.op === "contains") {
        if (!v.toLowerCase().includes(cond.text.toLowerCase())) return false;
      } else {
        const n = canonicalNumber(v);
        const target = canonicalNumber(cond.text);
        if (n == null || target == null || (cond.op === "gt" ? n <= target : n >= target)) return false;
      }
    }
    return true;
  }
  function filterSig(): string {
    if (!filterOn) return "";
    const parts: string[] = [];
    for (const [col, allow] of filterAllow) parts.push(col + "=" + [...allow].sort().join("|"));
    for (const [col, cond] of filterCond) parts.push(col + cond.op + cond.text);
    return parts.join(";");
  }

  function colW(s: Sheet, c: number): number {
    if (s.hideC?.includes(c)) return 0;
    return Math.round((s.colW[String(c)] || DEFAULT_W) * zoom);
  }
  function setZoom(next: number): void {
    zoom = next;
    HEAD_W = Math.round(BASE_HEAD_W * zoom);
    HEAD_H = Math.round(BASE_HEAD_H * zoom);
    const sel = document.querySelector("#zoom") as HTMLSelectElement | null;
    if (sel) sel.value = String(next);
    sizeVersion++;
    paint();
  }
  function cellFont(style?: CellStyle): string {
    const size = Math.max(8, Math.round((style?.size || 13) * zoom));
    const family = style?.font === "Georgia" ? "Georgia, serif" : style?.font === "Courier New" ? '"Courier New", monospace' : "Roboto, sans-serif";
    return `${style?.i ? "italic " : ""}${style?.b ? "700 " : ""}${size}px ${family}`;
  }
  function syncFontControls(): void {
    const style = sheet().cells[cellKey(head.r, head.c)]?.style;
    const font = document.querySelector("#font") as HTMLSelectElement | null;
    const size = document.querySelector("#size") as HTMLSelectElement | null;
    if (font && document.activeElement !== font) font.value = style?.font || "Roboto";
    if (size && document.activeElement !== size) size.value = String(style?.size || 13);
    const valign = document.querySelector("#valign") as HTMLSelectElement | null;
    if (valign && document.activeElement !== valign) valign.value = style?.valign || "middle";
  }
  // Built once per layout. Scanning every cell for every row made a 10k-row import lock the page.
  let wrapLines = new Map<number, number>();
  function fitFormula(): void {
    const lines = Math.min(4, Math.max(1, formula.value.split("\n").length));
    formula.style.height = lines === 1 ? "" : lines * 22 + 10 + "px";
  }
  function textLines(text: string, width: number, wrap: boolean): number {
    let lines = 0;
    for (const para of text.split("\n")) {
      lines += wrap ? Math.max(1, Math.ceil((Math.max(para.length, 1) * 7.2) / width)) : 1;
    }
    return Math.min(12, Math.max(1, lines));
  }
  function rowH(s: Sheet, r: number): number {
    if (s.hideR?.includes(r)) return 0;
    if (filterOn && !rowPassesFilter(s, r)) return 0;
    const fixed = s.rowH[String(r)];
    const base = fixed || DEFAULT_H * Math.min(wrapLines.get(r) || 1, 12);
    return Math.round(base * zoom);
  }
  function ensurePrefix(s: Sheet): void {
    const key = sizeVersion + ":" + s.rows + "x" + s.cols + ":" + s.freezeR + ":" + s.freezeC + ":" + filterSig();
    if (key === prefixKey) return;
    wrapLines = new Map();
    const countLines = (r: number, c: number, cell: Cell | undefined, live: boolean): void => {
      if (s.rowH[String(r)]) return;
      const wrap = cell?.style?.wrap === "wrap";
      const text = live ? formula.value : shown(s, r, c);
      if (!text || (!wrap && !text.includes("\n"))) return;
      const width = Math.max(16, colW(s, c) - 10);
      wrapLines.set(r, Math.max(wrapLines.get(r) || 1, textLines(text, width, wrap)));
    };
    for (const [id, cell] of Object.entries(s.cells)) {
      const comma = id.indexOf(",");
      const r = Number(id.slice(0, comma));
      const c = Number(id.slice(comma + 1));
      countLines(r, c, cell, editing && r === head.r && c === head.c);
    }
    if (editing && formula.value.includes("\n") && !s.cells[cellKey(head.r, head.c)]) countLines(head.r, head.c, undefined, true);
    prefixR = new Array(s.rows + 1);
    prefixC = new Array(s.cols + 1);
    prefixR[0] = 0;
    prefixC[0] = 0;
    for (let r = 0; r < s.rows; r++) prefixR[r + 1] = prefixR[r] + rowH(s, r);
    for (let c = 0; c < s.cols; c++) prefixC[c + 1] = prefixC[c] + colW(s, c);
    prefixKey = key;
    const totalW = HEAD_W + prefixC[s.cols] + 48;
    const totalH = HEAD_H + prefixR[s.rows] + 48;
    sizer.style.width = totalW + "px";
    sizer.style.height = totalH + "px";
  }
  function colX(s: Sheet, c: number): number {
    const frozen = Math.min(s.freezeC, s.cols);
    if (c < frozen) return HEAD_W + prefixC[c];
    return HEAD_W + prefixC[c] - scrollX;
  }
  function rowY(s: Sheet, r: number): number {
    const frozen = Math.min(s.freezeR, s.rows);
    if (r < frozen) return HEAD_H + prefixR[r];
    return HEAD_H + prefixR[r] - scrollY;
  }
  function bounds(): { r1: number; c1: number; r2: number; c2: number } {
    return {
      r1: Math.min(anchor.r, head.r),
      c1: Math.min(anchor.c, head.c),
      r2: Math.max(anchor.r, head.r),
      c2: Math.max(anchor.c, head.c),
    };
  }
  function shown(s: Sheet, r: number, c: number): string {
    const cell = s.cells[cellKey(r, c)];
    const raw = cell?.v || "";
    if (!raw) return "";
    if (showFormulas && raw.startsWith("=")) return raw;
    if (raw.startsWith("'") && !raw.startsWith("'=")) return raw.slice(1);
    if (raw.startsWith("'")) return raw.slice(1);
    const format = cell?.style?.format || "general";
    if (!raw.startsWith("=") && format === "general") return raw;
    const value = evaluate(reader(), s.name, raw, [], { r, c });
    if (value.t === "s" && value.spark?.length) return "";
    if (value.t === "s" && value.image && picture(value.image).state !== "fail") return "";
    return displayValue(value, format, cell?.style?.numFmt);
  }
  function cellLink(s: Sheet, r: number, c: number): string {
    const cell = s.cells[cellKey(r, c)];
    if (cell?.link) return cell.link;
    const raw = cell?.v || "";
    if (!raw.toUpperCase().startsWith("=HYPERLINK(")) return "";
    const value = evaluate(reader(), s.name, raw, [], { r, c });
    return value.t === "s" && value.link ? value.link : "";
  }
  /** Sheets default alignment: numbers and dates right, TRUE/FALSE centered, text left; an explicit align wins. */
  function cellAlign(s: Sheet, r: number, c: number): "left" | "center" | "right" {
    const cell = s.cells[cellKey(r, c)];
    const set = cell?.style?.align;
    if (set === "left" || set === "center" || set === "right") return set;
    const raw = cell?.v || "";
    if (!raw || raw.startsWith("'")) return "left";
    if (raw.startsWith("=")) {
      const value = evaluate(reader(), s.name, raw, [], { r, c });
      return value.t === "n" ? "right" : value.t === "b" ? "center" : "left";
    }
    if (/^(true|false)$/i.test(raw.trim())) return "center";
    return canonicalNumber(raw) !== null ? "right" : "left";
  }
  function cellNumber(s: Sheet, r: number, c: number): number | null {
    const raw = s.cells[cellKey(r, c)]?.v || "";
    if (!raw) return null;
    if (raw.startsWith("=")) {
      const value = evaluate(reader(), s.name, raw, [], { r, c });
      return value.t === "n" ? value.n : null;
    }
    return canonicalNumber(raw);
  }
  function ruleFill(s: Sheet, r: number, c: number): string {
    let scale = "";
    for (const rule of s.rules || []) {
      if (r < rule.r1 || r > rule.r2 || c < rule.c1 || c > rule.c2) continue;
      if (rule.kind === "scale") {
        let min = Infinity;
        let max = -Infinity;
        for (let rr = rule.r1; rr <= rule.r2; rr++) {
          for (let cc = rule.c1; cc <= rule.c2; cc++) {
            const n = cellNumber(s, rr, cc);
            if (n == null) continue;
            min = Math.min(min, n);
            max = Math.max(max, n);
          }
        }
        const n = cellNumber(s, r, c);
        if (n == null || min === Infinity) continue;
        const t = max === min ? 0 : (n - min) / (max - min);
        scale = mixHex(rule.minColor || "#f8696b", rule.maxColor || "#63be7b", t);
      } else if (rule.kind === "cell" && rule.fill && ruleHits(s, rule, r, c)) return rule.fill;
    }
    return scale;
  }
  function ruleHits(s: Sheet, rule: CfRule, r: number, c: number): boolean {
    if (rule.op === "contains") return shown(s, r, c).toLowerCase().includes((rule.text || "").toLowerCase());
    if (rule.op === "empty") return shown(s, r, c) === "";
    if (rule.op === "formula") {
      let raw = rule.text || "";
      if (!raw.startsWith("=")) raw = "=" + raw;
      const value = evaluate(reader(), s.name, shiftFormula(raw, r - rule.r1, c - rule.c1), [], { r, c });
      if (value.t === "b") return value.b;
      if (value.t === "n") return value.n !== 0;
      if (value.t === "s") return value.s !== "";
      return false;
    }
    if (rule.op === "dateBefore" || rule.op === "dateAfter" || rule.op === "dateOn") {
      const day = cellNumber(s, r, c);
      if (day == null) return false;
      const left = Math.floor(day + 1e-8);
      const right = Math.floor((rule.value ?? 0) + 1e-8);
      return rule.op === "dateBefore" ? left < right : rule.op === "dateAfter" ? left > right : left === right;
    }
    const n = cellNumber(s, r, c);
    if (n == null) return false;
    const target = rule.value ?? 0;
    return rule.op === "gt" ? n > target : rule.op === "lt" ? n < target : rule.op === "gte" ? n >= target : rule.op === "lte" ? n <= target : n === target;
  }
  function mergeOf(s: Sheet, r: number, c: number): Merge | null {
    for (const merge of s.merges || []) {
      if (r >= merge.r1 && r <= merge.r2 && c >= merge.c1 && c <= merge.c2) return merge;
    }
    return null;
  }
  function parseA1Range(text: string): { r1: number; c1: number; r2: number; c2: number } | null {
    const [a, b] = text.split(":");
    const start = a1ToIndex((a || "").trim());
    const end = a1ToIndex((b || a || "").trim());
    if (!start || !end) return null;
    return { r1: Math.min(start.r, end.r), c1: Math.min(start.c, end.c), r2: Math.max(start.r, end.r), c2: Math.max(start.c, end.c) };
  }
  function rangeValues(s: Sheet, text: string): string[] {
    const range = parseA1Range(text);
    if (!range) return [];
    const out: string[] = [];
    for (let r = range.r1; r <= range.r2; r++) {
      for (let c = range.c1; c <= range.c2; c++) {
        const value = s.cells[cellKey(r, c)]?.v || "";
        if (value) out.push(value.replace(/^'/, ""));
      }
    }
    return out;
  }
  function listFor(s: Sheet, r: number, c: number): string[] | null {
    for (const rule of s.validations || []) {
      if (rule.check || rule.criterion || r < rule.r1 || r > rule.r2 || c < rule.c1 || c > rule.c2) continue;
      const from = rule.from ? rangeValues(s, rule.from) : [];
      const list = from.length ? from : rule.list;
      if (list.length) return list;
    }
    return null;
  }
  function checkboxAt(s: Sheet, r: number, c: number): boolean {
    return (s.validations || []).some((rule) => rule.check && r >= rule.r1 && r <= rule.r2 && c >= rule.c1 && c <= rule.c2);
  }

  function layout(s: Sheet): void {
    viewW = Math.max(320, stage.clientWidth);
    viewH = Math.max(200, stage.clientHeight);
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.floor(viewW * dpr);
    const bh = Math.floor(viewH * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
      canvas.style.width = viewW + "px";
      canvas.style.height = viewH + "px";
    }
    ensurePrefix(s);
  }

  const pictures = new Map<string, { img: HTMLImageElement; state: "loading" | "ok" | "fail" }>();
  function picture(url: string): { img: HTMLImageElement; state: "loading" | "ok" | "fail" } {
    const hit = pictures.get(url);
    if (hit) return hit;
    const img = new Image();
    const next = { img, state: "loading" as "loading" | "ok" | "fail" };
    pictures.set(url, next);
    img.onload = () => {
      next.state = "ok";
      sizeVersion++;
      paint();
    };
    img.onerror = () => {
      next.state = "fail";
      sizeVersion++;
      paint();
    };
    img.crossOrigin = "anonymous";
    img.src = url;
    if (img.complete && img.naturalWidth > 0) next.state = "ok";
    else if (img.complete && img.naturalWidth === 0) next.state = "fail";
    return next;
  }
  function imageOf(s: Sheet, r: number, c: number): { img: HTMLImageElement; mode: number; w: number; h: number } | null {
    if (showFormulas) return null;
    const raw = s.cells[cellKey(r, c)]?.v || "";
    if (!raw.toUpperCase().startsWith("=IMAGE(")) return null;
    const value = evaluate(reader(), s.name, raw, [], { r, c });
    if (value.t !== "s" || !value.image) return null;
    const loaded = picture(value.image);
    if (loaded.state !== "ok") return null;
    return { img: loaded.img, mode: value.imageMode || 1, w: value.imageW || 0, h: value.imageH || 0 };
  }
  function drawPicture(o: CanvasRenderingContext2D, img: HTMLImageElement, mode: number, iw: number, ih: number, x: number, y: number, w: number, h: number): void {
    const pad = 2;
    const dw = Math.max(1, w - pad * 2);
    const dh = Math.max(1, h - pad * 2);
    const sw = img.naturalWidth || 1;
    const sh = img.naturalHeight || 1;
    let bw = dw;
    let bh = dh;
    let ox = 0;
    let oy = 0;
    if (mode === 3) {
      bw = sw;
      bh = sh;
    } else if (mode === 4) {
      bw = iw || sw;
      bh = ih || sh;
    } else if (mode !== 2) {
      const scale = Math.min(dw / sw, dh / sh);
      bw = sw * scale;
      bh = sh * scale;
      ox = (dw - bw) / 2;
      oy = (dh - bh) / 2;
    }
    o.save();
    o.beginPath();
    o.rect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
    o.clip();
    o.drawImage(img, x + pad + ox, y + pad + oy, bw, bh);
    o.restore();
  }
  function sparkOf(s: Sheet, r: number, c: number): { nums: number[]; kind: "line" | "bar" } | null {
    if (showFormulas) return null;
    const raw = s.cells[cellKey(r, c)]?.v || "";
    if (!raw.toUpperCase().startsWith("=SPARKLINE(")) return null;
    const value = evaluate(reader(), s.name, raw, [], { r, c });
    if (value.t !== "s" || !value.spark?.length) return null;
    return { nums: value.spark, kind: value.sparkKind === "bar" ? "bar" : "line" };
  }
  function drawSpark(o: CanvasRenderingContext2D, nums: number[], kind: "line" | "bar", x: number, y: number, w: number, h: number, color: string): void {
    const pad = 4;
    const left = x + pad;
    const right = x + w - pad;
    const top = y + pad;
    const bottom = y + h - pad;
    if (right - left < 4 || bottom - top < 4) return;
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const span = max - min;
    const yAt = (n: number) => (span === 0 ? (top + bottom) / 2 : bottom - ((n - min) / span) * (bottom - top));
    o.save();
    o.strokeStyle = color;
    o.fillStyle = color;
    o.lineWidth = 1.5;
    o.lineJoin = "round";
    o.lineCap = "round";
    if (kind === "bar") {
      const base = min < 0 && max > 0 ? yAt(0) : bottom;
      const bw = (right - left) / nums.length;
      nums.forEach((n, i) => {
        const yy = yAt(n);
        o.fillRect(left + i * bw + 1, Math.min(base, yy), Math.max(1, bw - 2), Math.max(1, Math.abs(base - yy)));
      });
    } else {
      o.beginPath();
      nums.forEach((n, i) => {
        const px = nums.length === 1 ? (left + right) / 2 : left + (i / (nums.length - 1)) * (right - left);
        const py = yAt(n);
        if (i === 0) o.moveTo(px, py);
        else o.lineTo(px, py);
      });
      o.stroke();
    }
    o.restore();
  }
  function drawLabel(o: CanvasRenderingContext2D, text: string, cell: Cell | undefined, x: number, y: number, w: number, h: number): void {
    const wrap = cell?.style?.wrap;
    const clip = wrap === "clip" || wrap === "wrap";
    if (clip) {
      o.save();
      o.beginPath();
      o.rect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
      o.clip();
    }
    const al = o.textAlign;
    const tx = al === "center" ? x + w / 2 : al === "right" ? x + w - 6 : x + 6;
    const valign = cell?.style?.valign || "middle";
    const size = Math.max(8, Math.round((cell?.style?.size || 13) * zoom));
    const prevBase = o.textBaseline;
    let strikeY = y + h / 2;
    let underY = y + h / 2 + Math.max(4, Math.round(size * 0.35));
    const breakLines = (source: string): string[] => {
      const lines: string[] = [];
      for (const para of source.split("\n")) {
        if (wrap !== "wrap") {
          lines.push(para);
          continue;
        }
        if (!para) {
          lines.push("");
          continue;
        }
        const parts = para.split(/(\s+)/);
        let line = "";
        for (const part of parts) {
          const trial = line + part;
          if (line && o.measureText(trial).width > Math.max(8, w - 12)) {
            lines.push(line.replace(/\s+$/, ""));
            line = part.replace(/^\s+/, "");
          } else line = trial;
        }
        if (line) lines.push(line.replace(/\s+$/, ""));
      }
      return lines.length ? lines : [source];
    };
    if (wrap === "wrap" || text.includes("\n")) {
      const drawn = breakLines(text);
      const lineH = Math.max(14, Math.round(size * 1.25));
      const block = drawn.length * lineH;
      let y0 = y + (h - block) / 2;
      if (valign === "top") y0 = y + 3;
      else if (valign === "bottom") y0 = y + h - 3 - block;
      o.textBaseline = "top";
      drawn.forEach((ln, i) => o.fillText(ln, tx, y0 + i * lineH));
      const mark = valign === "bottom" ? y0 + (drawn.length - 1) * lineH : y0;
      strikeY = mark + size * 0.45;
      underY = mark + size * 0.9;
    } else if (valign === "top") {
      o.textBaseline = "top";
      const ty = y + 3;
      o.fillText(text, tx, ty, Math.max(8, w - 10));
      strikeY = ty + size * 0.45;
      underY = ty + size * 0.9;
    } else if (valign === "bottom") {
      o.textBaseline = "bottom";
      const ty = y + h - 3;
      o.fillText(text, tx, ty, Math.max(8, w - 10));
      strikeY = ty - size * 0.45;
      underY = ty - 2;
    } else {
      o.textBaseline = "middle";
      o.fillText(text, tx, y + h / 2, Math.max(8, w - 10));
    }
    if (cell?.style?.u || cell?.style?.strike) {
      const width = Math.min(o.measureText(text).width, Math.max(8, w - 10));
      const x0 = al === "center" ? tx - width / 2 : al === "right" ? tx - width : tx;
      const yLine = cell.style.strike ? strikeY : underY;
      o.beginPath();
      o.strokeStyle = o.fillStyle as string;
      o.moveTo(x0, yLine);
      o.lineTo(x0 + width, yLine);
      o.stroke();
    }
    o.textBaseline = prevBase;
    if (clip) o.restore();
  }
  function markNote(o: CanvasRenderingContext2D, cell: Cell | undefined, x: number, y: number, w: number): void {
    if (!cell?.note) return;
    o.save();
    o.fillStyle = "#202124";
    o.beginPath();
    o.moveTo(x + w - 8, y + 1);
    o.lineTo(x + w - 1, y + 1);
    o.lineTo(x + w - 1, y + 8);
    o.closePath();
    o.fill();
    o.restore();
  }
  function markProtect(o: CanvasRenderingContext2D, s: Sheet, r: number, c: number, x: number, y: number, w: number): void {
    if (!cellIsProtected(s.id, r, c)) return;
    o.save();
    o.strokeStyle = "#b3261e";
    o.lineWidth = 1.5;
    const lx = x + w - 14;
    const ly = y + 3;
    o.strokeRect(lx, ly + 5, 8, 6);
    o.beginPath();
    o.arc(lx + 4, ly + 5, 3, Math.PI, 0);
    o.stroke();
    o.restore();
  }
  function drawBox(o: CanvasRenderingContext2D, on: boolean, x: number, y: number, h: number): void {
    const bx = x + 6;
    const by = y + Math.max(4, h / 2 - 6);
    o.save();
    o.strokeStyle = "#202124";
    o.lineWidth = 1.5;
    o.strokeRect(bx + 0.5, by + 0.5, 12, 12);
    if (on) {
      o.beginPath();
      o.moveTo(bx + 2, by + 6);
      o.lineTo(bx + 5, by + 10);
      o.lineTo(bx + 11, by + 2);
      o.stroke();
    }
    o.restore();
  }

  function renderTile(s: Sheet, tr: number, tc: number): { canvas: HTMLCanvasElement; texts: string[]; w: number; h: number } {
    const r0 = tr * TILE_R;
    const c0 = tc * TILE_C;
    const r1 = Math.min(s.rows, r0 + TILE_R);
    const c1 = Math.min(s.cols, c0 + TILE_C);
    const w = Math.max(1, prefixC[c1] - prefixC[c0]);
    const h = Math.max(1, prefixR[r1] - prefixR[r0]);
    const dpr = window.devicePixelRatio || 1;
    const off = document.createElement("canvas");
    off.width = Math.ceil(w * dpr);
    off.height = Math.ceil(h * dpr);
    const o = off.getContext("2d");
    const texts: string[] = [];
    if (!o) return { canvas: off, texts, w, h };
    o.setTransform(dpr, 0, 0, dpr, 0, 0);
    o.fillStyle = "#fff";
    o.fillRect(0, 0, w, h);
    o.strokeStyle = "#e1e3e1";
    if (showGridlines) {
      o.beginPath();
      // Each row/column draws its top/left grid line. Bottom/right edges sat at h+0.5 / w+0.5, outside the
      // tile canvas, so every 4th grid line went missing.
      let edge = 0;
      for (let r = r0; r < r1; r++) {
        o.moveTo(0, edge + 0.5);
        o.lineTo(w, edge + 0.5);
        edge += rowH(s, r);
      }
      edge = 0;
      for (let c = c0; c < c1; c++) {
        o.moveTo(edge + 0.5, 0);
        o.lineTo(edge + 0.5, h);
        edge += colW(s, c);
      }
      o.stroke();
    }
    o.font = cellFont();
    o.textBaseline = "middle";
    o.textAlign = "left";
    o.fillStyle = "#202124";
    let font = cellFont();
    let align = "left";
    let color = "#202124";
    let py = 0;
    for (let r = r0; r < r1; r++) {
      const rh = rowH(s, r);
      if (rh < 1) continue;
      let px = 0;
      for (let c = c0; c < c1; c++) {
        const cw = colW(s, c);
        if (mergeOf(s, r, c)) {
          px += cw;
          continue;
        }
        const cell = s.cells[cellKey(r, c)];
        const fill = cell?.style?.fill || (s.rules?.length ? ruleFill(s, r, c) : "");
        if (fill) {
          o.fillStyle = fill;
          o.fillRect(px + 1, py + 1, Math.max(0, cw - 2), Math.max(0, rh - 2));
          color = "";
        }
        strokeCellFrame(o, px, py, cw, rh, cell?.style, false);
        const spark = sparkOf(s, r, c);
        if (spark) drawSpark(o, spark.nums, spark.kind, px, py, cw, rh, cell?.style?.color || "#188038");
        const picture = imageOf(s, r, c);
        if (picture) drawPicture(o, picture.img, picture.mode, picture.w, picture.h, px, py, cw, rh);
        const text = shown(s, r, c);
        if (text) {
          texts.push(text);
          const style = cell?.style;
          const nextColor = style?.color || (cellLink(s, r, c) ? "#0563c1" : "#202124");
          const nextFont = cellFont(style);
          const nextAlign = cellAlign(s, r, c);
          if (nextColor !== color) {
            color = nextColor;
            o.fillStyle = color;
          }
          if (nextFont !== font) {
            font = nextFont;
            o.font = font;
          }
          if (nextAlign !== align) {
            align = nextAlign;
            o.textAlign = nextAlign;
          }
          drawLabel(o, text, cell, px, py, cw, rh);
        }
        markNote(o, cell, px, py, cw);
        markProtect(o, s, r, c, px, py, cw);
        if (checkboxAt(s, r, c)) drawBox(o, /^(true|1)$/i.test(cell?.v || ""), px, py, rh);
        px += cw;
      }
      py += rh;
    }
    return { canvas: off, texts, w, h };
  }

  function paintGrid(): void {
    const started = performance.now();
    const s = sheet();
    layout(s);
    if (tileEpoch !== prefixKey) {
      tileCache.clear();
      tileEpoch = prefixKey;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, viewW, viewH);
    lastPainted = [];
    const sel = bounds();
    const frozenR = Math.min(s.freezeR, s.rows);
    const frozenC = Math.min(s.freezeC, s.cols);
    const frozenH = prefixR[frozenR];
    const frozenW = prefixC[frozenC];
    const colStart = visibleStart(prefixC, frozenC, s.cols, scrollX, viewW - HEAD_W);
    const colEnd = visibleEnd(prefixC, colStart, s.cols, scrollX, viewW - HEAD_W);
    const rowStart = visibleStart(prefixR, frozenR, s.rows, scrollY, viewH - HEAD_H);
    const rowEnd = visibleEnd(prefixR, rowStart, s.rows, scrollY, viewH - HEAD_H);
    const paintOne = (r: number, c: number) => {
      const merge = mergeOf(s, r, c);
      if (merge && (r !== merge.r1 || c !== merge.c1)) return;
      const x = colX(s, c);
      const y = rowY(s, r);
      const w = merge ? colX(s, merge.c2) + colW(s, merge.c2) - x : colW(s, c);
      const h = merge ? rowY(s, merge.r2) + rowH(s, merge.r2) - y : rowH(s, r);
      if (h < 1 || x + w < 0 || y + h < 0 || x > viewW || y > viewH) return;
      const selected = r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2;
      if (selected) {
        ctx.fillStyle = selectionColor(true, selfColor);
        ctx.fillRect(x, y, w, h);
      }
      const cell = s.cells[cellKey(r, c)];
      const fill = cell?.style?.fill || (s.rules?.length ? ruleFill(s, r, c) : "");
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fillRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
      }
      strokeCellFrame(ctx, x, y, w, h, cell?.style, showGridlines);
      // While a cell is being typed into, show what is in the formula bar (the tile cache keeps committed values).
      const editingHere = editing && r === head.r && c === head.c;
      const spark = editingHere ? null : sparkOf(s, r, c);
      if (spark) drawSpark(ctx, spark.nums, spark.kind, x, y, w, h, cell?.style?.color || "#188038");
      const picture = editingHere ? null : imageOf(s, r, c);
      if (picture) drawPicture(ctx, picture.img, picture.mode, picture.w, picture.h, x, y, w, h);
      const text = editingHere ? formula.value : shown(s, r, c);
      if (text) {
        lastPainted.push(text);
        ctx.fillStyle = cell?.style?.color || (cellLink(s, r, c) ? "#0563c1" : "#202124");
        ctx.font = cellFont(cell?.style);
        ctx.textAlign = cellAlign(s, r, c);
        ctx.textBaseline = "middle";
        drawLabel(ctx, text, cell, x, y, w, h);
      }
      markNote(ctx, cell, x, y, w);
      markProtect(ctx, s, r, c, x, y, w);
      if (checkboxAt(s, r, c)) drawBox(ctx, /^(true|1)$/i.test(cell?.v || ""), x, y, h);
    };
    const blit = (r0: number, r1: number, c0: number, c1: number) => {
      if (r0 > r1 || c0 > c1) return;
      for (let tr = Math.floor(r0 / TILE_R); tr <= Math.floor(r1 / TILE_R); tr++) {
        for (let tc = Math.floor(c0 / TILE_C); tc <= Math.floor(c1 / TILE_C); tc++) {
          const key = s.id + ":" + tr + ":" + tc;
          let tile = tileCache.get(key);
          if (tile) {
            tileCache.delete(key);
            tileCache.set(key, tile);
          } else {
            tile = renderTile(s, tr, tc);
            tileCache.set(key, tile);
            while (tileCache.size > 96) {
              const oldest = tileCache.keys().next().value;
              if (oldest === undefined) break;
              tileCache.delete(oldest);
            }
          }
          ctx.drawImage(tile.canvas, colX(s, tc * TILE_C), rowY(s, tr * TILE_R), tile.w, tile.h);
          for (const text of tile.texts) lastPainted.push(text);
        }
      }
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(HEAD_W + frozenW, HEAD_H + frozenH, Math.max(0, viewW - HEAD_W - frozenW), Math.max(0, viewH - HEAD_H - frozenH));
    ctx.clip();
    blit(Math.max(rowStart, frozenR), rowEnd, Math.max(colStart, frozenC), colEnd);
    for (let r = Math.max(rowStart, frozenR); r <= rowEnd; r++) {
      for (let c = Math.max(colStart, frozenC); c <= colEnd; c++) {
        if (r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2) paintOne(r, c);
      }
    }
    ctx.restore();
    for (let r = 0; r < frozenR; r++) for (let c = colStart; c <= colEnd; c++) paintOne(r, c);
    for (let c = 0; c < frozenC; c++) for (let r = rowStart; r <= rowEnd; r++) paintOne(r, c);
    for (let r = 0; r < frozenR; r++) for (let c = 0; c < frozenC; c++) paintOne(r, c);
    for (const merge of s.merges || []) paintOne(merge.r1, merge.c1);
    ctx.fillStyle = "#f8f9fa";
    ctx.fillRect(0, 0, viewW, HEAD_H);
    ctx.fillRect(0, 0, HEAD_W, viewH);
    ctx.fillStyle = "#444746";
    ctx.font = `${Math.max(8, Math.round(12 * zoom))}px Roboto, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const headerCols = new Set<number>();
    for (let c = 0; c < frozenC; c++) headerCols.add(c);
    for (let c = colStart; c <= colEnd; c++) headerCols.add(c);
    for (const c of headerCols) ctx.fillText(indexToCol(c), colX(s, c) + colW(s, c) / 2, HEAD_H / 2);
    const headerRows = new Set<number>();
    for (let r = 0; r < frozenR; r++) headerRows.add(r);
    for (let r = rowStart; r <= rowEnd; r++) headerRows.add(r);
    for (const r of headerRows) ctx.fillText(String(r + 1), HEAD_W / 2, rowY(s, r) + rowH(s, r) / 2);
    for (const remote of remotes) {
      if (remote.sheet !== s.id) continue;
      const x = colX(s, Math.min(remote.c, remote.c2));
      const y = rowY(s, Math.min(remote.r, remote.r2));
      const x2 = colX(s, Math.max(remote.c, remote.c2)) + colW(s, Math.max(remote.c, remote.c2));
      const y2 = rowY(s, Math.max(remote.r, remote.r2)) + rowH(s, Math.max(remote.r, remote.r2));
      ctx.fillStyle = selectionColor(false, remote.color);
      ctx.fillRect(x, y, x2 - x, y2 - y);
      ctx.strokeStyle = caretColor(false, remote.color);
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, x2 - x - 2, y2 - y - 2);
      ctx.lineWidth = 1;
    }
    const ax = colX(s, head.c);
    const ay = rowY(s, head.r);
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    ctx.strokeRect(ax + 1, ay + 1, colW(s, head.c) - 2, rowH(s, head.r) - 2);
    ctx.fillStyle = "#000";
    ctx.fillRect(ax + colW(s, head.c) - 5, ay + rowH(s, head.r) - 5, 6, 6);
    ctx.lineWidth = 1;
    const commented = new Set<string>();
    for (const thread of threads) {
      if (thread.resolved) continue;
      const at = a1ToIndex(thread.quote);
      if (at) commented.add(at.r + "," + at.c);
    }
    ctx.fillStyle = "#f9ab00";
    for (const key of commented) {
      const [r, c] = key.split(",").map(Number);
      const x = colX(s, c);
      const y = rowY(s, r);
      const w = colW(s, c);
      if (w < 10 || rowH(s, r) < 10 || x > viewW || y > viewH) continue;
      ctx.beginPath();
      ctx.moveTo(x + w - 9, y + 1);
      ctx.lineTo(x + w - 1, y + 1);
      ctx.lineTo(x + w - 1, y + 9);
      ctx.closePath();
      ctx.fill();
    }
    namebox.textContent = indexToCol(head.c) + (head.r + 1);
    if (!editing) {
      formula.value = s.cells[cellKey(head.r, head.c)]?.v || "";
      fitFormula();
      hideArg();
      hideCol();
    }
    placeValidation(s);
    lastFrame = performance.now() - started;
  }

  function visibleStart(prefix: number[], frozen: number, count: number, scroll: number, view: number): number {
    if (count <= frozen) return frozen;
    const top = scroll + prefix[frozen];
    let lo = frozen;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (prefix[mid + 1] <= top) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function visibleEnd(prefix: number[], start: number, count: number, scroll: number, view: number): number {
    if (count <= start) return start;
    const bottom = scroll + view;
    let lo = start;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (prefix[mid] < bottom) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function placeValidation(s: Sheet): void {
    const list = listFor(s, head.r, head.c);
    if (!list || preview) {
      valid.hidden = true;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const host = (document.querySelector("#body") as HTMLElement).getBoundingClientRect();
    valid.hidden = false;
    const x = colX(s, head.c);
    const y = rowY(s, head.r);
    valid.style.left = rect.left - host.left + x + colW(s, head.c) - 18 + "px";
    valid.style.top = rect.top - host.top + y + 1 + "px";
    const current = s.cells[cellKey(head.r, head.c)]?.v || "";
    const options = ["", ...list];
    if (valid.dataset.items !== options.join("\n")) {
      valid.innerHTML = "";
      for (const item of options) {
        const opt = document.createElement("option");
        opt.value = item;
        opt.textContent = item || "▾";
        valid.appendChild(opt);
      }
      valid.dataset.items = options.join("\n");
    }
    valid.value = list.includes(current) ? current : "";
  }

  function paintFilters(): void {
    let host = document.querySelector("#filter-hosts") as HTMLElement | null;
    if (!host) {
      host = document.createElement("div");
      host.id = "filter-hosts";
      stage.append(host);
    }
    host.replaceChildren();
    const label = document.querySelector("[data-act=filter]");
    if (label) label.textContent = filterOn ? "Turn off filter" : "Create a filter";
    document.querySelector("#filter-tool")?.setAttribute("aria-pressed", String(filterOn));
    if (!filterOn) return;
    const s = sheet();
    let maxC = 0;
    for (const key of Object.keys(s.cells)) maxC = Math.max(maxC, Number(key.split(",")[1]));
    for (let c = 0; c <= maxC; c++) {
      const x = colX(s, c);
      const y = rowY(s, 0);
      const w = colW(s, c);
      if (x + w < 0 || x > viewW) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "filter-btn";
      btn.setAttribute("aria-label", "Filter " + indexToCol(c));
      btn.textContent = "▾";
      btn.style.left = x + w - 20 + "px";
      btn.style.top = y + 3 + "px";
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        openFilter(c, btn);
      });
      host.append(btn);
    }
  }
  function openFilter(col: number, anchor: HTMLElement): void {
    const pop = document.querySelector("#filter-pop") as HTMLElement;
    const s = sheet();
    const values = new Set<string>();
    for (const [key, cell] of Object.entries(s.cells)) {
      const [rs, cs] = key.split(",");
      if (Number(cs) !== col || Number(rs) === 0 || !cell.v) continue;
      values.add(cell.v);
    }
    const allow = filterAllow.get(col);
    pop.replaceChildren();
    const cond = filterCond.get(col);
    const condRow = document.createElement("label");
    const condOp = document.createElement("select");
    condOp.setAttribute("aria-label", "Filter condition");
    for (const [value, name] of [["", "No condition"], ["gt", "Greater than"], ["lt", "Less than"], ["contains", "Text contains"]] as const) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = name;
      condOp.append(opt);
    }
    condOp.value = cond?.op || "";
    const condText = document.createElement("input");
    condText.type = "text";
    condText.placeholder = "Value";
    condText.setAttribute("aria-label", "Condition value");
    condText.value = cond?.text || "";
    const applyCond = () => {
      const op = condOp.value as "gt" | "lt" | "contains" | "";
      const text = condText.value.trim();
      if (!op || !text) filterCond.delete(col);
      else filterCond.set(col, { op, text });
      paint();
    };
    condOp.addEventListener("change", applyCond);
    condText.addEventListener("input", applyCond);
    condRow.append(condOp, condText);
    const all = document.createElement("button");
    all.type = "button";
    all.textContent = "Show all";
    all.addEventListener("click", () => {
      filterAllow.delete(col);
      filterCond.delete(col);
      pop.hidden = true;
      paint();
    });
    pop.append(condRow, all);
    for (const value of [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))) {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = !allow || allow.has(value);
      box.addEventListener("change", () => {
        const next = new Set(filterAllow.get(col) || values);
        if (box.checked) next.add(value);
        else next.delete(value);
        if (next.size >= values.size) filterAllow.delete(col);
        else filterAllow.set(col, next);
        paint();
      });
      label.append(box, document.createTextNode(value));
      pop.append(label);
    }
    pop.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const width = pop.offsetWidth || 180;
    const height = pop.offsetHeight || 40;
    pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
    let top = rect.bottom + 4;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
    pop.style.top = top + "px";
  }
  let announced = "";
  function announceCell(): void {
    const live = document.querySelector("#grid-live");
    if (!live) return;
    const value = shown(sheet(), head.r, head.c);
    const text = indexToCol(head.c) + (head.r + 1) + ", " + (value || "blank");
    if (text === announced) return;
    announced = text;
    live.textContent = text;
  }
  function ensureVisibleSheet(): void {
    const sheets = book().sheets;
    if (!sheets[sheetIndex]?.hidden) return;
    const next = sheets.findIndex((item) => !item.hidden);
    if (next < 0) return;
    sheetIndex = next;
    anchor = { r: 0, c: 0 };
    head = { ...anchor };
  }
  function paint(): void {
    ensureVisibleSheet();
    paintGrid();
    paintTabs();
    paintChart();
    paintThreads();
    paintFilters();
    announceCell();
    syncFontControls();
    syncMergeButton();
    (window as unknown as { __sheet: unknown }).__sheet = api;
  }

  let sheetMenuId = "";
  function closeSheetMenu(): void {
    (document.querySelector("#sheet-menu") as HTMLElement).hidden = true;
    sheetMenuId = "";
  }
  function openSheetMenu(id: string, anchor: HTMLElement): void {
    sheetMenuId = id;
    const menu = document.querySelector("#sheet-menu") as HTMLElement;
    const del = document.querySelector("#sheet-delete") as HTMLButtonElement;
    del.disabled = book().sheets.length <= 1;
    const hide = document.querySelector("#sheet-hide") as HTMLButtonElement;
    hide.disabled = book().sheets.filter((item) => !item.hidden).length <= 1;
    const sheets = book().sheets;
    const from = sheets.findIndex((item) => item.id === id);
    const canMove = (dir: number) => {
      let to = from + dir;
      while (to >= 0 && to < sheets.length && sheets[to].hidden) to += dir;
      return to >= 0 && to < sheets.length;
    };
    (document.querySelector("#sheet-move-left") as HTMLButtonElement).disabled = !canMove(-1);
    (document.querySelector("#sheet-move-right") as HTMLButtonElement).disabled = !canMove(1);
    menu.hidden = false;
    if (window.matchMedia("(max-width: 640px)").matches) {
      menu.style.left = "";
      menu.style.top = "";
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    let top = rect.top - height - 4;
    if (top < 8) top = Math.min(rect.bottom + 4, window.innerHeight - height - 8);
    menu.style.left = left + "px";
    menu.style.top = top + "px";
  }
  function paintTabs(): void {
    closeSheetMenu();
    const root = document.querySelector("#tabs") as HTMLElement;
    root.replaceChildren();
    book().sheets.forEach((item, index) => {
      if (item.hidden) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = index === sheetIndex ? "sheet on" : "sheet";
      btn.textContent = item.name;
      if (item.color) btn.style.boxShadow = `inset 0 -3px 0 ${item.color}`;
      btn.addEventListener("click", () => {
        sheetIndex = index;
        anchor = { r: 0, c: 0 };
        head = anchor;
        paint();
      });
      btn.addEventListener("dblclick", () => {
        const name = window.prompt("Rename sheet", item.name);
        if (name && canEdit()) submit([{ t: "rensheet", sheet: item.id, name }]);
      });
      btn.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        sheetIndex = index;
        paint();
        const tab = [...root.querySelectorAll("button.sheet")][index] as HTMLElement | undefined;
        if (tab) openSheetMenu(item.id, tab);
      });
      root.appendChild(btn);
      if (index === sheetIndex) {
        const menuBtn = document.createElement("button");
        menuBtn.type = "button";
        menuBtn.className = "sheet-menu";
        menuBtn.setAttribute("aria-label", "Sheet menu");
        menuBtn.textContent = "▾";
        menuBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          openSheetMenu(item.id, menuBtn);
        });
        root.appendChild(menuBtn);
      }
    });
    const add = document.createElement("button");
    add.type = "button";
    add.textContent = "+";
    add.setAttribute("aria-label", "Add sheet");
    add.addEventListener("click", () => addBlankSheet());
    root.appendChild(add);
  }
  document.querySelector("#sheet-menu")!.addEventListener("click", (ev) => {
    const swatch = (ev.target as HTMLElement).closest("[data-sheet-color]") as HTMLElement | null;
    if (!swatch) return;
    const id = sheetMenuId;
    closeSheetMenu();
    if (!id || !canEdit()) return;
    submit([{ t: "sheetcolor", sheet: id, color: swatch.dataset.sheetColor || "" }]);
    paint();
  });
  document.querySelector("#sheet-duplicate")!.addEventListener("click", () => {
    const src = book().sheets.find((entry) => entry.id === sheetMenuId);
    closeSheetMenu();
    if (!src || !canEdit()) return;
    const id = "s" + Math.random().toString(36).slice(2, 8);
    const taken = new Set(book().sheets.map((entry) => entry.name));
    let name = ("Copy of " + src.name).slice(0, 40);
    if (taken.has(name)) {
      let n = 2;
      while (taken.has((name + " " + n).slice(0, 40))) n += 1;
      name = (name + " " + n).slice(0, 40);
    }
    const copy = structuredClone(src);
    delete copy.hidden;
    submit([{ t: "dupsheet", sheet: src.id, id, name, copy }]);
    const index = book().sheets.findIndex((entry) => entry.id === id);
    if (index >= 0) {
      sheetIndex = index;
      anchor = { r: 0, c: 0 };
      head = anchor;
      paint();
    }
  });
  document.querySelector("#sheet-rename")!.addEventListener("click", () => {
    const item = book().sheets.find((entry) => entry.id === sheetMenuId);
    closeSheetMenu();
    if (!item || !canEdit()) return;
    const name = window.prompt("Rename sheet", item.name);
    if (name) submit([{ t: "rensheet", sheet: item.id, name }]);
  });
  document.querySelector("#sheet-hide")!.addEventListener("click", () => {
    const id = sheetMenuId;
    closeSheetMenu();
    if (!id || !canEdit()) return;
    if (book().sheets.filter((item) => !item.hidden).length <= 1) return;
    submit([{ t: "hidesheet", sheet: id, hidden: true }]);
  });
  document.querySelector("#unhide-cancel")!.addEventListener("click", () => {
    (document.querySelector("#unhide-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  function moveSheet(dir: -1 | 1): void {
    const id = sheetMenuId;
    const sheets = book().sheets;
    const from = sheets.findIndex((item) => item.id === id);
    let to = from + dir;
    while (to >= 0 && to < sheets.length && sheets[to]?.hidden) to += dir;
    closeSheetMenu();
    if (!id || from < 0 || to < 0 || to >= sheets.length || !canEdit()) return;
    const order = sheets.map((item) => item.id);
    const [moved] = order.splice(from, 1);
    order.splice(to, 0, moved);
    submit([{ t: "movesheet", sheet: id, order }]);
    const index = book().sheets.findIndex((item) => item.id === id);
    if (index >= 0) {
      sheetIndex = index;
      anchor = { r: 0, c: 0 };
      head = { ...anchor };
      paint();
    }
  }
  document.querySelector("#sheet-move-left")!.addEventListener("click", () => moveSheet(-1));
  document.querySelector("#sheet-move-right")!.addEventListener("click", () => moveSheet(1));
  document.querySelector("#sheet-delete")!.addEventListener("click", () => {
    if (!sheetMenuId || book().sheets.length <= 1 || !canEdit()) return;
    const id = sheetMenuId;
    closeSheetMenu();
    submit([{ t: "delsheet", sheet: id }]);
    sheetIndex = Math.min(sheetIndex, book().sheets.length - 1);
    paint();
  });
  document.addEventListener("pointerdown", (ev) => {
    const menu = document.querySelector("#sheet-menu") as HTMLElement;
    if (!menu || menu.hidden) return;
    if ((ev.target as HTMLElement).closest("#sheet-menu, .sheet-menu")) return;
    closeSheetMenu();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !(document.querySelector("#sheet-menu") as HTMLElement).hidden) closeSheetMenu();
  });

  function paintChart(): void {
    const box = document.querySelector("#chartbox") as HTMLElement;
    const charts = book().charts.filter((chart) => chart.sheet === sheet().id);
    box.hidden = charts.length === 0;
    if (!charts.length) return;
    const chart = charts[charts.length - 1];
    const heading = box.querySelector("h3");
    if (heading) heading.textContent = chart.kind === "placeholder" ? chart.note || "Chart" : chart.title || "Chart";
    const axes = box.querySelector("#chart-axes");
    if (axes) axes.textContent = [chart.yTitle, chart.xTitle].filter(Boolean).join(" · ");
    const canvas = document.querySelector("#chart") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ink = chart.color || "#0f9d58";
    canvas.dataset.color = ink;
    canvas.dataset.kind = chart.kind || "bar";
    ctx.clearRect(0, 0, 280, 160);
    if (chart.kind === "placeholder") {
      ctx.fillStyle = "#444746";
      ctx.font = "14px Roboto, sans-serif";
      ctx.fillText(chart.note || "Chart", 16, 80);
      return;
    }
    const values = chartPoints(book(), chart);
    canvas.dataset.labels = values.map((item) => item.name).join("|");
    const max = Math.max(1, ...values.map((item) => Math.abs(item.n)));
    const slice = values.slice(0, 8);
    if (chart.kind === "pie") {
      const total = slice.reduce((sum, item) => sum + Math.abs(item.n), 0) || 1;
      const colors = [ink, "#4285f4", "#f4b400", "#db4437", "#ab47bc", "#00acc1"];
      let angle = -Math.PI / 2;
      slice.forEach((item, n) => {
        const sweep = (Math.abs(item.n) / total) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(110, 78);
        ctx.arc(110, 78, 58, angle, angle + sweep);
        ctx.fillStyle = colors[n % colors.length];
        ctx.fill();
        angle += sweep;
      });
      return;
    }
    if (chart.kind === "line") {
      ctx.beginPath();
      slice.forEach((item, n) => {
        const x = 20 + n * 32;
        const y = 140 - (Math.abs(item.n) / max) * 110;
        if (n === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.lineWidth = 1;
      return;
    }
    slice.forEach((item, n) => {
      const h = (Math.abs(item.n) / max) * 110;
      ctx.fillStyle = ink;
      ctx.fillRect(16 + n * 32, 140 - h, 22, h);
      ctx.fillStyle = "#444746";
      ctx.font = "10px Roboto";
      ctx.fillText(item.name, 16 + n * 32, 154);
    });
  }

  let composer: { kind: "new"; cell: string; draft: string } | { kind: "reply"; id: string; draft: string } | null = null;
  let focusComposer = false;

  function paintThreads(): void {
    const list = document.querySelector("#thread-list") as HTMLElement;
    const typing = document.activeElement instanceof HTMLTextAreaElement && list.contains(document.activeElement);
    list.replaceChildren();
    if (composer?.kind === "new") {
      const form = document.createElement("form");
      form.className = "note";
      const label = document.createElement("div");
      label.className = "note-cell";
      label.textContent = "Comment on " + composer.cell;
      const area = document.createElement("textarea");
      area.setAttribute("aria-label", "Comment");
      area.value = composer.draft;
      area.addEventListener("input", () => {
        if (composer?.kind === "new") composer.draft = area.value;
      });
      const submit = document.createElement("button");
      submit.type = "submit";
      submit.textContent = "Comment";
      form.append(label, area, submit);
      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const text = area.value.trim();
        const cell = composer?.kind === "new" ? composer.cell : "";
        if (!text || !cell) return;
        const thread: Thread = {
          id: ("c" + Math.random().toString(36).slice(2, 12)).slice(0, 20),
          sid,
          name: displayName(),
          color: selfColor,
          text,
          ts: Date.now(),
          quote: cell,
          resolved: false,
          replies: [],
        };
        composer = null;
        threads = threads.filter((item) => item.id !== thread.id).concat(thread);
        send({ t: "thread", thread });
        paint();
      });
      list.append(form);
      if (focusComposer || typing) {
        focusComposer = false;
        queueMicrotask(() => area.focus());
      }
    }
    const notes: { quote: string; text: string }[] = [];
    for (const [key, cell] of Object.entries(sheet().cells)) {
      if (!cell.note) continue;
      const [rs, cs] = key.split(",");
      notes.push({ quote: indexToCol(Number(cs)) + (Number(rs) + 1), text: cell.note });
    }
    const open = threads.filter((thread) => !thread.resolved);
    for (const card of uniqueComments(open, notes)) {
      const el = document.createElement("article");
      el.className = "note";
      if (card.quote) {
        const where = document.createElement("div");
        where.className = "note-cell";
        where.textContent = card.quote;
        el.append(where);
      }
      const body = document.createElement("p");
      body.textContent = card.text;
      el.append(body);
      const thread = card.thread;
      if (thread) {
        for (const reply of thread.replies) {
          const row = document.createElement("div");
          row.className = "note-reply";
          row.textContent = reply.text;
          el.append(row);
        }
        const replying = composer?.kind === "reply" && composer.id === thread.id;
        if (replying && composer?.kind === "reply") {
          const draft = composer.draft;
          const form = document.createElement("form");
          const area = document.createElement("textarea");
          area.setAttribute("aria-label", "Reply");
          area.value = draft;
          area.addEventListener("input", () => {
            if (composer?.kind === "reply" && composer.id === thread.id) composer.draft = area.value;
          });
          const submit = document.createElement("button");
          submit.type = "submit";
          submit.textContent = "Reply";
          form.append(area, submit);
          form.addEventListener("submit", (ev) => {
            ev.preventDefault();
            const text = area.value.trim();
            if (!text) return;
            const replyId = ("r" + Math.random().toString(36).slice(2, 12)).slice(0, 20);
            const next: Thread = {
              ...thread,
              replies: [...thread.replies, { id: replyId, sid, name: displayName(), text, ts: Date.now() }],
            };
            threads = threads.filter((item) => item.id !== thread.id).concat(next);
            send({ t: "reply", id: thread.id, replyId, text });
            composer = null;
            paint();
          });
          el.append(form);
          if (focusComposer || typing) {
            focusComposer = false;
            queueMicrotask(() => area.focus());
          }
        }
        const actions = document.createElement("div");
        actions.className = "note-actions";
        if (!replying) {
          const replyBtn = document.createElement("button");
          replyBtn.type = "button";
          replyBtn.textContent = "Reply";
          replyBtn.addEventListener("click", () => {
            composer = { kind: "reply", id: thread.id, draft: "" };
            focusComposer = true;
            paintThreads();
          });
          actions.append(replyBtn);
        }
        const resolveBtn = document.createElement("button");
        resolveBtn.type = "button";
        resolveBtn.textContent = "Resolve";
        resolveBtn.addEventListener("click", () => {
          threads = threads.map((item) => (item.id === thread.id ? { ...item, resolved: true } : item));
          send({ t: "resolve", id: thread.id, resolved: true });
          if (composer?.kind === "reply" && composer.id === thread.id) composer = null;
          paint();
        });
        actions.append(resolveBtn);
        el.append(actions);
      }
      list.append(el);
    }
  }

  function bindPeerNameTip(anchor: HTMLElement, name: string): void {
    const tipOf = (): HTMLElement => {
      let tip = document.querySelector<HTMLElement>("#avatar-tip");
      if (!tip) {
        tip = document.createElement("div");
        tip.id = "avatar-tip";
        tip.className = "avatar-tip";
        tip.setAttribute("role", "tooltip");
        document.body.append(tip);
      }
      return tip;
    };
    const hide = () => {
      const tip = document.querySelector<HTMLElement>("#avatar-tip");
      if (tip) tip.style.display = "none";
    };
    const show = () => {
      const tip = tipOf();
      tip.textContent = name;
      tip.style.display = "block";
      tip.style.left = "0px";
      tip.style.top = "0px";
      const r = anchor.getBoundingClientRect();
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const left = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), Math.max(8, window.innerWidth - tw - 8));
      let top = r.bottom + 6;
      if (top + th > window.innerHeight - 8) top = Math.max(8, r.top - th - 6);
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    };
    let hideTimer = 0;
    anchor.addEventListener("mouseenter", () => {
      window.clearTimeout(hideTimer);
      show();
    });
    anchor.addEventListener("mouseleave", hide);
    anchor.addEventListener("click", () => {
      window.clearTimeout(hideTimer);
      show();
      hideTimer = window.setTimeout(hide, 2500);
    });
  }

  function paintAvatars(selfSid: string): void {
    const root = document.querySelector("#avatars") as HTMLElement;
    root.innerHTML = "";
    const people = [{ sid: selfSid, name: displayName(), color: selfColor }, ...remotes];
    const seen = new Set<string>();
    for (const person of people) {
      if (seen.has(person.sid)) continue;
      seen.add(person.sid);
      const el = document.createElement("div");
      const mine = person.sid === selfSid;
      el.className = mine ? "avatar self" : "avatar";
      const own = mine ? selfPerson() : null;
      if (own && (own.avatar?.emoji || own.address)) {
        el.innerHTML = avatarInnerHtml(own, 32);
        el.style.overflow = "hidden";
        if (own.avatar?.color && own.avatar.emoji) {
          el.style.background = own.avatar.color;
          el.style.color = "#fff";
        }
      } else el.textContent = (person.name[0] || "?").toUpperCase();
      el.title = mine ? "Your account" : person.name;
      if (mine) {
        el.dataset.testid = "self-avatar";
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", "Your account");
        el.tabIndex = 0;
        el.style.cursor = "pointer";
        el.addEventListener("click", () =>
          showSelfIdentity(el, () => {
            const next = window.prompt("Name shown to others", displayName());
            if (!next) return;
            sessionStorage.setItem("felarumi-name", next.trim().slice(0, 40) || "Guest");
            paintAvatars(selfSid);
          }),
        );
      }
      if (!mine) {
        el.style.background = hexAlpha(person.color, 0.16);
        el.style.color = person.color;
        el.style.boxShadow = `0 0 0 2px ${person.color}`;
        bindPeerNameTip(el, person.name);
        root.appendChild(el);
      } else {
        const chip = document.createElement("div");
        chip.className = "avatar-chip self";
        const label = document.createElement("span");
        label.className = "avatar-name";
        label.textContent = person.name;
        chip.append(el, label);
        root.appendChild(chip);
      }
    }
  }

  const FN_HELP: [string, string][] = [
    ["SUM", "SUM(range)"],
    ["AVERAGE", "AVERAGE(range)"],
    ["COUNT", "COUNT(range)"],
    ["MAX", "MAX(range)"],
    ["MIN", "MIN(range)"],
    ["IF", "IF(condition, if_true, if_false)"],
    ["IFS", "IFS(condition, value, ...)"],
    ["SUMIF", "SUMIF(range, criterion, sum_range)"],
    ["SUMIFS", "SUMIFS(sum_range, range, criterion)"],
    ["COUNTIF", "COUNTIF(range, criterion)"],
    ["COUNTIFS", "COUNTIFS(range, criterion, ...)"],
    ["VLOOKUP", "VLOOKUP(key, range, column, exact)"],
    ["XLOOKUP", "XLOOKUP(key, lookup_range, result_range)"],
    ["INDEX", "INDEX(range, row, column)"],
    ["MATCH", "MATCH(key, range, type)"],
    ["ROUND", "ROUND(number, digits)"],
    ["AND", "AND(condition, ...)"],
    ["OR", "OR(condition, ...)"],
    ["NOT", "NOT(condition)"],
    ["DATE", "DATE(year, month, day)"],
    ["TEXT", "TEXT(number, format)"],
    ["STDEV", "STDEV(range)"],
    ["SUMPRODUCT", "SUMPRODUCT(range, range)"],
    ["COUNTBLANK", "COUNTBLANK(range)"],
    ["LARGE", "LARGE(range, k)"],
    ["MODE", "MODE(range)"],
    ["RANK", "RANK(value, range)"],
    ["PERCENTILE", "PERCENTILE(range, percent)"],
    ["QUARTILE", "QUARTILE(range, quart)"],
    ["SIGN", "SIGN(number)"],
    ["PI", "PI()"],
    ["HYPERLINK", "HYPERLINK(url, label)"],
    ["SPARKLINE", "SPARKLINE(range, line or bar)"],
    ["IMAGE", "IMAGE(url, mode, height, width)"],
    ["RAND", "RAND()"],
    ["RANDBETWEEN", "RANDBETWEEN(low, high)"],
    ["CHAR", "CHAR(code)"],
    ["JOIN", "JOIN(delimiter, values)"],
    ["REGEXMATCH", "REGEXMATCH(text, pattern)"],
    ["DATEVALUE", "DATEVALUE(text)"],
    ["NA", "NA()"],
    ["ROW", "ROW()"],
    ["OFFSET", "OFFSET(cell, rows, cols)"],
    ["INDIRECT", "INDIRECT(ref)"],
    ["ADDRESS", "ADDRESS(row, column)"],
    ["COLUMN", "COLUMN()"],
    ["XMATCH", "XMATCH(key, range)"],
    ["LOOKUP", "LOOKUP(key, range, result)"],
    ["DATEDIF", "DATEDIF(start, end, unit)"],
    ["WEEKNUM", "WEEKNUM(date)"],
    ["NETWORKDAYS", "NETWORKDAYS(start, end)"],
    ["WORKDAY", "WORKDAY(start, days)"],
    ["PMT", "PMT(rate, periods, present)"],
    ["FV", "FV(rate, periods, payment)"],
    ["PV", "PV(rate, periods, payment)"],
    ["NPV", "NPV(rate, cashflows)"],
    ["IRR", "IRR(cashflows)"],
    ["RATE", "RATE(periods, payment, present)"],
  ];
  let suggestAt = 0;
  let suggestHits: [string, string][] = [];
  function suggestPop(): HTMLElement {
    return document.querySelector("#fn-pop") as HTMLElement;
  }
  function suggestOpen(): boolean {
    return !suggestPop().hidden;
  }
  function hideSuggest(): void {
    suggestPop().hidden = true;
    suggestHits = [];
    suggestAt = 0;
  }
  function argPop(): HTMLElement {
    return document.querySelector("#fn-arg") as HTMLElement;
  }
  function hideArg(): void {
    const box = argPop();
    if (box.hidden) return;
    box.hidden = true;
    box.replaceChildren();
  }
  /** The function call the caret is filling, ignoring commas inside strings and nested calls. */
  function openCall(value: string, caret: number): { name: string; arg: number } | null {
    const stack: { name: string; arg: number }[] = [];
    let quote = false;
    for (let i = 0; i < caret; i++) {
      const ch = value[i];
      if (quote) {
        if (ch === '"') {
          if (value[i + 1] === '"') i++;
          else quote = false;
        }
        continue;
      }
      if (ch === '"') {
        quote = true;
        continue;
      }
      if (ch === "(") {
        let j = i - 1;
        while (j >= 0 && value[j] === " ") j--;
        const end = j + 1;
        while (j >= 0 && /[A-Za-z]/.test(value[j])) j--;
        stack.push({ name: value.slice(j + 1, end).toUpperCase(), arg: 0 });
        continue;
      }
      if (ch === ")") {
        stack.pop();
        continue;
      }
      if (ch === "," && stack.length) stack[stack.length - 1].arg++;
    }
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].name) return stack[i];
    return null;
  }
  function renderArg(): void {
    const box = argPop();
    const value = formula.value;
    if (!value.startsWith("=")) {
      hideArg();
      return;
    }
    const caret = formula.selectionStart ?? value.length;
    const call = openCall(value, caret);
    const help = call ? FN_HELP.find(([name]) => name === call.name) : undefined;
    if (!call || !help) {
      hideArg();
      return;
    }
    const inner = help[1].slice(help[1].indexOf("(") + 1, help[1].lastIndexOf(")"));
    const args = inner ? inner.split(",").map((part) => part.trim()).filter(Boolean) : [];
    box.replaceChildren();
    box.append(call.name + "(");
    if (!args.length) {
      box.append(")");
    } else {
      const at = Math.min(call.arg, args.length - 1);
      args.forEach((arg, index) => {
        if (index) box.append(", ");
        const span = document.createElement("span");
        span.textContent = arg;
        if (index === at) span.className = "on";
        box.append(span);
      });
      box.append(")");
    }
    box.hidden = false;
  }
  function formulaToken(): string | null {
    const value = formula.value;
    if (!value.startsWith("=")) return null;
    const caret = formula.selectionStart ?? value.length;
    const match = /[=+\-*/,(]([A-Za-z]+)$/.exec(value.slice(0, caret));
    return match ? match[1] : null;
  }
  function renderSuggest(): void {
    const token = formulaToken();
    const pop = suggestPop();
    if (token) {
      const prefix = token.toUpperCase();
      suggestHits = FN_HELP.filter(([name]) => name.startsWith(prefix)).slice(0, 8);
      if (suggestHits.length && !(suggestHits.length === 1 && suggestHits[0][0] === prefix)) {
        hideArg();
        if (suggestAt >= suggestHits.length) suggestAt = 0;
        pop.replaceChildren();
        suggestHits.forEach(([name, hint], index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.setAttribute("role", "option");
          if (index === suggestAt) button.className = "on";
          const label = document.createElement("span");
          label.textContent = name;
          const note = document.createElement("span");
          note.className = "fn-hint";
          note.textContent = hint;
          button.append(label, note);
          button.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            suggestAt = index;
            acceptSuggest();
          });
          pop.appendChild(button);
        });
        pop.hidden = false;
        return;
      }
    }
    hideSuggest();
    renderArg();
  }
  function moveSuggest(step: number): void {
    if (!suggestHits.length) return;
    suggestAt = (suggestAt + step + suggestHits.length) % suggestHits.length;
    renderSuggest();
  }
  function acceptSuggest(): void {
    const hit = suggestHits[suggestAt];
    if (!hit) return;
    const caret = formula.selectionStart ?? formula.value.length;
    const token = formulaToken() || "";
    const start = caret - token.length;
    const insert = hit[0] + "(";
    formula.value = formula.value.slice(0, start) + insert + formula.value.slice(caret);
    const next = start + insert.length;
    formula.setSelectionRange(next, next);
    editing = true;
    hideSuggest();
    formula.focus();
    renderSuggest();
  }
  let colHits: string[] = [];
  let colAt = 0;
  function colPop(): HTMLElement {
    return document.querySelector("#col-pop") as HTMLElement;
  }
  function colOpen(): boolean {
    return !colPop().hidden;
  }
  function hideCol(): void {
    const pop = colPop();
    if (pop.hidden) return;
    pop.hidden = true;
    colHits = [];
    colAt = 0;
  }
  function renderCol(): void {
    const pop = colPop();
    const typed = formula.value;
    if (!typed || typed.startsWith("=") || typed.startsWith("'")) {
      hideCol();
      return;
    }
    const prefix = typed.toLowerCase();
    const ranked: { value: string; dist: number }[] = [];
    for (const [key, cell] of Object.entries(sheet().cells)) {
      const comma = key.indexOf(",");
      const r = Number(key.slice(0, comma));
      const c = Number(key.slice(comma + 1));
      if (c !== head.c || r === head.r) continue;
      let value = cell?.v || "";
      if (value.startsWith("'") && !value.startsWith("'=")) value = value.slice(1);
      if (!value || value.startsWith("=")) continue;
      const lower = value.toLowerCase();
      if (!lower.startsWith(prefix) || lower === prefix) continue;
      ranked.push({ value, dist: Math.abs(r - head.r) });
    }
    ranked.sort((a, b) => a.dist - b.dist || a.value.localeCompare(b.value, undefined, { sensitivity: "base" }));
    const hits: string[] = [];
    const seen = new Set<string>();
    for (const item of ranked) {
      const id = item.value.toLowerCase();
      if (seen.has(id)) continue;
      seen.add(id);
      hits.push(item.value);
      if (hits.length >= 8) break;
    }
    if (!hits.length) {
      hideCol();
      return;
    }
    colHits = hits;
    if (colAt >= colHits.length) colAt = 0;
    pop.replaceChildren();
    colHits.forEach((value, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "option");
      if (index === colAt) button.className = "on";
      button.textContent = value;
      button.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        colAt = index;
        acceptCol();
      });
      pop.append(button);
    });
    pop.hidden = false;
  }
  function moveCol(step: number): void {
    if (!colHits.length) return;
    colAt = (colAt + step + colHits.length) % colHits.length;
    renderCol();
  }
  function acceptCol(): void {
    const hit = colHits[colAt];
    if (!hit) return;
    formula.value = hit;
    editing = true;
    hideCol();
    commitFormula();
    move(1, 0, false);
  }
  function pendingGrid(r: number, c: number, raw: string): GridRead {
    const base = reader();
    const name = sheet().name;
    return { ...base, raw: (sheetName, rr, cc) => (sheetName === name && rr === r && cc === c ? raw : base.raw(sheetName, rr, cc)) };
  }
  function pendingNumber(raw: string, r: number, c: number): number | null {
    if (raw.startsWith("=")) {
      const value = evaluate(pendingGrid(r, c, raw), sheet().name, raw, [], { r, c });
      return value.t === "n" ? value.n : null;
    }
    return canonicalNumber(raw);
  }
  function pendingDate(raw: string, r: number, c: number): number | null {
    if (raw.startsWith("=")) {
      const value = evaluate(pendingGrid(r, c, raw), sheet().name, raw, [], { r, c });
      return value.t === "n" ? value.n : null;
    }
    const typed = parseTyped(raw);
    return typed?.format === "date" ? Number(typed.v) : null;
  }
  function pendingText(raw: string, r: number, c: number): string {
    if (raw.startsWith("'") && !raw.startsWith("'=")) return raw.slice(1);
    if (!raw.startsWith("=")) return raw;
    const value = evaluate(pendingGrid(r, c, raw), sheet().name, raw, [], { r, c });
    if (value.t === "s") return value.s;
    if (value.t === "b") return value.b ? "TRUE" : "FALSE";
    if (value.t === "n") return String(value.n);
    if (value.t === "e") return value.e;
    return "";
  }
  /** Why a number, date, text, or formula rule refuses this entry. Empty when it passes or the cell is blank. */
  function criterionProblem(rule: Validation, raw: string, r: number, c: number): string {
    const value = raw.trim();
    if (!value || !rule.criterion) return "";
    if (rule.criterion === "number") {
      const n = pendingNumber(value, r, c);
      const lo = rule.value ?? 0;
      const hi = rule.value2 ?? lo;
      if (n == null) return `${value} is not a number`;
      const low = Math.min(lo, hi);
      const high = Math.max(lo, hi);
      const ok = rule.op === "lt" ? n < lo : rule.op === "eq" ? n === lo : rule.op === "between" ? n >= low && n <= high : n > lo;
      if (ok) return "";
      if (rule.op === "lt") return `${value} is not less than ${lo}`;
      if (rule.op === "eq") return `${value} is not equal to ${lo}`;
      if (rule.op === "between") return `${value} is not between ${low} and ${high}`;
      return `${value} is not greater than ${lo}`;
    }
    if (rule.criterion === "date") {
      const day = pendingDate(value, r, c);
      if (day == null) return `${value} is not a date`;
      const left = Math.floor(day + 1e-8);
      const right = Math.floor((rule.value ?? 0) + 1e-8);
      const ok = rule.op === "dateAfter" ? left > right : rule.op === "dateOn" ? left === right : left < right;
      if (ok) return "";
      const word = rule.op === "dateAfter" ? "after" : rule.op === "dateOn" ? "on" : "before";
      return `${value} is not ${word} ${rule.text || ""}`;
    }
    if (rule.criterion === "text") {
      const hay = pendingText(value, r, c).toLowerCase();
      const needle = (rule.text || "").toLowerCase();
      const ok = rule.op === "eq" ? hay === needle : hay.includes(needle);
      if (ok) return "";
      return rule.op === "eq" ? `${value} is not equal to ${rule.text || ""}` : `${value} does not contain ${rule.text || ""}`;
    }
    let expr = rule.text || "";
    if (!expr.startsWith("=")) expr = "=" + expr;
    const result = evaluate(pendingGrid(r, c, value), sheet().name, shiftFormula(expr, r - rule.r1, c - rule.c1), [], { r, c });
    const ok = result.t === "b" ? result.b : result.t === "n" ? result.n !== 0 : result.t === "s" ? result.s !== "" : false;
    return ok ? "" : `${value} fails ${expr}`;
  }
  function commitFormula(): void {
    hideSuggest();
    hideArg();
    hideCol();
    if (!editing) return;
    editing = false;
    const err = document.querySelector("#valid-error") as HTMLElement | null;
    const rule = (sheet().validations || []).find((item) => !item.check && head.r >= item.r1 && head.r <= item.r2 && head.c >= item.c1 && head.c <= item.c2);
    if (rule && err) {
      const value = formula.value.trim();
      if (rule.criterion) {
        const problem = criterionProblem(rule, formula.value, head.r, head.c);
        if (problem) {
          err.hidden = false;
          err.textContent = `${rule.reject !== false ? "Rejected" : "Warning"}: ${problem}`;
          if (rule.reject !== false) {
            formula.value = sheet().cells[cellKey(head.r, head.c)]?.v || "";
            return;
          }
        } else err.hidden = true;
      } else {
        const allowed = rule.from ? rangeValues(sheet(), rule.from) : rule.list;
        const list = allowed.length ? allowed : rule.list;
        if (value && !list.includes(value)) {
          if (rule.reject !== false) {
            err.hidden = false;
            err.textContent = `Rejected: ${value} is not in the list`;
            formula.value = sheet().cells[cellKey(head.r, head.c)]?.v || "";
            return;
          }
          err.hidden = false;
          err.textContent = `Warning: ${value} is not in the list`;
        } else err.hidden = true;
      }
    } else if (err) err.hidden = true;
    const style = styleOf();
    const typed = !style.format || style.format === "general" ? parseTyped(formula.value) : null;
    if (typed) submit([{ t: "set", sheet: sheet().id, r: head.r, c: head.c, v: typed.v, style: { ...style, format: typed.format, ...(typed.numFmt ? { numFmt: typed.numFmt } : {}) } }]);
    else submit([{ t: "set", sheet: sheet().id, r: head.r, c: head.c, v: formula.value }]);
  }

  function move(dr: number, dc: number, extend: boolean): void {
    commitFormula();
    jumpTo(head.r + dr, head.c + dc, extend);
  }

  /** How much of the stage a phone's on-screen keyboard covers (Chrome Android only shrinks the visual viewport). */
  function keyboardCover(): number {
    const vv = window.visualViewport;
    if (!vv) return 0;
    return Math.max(0, Math.round(stage.getBoundingClientRect().bottom - (vv.offsetTop + vv.height)));
  }

  /** Scroll the stage so the cursor row is on screen and above the keyboard. */
  function revealRow(): void {
    const s = sheet();
    ensurePrefix(s);
    const fr = Math.min(s.freezeR, s.rows);
    if (head.r < fr) return;
    const top = prefixR[head.r] - prefixR[fr];
    const bottom = prefixR[head.r + 1] - prefixR[fr];
    const cover = keyboardCover();
    const viewH = stage.clientHeight - HEAD_H - prefixR[fr] - (cover ? cover + 24 : 0); // keep a row of air above the keyboard
    if (top < stage.scrollTop) stage.scrollTop = top;
    else if (viewH > 0 && bottom > stage.scrollTop + viewH) stage.scrollTop = bottom - viewH;
    scrollY = stage.scrollTop;
  }
  // Editing on a phone: when the keyboard opens over the cursor cell, lift the cell above it.
  window.visualViewport?.addEventListener("resize", () => {
    if (document.activeElement === formula && keyboardCover() > 0) {
      revealRow();
      paintGrid();
    }
  });
  const toolbar = document.querySelector(".toolbar") as HTMLElement | null;

  /** Put the cursor at (r, c), clamped, and scroll the stage so the cell is on screen (as Sheets does). */
  function jumpTo(r: number, c: number, extend: boolean): void {
    commitFormula();
    selAxis = "cell";
    allStage = 0;
    const s = sheet();
    head = { r: Math.max(0, Math.min(s.rows - 1, r)), c: Math.max(0, Math.min(s.cols - 1, c)) };
    if (!extend) anchor = { ...head };
    ensurePrefix(s);
    const fc = Math.min(s.freezeC, s.cols);
    revealRow();
    if (head.c >= fc) {
      const left = prefixC[head.c] - prefixC[fc];
      const right = prefixC[head.c + 1] - prefixC[fc];
      const viewW = stage.clientWidth - HEAD_W - prefixC[fc];
      if (left < stage.scrollLeft) stage.scrollLeft = left;
      else if (viewW > 0 && right > stage.scrollLeft + viewW) stage.scrollLeft = right - viewW;
      scrollX = stage.scrollLeft;
    }
    sendSel();
    paint();
  }

  const filled = (r: number, c: number) => !!sheet().cells[cellKey(r, c)]?.v;
  /** Ctrl+Arrow: jump to the edge of the current block of data, or to the next filled cell (Sheets behaviour). */
  function edge(dr: number, dc: number): { r: number; c: number } {
    const s = sheet();
    let r = head.r;
    let c = head.c;
    const inside = (rr: number, cc: number) => rr >= 0 && cc >= 0 && rr < s.rows && cc < s.cols;
    if (filled(r, c) && inside(r + dr, c + dc) && filled(r + dr, c + dc)) {
      while (inside(r + dr, c + dc) && filled(r + dr, c + dc)) { r += dr; c += dc; }
      return { r, c };
    }
    while (inside(r + dr, c + dc)) {
      r += dr; c += dc;
      if (filled(r, c)) return { r, c };
    }
    return { r, c };
  }
  function lastUsed(): { r: number; c: number } {
    let r = 0;
    let c = 0;
    for (const key of Object.keys(sheet().cells)) {
      if (!sheet().cells[key]?.v) continue;
      const [kr, kc] = key.split(",").map(Number);
      if (Number.isFinite(kr) && Number.isFinite(kc)) { r = Math.max(r, kr); c = Math.max(c, kc); }
    }
    return { r, c };
  }

  function sendSel(): void {
    send({ t: "sel", sheet: sheet().id, r: anchor.r, c: anchor.c, r2: head.r, c2: head.c });
  }

  function hitCol(x: number): number {
    const s = sheet();
    const frozen = Math.min(s.freezeC, s.cols);
    const local = x - HEAD_W;
    const content = local < prefixC[frozen] ? local : local + scrollX;
    let lo = 0;
    let hi = Math.max(0, s.cols - 1);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (prefixC[mid] <= content) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  function hitRow(y: number): number {
    const s = sheet();
    const frozen = Math.min(s.freezeR, s.rows);
    const local = y - HEAD_H;
    const content = local < prefixR[frozen] ? local : local + scrollY;
    let lo = 0;
    let hi = Math.max(0, s.rows - 1);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (prefixR[mid] <= content) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  function hit(x: number, y: number): { r: number; c: number; edge: "col" | "row" | "" } {
    const s = sheet();
    ensurePrefix(s);
    if (y < HEAD_H && x >= HEAD_W) {
      const c = hitCol(x);
      const left = colX(s, c);
      if (Math.abs(x - (left + colW(s, c))) < 4) return { r: 0, c, edge: "col" };
      return { r: head.r, c: head.c, edge: "" };
    }
    if (x < HEAD_W && y >= HEAD_H) {
      const r = hitRow(y);
      const top = rowY(s, r);
      if (Math.abs(y - (top + rowH(s, r))) < 4) return { r, c: 0, edge: "row" };
      return { r: head.r, c: head.c, edge: "" };
    }
    if (x < HEAD_W || y < HEAD_H) return { r: head.r, c: head.c, edge: "" };
    return { r: hitRow(y), c: hitCol(x), edge: "" };
  }

  function follow(link: string): void {
    if (link.startsWith("#")) {
      const body = link.slice(1);
      const bang = body.lastIndexOf("!");
      const name = bang >= 0 ? body.slice(0, bang).replace(/^'/, "").replace(/'$/, "") : body;
      const ref = bang >= 0 ? body.slice(bang + 1) : "A1";
      const index = book().sheets.findIndex((item) => item.name === name);
      const at = a1ToIndex(ref);
      if (index >= 0) {
        sheetIndex = index;
        if (at) {
          anchor = at;
          head = at;
        }
        paint();
      }
      return;
    }
    window.open(link, "_blank", "noopener");
  }

  let resizing: { edge: "col" | "row"; index: number; start: number; size: number } | null = null;
  let filling = false;
  // The canvas is not focusable: without this the click's default focus change moves focus from the formula bar to <body>,
  // and typing into the selected cell goes nowhere.
  canvas.addEventListener("mousedown", (ev) => ev.preventDefault());
  // Touch (Sheets mobile): a tap selects without opening the keyboard; a tap on the selected cell (or a double-tap)
  // edits it in the formula bar. A drag scrolls the grid natively (the browser cancels the pointer), so nothing selects.
  let touch: { id: number; x: number; y: number } | null = null;
  const touchTap = (ev: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const cell = hit(ev.clientX - rect.left, ev.clientY - rect.top);
    if (cell.edge) return;
    const s = sheet();
    const same = head.r === cell.r && head.c === cell.c;
    const link = cellLink(s, cell.r, cell.c);
    if (same && link) {
      follow(link);
      return;
    }
    if (same) {
      editing = true;
      formula.focus();
      return;
    }
    commitFormula();
    head = { r: cell.r, c: cell.c };
    anchor = { ...head };
    sendSel();
    paint();
    if (document.activeElement === formula) formula.blur();
  };
  canvas.addEventListener("pointerdown", (ev) => {
    if (ev.button === 2) {
      ev.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const cell = hit(ev.clientX - rect.left, ev.clientY - rect.top);
      const box = bounds();
      const inside = cell.r >= box.r1 && cell.r <= box.r2 && cell.c >= box.c1 && cell.c <= box.c2;
      if (!cell.edge && !inside) {
        commitFormula();
        head = { r: cell.r, c: cell.c };
        anchor = { ...head };
        selAxis = "cell";
        allStage = 0;
        sendSel();
        paint();
      }
      formula.focus();
      return;
    }
    if (ev.pointerType === "touch") {
      touch = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const s = sheet();
    ensurePrefix(s);
    const hx = colX(s, head.c) + colW(s, head.c);
    const hy = rowY(s, head.r) + rowH(s, head.r);
    if (Math.abs(x - hx) < 6 && Math.abs(y - hy) < 6) {
      filling = true;
      return;
    }
    const cell = hit(x, y);
    if (cell.edge) {
      resizing = { edge: cell.edge, index: cell.edge === "col" ? cell.c : cell.r, start: cell.edge === "col" ? x : y, size: (cell.edge === "col" ? colW(s, cell.c) : rowH(s, cell.r)) / zoom };
      return;
    }
    if (checkboxAt(s, cell.r, cell.c) && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && canEdit()) {
      const cur = s.cells[cellKey(cell.r, cell.c)]?.v || "";
      const next = /^(true|1)$/i.test(cur.trim()) ? "FALSE" : "TRUE";
      head = { r: cell.r, c: cell.c };
      anchor = { ...head };
      submit([{ t: "set", sheet: s.id, r: cell.r, c: cell.c, v: next }]);
      formula.focus();
      return;
    }
    const link = cellLink(s, cell.r, cell.c);
    if (link && !ev.shiftKey && (ev.ctrlKey || ev.metaKey || (head.r === cell.r && head.c === cell.c))) {
      follow(link);
      return;
    }
    commitFormula();
    head = { r: cell.r, c: cell.c };
    if (!ev.shiftKey) anchor = { ...head };
    selAxis = "cell";
    allStage = 0;
    if (brush && canEdit() && !ev.shiftKey) {
      const paintStyle = brush;
      brush = null;
      document.querySelector("#paint")?.classList.remove("on");
      submit([{ t: "set", sheet: s.id, r: cell.r, c: cell.c, style: { ...paintStyle } }]);
    }
    sendSel();
    paint();
    formula.focus();
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (!resizing && !filling) return;
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    if (resizing) {
      const size = Math.max(20, Math.round(resizing.size + (resizing.edge === "col" ? x - resizing.start : y - resizing.start) / zoom));
      submit([{ t: "resize", sheet: sheet().id, axis: resizing.edge, index: resizing.index, size }]);
      resizing = { ...resizing, start: resizing.edge === "col" ? x : y, size };
      return;
    }
    const cell = hit(x, y);
    head = { r: cell.r, c: cell.c };
    paint();
  });
  canvas.addEventListener("pointercancel", () => {
    touch = null;
  });
  canvas.addEventListener("pointerup", (ev) => {
    if (ev.pointerType === "touch") {
      const t = touch;
      touch = null;
      if (t && t.id === ev.pointerId && Math.hypot(ev.clientX - t.x, ev.clientY - t.y) < 10) touchTap(ev);
      return;
    }
    if (filling) {
      const sr = anchor.r;
      const sc = anchor.c;
      const raw = sheet().cells[cellKey(sr, sc)]?.v || "";
      const ops: GridOp[] = [];
      const r1 = Math.min(sr, head.r);
      const r2 = Math.max(sr, head.r);
      const c1 = Math.min(sc, head.c);
      const c2 = Math.max(sc, head.c);
      for (let r = r1; r <= r2; r++) {
        for (let c = c1; c <= c2; c++) {
          if (r === sr && c === sc) continue;
          ops.push({ t: "set", sheet: sheet().id, r, c, v: raw.startsWith("=") ? shiftFormula(raw, r - sr, c - sc) : raw });
        }
      }
      submit(ops);
    }
    filling = false;
    resizing = null;
  });
  canvas.addEventListener("dblclick", () => {
    editing = true;
    formula.focus();
  });

  // Emacs keys while editing a cell (same "fipen:emacs-keys" setting as ProvenPen; default on for Mac).
  let killed = "";
  formula.addEventListener("keydown", (ev) => {
    const saved = localStorage.getItem("fipen:emacs-keys");
    const on = saved ? saved === "1" : /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    if (!on || !ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
    const v = formula.value;
    const a = formula.selectionStart ?? 0;
    const b = formula.selectionEnd ?? a;
    const put = (text: string, from: number, to: number, caret: number) => {
      formula.setRangeText(text, from, to);
      formula.setSelectionRange(caret, caret);
      formula.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const k = ev.key.toLowerCase();
    if (k === "a") formula.setSelectionRange(0, 0);
    else if (k === "e") formula.setSelectionRange(v.length, v.length);
    else if (k === "b") formula.setSelectionRange(Math.max(0, a - 1), Math.max(0, a - 1));
    else if (k === "f") formula.setSelectionRange(Math.min(v.length, b + 1), Math.min(v.length, b + 1));
    else if (k === "d") (a !== b ? put("", a, b, a) : a < v.length && put("", a, a + 1, a));
    else if (k === "h") (a !== b ? put("", a, b, a) : a > 0 && put("", a - 1, a, a - 1));
    else if (k === "k") { killed = v.slice(a); put("", a, v.length, a); }
    else if (k === "y") put(killed, a, b, a + killed.length);
    else return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  });
  /** Move one screen of rows, keeping at least one row of travel at the edge. */
  function pageRow(dir: number): number {
    const s = sheet();
    ensurePrefix(s);
    const view = Math.max(rowH(s, head.r), stage.clientHeight - HEAD_H - 8);
    const step = dir < 0 ? -1 : 1;
    let r = head.r;
    let used = 0;
    while (r + step >= 0 && r + step < s.rows && used + rowH(s, r + step) <= view) {
      r += step;
      used += rowH(s, r);
    }
    if (r === head.r && r + step >= 0 && r + step < s.rows) r += step;
    return r;
  }
  formula.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
      ev.preventDefault();
      const raw = editing ? formula.value : (sheet().cells[cellKey(head.r, head.c)]?.v || "");
      fillSelection(raw);
    } else if (ev.key === "F4" && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey) {
      const caret = formula.selectionStart ?? formula.value.length;
      const next = cycleRefAt(formula.value, caret);
      if (!next) return;
      ev.preventDefault();
      editing = true;
      formula.value = next.text;
      formula.setSelectionRange(next.caret, next.caret);
      renderSuggest();
    } else if (ev.key === "Enter" && ev.altKey && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      editing = true;
      const caret = formula.selectionStart ?? formula.value.length;
      const end = formula.selectionEnd ?? caret;
      formula.setRangeText("\n", caret, end, "end");
      fitFormula();
      sizeVersion++;
      paint();
    } else if (ev.key === "Enter" && suggestOpen()) {
      ev.preventDefault();
      acceptSuggest();
    } else if (ev.key === "Enter" && colOpen()) {
      ev.preventDefault();
      acceptCol();
    } else if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && colOpen()) {
      ev.preventDefault();
      moveCol(ev.key === "ArrowDown" ? 1 : -1);
    } else if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && suggestOpen()) {
      ev.preventDefault();
      moveSuggest(ev.key === "ArrowDown" ? 1 : -1);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      commitFormula();
      move(ev.shiftKey ? -1 : 1, 0, false);
    } else if (ev.key === "Escape") {
      if (suggestOpen() || colOpen() || !argPop().hidden) {
        ev.preventDefault();
        hideSuggest();
        hideArg();
        hideCol();
        return;
      }
      const menu = document.querySelector("#cell-menu") as HTMLElement | null;
      if (menu && !menu.hidden) {
        ev.preventDefault();
        closeCellMenu();
        formula.focus();
        return;
      }
      editing = false;
      paint();
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === "z" || ev.key.toLowerCase() === "y")) {
      ev.preventDefault();
      undoRedo(ev.key.toLowerCase() === "y" || ev.shiftKey);
    } else if (ev.key === "Tab") {
      ev.preventDefault();
      commitFormula();
      move(0, ev.shiftKey ? -1 : 1, false);
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && (ev.key === "Home" || ev.key === "End")) {
      ev.preventDefault();
      const to = ev.key === "Home" ? { r: 0, c: 0 } : lastUsed();
      jumpTo(to.r, to.c, ev.shiftKey);
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && ev.key.startsWith("Arrow")) {
      ev.preventDefault();
      const to = edge(ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0, ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0);
      jumpTo(to.r, to.c, ev.shiftKey);
    } else if (ev.key === "F2" && ev.shiftKey) {
      ev.preventDefault();
      openCellDialog("note");
    } else if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "k") {
      ev.preventDefault();
      if (editing) commitFormula();
      openCellDialog("link");
    } else if ((ev.ctrlKey || ev.metaKey) && ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "m") {
      ev.preventDefault();
      if (editing) commitFormula();
      openComment();
    } else if (ev.key === "F2") {
      ev.preventDefault();
      editing = true;
      const len = formula.value.length;
      formula.setSelectionRange(len, len);
    } else if ((ev.key === "F10" && ev.shiftKey) || ev.key === "ContextMenu") {
      ev.preventDefault();
      const s = sheet();
      ensurePrefix(s);
      const rect = canvas.getBoundingClientRect();
      openCellMenu(rect.left + colX(s, head.c) + 12, rect.top + rowY(s, head.r) + 12);
    } else if (!editing && !ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.key === "Home" || ev.key === "End")) {
      ev.preventDefault();
      if (ev.key === "Home") jumpTo(head.r, 0, ev.shiftKey);
      else {
        let c = 0;
        for (const key of Object.keys(sheet().cells)) {
          const [rs, cs] = key.split(",").map(Number);
          if (rs === head.r && sheet().cells[key]?.v) c = Math.max(c, cs);
        }
        jumpTo(head.r, c, ev.shiftKey);
      }
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "a") {
      ev.preventDefault();
      const s = sheet();
      if (allStage === 1) {
        anchor = { r: 0, c: 0 };
        head = { r: s.rows - 1, c: s.cols - 1 };
        allStage = 2;
      } else {
        let r1 = head.r;
        let c1 = head.c;
        let r2 = head.r;
        let c2 = head.c;
        let any = false;
        for (const key of Object.keys(s.cells)) {
          if (!s.cells[key]?.v) continue;
          const [rs, cs] = key.split(",").map(Number);
          if (!any) {
            r1 = r2 = rs;
            c1 = c2 = cs;
            any = true;
          } else {
            r1 = Math.min(r1, rs);
            c1 = Math.min(c1, cs);
            r2 = Math.max(r2, rs);
            c2 = Math.max(c2, cs);
          }
        }
        anchor = { r: r1, c: c1 };
        head = { r: r2, c: c2 };
        allStage = 1;
      }
      selAxis = "cell";
      paint();
    } else if (!editing && ev.key === " " && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault();
      const s = sheet();
      const r1 = Math.min(anchor.r, head.r);
      const r2 = Math.max(anchor.r, head.r);
      anchor = { r: r1, c: 0 };
      head = { r: r2, c: s.cols - 1 };
      selAxis = "row";
      allStage = 0;
      paint();
    } else if (!editing && ev.key === " " && (ev.ctrlKey || ev.metaKey) && !ev.altKey) {
      ev.preventDefault();
      const s = sheet();
      const c1 = Math.min(anchor.c, head.c);
      const c2 = Math.max(anchor.c, head.c);
      anchor = { r: 0, c: c1 };
      head = { r: s.rows - 1, c: c2 };
      selAxis = "col";
      allStage = 0;
      paint();
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "x") {
      ev.preventDefault();
      cutCells();
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "v") {
      ev.preventDefault();
      pasteSpecial("values");
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "v") {
      ev.preventDefault();
      pasteSpecial("format");
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "d") {
      ev.preventDefault();
      fillAcross("down");
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "r") {
      ev.preventDefault();
      fillAcross("right");
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && ev.code === "Semicolon") {
      ev.preventDefault();
      insertDate(ev.altKey && ev.shiftKey ? "datetime" : ev.shiftKey ? "time" : "date");
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "v" && clip) {
      ev.preventDefault();
      pasteClip(clip.grid);
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && ev.altKey && (ev.code === "Equal" || ev.key === "=" || ev.key === "+")) {
      ev.preventDefault();
      const box = bounds();
      if (selAxis === "col") structure("inscol", box.c1, box.c2 - box.c1 + 1);
      else structure("insrow", box.r1, box.r2 - box.r1 + 1);
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && ev.altKey && (ev.code === "Minus" || ev.key === "-" || ev.key === "_")) {
      ev.preventDefault();
      const box = bounds();
      if (selAxis === "col") structure("delcol", box.c1, box.c2 - box.c1 + 1);
      else structure("delrow", box.r1, box.r2 - box.r1 + 1);
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && ev.altKey && !ev.shiftKey && (ev.code === "Digit9" || ev.code === "Digit0")) {
      ev.preventDefault();
      const row = ev.code === "Digit9";
      headerPick = { axis: row ? "row" : "col", index: row ? Math.min(anchor.r, head.r) : Math.min(anchor.c, head.c) };
      selAxis = row ? "row" : "col";
      hideHeader();
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && (ev.code === "Digit9" || ev.code === "Digit0")) {
      ev.preventDefault();
      if (ev.code === "Digit9") writeHidden([], sheet().hideC || []);
      else writeHidden(sheet().hideR || [], []);
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key === "Backspace") {
      ev.preventDefault();
      jumpTo(head.r, head.c, true);
    } else if (!editing && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "o") {
      ev.preventDefault();
      openImport("replace", "Open");
    } else if ((ev.ctrlKey || ev.metaKey) && ev.altKey && ev.shiftKey && ev.key.toLowerCase() === "h") {
      ev.preventDefault();
      if (editing) commitFormula();
      (document.querySelector("#history") as HTMLElement).hidden = false;
      (document.querySelector("#notes") as HTMLElement).hidden = true;
      send({ t: "history" });
    } else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "f") {
      ev.preventDefault();
      document.documentElement.classList.toggle("compact");
    } else if (!editing && (ev.key === "Delete" || ev.key === "Backspace") && canEdit()) {
      ev.preventDefault();
      const box = bounds();
      const ops: GridOp[] = [];
      for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) if (filled(r, c)) ops.push({ t: "set", sheet: sheet().id, r, c, v: "" });
      if (ops.length) submit(ops);
      formula.value = "";
      paint();
    } else if (!editing && ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey && canEdit()) {
      // Typing on a selected cell replaces it, like Sheets (instead of appending to the old value).
      formula.value = "";
      editing = true;
    } else if (!editing && !ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.key === "PageDown" || ev.key === "PageUp")) {
      ev.preventDefault();
      jumpTo(pageRow(ev.key === "PageUp" ? -1 : 1), head.c, ev.shiftKey);
    } else if (!editing && ev.key.startsWith("Arrow")) {
      ev.preventDefault();
      move(ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0, ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0, ev.shiftKey);
    } else if (ev.key === "b" && (ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey) {
      ev.preventDefault();
      setStyle({ b: !styleOf().b });
    } else if (ev.key === "i" && (ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey) {
      ev.preventDefault();
      if (editing) commitFormula();
      setStyle({ i: !styleOf().i });
    } else if (ev.key === "u" && (ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey) {
      ev.preventDefault();
      if (editing) commitFormula();
      setStyle({ u: !styleOf().u });
    } else if (ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && ev.code === "Digit5") {
      ev.preventDefault();
      if (editing) commitFormula();
      setStyle({ strike: !styleOf().strike });
    } else if (ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && ["Digit1", "Digit2", "Digit3", "Digit4", "Digit6", "Digit7"].includes(ev.code)) {
      ev.preventDefault();
      const kind: BorderKind = ev.code === "Digit1" ? "top" : ev.code === "Digit2" ? "right" : ev.code === "Digit3" ? "bottom" : ev.code === "Digit4" ? "left" : ev.code === "Digit6" ? "none" : "outer";
      applyBorders(kind, ev.code === "Digit6" ? "replace" : "add");
    } else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && (ev.code === "KeyL" || ev.code === "KeyE" || ev.code === "KeyR")) {
      ev.preventDefault();
      if (editing) commitFormula();
      setStyle({ align: ev.code === "KeyL" ? "left" : ev.code === "KeyE" ? "center" : "right" });
    } else if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6"].includes(ev.code)) {
      ev.preventDefault();
      if (editing) commitFormula();
      if (ev.code === "Digit1") setStyle({ format: "number", numFmt: "0.00" });
      else if (ev.code === "Digit2") setStyle({ format: "time", numFmt: "hh:mm:ss" });
      else if (ev.code === "Digit3") setStyle({ format: "date", numFmt: "yyyy-mm-dd" });
      else if (ev.code === "Digit4") setStyle({ format: "currency", numFmt: "$#,##0.00" });
      else if (ev.code === "Digit5") setStyle({ format: "percent" });
      else setStyle({ format: "scientific", numFmt: "0.00E+00" });
    } else if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && (ev.code === "Backslash" || ev.key === "\\")) {
      ev.preventDefault();
      clearFormatting();
    }
  });
  formula.addEventListener("input", () => {
    editing = true;
    fitFormula();
    paintGrid();
    renderSuggest();
    renderCol();
  });
  formula.addEventListener("keyup", (ev) => {
    if (ev.key === "ArrowLeft" || ev.key === "ArrowRight" || ev.key === "Home" || ev.key === "End") renderSuggest();
  });
  formula.addEventListener("click", () => renderSuggest());
  valid.addEventListener("change", () => {
    if (!canEdit() || valid.value === "") return;
    editing = false;
    submit([{ t: "set", sheet: sheet().id, r: head.r, c: head.c, v: valid.value }]);
  });

  document.querySelector("#undo")!.addEventListener("click", () => undoRedo(false));
  document.querySelector("#redo")!.addEventListener("click", () => undoRedo(true));
  document.querySelector("#print")!.addEventListener("click", () => openPrint());
  document.querySelector("#bold")!.addEventListener("click", () => setStyle({ b: !styleOf().b }));
  document.querySelector("#italic")!.addEventListener("click", () => setStyle({ i: !styleOf().i }));
  document.querySelector("#underline")!.addEventListener("click", () => setStyle({ u: !styleOf().u }));
  document.querySelector("#strike")!.addEventListener("click", () => setStyle({ strike: !styleOf().strike }));
  document.querySelector("#format")!.addEventListener("change", (ev) => setStyle({ format: (ev.target as HTMLSelectElement).value as CellStyle["format"] }));
  document.querySelector("#font")!.addEventListener("change", (ev) => setStyle({ font: (ev.target as HTMLSelectElement).value }));
  document.querySelector("#size")!.addEventListener("change", (ev) => setStyle({ size: Number((ev.target as HTMLSelectElement).value) }));
  document.querySelector("#zoom")!.addEventListener("change", (ev) => setZoom(Number((ev.target as HTMLSelectElement).value)));
  document.querySelector("#align")!.addEventListener("change", (ev) => setStyle({ align: (ev.target as HTMLSelectElement).value as CellStyle["align"] }));
  document.querySelector("#valign")!.addEventListener("change", (ev) => setStyle({ valign: (ev.target as HTMLSelectElement).value as CellStyle["valign"] }));
  document.querySelector("#color")!.addEventListener("change", (ev) => setStyle({ color: (ev.target as HTMLInputElement).value }));
  document.querySelector("#fill")!.addEventListener("change", (ev) => setStyle({ fill: (ev.target as HTMLInputElement).value === "#ffffff" ? undefined : (ev.target as HTMLInputElement).value }));
  const decimalsOf = (style: CellStyle, raw: string): number => {
    const fmt = style.numFmt || "";
    if (fmt.includes(".")) return (fmt.split(".")[1] || "").replace(/[^0#]/g, "").length;
    if (style.format === "currency" || style.format === "number") return 2;
    if (style.format === "percent") return 0;
    const frac = raw.split(".")[1] || "";
    return frac.replace(/\D/g, "").length;
  };
  const bumpDecimal = (dir: number) => {
    const style = styleOf();
    const raw = sheet().cells[cellKey(head.r, head.c)]?.v || "";
    const next = Math.max(0, Math.min(8, decimalsOf(style, raw) + dir));
    const format = style.format === "percent" || style.format === "currency" ? style.format : "number";
    const zeros = next ? "." + "0".repeat(next) : "";
    const numFmt = format === "percent" ? "0" + zeros + "%" : format === "currency" ? "$#,##0" + zeros : "0" + zeros;
    setStyle({ format, numFmt });
  };
  document.querySelector("#dec-up")!.addEventListener("click", () => bumpDecimal(1));
  document.querySelector("#dec-down")!.addEventListener("click", () => bumpDecimal(-1));
  document.querySelector("#wrap")!.addEventListener("change", (ev) => {
    const value = (ev.target as HTMLSelectElement).value;
    setStyle({ wrap: value === "wrap" || value === "clip" ? value : undefined });
  });
  document.querySelector("#print-gridlines")!.addEventListener("change", () => fillPrintFrame());
  document.querySelector("#print-go")!.addEventListener("click", () => {
    const frame = document.querySelector("#print-frame") as HTMLIFrameElement;
    frame.contentWindow?.focus();
    window.print();
  });
  document.querySelector("#print-cancel")!.addEventListener("click", () => {
    (document.querySelector("#print-box") as HTMLElement).hidden = true;
    formula.focus();
  });
  function syncValidFields(): void {
    const kind = (document.querySelector("#valid-kind") as HTMLSelectElement).value;
    const items = document.querySelector("#valid-items")!.closest("label") as HTMLElement;
    const range = document.querySelector("#valid-range")!.closest("label") as HTMLElement;
    const opLabel = document.querySelector("#valid-op-label") as HTMLElement;
    const valueLabel = document.querySelector("#valid-value-label") as HTMLElement;
    const value2Label = document.querySelector("#valid-value2-label") as HTMLElement;
    const op = document.querySelector("#valid-op") as HTMLSelectElement;
    const value = document.querySelector("#valid-value") as HTMLInputElement;
    items.hidden = kind !== "items";
    range.hidden = kind !== "range";
    const choices: Record<string, [string, string][]> = {
      number: [["gt", "greater than"], ["lt", "less than"], ["eq", "equal to"], ["between", "between"]],
      date: [["dateBefore", "date is before"], ["dateAfter", "date is after"], ["dateOn", "date is"]],
      text: [["contains", "contains"], ["eq", "equals"]],
    };
    const criteria = kind === "number" || kind === "date" || kind === "text";
    opLabel.hidden = !criteria;
    valueLabel.hidden = !criteria && kind !== "formula";
    if (criteria) {
      const next = choices[kind];
      const current = op.value;
      op.replaceChildren();
      for (const [item, label] of next) {
        const option = document.createElement("option");
        option.value = item;
        option.textContent = label;
        op.appendChild(option);
      }
      if (next.some(([item]) => item === current)) op.value = current;
    }
    value2Label.hidden = kind !== "number" || op.value !== "between";
    value.placeholder = kind === "formula" ? "=A1>10" : kind === "date" ? "2026-01-15" : kind === "text" ? "cat" : "10";
  }
  document.querySelector("#valid-kind")!.addEventListener("change", () => syncValidFields());
  document.querySelector("#valid-op")!.addEventListener("change", () => syncValidFields());
  syncValidFields();
  document.querySelector("#valid-ok")!.addEventListener("click", () => {
    const dialog = document.querySelector("#valid-dialog") as HTMLElement;
    const kind = (document.querySelector("#valid-kind") as HTMLSelectElement).value;
    const items = (document.querySelector("#valid-items") as HTMLInputElement).value.split(",").map((item) => item.trim()).filter(Boolean);
    const from = (document.querySelector("#valid-range") as HTMLInputElement).value.trim();
    const reject = (document.querySelector("#valid-mode") as HTMLSelectElement).value !== "warn";
    const op = (document.querySelector("#valid-op") as HTMLSelectElement).value as NonNullable<Validation["op"]>;
    const entered = (document.querySelector("#valid-value") as HTMLInputElement).value.trim();
    const entered2 = (document.querySelector("#valid-value2") as HTMLInputElement).value.trim();
    const box = {
      r1: Number(dialog.dataset.r1 || head.r),
      c1: Number(dialog.dataset.c1 || head.c),
      r2: Number(dialog.dataset.r2 || head.r),
      c2: Number(dialog.dataset.c2 || head.c),
    };
    let rule: Validation;
    if (kind === "number") {
      const value = Number(entered);
      const value2 = Number(entered2);
      if (!entered || !Number.isFinite(value)) return;
      if (op === "between" && (!entered2 || !Number.isFinite(value2))) return;
      const numberOp = op === "lt" || op === "eq" || op === "between" ? op : "gt";
      rule = { ...box, list: [], criterion: "number", op: numberOp, value, ...(numberOp === "between" ? { value2 } : {}), reject };
    } else if (kind === "date") {
      const typed = parseTyped(entered);
      if (!typed || typed.format !== "date") return;
      const dateOp = op === "dateAfter" || op === "dateOn" ? op : "dateBefore";
      rule = { ...box, list: [], criterion: "date", op: dateOp, value: Number(typed.v), text: entered, reject };
    } else if (kind === "text") {
      if (!entered) return;
      rule = { ...box, list: [], criterion: "text", op: op === "eq" ? "eq" : "contains", text: entered, reject };
    } else if (kind === "formula") {
      if (!entered) return;
      rule = { ...box, list: [], criterion: "formula", text: entered.startsWith("=") ? entered : "=" + entered, reject };
    } else {
      rule = {
        ...box,
        list: kind === "items" ? items : [],
        ...(kind === "range" && from ? { from } : {}),
        ...(kind === "checkbox" ? { check: true } : {}),
        reject,
      };
    }
    const next = [...(sheet().validations || []), rule];
    dialog.hidden = true;
    submit([{ t: "valid", sheet: sheet().id, validations: next }]);
    formula.focus();
  });
  document.querySelector("#valid-cancel")!.addEventListener("click", () => {
    (document.querySelector("#valid-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  function splitPieces(value: string, sep: string): string[] {
    if (!value || value.startsWith("=") || !sep) return [];
    const text = value.startsWith("'") ? value.slice(1) : value;
    const parts = sep === " " ? text.trim().split(/\s+/).filter((part) => part !== "") : text.split(sep);
    return parts.length > 1 ? parts : [];
  }
  function chosenSep(values: string[], pick: string, custom: string): string {
    if (pick === "custom") return custom;
    if (pick !== "auto") return pick;
    let best = "";
    let hits = 0;
    for (const sep of [",", ";", "\t", " "]) {
      const n = values.filter((value) => splitPieces(value, sep).length > 0).length;
      if (n > hits) { best = sep; hits = n; }
    }
    return best;
  }
  document.querySelector("#split-sep")!.addEventListener("change", () => {
    (document.querySelector("#split-custom-label") as HTMLElement).hidden = (document.querySelector("#split-sep") as HTMLSelectElement).value !== "custom";
  });
  document.querySelector("#split-cancel")!.addEventListener("click", () => {
    (document.querySelector("#split-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#name-ok")!.addEventListener("click", () => saveName());
  document.querySelector("#name-cancel")!.addEventListener("click", () => {
    (document.querySelector("#name-dialog") as HTMLElement).hidden = true;
  });
  function numFmtSample(): string {
    const pattern = (document.querySelector("#fmt-pattern") as HTMLInputElement).value;
    if (!pattern) return "";
    const raw = sheet().cells[cellKey(head.r, head.c)]?.v || "1234.5";
    const value = evaluate(reader(), sheet().name, raw, [], { r: head.r, c: head.c });
    if (value.t !== "n") return "Text stays as typed.";
    return applyNumFmt(value.n, pattern);
  }
  function openNumFmt(): void {
    const style = styleOf();
    (document.querySelector("#fmt-pattern") as HTMLInputElement).value = style.format === "custom" && style.numFmt ? style.numFmt : "#,##0.00";
    (document.querySelector("#fmt-sample") as HTMLElement).textContent = numFmtSample();
    (document.querySelector("#fmt-dialog") as HTMLElement).hidden = false;
  }
  function applyCustomFormat(): void {
    const pattern = (document.querySelector("#fmt-pattern") as HTMLInputElement).value.trim();
    (document.querySelector("#fmt-dialog") as HTMLElement).hidden = true;
    if (!pattern || !canEdit()) {
      formula.focus();
      return;
    }
    if (editing) commitFormula();
    const box = bounds();
    const s = sheet();
    const ops: GridOp[] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      for (let c = box.c1; c <= box.c2; c++) {
        const prev = s.cells[cellKey(r, c)]?.style || {};
        ops.push({ t: "set", sheet: s.id, r, c, style: { ...prev, format: "custom", numFmt: pattern } });
      }
    }
    if (ops.length) submit(ops);
    formula.focus();
  }
  document.querySelector("#fmt-pattern")!.addEventListener("input", () => {
    (document.querySelector("#fmt-sample") as HTMLElement).textContent = numFmtSample();
  });
  document.querySelector("#fmt-ok")!.addEventListener("click", () => applyCustomFormat());
  document.querySelector("#fmt-cancel")!.addEventListener("click", () => {
    (document.querySelector("#fmt-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#band-ok")!.addEventListener("click", () => applyBands());
  document.querySelector("#size-fit")!.addEventListener("click", () => applySize(true));
  document.querySelector("#size-ok")!.addEventListener("click", () => applySize(false));
  document.querySelector("#size-cancel")!.addEventListener("click", () => {
    (document.querySelector("#size-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#band-cancel")!.addEventListener("click", () => {
    (document.querySelector("#band-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#sort-ok")!.addEventListener("click", () => commitSortDialog());
  document.querySelector("#sort-cancel")!.addEventListener("click", () => {
    (document.querySelector("#sort-dialog") as HTMLElement).hidden = true;
  });
  document.querySelector("#split-ok")!.addEventListener("click", () => {
    const dialog = document.querySelector("#split-dialog") as HTMLElement;
    const pick = (document.querySelector("#split-sep") as HTMLSelectElement).value;
    const custom = (document.querySelector("#split-custom") as HTMLInputElement).value;
    const box = bounds();
    const values: string[] = [];
    for (let r = box.r1; r <= box.r2; r++) values.push(sheet().cells[cellKey(r, box.c1)]?.v || "");
    const sep = chosenSep(values, pick, custom);
    if (!sep) return;
    const ops: GridOp[] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      splitPieces(sheet().cells[cellKey(r, box.c1)]?.v || "", sep).forEach((part, i) => {
        ops.push({ t: "set", sheet: sheet().id, r, c: box.c1 + i, v: part });
      });
    }
    dialog.hidden = true;
    if (ops.length) submit(ops);
    formula.focus();
  });
  function cleanupRange(): { r1: number; c1: number; r2: number; c2: number } {
    const box = bounds();
    if (box.r1 !== box.r2 || box.c1 !== box.c2) return box;
    const last = lastUsed();
    if (last.r === 0 && last.c === 0 && !sheet().cells[cellKey(0, 0)]?.v) return box;
    return { r1: 0, c1: 0, r2: last.r, c2: last.c };
  }
  function bareText(value: string): string {
    return value.startsWith("'") && !value.startsWith("'=") ? value.slice(1) : value;
  }
  function trimmedText(value: string): string {
    const bare = bareText(value);
    if (!bare || bare.startsWith("=")) return bare;
    return bare.trim().replace(/[ \t]+/g, " ");
  }
  function trimOps(box: { r1: number; c1: number; r2: number; c2: number }): GridOp[] {
    const ops: GridOp[] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      for (let c = box.c1; c <= box.c2; c++) {
        const value = sheet().cells[cellKey(r, c)]?.v || "";
        const next = trimmedText(value);
        if (next !== bareText(value)) ops.push({ t: "set", sheet: sheet().id, r, c, v: next });
      }
    }
    return ops;
  }
  function dedupeOps(box: { r1: number; c1: number; r2: number; c2: number }): GridOp[] {
    const seen = new Set<string>();
    const ops: GridOp[] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      const vals: string[] = [];
      let any = false;
      for (let c = box.c1; c <= box.c2; c++) {
        const value = sheet().cells[cellKey(r, c)]?.v || "";
        if (value) any = true;
        vals.push(value);
      }
      if (!any) continue;
      const key = vals.join("\0");
      if (!seen.has(key)) {
        seen.add(key);
        continue;
      }
      for (let c = box.c1; c <= box.c2; c++) {
        if (sheet().cells[cellKey(r, c)]?.v) ops.push({ t: "set", sheet: sheet().id, r, c, v: "" });
      }
    }
    return ops;
  }
  function showCleanup(): void {
    const box = cleanupRange();
    const trims = trimOps(box).length;
    const dupes = new Set(dedupeOps(box).map((op) => op.r)).size;
    const parts: string[] = [];
    if (trims) parts.push(trims === 1 ? "1 cell has extra spaces" : `${trims} cells have extra spaces`);
    if (dupes) parts.push(dupes === 1 ? "1 duplicate row" : `${dupes} duplicate rows`);
    (document.querySelector("#cleanup-note") as HTMLElement).textContent = parts.length ? parts.join(". ") + "." : "Nothing to clean up.";
    (document.querySelector("#cleanup-trim") as HTMLElement).hidden = trims === 0;
    (document.querySelector("#cleanup-dedupe") as HTMLElement).hidden = dupes === 0;
    (document.querySelector("#cleanup-dialog") as HTMLElement).hidden = false;
  }
  document.querySelector("#cleanup-close")!.addEventListener("click", () => {
    (document.querySelector("#cleanup-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#cleanup-trim")!.addEventListener("click", () => {
    const ops = trimOps(cleanupRange());
    (document.querySelector("#cleanup-dialog") as HTMLElement).hidden = true;
    if (ops.length) submit(ops);
    formula.focus();
  });
  document.querySelector("#cleanup-dedupe")!.addEventListener("click", () => {
    const ops = dedupeOps(cleanupRange());
    (document.querySelector("#cleanup-dialog") as HTMLElement).hidden = true;
    if (ops.length) submit(ops);
    formula.focus();
  });
  document.querySelector("#cf-add")!.addEventListener("click", () => {
    const range = parseA1Range((document.querySelector("#cf-range") as HTMLInputElement).value.trim());
    if (!range) return;
    const kind = (document.querySelector("#cf-kind") as HTMLSelectElement).value;
    const op = (document.querySelector("#cf-op") as HTMLSelectElement).value as CfRule["op"];
    const entered = (document.querySelector("#cf-value") as HTMLInputElement).value;
    const fill = (document.querySelector("#cf-fill") as HTMLInputElement).value;
    let dated: { value: number; text: string } | null = null;
    if (op === "dateBefore" || op === "dateAfter" || op === "dateOn") {
      const typed = parseTyped(entered.trim());
      if (!typed || typed.format !== "date") return;
      dated = { value: Number(typed.v), text: entered.trim() };
    }
    const rule: CfRule = kind === "scale"
      ? { kind: "scale", ...range, minColor: "#f8696b", maxColor: "#63be7b" }
      : {
          kind: "cell",
          ...range,
          op,
          ...(dated ? dated : op === "contains" || op === "formula" ? { text: entered } : op === "empty" ? {} : { value: Number(entered || 0) }),
          fill,
        };
    submit([{ t: "cfrule", sheet: sheet().id, rules: [...(sheet().rules || []), rule] }]);
    renderRules();
  });
  document.querySelector("#cf-close")!.addEventListener("click", () => {
    (document.querySelector("#cf-side") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#cell-dialog-ok")!.addEventListener("click", () => applyCellDialog());
  document.querySelector("#cell-dialog-cancel")!.addEventListener("click", () => closeCellDialog());
  document.querySelector("#cell-dialog-body")!.addEventListener("keydown", (ev) => {
    const event = ev as KeyboardEvent;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      applyCellDialog();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeCellDialog();
    }
  });
  const ERROR_TIP: Record<string, string> = {
    "#DIV/0!": "Division by zero.",
    "#N/A": "Value is not available.",
    "#NAME?": "Unknown function or name.",
    "#VALUE!": "Wrong kind of argument.",
    "#REF!": "Invalid reference.",
    "#NUM!": "Number is out of range.",
    "#CYCLE!": "Circular reference.",
  };
  function errorTip(s: Sheet, r: number, c: number): string {
    const raw = s.cells[cellKey(r, c)]?.v || "";
    if (!raw.startsWith("=")) return "";
    return ERROR_TIP[shown(s, r, c)] || "";
  }
  canvas.addEventListener("mousemove", (ev) => {
    const pop = document.querySelector("#note-pop") as HTMLElement;
    const rect = canvas.getBoundingClientRect();
    const cell = hit(ev.clientX - rect.left, ev.clientY - rect.top);
    const note = cell.edge ? "" : sheet().cells[cellKey(cell.r, cell.c)]?.note || "";
    const tip = note || (cell.edge ? "" : errorTip(sheet(), cell.r, cell.c));
    pop.classList.toggle("error", !note && !!tip);
    if (!tip) {
      pop.hidden = true;
      return;
    }
    pop.hidden = false;
    pop.textContent = tip;
    pop.style.left = Math.max(8, Math.min(ev.clientX + 12, window.innerWidth - 260)) + "px";
    pop.style.top = Math.max(8, Math.min(ev.clientY + 12, window.innerHeight - 72)) + "px";
  });
  canvas.addEventListener("mouseleave", () => {
    (document.querySelector("#note-pop") as HTMLElement).hidden = true;
  });
  document.querySelector("#paint")!.addEventListener("click", () => {
    const button = document.querySelector("#paint")!;
    if (brush) {
      brush = null;
      button.classList.remove("on");
      return;
    }
    brush = { ...styleOf() };
    button.classList.add("on");
  });
  title.addEventListener("change", () => {
    send({ t: "title", title: title.value, ts: Date.now() });
    syncTabTitle();
  });

  function selectionGrid(): string[][] {
    const box = bounds();
    const s = sheet();
    const grid: string[][] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      const line: string[] = [];
      for (let c = box.c1; c <= box.c2; c++) {
        const raw = s.cells[cellKey(r, c)]?.v || "";
        line.push(raw.startsWith("'") ? raw.slice(1) : raw);
      }
      grid.push(line);
    }
    return grid;
  }
  /** What the cells show (values), for other apps — Sheets puts values, not formulas, in text/plain. */
  function selectionShown(): string[][] {
    const box = bounds();
    const s = sheet();
    const out: string[][] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      const line: string[] = [];
      for (let c = box.c1; c <= box.c2; c++) line.push(shown(s, r, c));
      out.push(line);
    }
    return out;
  }
  /** HTML table of shown values; ProvenGrid-to-ProvenGrid paste reads the raw cells (formulas) from data attributes. */
  function copyHtml(): string {
    const box = bounds();
    const raw = selectionGrid();
    const vis = selectionShown();
    return `<table data-tregrid-origin="${box.r1},${box.c1}">` + vis.map((row, i) => "<tr>" + row.map((value, j) => `<td data-tregrid-raw="${esc(raw[i][j])}">${esc(value)}</td>`).join("") + "</tr>").join("") + "</table>";
  }
  /** Raw cells from a ProvenGrid copy, formulas shifted to the paste position like Sheets; null for other sources. */
  function tregridPaste(html: string): string[][] | null {
    if (!html.includes("data-tregrid-origin")) return null;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const table = doc.querySelector("table[data-tregrid-origin]");
    if (!table) return null;
    const [sr, sc] = (table.getAttribute("data-tregrid-origin") || "0,0").split(",").map(Number);
    const dest = bounds();
    const dr = dest.r1 - (sr || 0);
    const dc = dest.c1 - (sc || 0);
    return [...table.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => {
      const raw = td.getAttribute("data-tregrid-raw") ?? td.textContent ?? "";
      return raw.startsWith("=") ? shiftFormula(raw, dr, dc) : raw;
    }));
  }
  /** Paste raw ProvenGrid cells verbatim (no CSV/number conversion of formulas). */
  function pasteRaw(grid: string[][]): void {
    editing = false;
    const origin = bounds();
    const ops: GridOp[] = [];
    for (let r = 0; r < grid.length; r++) for (let c = 0; c < grid[r].length; c++) ops.push({ t: "set", sheet: sheet().id, r: origin.r1 + r, c: origin.c1 + c, v: grid[r][c] });
    submit(ops);
  }
  function gridTsv(grid: string[][]): string {
    return grid.map((row) => row.map((value) => quoteField(value, "\t")).join("\t")).join("\n");
  }
  function pasteGrid(grid: string[][], sep: string): void {
    editing = false;
    const origin = bounds();
    const options = defaultImportOptions();
    const cells: Record<string, Cell> = {};
    let rows = 1;
    let cols = 1;
    for (let r = 0; r < grid.length; r++) {
      rows = Math.max(rows, origin.r1 + r + 1);
      for (let c = 0; c < grid[r].length; c++) {
        cols = Math.max(cols, origin.c1 + c + 1);
        const cell = convertField(grid[r][c], options, sep);
        cells[cellKey(origin.r1 + r, origin.c1 + c)] = cell.v || cell.style ? cell : {};
      }
    }
    const host = sheet();
    submit([{
      t: "load",
      mode: "patch",
      sheet: host.id,
      book: {
        charts: [],
        sheets: [{ id: host.id, name: host.name, rows, cols, cells, rowH: {}, colW: {}, freezeR: 0, freezeC: 0, merges: [], validations: [], rules: [] }],
      },
    }]);
  }
  async function loadFile(file: File, options: ImportOptions): Promise<void> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const existing = book().sheets.map((item) => item.id);
    const loaded = importBytes(file.name, bytes, options, options.mode === "replace" ? existing : []);
    editing = false;
    const before = book().sheets.length;
    submit([{ t: "load", mode: options.mode, sheet: sheet().id, book: loaded }]);
    if (options.mode === "replace") sheetIndex = 0;
    if (options.mode === "insert") sheetIndex = Math.min(before, book().sheets.length - 1);
    anchor = { r: 0, c: 0 };
    head = anchor;
    stage.scrollTop = 0;
    stage.scrollLeft = 0;
    scrollX = 0;
    scrollY = 0;
    for (const item of loaded.sheets) {
      for (const [key, cell] of Object.entries(item.cells)) {
        if (!cell.note) continue;
        const [rs, cs] = key.split(",");
        const thread: Thread = {
          id: ("note" + Math.random().toString(36).slice(2, 12)).slice(0, 20),
          sid,
          name: displayName(),
          color: selfColor,
          text: cell.note,
          ts: Date.now(),
          quote: indexToCol(Number(cs)) + (Number(rs) + 1),
          resolved: false,
          replies: [],
        };
        threads = threads.concat(thread);
        send({ t: "thread", thread });
      }
    }
    paint();
  }
  function openImport(mode: ImportOptions["mode"], heading = "Import"): void {
    const card = document.querySelector("#dialog-card") as HTMLElement;
    card.innerHTML = `<h2>${heading}</h2>
      <label>Location <select id="imp-mode"><option value="replace">Replace spreadsheet</option><option value="insert">Insert new sheet(s)</option><option value="append">Append</option></select></label>
      <label>Separator <select id="imp-sep"><option value="auto">Detect automatically</option><option value=",">Comma</option><option value=";">Semicolon</option><option value="\\t">Tab</option><option value="custom">Custom</option></select></label>
      <input id="imp-custom" placeholder="Custom separator">
      <label><input id="imp-convert" type="checkbox" checked> Convert text to numbers, dates, formulas</label>
      <label><input id="imp-zeros" type="checkbox" checked> Keep leading zeros</label>
      <label><input id="imp-text" type="checkbox" checked> Keep values that are not valid formulas as text</label>
      <label>Locale <select id="imp-locale"><option value="auto">Auto</option><option value="us">United States</option><option value="eu">Europe (decimal comma)</option></select></label>
      <input id="imp-file" type="file" accept=".csv,.tsv,.txt,.xlsx,.ods,text/csv,text/tab-separated-values">
      <button type="button" id="dlg-close">Close</button>`;
    (card.querySelector("#imp-mode") as HTMLSelectElement).value = mode;
    (document.querySelector("#dialog") as HTMLElement).hidden = false;
    card.querySelector("#dlg-close")!.addEventListener("click", () => {
      (document.querySelector("#dialog") as HTMLElement).hidden = true;
    });
    card.querySelector("#imp-file")!.addEventListener("change", () => {
      const file = (card.querySelector("#imp-file") as HTMLInputElement).files?.[0];
      if (!file) return;
      const sepPick = (card.querySelector("#imp-sep") as HTMLSelectElement).value;
      const custom = (card.querySelector("#imp-custom") as HTMLInputElement).value;
      const options: ImportOptions = {
        mode: (card.querySelector("#imp-mode") as HTMLSelectElement).value as ImportOptions["mode"],
        separator: sepPick === "custom" ? custom || "," : (sepPick as ImportOptions["separator"]),
        convert: (card.querySelector("#imp-convert") as HTMLInputElement).checked,
        keepLeadingZeros: (card.querySelector("#imp-zeros") as HTMLInputElement).checked,
        invalidFormulaAsText: (card.querySelector("#imp-text") as HTMLInputElement).checked,
        locale: (card.querySelector("#imp-locale") as HTMLSelectElement).value as ImportOptions["locale"],
      };
      (document.querySelector("#dialog") as HTMLElement).hidden = true;
      void loadFile(file, options);
    });
  }
  function cellShown(cell: Cell, r = 0, c = 0): string {
    return displayValue(evaluate(reader(), sheet().name, cell.v || "", [], { r, c }), cell.style?.format || "general", cell.style?.numFmt);
  }
  function fillPrintFrame(): void {
    const frame = document.querySelector("#print-frame") as HTMLIFrameElement;
    const gridlines = (document.querySelector("#print-gridlines") as HTMLInputElement).checked;
    frame.srcdoc = sheetPrintHtml(title.value, sheet(), cellShown, gridlines);
  }
  function openPrint(): void {
    (document.querySelector("#print-box") as HTMLElement).hidden = false;
    fillPrintFrame();
  }
  function download(kind: "csv" | "xlsx" | "ods" | "pdf" | "tsv"): void {
    const base = (title.value || "sheet").replace(/[^\w.-]+/g, "_");
    if (kind === "tsv") {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([sheetTsv(sheet())], { type: "text/tab-separated-values" }));
      a.download = base + ".tsv";
      a.click();
      return;
    }
    if (kind === "csv") {
      const csv = sheetCsv(sheet(), cellShown);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = base + ".csv";
      a.click();
      return;
    }
    if (kind === "pdf") {
      const bytes = sheetPdf(title.value, sheet(), cellShown);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      a.download = base + ".pdf";
      a.click();
      return;
    }
    const bytes = kind === "xlsx" ? bookXlsx(book()) : bookOds(book());
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    a.download = base + "." + kind;
    a.click();
  }

  const findbar = document.querySelector("#findbar") as HTMLElement;
  const findQ = document.querySelector("#find-q") as HTMLInputElement;
  const findRepl = document.querySelector("#find-repl") as HTMLInputElement;
  const findReplaceBtn = document.querySelector("#find-replace") as HTMLButtonElement;
  const findCase = document.querySelector("#find-case") as HTMLInputElement;
  const findRegex = document.querySelector("#find-regex") as HTMLInputElement;
  let findAt = 0;
  function findMatch(value: string): { index: number; length: number } | null {
    const q = findQ.value;
    if (!q) return null;
    if (findRegex.checked) {
      let re: RegExp;
      try {
        re = new RegExp(q, findCase.checked ? "" : "i");
      } catch {
        return null;
      }
      const found = re.exec(value);
      if (!found || found[0].length === 0) return null;
      return { index: found.index, length: found[0].length };
    }
    const hay = findCase.checked ? value : value.toLowerCase();
    const needle = findCase.checked ? q : q.toLowerCase();
    const index = hay.indexOf(needle);
    if (index < 0) return null;
    return { index, length: needle.length };
  }
  function findHits(): { r: number; c: number }[] {
    if (!findQ.value) return [];
    const live = client.view();
    const s = live.sheets[Math.min(sheetIndex, live.sheets.length - 1)] || live.sheets[0];
    const hits: { r: number; c: number }[] = [];
    for (const [key, cell] of Object.entries(s?.cells || {})) {
      if (!findMatch(cell.v || "")) continue;
      const [rs, cs] = key.split(",");
      hits.push({ r: Number(rs), c: Number(cs) });
    }
    hits.sort((a, b) => a.r - b.r || a.c - b.c);
    return hits;
  }
  function showHit(step: number): void {
    const hits = findHits();
    if (!hits.length) {
      findAt = 0;
      return;
    }
    findAt = (findAt + step + hits.length) % hits.length;
    const hit = hits[findAt];
    editing = false;
    anchor = { r: hit.r, c: hit.c };
    head = { ...anchor };
    paint();
  }
  function openFind(replace: boolean): void {
    if (editing) commitFormula();
    findbar.hidden = false;
    findRepl.hidden = !replace;
    findReplaceBtn.hidden = !replace;
    if (replace && findQ.value) findRepl.focus();
    else {
      findQ.focus();
      findQ.select();
    }
    showHit(0);
  }
  function closeFind(): void {
    findbar.hidden = true;
    editing = false;
    formula.focus();
  }
  function replaceOne(): void {
    const q = findQ.value;
    if (!q || !canEdit()) return;
    const hits = findHits();
    if (!hits.length) return;
    const hit = hits[Math.min(findAt, hits.length - 1)];
    const live = client.view();
    const s = live.sheets[Math.min(sheetIndex, live.sheets.length - 1)] || live.sheets[0];
    const v = s?.cells[cellKey(hit.r, hit.c)]?.v || "";
    const found = findMatch(v);
    if (!found) return;
    const next = v.slice(0, found.index) + findRepl.value + v.slice(found.index + found.length);
    editing = false;
    anchor = { r: hit.r, c: hit.c };
    head = { ...anchor };
    submit([{ t: "set", sheet: s.id, r: hit.r, c: hit.c, v: next }]);
  }
  const refreshFind = () => {
    findAt = 0;
    showHit(0);
  };
  findCase.addEventListener("change", refreshFind);
  findRegex.addEventListener("change", refreshFind);
  findQ.addEventListener("input", () => {
    findAt = 0;
    showHit(0);
  });
  findQ.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      showHit(ev.shiftKey ? -1 : 1);
    }
  });
  findRepl.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      replaceOne();
    }
  });
  document.querySelector("#find-prev")!.addEventListener("click", () => showHit(-1));
  document.querySelector("#find-next")!.addEventListener("click", () => showHit(1));
  findReplaceBtn.addEventListener("click", () => replaceOne());
  document.querySelector("#find-close")!.addEventListener("click", () => closeFind());
  document.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.altKey && ev.shiftKey && ev.key.toLowerCase() === "h") {
      ev.preventDefault();
      ev.stopPropagation();
      if (editing) commitFormula();
      (document.querySelector("#history") as HTMLElement).hidden = false;
      (document.querySelector("#notes") as HTMLElement).hidden = true;
      send({ t: "history" });
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "f") {
      const target = ev.target as HTMLElement | null;
      if (target && target !== formula && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      ev.preventDefault();
      ev.stopPropagation();
      document.documentElement.classList.toggle("compact");
      return;
    }
    if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && (ev.key === "/" || ev.code === "Slash")) {
      ev.preventDefault();
      ev.stopPropagation();
      openMenuSearch();
      return;
    }
    if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !ev.repeat) {
      const menuKey: Record<string, string> = { f: "file", e: "edit", v: "view", i: "insert", o: "format", d: "data", h: "help" };
      const name = menuKey[ev.key.toLowerCase()];
      const target = ev.target as HTMLElement | null;
      const typingElsewhere = !!target && target !== formula && (target.matches("input, textarea, select") || target.isContentEditable);
      if (name && !typingElsewhere) {
        ev.preventDefault();
        ev.stopPropagation();
        openNamedMenu(name);
        return;
      }
    }
    if (ev.altKey) return;
    const meta = ev.ctrlKey || ev.metaKey;
    const key = ev.key.toLowerCase();
    const target = ev.target as HTMLElement | null;
    const inFind = target === findQ || target === findRepl;
    const typingElsewhere = !!target && target !== formula && !inFind && (target.matches("input, textarea, select") || target.isContentEditable);
    if (meta && !ev.shiftKey && key === "f") {
      if (typingElsewhere) return;
      ev.preventDefault();
      ev.stopPropagation();
      openFind(false);
    } else if (meta && !ev.shiftKey && key === "h") {
      if (typingElsewhere) return;
      ev.preventDefault();
      ev.stopPropagation();
      openFind(true);
    } else if (ev.key === "Escape" && !findbar.hidden) {
      ev.preventDefault();
      closeFind();
    } else if (meta && !ev.shiftKey && !ev.altKey && key === "p") {
      if (typingElsewhere) return;
      ev.preventDefault();
      ev.stopPropagation();
      openPrint();
    } else if (ev.key === "Escape") {
      const dialog = document.querySelector("#dialog") as HTMLElement | null;
      const search = document.querySelector("#menu-search") as HTMLElement | null;
      const printing = document.querySelector("#print-box") as HTMLElement | null;
      if (printing && !printing.hidden) {
        ev.preventDefault();
        printing.hidden = true;
      } else if (dialog && !dialog.hidden) {
        ev.preventDefault();
        dialog.hidden = true;
      } else if (search && !search.hidden) {
        ev.preventDefault();
        search.hidden = true;
        formula.focus();
      }
    } else if (meta && ev.shiftKey && (ev.key === "PageDown" || ev.key === "PageUp")) {
      ev.preventDefault();
      ev.stopPropagation();
      stepSheet(ev.key === "PageDown" ? 1 : -1);
    } else if (ev.key === "F11" && ev.shiftKey && !meta && !ev.altKey) {
      ev.preventDefault();
      ev.stopPropagation();
      addBlankSheet();
    } else if (meta && !ev.shiftKey && !ev.altKey && ev.code === "Backquote") {
      ev.preventDefault();
      ev.stopPropagation();
      showFormulas = !showFormulas;
      sizeVersion++;
      paint();
    } else if (meta && !ev.altKey && !ev.shiftKey && (key === "/" || ev.code === "Slash")) {
      ev.preventDefault();
      ev.stopPropagation();
      openGridShortcuts();
    }
  }, true);

  function openGridShortcuts(): void {
    const card = document.querySelector("#dialog-card") as HTMLElement;
    const rows = [
      ["Bold", "Ctrl+B"],
      ["Italic", "Ctrl+I"],
      ["Underline", "Ctrl+U"],
      ["Strikethrough", "Alt+Shift+5"],
      ["Find", "Ctrl+F"],
      ["Find and replace", "Ctrl+H"],
      ["Undo", "Ctrl+Z"],
      ["Redo", "Ctrl+Y"],
      ["Keyboard shortcuts", "Ctrl+/"],
      ["Search the menus", "Alt+/"],
      ["Open File, Edit, View, Insert, Format, Data, Help", "Alt+F E V I O D H"],
      ["Cut", "Ctrl+X"],
      ["Copy", "Ctrl+C"],
      ["Paste", "Ctrl+V"],
      ["Paste values only", "Ctrl+Shift+V"],
      ["Paste format only", "Ctrl+Alt+V"],
      ["Fill down", "Ctrl+D"],
      ["Fill right", "Ctrl+R"],
      ["Fill selection", "Ctrl+Enter"],
      ["New line in cell", "Alt+Enter"],
      ["Insert date", "Ctrl+;"],
      ["Insert time", "Ctrl+Shift+;"],
      ["Insert date and time", "Ctrl+Alt+Shift+;"],
      ["Show active cell", "Ctrl+Backspace"],
      ["Open", "Ctrl+O"],
      ["Version history", "Ctrl+Alt+Shift+H"],
      ["Compact controls", "Ctrl+Shift+F"],
      ["Top / right / bottom / left border", "Alt+Shift+1 / 2 / 3 / 4"],
      ["Outer border / clear borders", "Alt+Shift+7 / 6"],
      ["Select all", "Ctrl+A"],
      ["Select row", "Shift+Space"],
      ["Select column", "Ctrl+Space"],
      ["Edit cell", "F2"],
      ["Absolute reference", "F4"],
      ["Row start / end", "Home / End"],
      ["Page up / down", "PageUp / PageDown"],
      ["Insert rows or columns", "Ctrl+Alt+="],
      ["Delete rows or columns", "Ctrl+Alt+-"],
      ["Hide rows or columns", "Ctrl+Alt+9 / 0"],
      ["Unhide rows or columns", "Ctrl+Shift+9 / 0"],
      ["Align left / center / right", "Ctrl+Shift+L / E / R"],
      ["Number", "Ctrl+Shift+1"],
      ["Time", "Ctrl+Shift+2"],
      ["Date", "Ctrl+Shift+3"],
      ["Currency", "Ctrl+Shift+4"],
      ["Percent", "Ctrl+Shift+5"],
      ["Scientific", "Ctrl+Shift+6"],
      ["Clear formatting", "Ctrl+\\"],
      ["Link", "Ctrl+K"],
      ["Note", "Shift+F2"],
      ["Comment", "Ctrl+Alt+M"],
      ["Show formulas", "Ctrl+`"],
      ["Print", "Ctrl+P"],
      ["Next sheet", "Ctrl+Shift+PageDown"],
      ["Previous sheet", "Ctrl+Shift+PageUp"],
      ["New sheet", "Shift+F11"],
    ];
    card.replaceChildren();
    const heading = document.createElement("h2");
    heading.textContent = "Keyboard shortcuts";
    const list = document.createElement("ul");
    list.className = "shortcut-list";
    for (const [name, keys] of rows) {
      const li = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = name;
      const kbd = document.createElement("span");
      kbd.textContent = keys;
      li.append(label, kbd);
      list.append(li);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.id = "dlg-close";
    close.textContent = "Close";
    close.addEventListener("click", () => {
      (document.querySelector("#dialog") as HTMLElement).hidden = true;
    });
    card.append(heading, list, close);
    (document.querySelector("#dialog") as HTMLElement).hidden = false;
  }
  function sortSheet(dir: "az" | "za"): void {
    if (!canEdit()) return;
    const s = sheet();
    const col = head.c;
    let maxR = -1;
    let maxC = col;
    for (const key of Object.keys(s.cells)) {
      const [rs, cs] = key.split(",");
      maxR = Math.max(maxR, Number(rs));
      maxC = Math.max(maxC, Number(cs));
    }
    if (maxR < 1) return;
    const order: number[] = [];
    for (let r = 0; r <= maxR; r++) order.push(r);
    const value = (r: number) => s.cells[cellKey(r, col)]?.v || "";
    order.sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (!av && !bv) return a - b;
      if (!av) return 1;
      if (!bv) return -1;
      const cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
      return dir === "az" ? cmp : -cmp;
    });
    const ops: GridOp[] = [];
    for (let nr = 0; nr <= maxR; nr++) {
      const source = order[nr];
      if (source === nr) continue;
      for (let c = 0; c <= maxC; c++) {
        const cell = s.cells[cellKey(source, c)];
        const cur = s.cells[cellKey(nr, c)];
        const same = (cell?.v || "") === (cur?.v || "") && JSON.stringify(cell?.style || null) === JSON.stringify(cur?.style || null);
        if (same) continue;
        ops.push({ t: "set", sheet: s.id, r: nr, c, v: cell?.v || "", style: cell?.style ? { ...cell.style } : null });
      }
    }
    if (ops.length) submit(ops);
  }
  function compareSort(av: string, bv: string, dir: "az" | "za"): number {
    if (!av && !bv) return 0;
    if (!av) return 1;
    if (!bv) return -1;
    const cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
    return dir === "az" ? cmp : -cmp;
  }
  function applySort(header: boolean, keys: { col: number; dir: "az" | "za" }[]): void {
    if (!canEdit() || !keys.length) return;
    const s = sheet();
    const box = bounds();
    const start = header ? box.r1 + 1 : box.r1;
    if (start > box.r2) return;
    const rows: { r: number; cells: { c: number; cell?: Cell }[] }[] = [];
    for (let r = start; r <= box.r2; r++) {
      const cells: { c: number; cell?: Cell }[] = [];
      for (let c = box.c1; c <= box.c2; c++) cells.push({ c, cell: s.cells[cellKey(r, c)] });
      rows.push({ r, cells });
    }
    const keyOf = (row: { cells: { c: number; cell?: Cell }[] }, col: number) => row.cells.find((item) => item.c === col)?.cell?.v || "";
    rows.sort((a, b) => {
      for (const key of keys) {
        const cmp = compareSort(keyOf(a, key.col), keyOf(b, key.col), key.dir);
        if (cmp) return cmp;
      }
      return a.r - b.r;
    });
    const ops: GridOp[] = [];
    rows.forEach((row, i) => {
      const nr = start + i;
      for (const item of row.cells) {
        const cur = s.cells[cellKey(nr, item.c)];
        const nextV = item.cell?.v || "";
        const same = nextV === (cur?.v || "") && JSON.stringify(item.cell?.style || null) === JSON.stringify(cur?.style || null) && (item.cell?.link || "") === (cur?.link || "") && (item.cell?.note || "") === (cur?.note || "");
        if (same) continue;
        ops.push({
          t: "set",
          sheet: s.id,
          r: nr,
          c: item.c,
          v: nextV,
          style: item.cell?.style ? { ...item.cell.style } : null,
          link: item.cell?.link ?? null,
          note: item.cell?.note ?? null,
        });
      }
    });
    if (ops.length) submit(ops);
    formula.focus();
  }
  function randomizeRange(): void {
    if (!canEdit()) return;
    const s = sheet();
    const box = bounds();
    const header = (document.querySelector("#sort-header") as HTMLInputElement | null)?.checked !== false;
    const start = header ? box.r1 + 1 : box.r1;
    if (start >= box.r2) return;
    const rows: { cells: { c: number; cell?: Cell }[] }[] = [];
    for (let r = start; r <= box.r2; r++) {
      const cells: { c: number; cell?: Cell }[] = [];
      for (let c = box.c1; c <= box.c2; c++) cells.push({ c, cell: s.cells[cellKey(r, c)] });
      rows.push({ cells });
    }
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const swap = rows[i];
      rows[i] = rows[j];
      rows[j] = swap;
    }
    const ops: GridOp[] = [];
    rows.forEach((row, i) => {
      const nr = start + i;
      for (const item of row.cells) {
        const cur = s.cells[cellKey(nr, item.c)];
        const nextV = item.cell?.v || "";
        const same = nextV === (cur?.v || "") && JSON.stringify(item.cell?.style || null) === JSON.stringify(cur?.style || null) && (item.cell?.link || "") === (cur?.link || "") && (item.cell?.note || "") === (cur?.note || "");
        if (same) continue;
        ops.push({
          t: "set",
          sheet: s.id,
          r: nr,
          c: item.c,
          v: nextV,
          style: item.cell?.style ? { ...item.cell.style } : null,
          link: item.cell?.link ?? null,
          note: item.cell?.note ?? null,
        });
      }
    });
    if (ops.length) submit(ops);
    formula.focus();
  }
  function sortRange(dir: "az" | "za"): void {
    const box = bounds();
    const header = (document.querySelector("#sort-header") as HTMLInputElement | null)?.checked !== false;
    const col = Math.min(box.c2, Math.max(box.c1, head.c));
    applySort(header, [{ col, dir }]);
  }
  function fillSortKeys(): void {
    const box = bounds();
    const active = Math.min(box.c2, Math.max(box.c1, head.c));
    for (let i = 1; i <= 3; i++) {
      const sel = document.querySelector("#sort-col-" + i) as HTMLSelectElement;
      sel.replaceChildren();
      if (i > 1) {
        const none = document.createElement("option");
        none.value = "";
        none.textContent = "None";
        sel.append(none);
      }
      for (let c = box.c1; c <= box.c2; c++) {
        const opt = document.createElement("option");
        opt.value = String(c);
        opt.textContent = indexToCol(c);
        sel.append(opt);
      }
      sel.value = i === 1 ? String(active) : "";
      (document.querySelector("#sort-dir-" + i) as HTMLSelectElement).value = "az";
    }
  }
  let sizeAxis: "row" | "col" = "col";
  function openSizeDialog(axis: "row" | "col"): void {
    sizeAxis = axis;
    const s = sheet();
    const current = axis === "col" ? s.colW[String(head.c)] || DEFAULT_W : s.rowH[String(head.r)] || DEFAULT_H;
    (document.querySelector("#size-title") as HTMLElement).textContent = axis === "col" ? "Column width" : "Row height";
    (document.querySelector("#size-input") as HTMLInputElement).value = String(current);
    (document.querySelector("#size-dialog") as HTMLElement).hidden = false;
    (document.querySelector("#size-input") as HTMLInputElement).focus();
  }
  function applySize(fit: boolean): void {
    if (!canEdit()) return;
    const s = sheet();
    const box = bounds();
    const ops: GridOp[] = [];
    if (!fit) {
      const n = Math.round(Number((document.querySelector("#size-input") as HTMLInputElement).value));
      if (!Number.isFinite(n)) return;
      const size = Math.max(20, Math.min(400, n));
      if (sizeAxis === "col") for (let c = box.c1; c <= box.c2; c++) ops.push({ t: "resize", sheet: s.id, axis: "col", index: c, size });
      else for (let r = box.r1; r <= box.r2; r++) ops.push({ t: "resize", sheet: s.id, axis: "row", index: r, size });
    } else if (sizeAxis === "col") {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      for (let c = box.c1; c <= box.c2; c++) {
        let max = 20;
        for (const [key, cell] of Object.entries(s.cells)) {
          const comma = key.indexOf(",");
          if (Number(key.slice(comma + 1)) !== c) continue;
          const text = shown(s, Number(key.slice(0, comma)), c);
          if (!text) continue;
          ctx.font = cellFont(cell?.style);
          max = Math.max(max, Math.ceil(ctx.measureText(text).width) + 16);
        }
        ops.push({ t: "resize", sheet: s.id, axis: "col", index: c, size: Math.max(20, Math.min(400, Math.round(max / zoom))) });
      }
    } else {
      for (let r = box.r1; r <= box.r2; r++) {
        let lines = 1;
        for (const [key, cell] of Object.entries(s.cells)) {
          const comma = key.indexOf(",");
          if (Number(key.slice(0, comma)) !== r || !cell?.v) continue;
          const c = Number(key.slice(comma + 1));
          const text = shown(s, r, c);
          const wrap = cell?.style?.wrap === "wrap";
          if (!wrap && !text.includes("\n")) continue;
          const width = Math.max(16, colW(s, c) - 10);
          lines = Math.max(lines, textLines(text, width, wrap));
        }
        ops.push({ t: "resize", sheet: s.id, axis: "row", index: r, size: Math.max(20, Math.min(400, DEFAULT_H * Math.min(lines, 12))) });
      }
    }
    if (ops.length) submit(ops);
    (document.querySelector("#size-dialog") as HTMLElement).hidden = true;
    formula.focus();
  }
  function applyBands(): void {
    if (!canEdit()) return;
    const box = bounds();
    const s = sheet();
    const header = (document.querySelector("#band-header") as HTMLInputElement).checked;
    const headerFill = (document.querySelector("#band-header-color") as HTMLInputElement).value;
    const first = (document.querySelector("#band-a") as HTMLInputElement).value;
    const second = (document.querySelector("#band-b") as HTMLInputElement).value;
    const ops: GridOp[] = [];
    const rows = box.r2 - box.r1 + 1;
    const cols = box.c2 - box.c1 + 1;
    if (rows * cols > 2000) return;
    for (let r = box.r1; r <= box.r2; r++) {
      const at = r - box.r1;
      const fill = header && at === 0 ? headerFill : (header ? at - 1 : at) % 2 === 0 ? first : second;
      for (let c = box.c1; c <= box.c2; c++) {
        const prev = { ...(s.cells[cellKey(r, c)]?.style || {}) };
        if ((prev.fill || "") === fill) continue;
        prev.fill = fill;
        ops.push({ t: "set", sheet: s.id, r, c, style: prev });
      }
    }
    if (ops.length) submit(ops);
    (document.querySelector("#band-dialog") as HTMLElement).hidden = true;
    formula.focus();
  }
  function openSortDialog(): void {
    fillSortKeys();
    const menu = document.querySelector("#sort-header") as HTMLInputElement | null;
    (document.querySelector("#sort-dialog-header") as HTMLInputElement).checked = menu?.checked !== false;
    (document.querySelector("#sort-dialog") as HTMLElement).hidden = false;
  }
  function commitSortDialog(): void {
    const keys: { col: number; dir: "az" | "za" }[] = [];
    for (let i = 1; i <= 3; i++) {
      const col = (document.querySelector("#sort-col-" + i) as HTMLSelectElement).value;
      if (!col) continue;
      const dir = (document.querySelector("#sort-dir-" + i) as HTMLSelectElement).value === "za" ? "za" : "az";
      keys.push({ col: Number(col), dir });
    }
    const header = (document.querySelector("#sort-dialog-header") as HTMLInputElement).checked;
    const menu = document.querySelector("#sort-header") as HTMLInputElement | null;
    if (menu) menu.checked = header;
    (document.querySelector("#sort-dialog") as HTMLElement).hidden = true;
    applySort(header, keys);
  }
  function nameRefText(): string {
    const box = bounds();
    const start = indexToCol(box.c1) + (box.r1 + 1);
    const end = indexToCol(box.c2) + (box.r2 + 1);
    return start === end ? start : start + ":" + end;
  }
  function renderNameList(): void {
    const list = document.querySelector("#name-list") as HTMLElement;
    list.replaceChildren();
    for (const item of sheet().names || []) {
      const li = document.createElement("li");
      const label = document.createElement("span");
      const start = indexToCol(item.c1) + (item.r1 + 1);
      const end = indexToCol(item.c2) + (item.r2 + 1);
      label.textContent = item.name + " " + (start === end ? start : start + ":" + end);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => {
        const next = (sheet().names || []).filter((entry) => entry.name.toUpperCase() !== item.name.toUpperCase());
        submit([{ t: "names", sheet: sheet().id, names: next }]);
        renderNameList();
        formula.focus();
      });
      li.append(label, remove);
      list.append(li);
    }
  }
  function openNames(): void {
    (document.querySelector("#name-ref") as HTMLElement).textContent = "Refers to " + nameRefText();
    (document.querySelector("#name-input") as HTMLInputElement).value = "";
    (document.querySelector("#name-error") as HTMLElement).hidden = true;
    renderNameList();
    (document.querySelector("#name-dialog") as HTMLElement).hidden = false;
    (document.querySelector("#name-input") as HTMLInputElement).focus();
  }
  function saveName(): void {
    const input = document.querySelector("#name-input") as HTMLInputElement;
    const err = document.querySelector("#name-error") as HTMLElement;
    const name = input.value.trim();
    const upper = name.toUpperCase();
    const ok = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !/^[A-Za-z]+\d+$/.test(name) && upper !== "TRUE" && upper !== "FALSE";
    if (!ok) {
      err.hidden = false;
      err.textContent = "Use a name like Total, not a cell such as A1.";
      return;
    }
    const box = bounds();
    const next = (sheet().names || []).filter((item) => item.name.toUpperCase() !== upper);
    next.push({ name, r1: box.r1, c1: box.c1, r2: box.r2, c2: box.c2 });
    submit([{ t: "names", sheet: sheet().id, names: next }]);
    (document.querySelector("#name-dialog") as HTMLElement).hidden = true;
    formula.focus();
  }
  function renderRules(): void {
    const list = document.querySelector("#cf-list") as HTMLElement;
    list.innerHTML = "";
    (sheet().rules || []).forEach((rule, index) => {
      const li = document.createElement("li");
      const label = document.createElement("span");
      const ref = indexToCol(rule.c1) + (rule.r1 + 1) + ":" + indexToCol(rule.c2) + (rule.r2 + 1);
      const dateText = rule.text || (rule.value != null ? formatSerial(rule.value, "yyyy-mm-dd") : "");
      const detail = rule.op === "contains"
        ? "contains " + (rule.text || "")
        : rule.op === "empty"
          ? "is empty"
          : rule.op === "formula"
            ? (rule.text || "")
            : rule.op === "dateBefore"
              ? "date before " + dateText
              : rule.op === "dateAfter"
                ? "date after " + dateText
                : rule.op === "dateOn"
                  ? "date is " + dateText
                  : (rule.op || "eq") + " " + (rule.value ?? 0);
      label.textContent = rule.kind === "scale" ? ref + " color scale" : ref + " " + detail;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => {
        const next = (sheet().rules || []).filter((_, at) => at !== index);
        submit([{ t: "cfrule", sheet: sheet().id, rules: next }]);
        renderRules();
      });
      li.append(label, remove);
      list.appendChild(li);
    });
  }

  let clip: { grid: string[][]; shown: string[][]; styles: (CellStyle | null)[][]; r: number; c: number } | null = null;
  let cutDepth = -1;
  function formulaFixups(s: Sheet, axis: "row" | "col", at: number, n: number, del: boolean): GridOp[] {
    const ops: GridOp[] = [];
    for (const [key, cell] of Object.entries(s.cells)) {
      const v = cell.v || "";
      if (!v.startsWith("=")) continue;
      const next = shiftFormulaStructure(v, s.name, axis, at, n, del);
      if (next === v) continue;
      let r = Number(key.split(",")[0]);
      let c = Number(key.split(",")[1]);
      const index = axis === "row" ? r : c;
      if (!del && index >= at) {
        if (axis === "row") r += n;
        else c += n;
      } else if (del && index >= at && index < at + n) continue;
      else if (del && index >= at + n) {
        if (axis === "row") r -= n;
        else c -= n;
      }
      ops.push({ t: "set", sheet: s.id, r, c, v: next });
    }
    return ops;
  }
  function structure(kind: "insrow" | "delrow" | "inscol" | "delcol", index: number, n: number): void {
    if (!canEdit()) return;
    const s = sheet();
    const axis = kind.endsWith("row") ? "row" : "col";
    const count = Math.max(1, Math.min(20, n));
    const fix = formulaFixups(s, axis, index, count, kind.startsWith("del"));
    submit([{ t: kind, sheet: s.id, index, n: count }, ...fix]);
    formula.focus();
  }
  function foldCut(): void {
    if (cutDepth < 1 || undoStack.length !== cutDepth + 1) {
      cutDepth = -1;
      return;
    }
    const pasteStep = undoStack.pop();
    const cutStep = undoStack.pop();
    if (pasteStep && cutStep) undoStack.push({ undo: [...pasteStep.undo, ...cutStep.undo], redo: [...cutStep.redo, ...pasteStep.redo] });
    cutDepth = -1;
  }
  function pasteClip(grid: string[][]): void {
    pasteRaw(grid);
    foldCut();
    formula.focus();
  }
  function rememberClip(): void {
    const box = bounds();
    const s = sheet();
    const grid: string[][] = [];
    const shownGrid: string[][] = [];
    const styles: (CellStyle | null)[][] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      const line: string[] = [];
      const show: string[] = [];
      const styleLine: (CellStyle | null)[] = [];
      for (let c = box.c1; c <= box.c2; c++) {
        const cell = s.cells[cellKey(r, c)];
        const raw = cell?.v || "";
        line.push(raw.startsWith("'") ? raw.slice(1) : raw);
        show.push(shown(s, r, c));
        styleLine.push(cell?.style ? { ...cell.style } : null);
      }
      grid.push(line);
      shownGrid.push(show);
      styles.push(styleLine);
    }
    clip = { grid, shown: shownGrid, styles, r: box.r1, c: box.c1 };
  }
  function pasteSpecial(mode: "values" | "format" | "formula" | "transpose"): void {
    if (!clip || !canEdit()) return;
    editing = false;
    const dest = bounds();
    const height = mode === "transpose" ? (clip.grid[0]?.length || 0) : clip.grid.length;
    const width = mode === "transpose" ? clip.grid.length : (clip.grid[0]?.length || 0);
    const ops: GridOp[] = [];
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const sr = mode === "transpose" ? c : r;
        const sc = mode === "transpose" ? r : c;
        const op: GridOp = { t: "set", sheet: sheet().id, r: dest.r1 + r, c: dest.c1 + c };
        if (mode === "values") op.v = clip.shown[sr][sc];
        else if (mode === "format") op.style = clip.styles[sr][sc] ? { ...clip.styles[sr][sc]! } : null;
        else {
          const raw = clip.grid[sr][sc];
          const dr = dest.r1 + r - (clip.r + sr);
          const dc = dest.c1 + c - (clip.c + sc);
          op.v = raw.startsWith("=") ? shiftFormula(raw, dr, dc) : raw;
        }
        ops.push(op);
      }
    }
    if (ops.length) submit(ops);
    formula.focus();
  }
  function fillAcross(dir: "down" | "right"): void {
    if (!canEdit()) return;
    const box = bounds();
    const s = sheet();
    const ops: GridOp[] = [];
    if (dir === "down") {
      for (let c = box.c1; c <= box.c2; c++) {
        const src = s.cells[cellKey(box.r1, c)];
        const raw = src?.v || "";
        for (let r = box.r1 + 1; r <= box.r2; r++) {
          const op: GridOp = { t: "set", sheet: s.id, r, c, v: raw.startsWith("=") ? shiftFormula(raw, r - box.r1, 0) : raw };
          if (src?.style) op.style = { ...src.style };
          ops.push(op);
        }
      }
    } else {
      for (let r = box.r1; r <= box.r2; r++) {
        const src = s.cells[cellKey(r, box.c1)];
        const raw = src?.v || "";
        for (let c = box.c1 + 1; c <= box.c2; c++) {
          const op: GridOp = { t: "set", sheet: s.id, r, c, v: raw.startsWith("=") ? shiftFormula(raw, 0, c - box.c1) : raw };
          if (src?.style) op.style = { ...src.style };
          ops.push(op);
        }
      }
    }
    if (ops.length) submit(ops);
    formula.focus();
  }
  function fillSelection(raw: string): void {
    if (!canEdit()) return;
    editing = false;
    const box = bounds();
    const ops: GridOp[] = [];
    for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) ops.push({ t: "set", sheet: sheet().id, r, c, v: raw });
    if (ops.length) submit(ops);
    formula.value = raw;
    formula.focus();
  }
  function insertDate(kind: "date" | "time" | "datetime"): void {
    if (!canEdit()) return;
    if (editing) commitFormula();
    const style = kind === "time"
      ? { format: "time", numFmt: "hh:mm:ss" }
      : kind === "datetime"
        ? { format: "datetime", numFmt: "yyyy-mm-dd hh:mm" }
        : { format: "date", numFmt: "yyyy-mm-dd" };
    submit([{
      t: "set",
      sheet: sheet().id,
      r: head.r,
      c: head.c,
      v: String(kind === "date" ? todaySerial() : nowSerial()),
      style: { ...styleOf(), ...style },
    }]);
    formula.focus();
  }
  function clearFormatting(): void {
    if (!canEdit()) return;
    if (editing) commitFormula();
    const box = bounds();
    const s = sheet();
    const ops: GridOp[] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      for (let c = box.c1; c <= box.c2; c++) {
        if (s.cells[cellKey(r, c)]?.style) ops.push({ t: "set", sheet: s.id, r, c, style: null });
      }
    }
    if (ops.length) submit(ops);
    formula.focus();
  }
  function cutCells(): void {
    if (!canEdit()) return;
    if (editing) commitFormula();
    rememberClip();
    const tsv = gridTsv(selectionShown());
    const html = copyHtml();
    const box = bounds();
    const s = sheet();
    const ops: GridOp[] = [];
    for (let r = box.r1; r <= box.r2; r++) {
      for (let c = box.c1; c <= box.c2; c++) {
        if (s.cells[cellKey(r, c)]?.v) ops.push({ t: "set", sheet: s.id, r, c, v: "" });
      }
    }
    if (ops.length) submit(ops);
    cutDepth = ops.length ? undoStack.length : -1;
    const item = new ClipboardItem({
      "text/plain": new Blob([tsv], { type: "text/plain" }),
      "text/html": new Blob([html], { type: "text/html" }),
    });
    void navigator.clipboard.write([item]).catch(() => undefined);
    formula.focus();
  }
  function closeCellMenu(): void {
    const menu = document.querySelector("#cell-menu") as HTMLElement | null;
    if (menu) menu.hidden = true;
    document.body.classList.remove("menu-open");
  }
  function openCellMenu(x: number, y: number): void {
    closeHeaderMenu();
    const menu = document.querySelector("#cell-menu") as HTMLElement | null;
    if (!menu) return;
    menu.hidden = false;
    if (window.matchMedia("(max-width: 640px)").matches) {
      menu.style.left = "";
      menu.style.top = "";
      document.body.classList.add("menu-open");
      return;
    }
    const width = menu.offsetWidth || 180;
    const height = menu.offsetHeight || 40;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - width - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + "px";
  }
  let headerPick: { axis: "row" | "col"; index: number } | null = null;
  function headerAt(x: number, y: number): { axis: "row" | "col"; index: number } | null {
    const s = sheet();
    ensurePrefix(s);
    if (y < HEAD_H && x >= HEAD_W) {
      const c = hitCol(x);
      const left = colX(s, c);
      if (Math.abs(x - (left + colW(s, c))) < 4) return null;
      return { axis: "col", index: c };
    }
    if (x < HEAD_W && y >= HEAD_H) {
      const r = hitRow(y);
      const top = rowY(s, r);
      if (Math.abs(y - (top + rowH(s, r))) < 4) return null;
      return { axis: "row", index: r };
    }
    return null;
  }
  function closeHeaderMenu(): void {
    const menu = document.querySelector("#header-menu") as HTMLElement | null;
    if (menu) menu.hidden = true;
    document.body.classList.remove("menu-open");
  }
  function openHeaderMenu(x: number, y: number): void {
    closeCellMenu();
    const menu = document.querySelector("#header-menu") as HTMLElement | null;
    if (!menu) return;
    menu.hidden = false;
    if (window.matchMedia("(max-width: 640px)").matches) {
      menu.style.left = "";
      menu.style.top = "";
      document.body.classList.add("menu-open");
      return;
    }
    const width = menu.offsetWidth || 160;
    const height = menu.offsetHeight || 40;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - width - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + "px";
  }
  function selectHeader(pick: { axis: "row" | "col"; index: number }): void {
    const s = sheet();
    headerPick = pick;
    if (pick.axis === "row") {
      anchor = { r: pick.index, c: 0 };
      head = { r: pick.index, c: s.cols - 1 };
      selAxis = "row";
    } else {
      anchor = { r: 0, c: pick.index };
      head = { r: s.rows - 1, c: pick.index };
      selAxis = "col";
    }
    allStage = 0;
    paint();
  }
  function writeHidden(rows: number[], cols: number[]): void {
    if (!canEdit()) return;
    submit([{ t: "hide", sheet: sheet().id, hideRows: [...rows].sort((a, b) => a - b), hideCols: [...cols].sort((a, b) => a - b) }]);
  }
  function hideHeader(): void {
    const pick = headerPick;
    closeHeaderMenu();
    if (!pick) return;
    const s = sheet();
    const rows = new Set(s.hideR || []);
    const cols = new Set(s.hideC || []);
    if (pick.axis === "row") {
      const span = selAxis === "row" ? rowSpan() : { index: pick.index, n: 1 };
      const use = pick.index >= span.index && pick.index < span.index + span.n ? span : { index: pick.index, n: 1 };
      if (use.n >= s.rows) return;
      for (let i = 0; i < use.n; i++) rows.add(use.index + i);
    } else {
      const span = selAxis === "col" ? colSpan() : { index: pick.index, n: 1 };
      const use = pick.index >= span.index && pick.index < span.index + span.n ? span : { index: pick.index, n: 1 };
      if (use.n >= s.cols) return;
      for (let i = 0; i < use.n; i++) cols.add(use.index + i);
    }
    writeHidden([...rows], [...cols]);
    const hidden = (index: number) => pick.axis === "row" ? (sheet().hideR || []).includes(index) : (sheet().hideC || []).includes(index);
    const limit = pick.axis === "row" ? sheet().rows : sheet().cols;
    let next = pick.index;
    for (let i = pick.index; i < limit; i++) if (!hidden(i)) { next = i; break; }
    if (hidden(next)) for (let i = pick.index; i >= 0; i--) if (!hidden(i)) { next = i; break; }
    if (pick.axis === "row") jumpTo(next, 0, false);
    else jumpTo(0, next, false);
    formula.focus();
  }
  document.querySelector("#header-resize")!.addEventListener("click", () => {
    const pick = headerPick;
    closeHeaderMenu();
    if (pick) openSizeDialog(pick.axis);
  });
  document.querySelector("#header-freeze")!.addEventListener("click", () => {
    const pick = headerPick;
    closeHeaderMenu();
    if (!pick || !canEdit()) return;
    const s = sheet();
    submit([{ t: "freeze", sheet: s.id, rows: pick.axis === "row" ? pick.index : s.freezeR, cols: pick.axis === "col" ? pick.index : s.freezeC }]);
    formula.focus();
  });
  document.querySelector("#header-hide")!.addEventListener("click", () => hideHeader());

  const rowSpan = () => selAxis === "col"
    ? { index: head.r, n: 1 }
    : { index: Math.min(anchor.r, head.r), n: Math.abs(head.r - anchor.r) + 1 };
  const colSpan = () => selAxis === "row"
    ? { index: head.c, n: 1 }
    : { index: Math.min(anchor.c, head.c), n: Math.abs(head.c - anchor.c) + 1 };
  let dialogKind: "link" | "note" = "link";
  function openComment(): void {
    if (role === "view") return;
    composer = { kind: "new", cell: indexToCol(head.c) + (head.r + 1), draft: "" };
    focusComposer = true;
    (document.querySelector("#history") as HTMLElement).hidden = true;
    (document.querySelector("#notes") as HTMLElement).hidden = false;
    setSide(true);
    paintThreads();
  }
  function insertCheckbox(): void {
    if (!canEdit()) return;
    const box = bounds();
    const next = (sheet().validations || []).filter((rule) => rule.r2 < box.r1 || rule.r1 > box.r2 || rule.c2 < box.c1 || rule.c1 > box.c2);
    next.push({ r1: box.r1, c1: box.c1, r2: box.r2, c2: box.c2, list: [], check: true });
    submit([{ t: "valid", sheet: sheet().id, validations: next }]);
    formula.focus();
  }
  function openCellDialog(kind: "link" | "note"): void {
    dialogKind = kind;
    const dialog = document.querySelector("#cell-dialog") as HTMLElement;
    const title = document.querySelector("#cell-dialog-title") as HTMLElement;
    const textLabel = document.querySelector("#cell-dialog-text-label") as HTMLElement;
    const text = document.querySelector("#cell-dialog-text") as HTMLInputElement;
    const body = document.querySelector("#cell-dialog-body") as HTMLTextAreaElement;
    const cell = sheet().cells[cellKey(head.r, head.c)];
    title.textContent = kind === "note" ? "Note" : "Link";
    (document.querySelector("#cell-dialog-body-name") as HTMLElement).textContent = kind === "note" ? "Note" : "URL";
    textLabel.hidden = kind === "note";
    text.value = cell?.v?.replace(/^'/, "") || "";
    body.value = kind === "note" ? cell?.note || "" : cell?.link || "";
    dialog.hidden = false;
    body.focus();
  }
  function applyCellDialog(): void {
    const dialog = document.querySelector("#cell-dialog") as HTMLElement;
    const text = (document.querySelector("#cell-dialog-text") as HTMLInputElement).value;
    const body = (document.querySelector("#cell-dialog-body") as HTMLTextAreaElement).value.trim();
    dialog.hidden = true;
    const op: GridOp = { t: "set", sheet: sheet().id, r: head.r, c: head.c };
    if (dialogKind === "note") op.note = body || null;
    else {
      op.link = body || null;
      const value = text || body;
      if (value) op.v = value;
    }
    submit([op]);
    formula.focus();
  }
  function closeCellDialog(): void {
    (document.querySelector("#cell-dialog") as HTMLElement).hidden = true;
    formula.focus();
  }
  function mergeSelection(kind: "all" | "h" | "v"): void {
    const box = bounds();
    if (box.r1 === box.r2 && box.c1 === box.c2) return;
    const next = (sheet().merges || []).filter((merge) => merge.r2 < box.r1 || merge.r1 > box.r2 || merge.c2 < box.c1 || merge.c1 > box.c2);
    head = { r: box.r1, c: box.c1 };
    anchor = { ...head };
    if (kind === "all") next.push({ r1: box.r1, c1: box.c1, r2: box.r2, c2: box.c2 });
    else if (kind === "h") {
      for (let r = box.r1; r <= box.r2; r++) if (box.c2 > box.c1) next.push({ r1: r, c1: box.c1, r2: r, c2: box.c2 });
    } else {
      for (let c = box.c1; c <= box.c2; c++) if (box.r2 > box.r1) next.push({ r1: box.r1, c1: c, r2: box.r2, c2: c });
    }
    submit([{ t: "merge", sheet: sheet().id, merges: next }]);
    formula.focus();
  }
  function unmergeSelection(): void {
    const box = bounds();
    const next = (sheet().merges || []).filter((merge) => merge.r2 < box.r1 || merge.r1 > box.r2 || merge.c2 < box.c1 || merge.c1 > box.c2);
    submit([{ t: "merge", sheet: sheet().id, merges: next }]);
    formula.focus();
  }
  function selectionInsideMerge(): boolean {
    const box = bounds();
    return (sheet().merges || []).some((merge) => box.r1 >= merge.r1 && box.r2 <= merge.r2 && box.c1 >= merge.c1 && box.c2 <= merge.c2 && (merge.r2 > merge.r1 || merge.c2 > merge.c1));
  }
  function syncMergeButton(): void {
    const button = document.querySelector("#merge-tool");
    if (!button) return;
    button.setAttribute("aria-pressed", String(selectionInsideMerge()));
  }
  function toggleMerge(): void {
    if (!canEdit()) return;
    const box = bounds();
    const single = box.r1 === box.r2 && box.c1 === box.c2;
    const exact = (sheet().merges || []).some((merge) => merge.r1 === box.r1 && merge.c1 === box.c1 && merge.r2 === box.r2 && merge.c2 === box.c2);
    if (selectionInsideMerge() && (single || exact)) unmergeSelection();
    else mergeSelection("all");
  }
  function toggleFilter(): void {
    filterOn = !filterOn;
    if (!filterOn) {
      filterAllow.clear();
      filterCond.clear();
    }
    (document.querySelector("#filter-pop") as HTMLElement).hidden = true;
    paint();
  }
  function currentFilterView(name: string, id: string): FilterView {
    return {
      id,
      name,
      allow: [...filterAllow].map(([col, values]) => ({ col, values: [...values].sort() })),
      cond: [...filterCond].map(([col, cond]) => ({ col, op: cond.op, text: cond.text })),
    };
  }
  function applyFilterView(view: FilterView): void {
    filterOn = true;
    filterAllow.clear();
    filterCond.clear();
    for (const item of view.allow) filterAllow.set(item.col, new Set(item.values));
    for (const item of view.cond) filterCond.set(item.col, { op: item.op, text: item.text });
    (document.querySelector("#filter-pop") as HTMLElement).hidden = true;
    (document.querySelector("#view-dialog") as HTMLElement).hidden = true;
    paint();
    formula.focus();
  }
  function renderFilterViews(): void {
    const list = document.querySelector("#view-list") as HTMLElement;
    list.replaceChildren();
    for (const view of sheet().views || []) {
      const row = document.createElement("div");
      row.className = "dialog-actions";
      const apply = document.createElement("button");
      apply.type = "button";
      apply.textContent = view.name;
      apply.addEventListener("click", () => applyFilterView(view));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.setAttribute("aria-label", "Delete " + view.name);
      remove.addEventListener("click", () => {
        const next = (sheet().views || []).filter((item) => item.id !== view.id);
        submit([{ t: "views", sheet: sheet().id, views: next }]);
        renderFilterViews();
      });
      row.append(apply, remove);
      list.append(row);
    }
  }
  function openFilterViews(): void {
    renderFilterViews();
    (document.querySelector("#view-dialog") as HTMLElement).hidden = false;
    (document.querySelector("#view-name") as HTMLInputElement).focus();
  }
  function rangeText(box: { r1: number; c1: number; r2: number; c2: number }): string {
    const a = indexToCol(box.c1) + (box.r1 + 1);
    const b = indexToCol(box.c2) + (box.r2 + 1);
    return a === b ? a : `${a}:${b}`;
  }
  function parseRange(text: string): { r1: number; c1: number; r2: number; c2: number } | null {
    const match = text.trim().match(/^([A-Za-z]+\d+)(?::([A-Za-z]+\d+))?$/);
    if (!match) return null;
    const a = a1ToIndex(match[1]);
    const b = a1ToIndex(match[2] || match[1]);
    if (!a || !b) return null;
    return { r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) };
  }
  function activeChart(): ChartMark | undefined {
    return book().charts.filter((chart) => chart.sheet === sheet().id).at(-1);
  }
  function openChartEditor(): void {
    const chart = activeChart();
    if (!chart) return;
    (document.querySelector("#chart-title") as HTMLInputElement).value = chart.title || "";
    (document.querySelector("#chart-kind") as HTMLSelectElement).value = chart.kind === "line" || chart.kind === "pie" ? chart.kind : "bar";
    (document.querySelector("#chart-range") as HTMLInputElement).value = rangeText(chart);
    (document.querySelector("#chart-labels") as HTMLInputElement).checked = !!chart.series?.length;
    (document.querySelector("#chart-series") as HTMLInputElement).value = chart.series?.[0]?.name || "";
    (document.querySelector("#chart-x") as HTMLInputElement).value = chart.xTitle || "";
    (document.querySelector("#chart-y") as HTMLInputElement).value = chart.yTitle || "";
    (document.querySelector("#chart-color") as HTMLInputElement).value = chart.color || "#0f9d58";
    (document.querySelector("#chart-dialog") as HTMLElement).hidden = false;
    (document.querySelector("#chart-title") as HTMLInputElement).focus();
  }
  function saveChartEditor(): void {
    const chart = activeChart();
    const range = parseRange((document.querySelector("#chart-range") as HTMLInputElement).value);
    if (!chart || !range) return;
    const kind = (document.querySelector("#chart-kind") as HTMLSelectElement).value as ChartMark["kind"];
    const title = (document.querySelector("#chart-title") as HTMLInputElement).value.trim();
    const seriesName = (document.querySelector("#chart-series") as HTMLInputElement).value.trim();
    const labels = (document.querySelector("#chart-labels") as HTMLInputElement).checked && range.c2 > range.c1;
    let series: ChartSeries[] | undefined;
    if (labels) {
      const header = sheet().cells[cellKey(range.r1, range.c1 + 1)]?.v || "";
      const headerIsText = !!header && !header.startsWith("=") && Number.isNaN(Number(header));
      const r1 = headerIsText ? range.r1 + 1 : range.r1;
      series = [{
        name: seriesName || (headerIsText ? header : "Series"),
        sheet: sheet().name,
        r1,
        c1: range.c1 + 1,
        r2: range.r2,
        c2: range.c1 + 1,
        catSheet: sheet().name,
        catR1: r1,
        catC1: range.c1,
        catR2: range.r2,
        catC2: range.c1,
      }];
    }
    submit([{
      t: "chart",
      id: chart.id,
      sheet: sheet().id,
      ...range,
      kind,
      title,
      color: (document.querySelector("#chart-color") as HTMLInputElement).value,
      xTitle: (document.querySelector("#chart-x") as HTMLInputElement).value.trim(),
      yTitle: (document.querySelector("#chart-y") as HTMLInputElement).value.trim(),
      series,
    }]);
    (document.querySelector("#chart-dialog") as HTMLElement).hidden = true;
    formula.focus();
  }
  function renderProtections(): void {
    const list = document.querySelector("#protect-list") as HTMLElement;
    list.replaceChildren();
    for (const item of sheet().protects || []) {
      const row = document.createElement("div");
      row.className = "dialog-actions";
      const label = document.createElement("span");
      label.textContent = rangeText(item);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove " + rangeText(item));
      remove.addEventListener("click", () => {
        const next = (sheet().protects || []).filter((entry) => entry.id !== item.id);
        submit([{ t: "protect", sheet: sheet().id, protects: next }]);
        renderProtections();
      });
      row.append(label, remove);
      list.append(row);
    }
  }
  function openProtect(): void {
    (document.querySelector("#protect-range") as HTMLInputElement).value = rangeText(bounds());
    renderProtections();
    (document.querySelector("#protect-dialog") as HTMLElement).hidden = false;
    (document.querySelector("#protect-range") as HTMLInputElement).focus();
  }
  function pivotLabel(r: number, c: number): string {
    const raw = sheet().cells[cellKey(r, c)]?.v || "";
    if (raw.startsWith("'")) return raw.slice(1);
    if (!raw.startsWith("=")) return raw;
    const value = evaluate(reader(), sheet().name, raw, [], { r, c });
    return value.t === "n" ? String(value.n) : value.t === "s" ? value.s : value.t === "b" ? String(value.b) : "";
  }
  function pivotNumber(r: number, c: number): number | null {
    const raw = sheet().cells[cellKey(r, c)]?.v || "";
    if (!raw || raw.startsWith("'")) return null;
    if (raw.startsWith("=")) {
      const value = evaluate(reader(), sheet().name, raw, [], { r, c });
      return value.t === "n" ? value.n : null;
    }
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  function fillPivotSelect(sel: HTMLSelectElement, box: { c1: number; c2: number; r1: number }, blank: string | null): void {
    sel.replaceChildren();
    if (blank != null) {
      const none = document.createElement("option");
      none.value = "";
      none.textContent = blank;
      sel.append(none);
    }
    for (let c = box.c1; c <= box.c2; c++) {
      const option = document.createElement("option");
      option.value = String(c);
      option.textContent = pivotLabel(box.r1, c) || indexToCol(c);
      sel.append(option);
    }
  }
  function openPivot(): void {
    const box = bounds();
    const rowSel = document.querySelector("#pivot-row") as HTMLSelectElement;
    const colSel = document.querySelector("#pivot-col") as HTMLSelectElement;
    const valueSel = document.querySelector("#pivot-value") as HTMLSelectElement;
    const filterSel = document.querySelector("#pivot-filter") as HTMLSelectElement;
    fillPivotSelect(rowSel, box, null);
    fillPivotSelect(colSel, box, "(none)");
    fillPivotSelect(valueSel, box, null);
    fillPivotSelect(filterSel, box, "(none)");
    if (valueSel.options.length > 1) valueSel.selectedIndex = 1;
    (document.querySelector("#pivot-filter-value") as HTMLInputElement).value = "";
    (document.querySelector("#pivot-dialog") as HTMLElement).hidden = false;
    rowSel.focus();
  }
  function createPivot(): void {
    const box = bounds();
    const rowC = Number((document.querySelector("#pivot-row") as HTMLSelectElement).value);
    const valueC = Number((document.querySelector("#pivot-value") as HTMLSelectElement).value);
    const colRaw = (document.querySelector("#pivot-col") as HTMLSelectElement).value;
    const filterRaw = (document.querySelector("#pivot-filter") as HTMLSelectElement).value;
    const filterText = (document.querySelector("#pivot-filter-value") as HTMLInputElement).value;
    const colC = colRaw === "" ? null : Number(colRaw);
    const filterC = filterRaw === "" ? null : Number(filterRaw);
    if (!Number.isInteger(rowC) || !Number.isInteger(valueC)) return;
    const kept = (r: number) => filterC == null || pivotLabel(r, filterC) === filterText;
    const id = "s" + Math.random().toString(36).slice(2, 8);
    let name = "Pivot";
    let n = 2;
    while (book().sheets.some((item) => item.name === name)) name = "Pivot " + n++;
    const rowHeader = pivotLabel(box.r1, rowC) || "Row";
    const valueHeader = pivotLabel(box.r1, valueC) || "Value";
    const ops: GridOp[] = [{ t: "addsheet", sheet: id, name }];
    if (colC == null) {
      const groups = new Map<string, number>();
      const order: string[] = [];
      for (let r = box.r1 + 1; r <= box.r2; r++) {
        if (!kept(r)) continue;
        const label = pivotLabel(r, rowC);
        if (!label) continue;
        if (!groups.has(label)) {
          groups.set(label, 0);
          order.push(label);
        }
        const amount = pivotNumber(r, valueC);
        if (amount != null) groups.set(label, (groups.get(label) || 0) + amount);
      }
      ops.push({ t: "set", sheet: id, r: 0, c: 0, v: rowHeader }, { t: "set", sheet: id, r: 0, c: 1, v: "SUM of " + valueHeader });
      order.forEach((label, i) => {
        ops.push({ t: "set", sheet: id, r: i + 1, c: 0, v: label });
        ops.push({ t: "set", sheet: id, r: i + 1, c: 1, v: String(groups.get(label)) });
      });
    } else {
      const matrix = new Map<string, Map<string, number>>();
      const rowOrder: string[] = [];
      const colOrder: string[] = [];
      for (let r = box.r1 + 1; r <= box.r2; r++) {
        if (!kept(r)) continue;
        const rowLabel = pivotLabel(r, rowC);
        if (!rowLabel) continue;
        const colLabel = pivotLabel(r, colC) || "(blank)";
        if (!matrix.has(rowLabel)) {
          matrix.set(rowLabel, new Map());
          rowOrder.push(rowLabel);
        }
        if (!colOrder.includes(colLabel)) colOrder.push(colLabel);
        const amount = pivotNumber(r, valueC);
        if (amount == null) continue;
        const line = matrix.get(rowLabel)!;
        line.set(colLabel, (line.get(colLabel) || 0) + amount);
      }
      ops.push({ t: "set", sheet: id, r: 0, c: 0, v: rowHeader });
      colOrder.forEach((label, c) => ops.push({ t: "set", sheet: id, r: 0, c: c + 1, v: label }));
      rowOrder.forEach((rowLabel, r) => {
        ops.push({ t: "set", sheet: id, r: r + 1, c: 0, v: rowLabel });
        const line = matrix.get(rowLabel)!;
        colOrder.forEach((colLabel, c) => ops.push({ t: "set", sheet: id, r: r + 1, c: c + 1, v: String(line.get(colLabel) || 0) }));
      });
    }
    submit(ops);
    const index = book().sheets.findIndex((item) => item.id === id);
    if (index >= 0) {
      sheetIndex = index;
      anchor = { r: 0, c: 0 };
      head = anchor;
      paint();
    }
    (document.querySelector("#pivot-dialog") as HTMLElement).hidden = true;
    formula.focus();
  }
  function shiftCells(dir: "left" | "right" | "up" | "down"): void {
    if (!canEdit()) return;
    if (editing) commitFormula();
    const box = bounds();
    const s = sheet();
    const horizontal = dir === "left" || dir === "right";
    const n = horizontal ? box.c2 - box.c1 + 1 : box.r2 - box.r1 + 1;
    let maxR = box.r2;
    let maxC = box.c2;
    for (const key of Object.keys(s.cells)) {
      const [r, c] = key.split(",").map(Number);
      if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
      if (horizontal) {
        if (r >= box.r1 && r <= box.r2) maxC = Math.max(maxC, c);
      } else if (c >= box.c1 && c <= box.c2) maxR = Math.max(maxR, r);
    }
    const moved = (r: number, c: number): boolean => horizontal
      ? r >= box.r1 && r <= box.r2 && c >= box.c1 && c <= (dir === "right" ? maxC + n : maxC)
      : c >= box.c1 && c <= box.c2 && r >= box.r1 && r <= (dir === "down" ? maxR + n : maxR);
    const sourceAt = (r: number, c: number): Cell | undefined => {
      if (dir === "left") return c + n <= maxC ? s.cells[cellKey(r, c + n)] : undefined;
      if (dir === "right") return c - n >= box.c1 ? s.cells[cellKey(r, c - n)] : undefined;
      if (dir === "up") return r + n <= maxR ? s.cells[cellKey(r + n, c)] : undefined;
      return r - n >= box.r1 ? s.cells[cellKey(r - n, c)] : undefined;
    };
    const ops: GridOp[] = [];
    const write = (r: number, c: number): void => {
      const src = sourceAt(r, c);
      const raw = src?.v || "";
      const v = raw.startsWith("=") ? shiftFormulaCells(raw, s.name, box, dir) : raw;
      const style = src?.style ? { ...src.style } : null;
      const link = src?.link || null;
      const note = src?.note || null;
      const prev = s.cells[cellKey(r, c)];
      const same = (v || "") === (prev?.v || "")
        && JSON.stringify(style || null) === JSON.stringify(prev?.style || null)
        && (link || "") === (prev?.link || "")
        && (note || "") === (prev?.note || "");
      if (same) return;
      ops.push({ t: "set", sheet: s.id, r, c, v: v || null, style, link, note });
    };
    if (horizontal) {
      const end = dir === "right" ? maxC + n : maxC;
      for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= end; c++) write(r, c);
    } else {
      const end = dir === "down" ? maxR + n : maxR;
      for (let c = box.c1; c <= box.c2; c++) for (let r = box.r1; r <= end; r++) write(r, c);
    }
    for (const key of Object.keys(s.cells)) {
      const cell = s.cells[key];
      if (!cell?.v?.startsWith("=")) continue;
      const [r, c] = key.split(",").map(Number);
      if (moved(r, c)) continue;
      const next = shiftFormulaCells(cell.v, s.name, box, dir);
      if (next !== cell.v) ops.push({ t: "set", sheet: s.id, r, c, v: next });
    }
    if (ops.length) submit(ops);
    formula.focus();
  }
  const actions: Record<string, () => void> = {
    insrow: () => { const span = rowSpan(); structure("insrow", span.index, span.n); },
    insrowbelow: () => { const span = rowSpan(); structure("insrow", span.index + span.n, span.n); },
    inscol: () => { const span = colSpan(); structure("inscol", span.index, span.n); },
    inscolright: () => { const span = colSpan(); structure("inscol", span.index + span.n, span.n); },
    delrow: () => { const span = rowSpan(); structure("delrow", span.index, span.n); },
    delcol: () => { const span = colSpan(); structure("delcol", span.index, span.n); },
    "shift-left": () => shiftCells("left"),
    "shift-up": () => shiftCells("up"),
    "shift-right": () => shiftCells("right"),
    "shift-down": () => shiftCells("down"),
    bold: () => setStyle({ b: !styleOf().b }),
    italic: () => setStyle({ i: !styleOf().i }),
    underline: () => setStyle({ u: !styleOf().u }),
    strike: () => setStyle({ strike: !styleOf().strike }),
    "valign-top": () => setStyle({ valign: "top" }),
    "valign-middle": () => setStyle({ valign: "middle" }),
    "valign-bottom": () => setStyle({ valign: "bottom" }),
    clearfmt: () => clearFormatting(),
    band: () => { (document.querySelector("#band-dialog") as HTMLElement).hidden = false; },
    "row-height": () => openSizeDialog("row"),
    "col-width": () => openSizeDialog("col"),
    "font-roboto": () => setStyle({ font: "Roboto" }),
    "font-georgia": () => setStyle({ font: "Georgia" }),
    "font-courier": () => setStyle({ font: "Courier New" }),
    "size-10": () => setStyle({ size: 10 }),
    "size-18": () => setStyle({ size: 18 }),
    "size-24": () => setStyle({ size: 24 }),
    scientific: () => setStyle({ format: "scientific", numFmt: "0.00E+00" }),
    accounting: () => setStyle({ format: "accounting", numFmt: '"$"#,##0.00' }),
    financial: () => setStyle({ format: "financial", numFmt: '"$"#,##0.00;("$"#,##0.00)' }),
    time: () => setStyle({ format: "time", numFmt: "hh:mm:ss" }),
    datetime: () => setStyle({ format: "datetime", numFmt: "yyyy-mm-dd hh:mm" }),
    duration: () => setStyle({ format: "duration", numFmt: "[h]:mm:ss" }),
    numfmt: () => openNumFmt(),
    "border-all": () => applyBorders("all", "replace"),
    "border-inner": () => applyBorders("inner", "replace"),
    "border-outer": () => applyBorders("outer", "replace"),
    "border-top": () => applyBorders("top", "replace"),
    "border-right": () => applyBorders("right", "replace"),
    "border-bottom": () => applyBorders("bottom", "replace"),
    "border-left": () => applyBorders("left", "replace"),
    "border-none": () => applyBorders("none", "replace"),
    freeze: () => submit([{ t: "freeze", sheet: sheet().id, rows: head.r, cols: head.c }]),
    freeze0r: () => submit([{ t: "freeze", sheet: sheet().id, rows: 0, cols: sheet().freezeC }]),
    freeze1r: () => submit([{ t: "freeze", sheet: sheet().id, rows: 1, cols: sheet().freezeC }]),
    freeze2r: () => submit([{ t: "freeze", sheet: sheet().id, rows: 2, cols: sheet().freezeC }]),
    freeze0c: () => submit([{ t: "freeze", sheet: sheet().id, rows: sheet().freezeR, cols: 0 }]),
    freeze1c: () => submit([{ t: "freeze", sheet: sheet().id, rows: sheet().freezeR, cols: 1 }]),
    freeze2c: () => submit([{ t: "freeze", sheet: sheet().id, rows: sheet().freezeR, cols: 2 }]),
    mergeall: () => mergeSelection("all"),
    mergeh: () => mergeSelection("h"),
    mergev: () => mergeSelection("v"),
    unmerge: () => unmergeSelection(),
    link: () => openCellDialog("link"),
    note: () => openCellDialog("note"),
    checkbox: () => insertCheckbox(),
    "sort-range-az": () => sortRange("az"),
    randomize: () => randomizeRange(),
    "sort-range-za": () => sortRange("za"),
    "sort-range": () => openSortDialog(),
    names: () => openNames(),
    dedupe: () => {
      const ops = dedupeOps(cleanupRange());
      if (ops.length) submit(ops);
      formula.focus();
    },
    trim: () => {
      const ops = trimOps(cleanupRange());
      if (ops.length) submit(ops);
      formula.focus();
    },
    cleanup: () => showCleanup(),
    "split-col": () => {
      (document.querySelector("#split-dialog") as HTMLElement).hidden = false;
      (document.querySelector("#split-sep") as HTMLSelectElement).value = "auto";
      (document.querySelector("#split-custom") as HTMLInputElement).value = "";
      (document.querySelector("#split-custom-label") as HTMLElement).hidden = true;
    },
    validate: () => {
      const box = bounds();
      (document.querySelector("#valid-dialog") as HTMLElement).hidden = false;
      (document.querySelector("#valid-kind") as HTMLSelectElement).value = "items";
      (document.querySelector("#valid-items") as HTMLInputElement).value = "";
      (document.querySelector("#valid-range") as HTMLInputElement).value = "";
      (document.querySelector("#valid-value") as HTMLInputElement).value = "";
      (document.querySelector("#valid-value2") as HTMLInputElement).value = "";
      syncValidFields();
      (document.querySelector("#valid-dialog") as HTMLElement).dataset.r1 = String(box.r1);
      (document.querySelector("#valid-dialog") as HTMLElement).dataset.c1 = String(box.c1);
      (document.querySelector("#valid-dialog") as HTMLElement).dataset.r2 = String(box.r2);
      (document.querySelector("#valid-dialog") as HTMLElement).dataset.c2 = String(box.c2);
    },
    gridlines: () => { showGridlines = !showGridlines; sizeVersion++; paint(); },
    formulas: () => { showFormulas = !showFormulas; sizeVersion++; paint(); },
    zoom50: () => setZoom(0.5),
    zoom100: () => setZoom(1),
    zoom150: () => setZoom(1.5),
    compact: () => document.documentElement.classList.toggle("compact"),
    fullscreen: () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen().catch(() => undefined);
    },
    unhide: () => openUnhide(),
    "unhide-rows": () => writeHidden([], sheet().hideC || []),
    "unhide-cols": () => writeHidden(sheet().hideR || [], []),
    "menu-search": () => openMenuSearch(),
    functions: () => openFunctionList(),
    "insert-fn": () => openSigma(),
    cf: () => {
      const side = document.querySelector("#cf-side") as HTMLElement;
      const box = bounds();
      (document.querySelector("#cf-range") as HTMLInputElement).value = indexToCol(box.c1) + (box.r1 + 1) + ":" + indexToCol(box.c2) + (box.r2 + 1);
      side.hidden = false;
      renderRules();
    },
    "sort-az": () => sortSheet("az"),
    "sort-za": () => sortSheet("za"),
    filter: () => toggleFilter(),
    "filter-views": () => openFilterViews(),
    protect: () => openProtect(),
    pivot: () => openPivot(),
    shortcuts: () => openGridShortcuts(),
    undo: () => undoRedo(false),
    redo: () => undoRedo(true),
    cut: () => cutCells(),
    copy: () => {
      rememberClip();
      cutDepth = -1;
      const tsv = gridTsv(selectionShown());
      const html = copyHtml();
      const item = new ClipboardItem({
        "text/plain": new Blob([tsv], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      });
      void navigator.clipboard.write([item]).catch(() => navigator.clipboard.writeText(tsv));
    },
    "paste-values": () => pasteSpecial("values"),
    "paste-format": () => pasteSpecial("format"),
    "paste-formula": () => pasteSpecial("formula"),
    "paste-transpose": () => pasteSpecial("transpose"),
    paste: () => {
      if (clip) {
        pasteClip(clip.grid);
        return;
      }
      editing = false;
      void (async () => {
        try {
          for (const item of await navigator.clipboard.read()) {
            if (!item.types.includes("text/html")) continue;
            const own = tregridPaste(await (await item.getType("text/html")).text());
            if (own) return pasteRaw(own);
          }
        } catch {
          // fall back to plain text below
        }
        const text = await navigator.clipboard.readText();
        const sep = text.includes("\t") ? "\t" : detectSeparator(text);
        pasteGrid(parseDelimited(text, sep), sep);
      })();
    },
    import: () => openImport("replace", "Import"),
    open: () => openImport("replace", "Open"),
    makecopy: () => {
      const id = routePath().match(/^\/(?:sheets\/)?b\/([A-Za-z0-9_-]+)/)?.[1];
      if (!id) return;
      void fetch("/api/books/" + id + "/copy", { method: "POST" })
        .then((res) => res.json())
        .then((body: { id?: string }) => {
          if (body.id) location.href = withPrivateTail(bookUrl(body.id));
        });
    },
    find: () => openFind(false),
    replace: () => openFind(true),
    csv: () => download("csv"),
    xlsx: () => download("xlsx"),
    ods: () => download("ods"),
    pdf: () => download("pdf"),
    tsv: () => download("tsv"),
    print: () => openPrint(),
    comment: () => openComment(),
    addsheet: () => addBlankSheet(),
    chart: () => {
      const box = bounds();
      const mark: ChartMark = {
        id: "h" + Math.random().toString(36).slice(2, 8),
        sheet: sheet().id,
        r1: box.r1,
        c1: box.c1,
        r2: box.r2,
        c2: box.c2,
        kind: "bar",
      };
      submit([{ t: "chart", ...mark }]);
    },
    history: () => {
      (document.querySelector("#history") as HTMLElement).hidden = false;
      send({ t: "history" });
    },
    namever: () => {
      const label = window.prompt("Version name", "Checkpoint");
      if (label) send({ t: "namever", label });
    },
  };
  document.querySelector("#link-tool")!.addEventListener("click", () => actions.link());
  document.querySelector("#filter-tool")!.addEventListener("click", () => toggleFilter());
  document.querySelector("#view-save")!.addEventListener("click", () => {
    const name = (document.querySelector("#view-name") as HTMLInputElement).value.trim();
    if (!name) return;
    const existing = (sheet().views || []).find((item) => item.name.toLowerCase() === name.toLowerCase());
    const view = currentFilterView(name, existing?.id || "v" + Math.random().toString(36).slice(2, 8));
    const next = [...(sheet().views || []).filter((item) => item.id !== view.id), view];
    submit([{ t: "views", sheet: sheet().id, views: next }]);
    renderFilterViews();
  });
  document.querySelector("#protect-save")!.addEventListener("click", () => {
    const range = parseRange((document.querySelector("#protect-range") as HTMLInputElement).value);
    if (!range) return;
    const item: Protection = { id: "p" + Math.random().toString(36).slice(2, 8), ...range };
    submit([{ t: "protect", sheet: sheet().id, protects: [...(sheet().protects || []), item] }]);
    renderProtections();
  });
  document.querySelector("#pivot-create")!.addEventListener("click", () => createPivot());
  document.querySelector("#pivot-close")!.addEventListener("click", () => {
    (document.querySelector("#pivot-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#protect-close")!.addEventListener("click", () => {
    (document.querySelector("#protect-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#view-close")!.addEventListener("click", () => {
    (document.querySelector("#view-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#chart-tool")!.addEventListener("click", () => actions.chart());
  document.querySelector("#chart-edit")!.addEventListener("click", () => openChartEditor());
  document.querySelector("#chart-save")!.addEventListener("click", () => saveChartEditor());
  document.querySelector("#chart-cancel")!.addEventListener("click", () => {
    (document.querySelector("#chart-dialog") as HTMLElement).hidden = true;
    formula.focus();
  });
  document.querySelector("#merge-tool")!.addEventListener("click", () => toggleMerge());

  document.addEventListener("fullscreenchange", () => {
    const on = String(!!document.fullscreenElement);
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-act=fullscreen]")) button.setAttribute("aria-pressed", on);
  });
  document.addEventListener("paste", (ev) => {
    if (!canEdit()) return;
    const data = ev.clipboardData;
    if (!data) return;
    const html = data.getData("text/html");
    const plain = data.getData("text/plain");
    const own = html ? tregridPaste(html) : null;
    if (own && own.length) {
      ev.preventDefault();
      pasteClip(own);
      return;
    }
    const table = html ? parseHtmlTable(html) : null;
    const sep = plain.includes("\t") ? "\t" : detectSeparator(plain || "");
    const grid = table && table.length ? table : plain ? parseDelimited(plain, sep) : null;
    if (!grid || !grid.length) return;
    const multi = !!table || grid.length > 1 || (grid[0]?.length || 0) > 1;
    if (!multi && editing && document.activeElement === formula) return;
    ev.preventDefault();
    pasteGrid(grid, table ? "," : sep);
  }, true);
  document.addEventListener("copy", (ev) => {
    if (editing && document.activeElement === formula) return;
    if (!ev.clipboardData) return;
    ev.preventDefault();
    rememberClip();
    ev.clipboardData.setData("text/plain", gridTsv(selectionShown()));
    ev.clipboardData.setData("text/html", copyHtml());
  });
  canvas.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const header = headerAt(ev.clientX - rect.left, ev.clientY - rect.top);
    if (header) {
      selectHeader(header);
      openHeaderMenu(ev.clientX, ev.clientY);
      return;
    }
    openCellMenu(ev.clientX, ev.clientY);
  });
  for (const type of ["dragenter", "dragover", "drop"] as const) {
    stage.addEventListener(type, (ev) => {
      ev.preventDefault();
      if (type !== "drop" || !canEdit()) return;
      const file = ev.dataTransfer?.files?.[0];
      if (file) void loadFile(file, defaultImportOptions());
    });
  }

  // Phones show menus as bottom sheets over a scrim; a tap on the scrim (or outside the menubar) closes them.
  const menubar = document.querySelector("#menubar") as HTMLElement;
  const menuScrim = document.createElement("div");
  menuScrim.className = "menu-scrim";
  menubar.append(menuScrim);
  const phoneUi = () => window.matchMedia("(max-width: 640px)").matches;
  const tbOverflow = document.querySelector("#toolbar-overflow") as HTMLElement | null;
  const tbMoreBtn = document.querySelector("#toolbar-more") as HTMLElement | null;
  const tbMorePop = document.querySelector("#toolbar-more-pop") as HTMLElement | null;
  const toolbarHome = toolbar ? [...toolbar.children] : [];
  const closeToolbarMore = () => {
    if (!tbMorePop || !tbMoreBtn) return;
    tbMorePop.hidden = true;
    tbMoreBtn.setAttribute("aria-expanded", "false");
  };
  let menuCursor = -1;
  const closeSigma = () => {
    const pop = document.querySelector("#sigma-pop") as HTMLElement | null;
    if (pop) pop.hidden = true;
    document.querySelector("#fn-sigma")?.setAttribute("aria-expanded", "false");
  };
  const closeBorder = () => {
    const pop = document.querySelector("#border-pop") as HTMLElement | null;
    if (pop) pop.hidden = true;
    document.querySelector("#border")?.setAttribute("aria-expanded", "false");
  };
  const closeMenus = () => {
    for (const el of document.querySelectorAll<HTMLElement>(".menu-pop")) el.hidden = true;
    for (const el of document.querySelectorAll<HTMLElement>(".menu-active")) el.classList.remove("menu-active");
    menuCursor = -1;
    document.body.classList.remove("menu-open");
    closeToolbarMore();
    closeCellMenu();
    closeSigma();
    closeBorder();
  };
  function openNamedMenu(name: string): void {
    const pop = menubar.querySelector<HTMLElement>(`[data-pop="${name}"]`);
    if (!pop) return;
    const wasOpen = !pop.hidden;
    closeMenus();
    if (wasOpen) {
      formula.focus();
      return;
    }
    pop.hidden = false;
    document.body.classList.add("menu-open");
    const items = [...pop.querySelectorAll<HTMLButtonElement>(":scope > button")];
    menuCursor = items.length ? 0 : -1;
    markMenu(items);
  }
  function markMenu(items: HTMLButtonElement[]): void {
    items.forEach((el, i) => {
      el.classList.toggle("menu-active", i === menuCursor);
      if (i === menuCursor) el.scrollIntoView({ block: "nearest" });
    });
  }
  document.querySelector("#fn-sigma")!.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const pop = document.querySelector("#sigma-pop") as HTMLElement;
    const willOpen = pop.hidden;
    closeMenus();
    if (willOpen) openSigma();
  });
  document.querySelector("#sigma-pop")!.addEventListener("click", (ev) => {
    const item = (ev.target as HTMLElement).closest("[data-fn]") as HTMLElement | null;
    if (!item?.dataset.fn) return;
    closeMenus();
    insertFunction(item.dataset.fn);
  });
  document.querySelector("#border")!.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const pop = document.querySelector("#border-pop") as HTMLElement;
    const willOpen = pop.hidden;
    closeMenus();
    if (willOpen) openBorder();
  });
  document.querySelector("#border-pop")!.addEventListener("click", (ev) => {
    const item = (ev.target as HTMLElement).closest("[data-border]") as HTMLElement | null;
    const kind = item?.dataset.border as BorderKind | undefined;
    if (!kind) return;
    closeMenus();
    applyBorders(kind, "replace");
  });
  function addBlankSheet(): void {
    if (!canEdit()) return;
    const sheetId = "s" + Math.random().toString(36).slice(2, 8);
    submit([{ t: "addsheet", sheet: sheetId, name: "Sheet" + (book().sheets.length + 1) }]);
    sheetIndex = book().sheets.length - 1;
    paint();
  }
  function stepSheet(dir: number): void {
    const sheets = book().sheets;
    const step = dir < 0 ? -1 : 1;
    let index = sheetIndex + step;
    while (index >= 0 && index < sheets.length && sheets[index]?.hidden) index += step;
    if (index < 0 || index >= sheets.length || index === sheetIndex) return;
    sheetIndex = index;
    anchor = { r: 0, c: 0 };
    head = { ...anchor };
    paint();
  }
  function unhideSheet(id: string): void {
    if (!canEdit()) return;
    submit([{ t: "hidesheet", sheet: id, hidden: false }]);
    const index = book().sheets.findIndex((item) => item.id === id);
    if (index >= 0) {
      sheetIndex = index;
      anchor = { r: 0, c: 0 };
      head = { ...anchor };
      paint();
    }
    (document.querySelector("#unhide-dialog") as HTMLElement).hidden = true;
  }
  function openUnhide(): void {
    const list = document.querySelector("#unhide-list") as HTMLElement;
    list.replaceChildren();
    const hidden = book().sheets.filter((item) => item.hidden);
    if (!hidden.length) return;
    for (const item of hidden) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.name;
      button.addEventListener("click", () => unhideSheet(item.id));
      list.append(button);
    }
    (document.querySelector("#unhide-dialog") as HTMLElement).hidden = false;
  }
  function openMenuSearch(): void {
    const box = document.querySelector("#menu-search") as HTMLElement;
    const input = document.querySelector("#menu-search-q") as HTMLInputElement;
    box.hidden = false;
    input.value = "";
    (document.querySelector("#menu-search-list") as HTMLElement).innerHTML = "";
    input.focus();
  }
  function menuHits(query: string): HTMLButtonElement[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return [...document.querySelectorAll<HTMLButtonElement>("#menubar [data-act]")].filter((button) => (button.textContent || "").toLowerCase().includes(q));
  }
  function cellFilled(r: number, c: number): boolean {
    return !!(sheet().cells[cellKey(r, c)]?.v || "").trim();
  }
  function spanRef(r1: number, c1: number, r2: number, c2: number): string {
    const a = indexToCol(c1) + (r1 + 1);
    const b = indexToCol(c2) + (r2 + 1);
    return a === b ? a : a + ":" + b;
  }
  /** Where a toolbar function should land, and the cells it should cover. */
  function sigmaSpot(): { r: number; c: number; ref: string } | null {
    const s = sheet();
    const box = bounds();
    const multi = box.r1 !== box.r2 || box.c1 !== box.c2;
    if (multi && box.r2 + 1 < s.rows && !cellFilled(box.r2 + 1, box.c1)) {
      return { r: box.r2 + 1, c: box.c1, ref: spanRef(box.r1, box.c1, box.r2, box.c2) };
    }
    if (!multi && !cellFilled(head.r, head.c)) {
      let r1 = head.r;
      while (r1 > 0 && cellFilled(r1 - 1, head.c)) r1--;
      if (r1 < head.r) return { r: head.r, c: head.c, ref: spanRef(r1, head.c, head.r - 1, head.c) };
      let c1 = head.c;
      while (c1 > 0 && cellFilled(head.r, c1 - 1)) c1--;
      if (c1 < head.c) return { r: head.r, c: head.c, ref: spanRef(head.r, c1, head.r, head.c - 1) };
    }
    return null;
  }
  function insertFunction(name: string): void {
    if (!canEdit()) return;
    if (editing) commitFormula();
    const spot = sigmaSpot();
    if (!spot) {
      formula.value = "=" + name + "()";
      editing = true;
      const caret = formula.value.length - 1;
      formula.focus();
      formula.setSelectionRange(caret, caret);
      hideSuggest();
      renderArg();
      paint();
      return;
    }
    anchor = { r: spot.r, c: spot.c };
    head = { r: spot.r, c: spot.c };
    formula.value = "=" + name + "(" + spot.ref + ")";
    editing = true;
    commitFormula();
    formula.focus();
  }
  function openBorder(): void {
    const pop = document.querySelector("#border-pop") as HTMLElement;
    const btn = document.querySelector("#border") as HTMLElement | null;
    pop.hidden = false;
    btn?.setAttribute("aria-expanded", "true");
    if (window.matchMedia("(max-width: 640px)").matches) {
      pop.style.left = "";
      pop.style.top = "";
      document.body.classList.add("menu-open");
      return;
    }
    const rect = btn && btn.getBoundingClientRect().width ? btn.getBoundingClientRect() : menubar.getBoundingClientRect();
    const width = pop.offsetWidth || 180;
    const height = pop.offsetHeight || 280;
    pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
    let top = rect.bottom + 4;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
    pop.style.top = top + "px";
  }
  function openSigma(): void {
    const pop = document.querySelector("#sigma-pop") as HTMLElement;
    const btn = document.querySelector("#fn-sigma") as HTMLElement | null;
    pop.hidden = false;
    btn?.setAttribute("aria-expanded", "true");
    if (window.matchMedia("(max-width: 640px)").matches) {
      pop.style.left = "";
      pop.style.top = "";
      document.body.classList.add("menu-open");
      return;
    }
    const rect = btn && btn.getBoundingClientRect().width ? btn.getBoundingClientRect() : menubar.getBoundingClientRect();
    const width = pop.offsetWidth || 180;
    const height = pop.offsetHeight || 180;
    pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
    let top = rect.bottom + 4;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
    pop.style.top = top + "px";
  }
  function openFunctionList(): void {
    const card = document.querySelector("#dialog-card") as HTMLElement;
    card.replaceChildren();
    const heading = document.createElement("h2");
    heading.textContent = "Function list";
    const list = document.createElement("ul");
    list.className = "shortcut-list";
    for (const [name] of FN_HELP) {
      const li = document.createElement("li");
      li.textContent = name;
      list.appendChild(li);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.id = "dlg-close";
    close.textContent = "Close";
    close.addEventListener("click", () => { (document.querySelector("#dialog") as HTMLElement).hidden = true; });
    card.append(heading, list, close);
    (document.querySelector("#dialog") as HTMLElement).hidden = false;
  }
  const searchQ = document.querySelector("#menu-search-q") as HTMLInputElement;
  searchQ.addEventListener("input", () => {
    const list = document.querySelector("#menu-search-list") as HTMLElement;
    list.innerHTML = "";
    for (const button of menuHits(searchQ.value).slice(0, 8)) {
      const li = document.createElement("li");
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = (button.textContent || "").replace(/\s+/g, " ").trim();
      item.addEventListener("click", () => {
        (document.querySelector("#menu-search") as HTMLElement).hidden = true;
        button.click();
      });
      li.appendChild(item);
      list.appendChild(li);
    }
  });
  searchQ.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter") return;
    const hit = menuHits(searchQ.value)[0];
    if (!hit) return;
    ev.preventDefault();
    (document.querySelector("#menu-search") as HTMLElement).hidden = true;
    hit.click();
  });
  document.addEventListener("keydown", (ev) => {
    const search = document.querySelector("#menu-search") as HTMLElement | null;
    if (search && !search.hidden && ev.key === "Escape") {
      ev.preventDefault();
      search.hidden = true;
      formula.focus();
      return;
    }
    const sigma = document.querySelector("#sigma-pop") as HTMLElement | null;
    const borders = document.querySelector("#border-pop") as HTMLElement | null;
    if (((sigma && !sigma.hidden) || (borders && !borders.hidden)) && ev.key === "Escape") {
      ev.preventDefault();
      closeMenus();
      formula.focus();
      return;
    }
    const pop = document.querySelector<HTMLElement>("#menubar .menu-pop:not([hidden])");
    if (!pop) return;
    const items = [...pop.querySelectorAll<HTMLButtonElement>(":scope > button")];
    if (!items.length) return;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      ev.stopPropagation();
      menuCursor = ev.key === "ArrowDown" ? Math.min(items.length - 1, menuCursor + 1) : Math.max(0, menuCursor - 1);
      if (menuCursor < 0) menuCursor = 0;
      markMenu(items);
    } else if (ev.key === "Enter" && menuCursor >= 0) {
      ev.preventDefault();
      ev.stopPropagation();
      items[menuCursor].click();
    } else if (ev.key === "Escape" || ev.key === "ArrowLeft") {
      ev.preventDefault();
      closeMenus();
      formula.focus();
    }
  }, true);
  const openToolbarMore = () => {
    if (!tbMorePop || !tbMoreBtn || tbMorePop.hidden === false) return;
    closeMenus();
    tbMorePop.hidden = false;
    tbMoreBtn.setAttribute("aria-expanded", "true");
    document.body.classList.add("menu-open");
  };
  const layoutToolbarOverflow = () => {
    if (!toolbar || !tbOverflow || !tbMorePop || !tbMoreBtn) return;
    closeToolbarMore();
    for (const el of toolbarHome) toolbar.append(el);
    tbOverflow.hidden = true;
    toolbar.classList.remove("overflow-start", "overflow-end");
    if (!phoneUi() || toolbar.clientWidth <= 0) return;
    tbOverflow.hidden = false;
    const fits = () => toolbar.scrollWidth <= toolbar.clientWidth + 1;
    if (fits()) {
      tbOverflow.hidden = true;
      return;
    }
    let guard = 20;
    while (!fits() && guard--) {
      const vis = [...toolbar.children].filter((el) => el !== tbOverflow && getComputedStyle(el).display !== "none") as HTMLElement[];
      vis.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      if (!vis.length) break;
      tbMorePop.insertBefore(vis[vis.length - 1], tbMorePop.firstChild);
    }
    if (!tbMorePop.childElementCount) tbOverflow.hidden = true;
  };
  tbMoreBtn?.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (tbMorePop?.hidden === false) closeMenus();
    else openToolbarMore();
  });
  const menuOverflow = document.querySelector("#menu-overflow") as HTMLElement | null;
  const menuMorePop = menubar.querySelector<HTMLElement>("[data-pop='more']");
  const layoutMenuOverflow = () => {
    if (!menuOverflow || !menuMorePop) return;
    const menus = [...menubar.querySelectorAll<HTMLElement>(":scope > .menu:not(#menu-overflow)")];
    for (const menu of menus) menu.classList.remove("overflowed");
    menuOverflow.hidden = true;
    menuMorePop.replaceChildren();
    if (!phoneUi() || menubar.clientWidth <= 0) return;
    const fits = () => menubar.scrollWidth <= menubar.clientWidth + 1;
    if (fits()) return;
    menuOverflow.hidden = false;
    for (let i = menus.length - 1; i >= 0 && !fits(); i--) menus[i].classList.add("overflowed");
    for (const menu of menus) {
      if (!menu.classList.contains("overflowed")) continue;
      const src = menu.querySelector<HTMLElement>(".menu-btn");
      if (!src?.dataset.menu) continue;
      const item = document.createElement("button");
      item.type = "button";
      item.dataset.openMenu = src.dataset.menu;
      item.textContent = (src.textContent || src.dataset.menu).trim();
      menuMorePop.append(item);
    }
    if (!menuMorePop.childElementCount) menuOverflow.hidden = true;
  };
  layoutToolbarOverflow();
  layoutMenuOverflow();
  window.addEventListener("resize", () => {
    layoutToolbarOverflow();
    layoutMenuOverflow();
  });
  void document.fonts?.ready.then(() => {
    layoutToolbarOverflow();
    layoutMenuOverflow();
  });
  menubar.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    if (target === menuScrim) return closeMenus();
    const jump = target.closest("[data-open-menu]") as HTMLElement | null;
    if (jump?.dataset.openMenu) {
      const pop = menubar.querySelector<HTMLElement>(`[data-pop="${jump.dataset.openMenu}"]`);
      if (!pop) return;
      closeMenus();
      pop.hidden = false;
      document.body.classList.add("menu-open");
      return;
    }
    const menu = target.closest(".menu-btn") as HTMLElement | null;
    if (menu) {
      const pop = menu.parentElement?.querySelector(".menu-pop") as HTMLElement;
      const open = pop.hidden;
      closeMenus();
      pop.hidden = !open;
      document.body.classList.toggle("menu-open", open);
      return;
    }
    const act = target.closest("[data-act]") as HTMLElement | null;
    if (!act?.dataset.act) return;
    closeMenus();
    actions[act.dataset.act]?.();
  });
  document.querySelector("#cell-menu")!.addEventListener("click", (ev) => {
    const act = (ev.target as HTMLElement).closest("[data-act]") as HTMLElement | null;
    if (!act?.dataset.act) return;
    closeCellMenu();
    actions[act.dataset.act]?.();
  });
  document.addEventListener("pointerdown", (ev) => {
    const target = ev.target as HTMLElement;
    const cellMenu = document.querySelector("#cell-menu") as HTMLElement | null;
    if (cellMenu && !cellMenu.hidden && !target.closest("#cell-menu")) cellMenu.hidden = true;
    if (document.body.classList.contains("menu-open") && !target.closest("#menubar, #toolbar-more-pop, #toolbar-overflow, #cell-menu, #header-menu, #sigma-pop, #fn-sigma, #border-pop, #border")) closeMenus();
    const sigma = document.querySelector("#sigma-pop") as HTMLElement | null;
    if (sigma && !sigma.hidden && !target.closest("#sigma-pop, #fn-sigma")) closeSigma();
    const borders = document.querySelector("#border-pop") as HTMLElement | null;
    if (borders && !borders.hidden && !target.closest("#border-pop, #border")) closeBorder();
    const pop = document.querySelector("#filter-pop") as HTMLElement | null;
    if (!pop || pop.hidden) return;
    if ((ev.target as HTMLElement).closest("#filter-pop, .filter-btn")) return;
    pop.hidden = true;
  });

  // Phones: comments, charts and versions live in a bottom sheet behind the toolbar's Comments button.
  const side = document.querySelector("#side") as HTMLElement;
  const sideToggle = document.querySelector("#side-toggle") as HTMLElement;
  const setSide = (open: boolean) => {
    document.body.classList.toggle("side-open", open);
    sideToggle.setAttribute("aria-expanded", String(open));
  };
  sideToggle.addEventListener("click", () => {
    closeToolbarMore();
    document.body.classList.remove("menu-open");
    setSide(!document.body.classList.contains("side-open"));
  });
  document.querySelector("#side-close")!.addEventListener("click", () => setSide(false));
  new MutationObserver(() => {
    if (!(side.querySelector("#chartbox") as HTMLElement).hidden || !(side.querySelector("#history") as HTMLElement).hidden) setSide(true);
  }).observe(side, { subtree: true, attributes: true, attributeFilter: ["hidden"] });

  document.querySelector("#share")!.addEventListener("click", () => {
    const card = document.querySelector("#dialog-card") as HTMLElement;
    card.innerHTML = `<h2>Share</h2><button type="button" id="copy-link">🔗 Copy Link</button><div id="role-links"></div><button type="button" id="dlg-close">Close</button>`;
    (document.querySelector("#dialog") as HTMLElement).hidden = false;
    const btn = card.querySelector("#copy-link") as HTMLButtonElement;
    btn.addEventListener("click", () => {
      void navigator.clipboard.writeText(liveShareLink(shareLink(location.href))).then(() => {
        btn.textContent = "Copied";
        window.setTimeout(() => (btn.textContent = "🔗 Copy Link"), 1500);
      });
    });
    if ((window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__) {
      appendRoleShareRows(card.querySelector("#role-links") as HTMLElement, shareLink(location.href));
    }
    card.querySelector("#dlg-close")!.addEventListener("click", () => {
      (document.querySelector("#dialog") as HTMLElement).hidden = true;
    });
  });

  const historyRestore = document.querySelector("#history-restore") as HTMLButtonElement;
  function clearPreview(): void {
    preview = null;
    previewRev = null;
    (document.querySelector("#banner") as HTMLElement).hidden = true;
    historyRestore.hidden = true;
  }
  historyRestore.addEventListener("click", () => {
    if (previewRev == null || role !== "edit") return;
    const rev = previewRev;
    clearPreview();
    send({ t: "restore", rev });
    paint();
  });
  document.querySelector("#history-close")!.addEventListener("click", () => {
    clearPreview();
    (document.querySelector("#history") as HTMLElement).hidden = true;
    paint();
  });

  let raf = 0;
  stage.addEventListener("scroll", () => {
    scrollX = stage.scrollLeft;
    scrollY = stage.scrollTop;
    if (raf) return;
      raf = requestAnimationFrame(() => {
      raf = 0;
      paintGrid();
      paintFilters();
    });
  });

  const api = {
    ready: false,
    setCell: (r: number, c: number, v: string) => {
      anchor = { r, c };
      head = { r, c };
      editing = false;
      submit([{ t: "set", sheet: sheet().id, r, c, v }]);
    },
    display: (r: number, c: number) => shown(sheet(), r, c),
    spark: (r: number, c: number) => sparkOf(sheet(), r, c),
    image: (r: number, c: number) => {
      const raw = sheet().cells[cellKey(r, c)]?.v || "";
      if (!raw.toUpperCase().startsWith("=IMAGE(")) return "";
      const value = evaluate(reader(), sheet().name, raw, [], { r, c });
      return value.t === "s" && value.image ? value.image : "";
    },
    align: (r: number, c: number) => cellAlign(sheet(), r, c),
    raw: (r: number, c: number) => sheet().cells[cellKey(r, c)]?.v || "",
    sheetNames: () => book().sheets.map((item) => item.name),
    role: () => role,
    /** The book as this client sees it (unacked edits included), for a guest's "Save a copy" while the owner is away. */
    copyState: () => ({
      raw: JSON.stringify({ kind: "felanumio-p2p", title: title.value, book: book() }),
      title: title.value,
      rev: client.rev,
      dirty: !!(client.inflight || client.pending),
    }),
    selectSheet: (name: string) => {
      const index = book().sheets.findIndex((item) => item.name === name);
      if (index >= 0) {
        sheetIndex = index;
        anchor = { r: 0, c: 0 };
        head = anchor;
        paint();
      }
    },
    selectRange: (r1: number, c1: number, r2: number, c2: number) => {
      anchor = { r: r1, c: c1 };
      head = { r: r2, c: c2 };
      editing = false;
      paint();
    },
    style: (r: number, c: number) => sheet().cells[cellKey(r, c)]?.style || null,
    note: (r: number, c: number) => sheet().cells[cellKey(r, c)]?.note || "",
    link: (r: number, c: number) => cellLink(sheet(), r, c),
    freeze: () => ({ r: sheet().freezeR, c: sheet().freezeC }),
    colWidth: (c: number) => colW(sheet(), c),
    rowHeight: (r: number) => rowH(sheet(), r),
    merges: () => sheet().merges || [],
    validations: () => sheet().validations || [],
    protects: () => sheet().protects || [],
    views: () => sheet().views || [],
    rules: () => sheet().rules || [],
    charts: () => book().charts,
    scrollToRow: (r: number) => {
      ensurePrefix(sheet());
      const frozen = Math.min(sheet().freezeR, sheet().rows);
      const max = Math.max(0, sheet().rows - 1);
      stage.scrollTop = Math.max(0, prefixR[Math.min(max, r)] - prefixR[frozen]);
      scrollY = stage.scrollTop;
      paintGrid();
    },
    painted: () => lastPainted.slice(),
    frameMs: () => lastFrame,
    threads: () => threads.map((thread) => thread.text),
  };

  // A fresh browser learns the identity from chain; repaint self (peers get it on the next hello).
  void identityReady.then((changed) => {
    if (changed) paintAvatars(sid);
  });
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith("fil-identity:")) paintAvatars(sid);
  });
  // Wallet account/network switch: repaint self in place (peers get it on the next hello), no reload or prompt.
  // Never let a broken wallet extension stop the grid from mounting and syncing.
  window.setTimeout(() => {
    try {
      (window as unknown as { __walletSwitch?: (a: string[]) => Promise<void> }).__walletSwitch = watchWallet(() => paintAvatars(sid));
    } catch (err) {
      console.warn("ProvenGrid: wallet unavailable", err);
    }
  }, 0);
  mountOfflineChip();

  let socketGen = 0;
  function connect(): void {
    const gen = ++socketGen;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const sock = new WebSocket(`${proto}://${location.host}/ws/sheets?book=${encodeURIComponent(id)}`);
    ws = sock;
    sock.onopen = () => send({ t: "hello", sid, pk: personKey(sid), name: displayName(), share, token: roleTokenFromHash() || share || undefined });
    sock.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as Record<string, unknown>;
      if (msg.t === "init") {
        client.load(msg.book as Book, Number(msg.rev));
        role = String(msg.role || "edit");
        title.value = String(msg.title || "");
        syncTabTitle();
        const self = msg.self as { color: string };
        selfColor = self.color;
        threads = (msg.threads as Thread[]) || [];
        remotes = [];
        api.ready = true;
        sizeVersion++;
        // Ready to type: the selected cell (A1 on open) takes keystrokes without a click, like a new sheet elsewhere.
        if (role === "edit" && !document.activeElement?.closest("input, textarea, select, [contenteditable]")) formula.focus();
        (document.querySelector("#banner") as HTMLElement).hidden = role === "edit";
        (document.querySelector("#banner") as HTMLElement).textContent = role === "view" ? "Viewing" : role === "comment" ? "Commenting" : "";
        paintAvatars(sid);
        paint();
      } else if (msg.t === "ack") {
        const next = client.ack(Number(msg.reqId), (msg.assignedRev as number | null) ?? null, Number(msg.serverRev), (msg.delta as { ops: GridOp[] } | null) || null);
        if (next) send({ t: "op", reqId: next.reqId, rev: next.baseRev, delta: next.delta });
        sizeVersion++;
        paint();
      } else if (msg.t === "op") {
        client.remote(String(msg.sid), msg.delta as { ops: GridOp[] }, Number(msg.rev));
        if ((msg.delta as { ops: GridOp[] }).ops.some((op) => op.t !== "set")) clearHistory();
        sizeVersion++;
        paint();
      } else if (msg.t === "reset") {
        client.load(msg.book as Book, Number(msg.rev));
        clearHistory();
        clearPreview();
        sizeVersion++;
        paint();
      } else if (msg.t === "sel") {
        remotes = remotes.filter((remote) => remote.sid !== msg.sid);
        remotes.push({
          sid: String(msg.sid),
          name: String(msg.name || "Guest"),
          color: String(msg.color),
          sheet: String(msg.sheet),
          r: Number(msg.r),
          c: Number(msg.c),
          r2: Number(msg.r2),
          c2: Number(msg.c2),
        });
        paintAvatars(sid);
        paint();
      } else if (msg.t === "join") {
        paintAvatars(sid);
      } else if (msg.t === "bye") {
        remotes = remotes.filter((remote) => remote.sid !== msg.sid);
        paintAvatars(sid);
        paint();
      } else if (msg.t === "title" && document.activeElement !== title) {
        title.value = String(msg.title || "");
        syncTabTitle();
      }
      else if (msg.t === "thread") {
        const thread = msg.thread as Thread;
        threads = threads.filter((item) => item.id !== thread.id).concat(thread);
        paint();
      } else if (msg.t === "history") {
        const list = document.querySelector("#history-list") as HTMLElement;
        list.innerHTML = "";
        for (const row of (msg.versions as { rev: number; label: string; name: string }[]) || []) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = (row.label || row.name) + " · " + row.rev;
          btn.addEventListener("click", () => send({ t: "preview", rev: row.rev }));
          list.appendChild(btn);
        }
      } else if (msg.t === "preview") {
        preview = msg.book as Book;
        previewRev = Number(msg.rev);
        (document.querySelector("#banner") as HTMLElement).hidden = false;
        (document.querySelector("#banner") as HTMLElement).textContent = "Previewing version " + msg.rev;
        historyRestore.hidden = false;
        paint();
      } else if (msg.t === "reject") {
        client.load(client.book, client.rev);
        paint();
      } else if (msg.t === "access") {
        role = msg.role === "view" || msg.role === "comment" ? String(msg.role) : "edit";
        const banner = document.querySelector("#banner") as HTMLElement;
        const wait = document.querySelector("#p2p-wait") as HTMLElement | null;
        const waiting = role !== "edit";
        banner.hidden = !waiting;
        banner.textContent = typeof msg.banner === "string" && waiting ? msg.banner : waiting ? "Viewing" : "";
        if (wait) {
          wait.hidden = !waiting;
          if (typeof msg.banner === "string" && waiting) wait.textContent = msg.banner;
        }
        paint();
      }
      if (!document.documentElement.dataset.saveOwner) (document.querySelector("#status") as HTMLElement).textContent = "Saved";
    };
    sock.onclose = () => {
      if (gen === socketGen) window.setTimeout(connect, 800);
    };
  }
  // Self chip is local chrome: show it before the wire/relay connects, like ProvenPen's #name-btn.
  paintAvatars(sid);
  connect();
  paint();
}

boot();

/** Stable, opaque per-person key for the hub's color choice: wallet, else this browser's id, else the tab. */
function personKey(fallback: string): string {
  let seed = "";
  try {
    seed = myWallet() || localStorage.getItem("fipen:browser-id") || "";
  } catch {
    seed = "";
  }
  seed = (seed || fallback).toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  return "p" + h.toString(36);
}

/** A private ProvenStorage link (`#…&fp=…`) keeps its private part when the blank document opens. */
function withPrivateTail(url: string): string {
  const fp = location.hash.match(/(?:^#|&)(fp=.*)$/)?.[1];
  if (!fp) return url;
  return url + (url.includes("#") ? (url.endsWith("#") ? "" : "&") : "#") + fp;
}
