export interface Ref {
  sheet: string | null;
  r: number;
  c: number;
  absR: boolean;
  absC: boolean;
}

export type Value =
  /** `d` marks a date/time serial (TODAY, NOW, DATE and date ± days) so it displays as a date, like Sheets. */
  | { t: "n"; n: number; d?: "date" | "datetime" }
  | { t: "s"; s: string; link?: string; spark?: number[]; sparkKind?: "line" | "bar"; image?: string; imageMode?: number; imageH?: number; imageW?: number }
  | { t: "b"; b: boolean }
  | { t: "e"; e: string }
  | { t: "z" };

type Expr =
  | { k: "num"; n: number }
  | { k: "str"; s: string }
  | { k: "bool"; b: boolean }
  | { k: "ref"; ref: Ref }
  | { k: "range"; a: Ref; b: Ref }
  | { k: "call"; name: string; args: Expr[] }
  | { k: "name"; name: string }
  | { k: "bin"; op: string; l: Expr; r: Expr }
  | { k: "neg"; x: Expr };

export function colToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function indexToCol(index: number): string {
  let s = "";
  let x = index + 1;
  while (x > 0) {
    const m = (x - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

export function formatRef(ref: Ref): string {
  const sheet = ref.sheet ? (/[^A-Za-z0-9_]/.test(ref.sheet) ? `'${ref.sheet.replace(/'/g, "''")}'` : ref.sheet) + "!" : "";
  return sheet + (ref.absC ? "$" : "") + indexToCol(ref.c) + (ref.absR ? "$" : "") + (ref.r + 1);
}

/** Sheets F4 order: A1, $A$1, A$1, $A1. The sheet prefix stays put. */
export function cycleAbsolute(token: string): string {
  const m = /^(.*?)(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(token);
  if (!m) return token;
  const absC = m[2] === "$";
  const absR = m[4] === "$";
  const nextC = !absC && !absR ? true : absC && absR ? false : !absC && absR;
  const nextR = !absC && !absR ? true : absC && absR ? true : false;
  return m[1] + (nextC ? "$" : "") + m[3] + (nextR ? "$" : "") + m[5];
}

/** Cycle the cell reference that contains the caret. Null when the caret is not on one. */
export function cycleRefAt(formula: string, caret: number): { text: string; caret: number } | null {
  if (!formula.startsWith("=")) return null;
  const re = /(?:'(?:[^']|'')*'!|[A-Za-z_][\w.]*!)?\$?[A-Za-z]+\$?\d+/g;
  let hit: RegExpExecArray | null = null;
  for (let m = re.exec(formula); m; m = re.exec(formula)) {
    if (m.index <= caret && caret <= m.index + m[0].length) {
      hit = m;
      break;
    }
  }
  if (!hit) return null;
  const next = cycleAbsolute(hit[0]);
  return { text: formula.slice(0, hit.index) + next + formula.slice(hit.index + hit[0].length), caret: hit.index + next.length };
}

const CELL = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/;

function parseCell(token: string, sheet: string | null): Ref | null {
  const m = CELL.exec(token);
  if (!m) return null;
  const c = colToIndex(m[2]);
  const r = Number(m[4]) - 1;
  if (r < 0 || r > 1048575 || c < 0 || c > 16383) return null;
  return { sheet, r, c, absC: m[1] === "$", absR: m[3] === "$" };
}

type Tok =
  | { t: "num"; n: number }
  | { t: "str"; s: string }
  | { t: "bool"; b: boolean }
  | { t: "id"; s: string }
  | { t: "ref"; ref: Ref }
  | { t: "op"; s: string }
  | { t: "lp" }
  | { t: "rp" }
  | { t: "comma" }
  | { t: "eof" };

function tokenize(input: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const src = input.trim();
  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t") {
      i++;
      continue;
    }
    if (ch === "(") {
      out.push({ t: "lp" });
      i++;
      continue;
    }
    if (ch === ")") {
      out.push({ t: "rp" });
      i++;
      continue;
    }
    if (ch === ",") {
      out.push({ t: "comma" });
      i++;
      continue;
    }
    if (ch === "'" ) {
      let name = "";
      i++;
      while (i < src.length) {
        if (src[i] === "'" && src[i + 1] === "'") {
          name += "'";
          i += 2;
          continue;
        }
        if (src[i] === "'") {
          i++;
          break;
        }
        name += src[i++];
      }
      if (src[i] === "!") {
        i++;
        const start = i;
        while (i < src.length && /[A-Za-z0-9$]/.test(src[i])) i++;
        const ref = parseCell(src.slice(start, i), name);
        if (!ref) throw new Error("#REF!");
        out.push({ t: "ref", ref });
      } else out.push({ t: "str", s: name });
      continue;
    }
    if (ch === '"') {
      let s = "";
      i++;
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            s += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += src[i++];
      }
      out.push({ t: "str", s });
      continue;
    }
    if ("+-*/^%&><=:".includes(ch)) {
      const two = src.slice(i, i + 2);
      if (two === ">=" || two === "<=" || two === "<>") {
        out.push({ t: "op", s: two });
        i += 2;
      } else {
        out.push({ t: "op", s: ch });
        i++;
      }
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      out.push({ t: "num", n: Number(src.slice(start, i)) });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) i++;
      const word = src.slice(start, i);
      if ((word.toUpperCase() === "TRUE" || word.toUpperCase() === "FALSE") && src[i] !== "(") {
        out.push({ t: "bool", b: word.toUpperCase() === "TRUE" });
        continue;
      }
      if (src[i] === "!") {
        i++;
        const c0 = i;
        while (i < src.length && /[A-Za-z0-9$]/.test(src[i])) i++;
        const ref = parseCell(src.slice(c0, i), word);
        if (!ref) throw new Error("#REF!");
        out.push({ t: "ref", ref });
      } else {
        const ref = parseCell(word, null);
        if (ref && (i >= src.length || src[i] !== "(")) out.push({ t: "ref", ref });
        else out.push({ t: "id", s: word });
      }
      continue;
    }
    throw new Error("#NAME?");
  }
  out.push({ t: "eof" });
  return out;
}

class Parser {
  i = 0;
  toks: Tok[];
  constructor(toks: Tok[]) {
    this.toks = toks;
  }
  peek(): Tok {
    return this.toks[this.i];
  }
  take(): Tok {
    return this.toks[this.i++];
  }
  parse(): Expr {
    const expr = this.comparison();
    if (this.peek().t !== "eof") throw new Error("#NAME?");
    return expr;
  }
  comparison(): Expr {
    let left = this.add();
    while (this.peek().t === "op" && [">", "<", ">=", "<=", "=", "<>"].includes((this.peek() as { s: string }).s)) {
      const op = (this.take() as { s: string }).s;
      left = { k: "bin", op, l: left, r: this.add() };
    }
    return left;
  }
  add(): Expr {
    let left = this.mul();
    while (this.peek().t === "op" && ["+", "-", "&"].includes((this.peek() as { s: string }).s)) {
      const op = (this.take() as { s: string }).s;
      left = { k: "bin", op, l: left, r: this.mul() };
    }
    return left;
  }
  mul(): Expr {
    let left = this.power();
    while (this.peek().t === "op" && ["*", "/"].includes((this.peek() as { s: string }).s)) {
      const op = (this.take() as { s: string }).s;
      left = { k: "bin", op, l: left, r: this.power() };
    }
    return left;
  }
  /** `^` binds tighter than * and /, looser than unary minus (Sheets: -2^2 = 4), left to right. */
  power(): Expr {
    let left = this.unary();
    while (this.peek().t === "op" && (this.peek() as { s: string }).s === "^") {
      this.take();
      left = { k: "bin", op: "^", l: left, r: this.unary() };
    }
    return left;
  }
  unary(): Expr {
    if (this.peek().t === "op" && (this.peek() as { s: string }).s === "-") {
      this.take();
      return { k: "neg", x: this.unary() };
    }
    let x = this.primary();
    // Postfix percent: 50% = 0.5.
    while (this.peek().t === "op" && (this.peek() as { s: string }).s === "%") {
      this.take();
      x = { k: "bin", op: "*", l: x, r: { k: "num", n: 0.01 } };
    }
    return x;
  }
  primary(): Expr {
    const tok = this.take();
    if (tok.t === "num") return { k: "num", n: tok.n };
    if (tok.t === "str") return { k: "str", s: tok.s };
    if (tok.t === "bool") return { k: "bool", b: tok.b };
    if (tok.t === "ref") {
      if (this.peek().t === "op" && (this.peek() as { s: string }).s === ":") {
        this.take();
        const end = this.take();
        if (end.t !== "ref") throw new Error("#REF!");
        return { k: "range", a: tok.ref, b: end.ref };
      }
      return { k: "ref", ref: tok.ref };
    }
    if (tok.t === "id") {
      if (this.peek().t !== "lp") return { k: "name", name: tok.s };
      this.take();
      const args: Expr[] = [];
      if (this.peek().t !== "rp") {
        args.push(this.comparison());
        while (this.peek().t === "comma") {
          this.take();
          args.push(this.comparison());
        }
      }
      if (this.take().t !== "rp") throw new Error("#NAME?");
      return { k: "call", name: tok.s.toUpperCase(), args };
    }
    if (tok.t === "lp") {
      const inner = this.comparison();
      if (this.take().t !== "rp") throw new Error("#NAME?");
      return inner;
    }
    throw new Error("#NAME?");
  }
}

export function parseFormula(input: string): Expr {
  const body = input.startsWith("=") ? input.slice(1) : input;
  return new Parser(tokenize(body)).parse();
}

export function isValidFormula(input: string): boolean {
  try {
    parseFormula(input.startsWith("=") ? input : "=" + input);
    return true;
  } catch {
    return false;
  }
}

const CANON = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** A numeric literal with no leading zeros. "02134" and "00000" stay text. */
export function canonicalNumber(raw: string): number | null {
  const text = raw.trim();
  if (!CANON.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

export function dateSerial(y: number, m: number, d: number, hh = 0, mi = 0, ss = 0): number {
  const ms = Date.UTC(y, m - 1, d, hh, mi, ss) - Date.UTC(1899, 11, 30);
  return ms / 86400000;
}

export function todaySerial(now = new Date()): number {
  return dateSerial(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function nowSerial(now = new Date()): number {
  return dateSerial(now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds());
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatSerial(serial: number, fmt: string): string {
  const whole = Math.floor(serial + 1e-8);
  let frac = serial - whole;
  if (frac < 0) frac = 0;
  const d = new Date(Date.UTC(1899, 11, 30) + whole * 86400000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  let secs = Math.round(frac * 86400);
  if (secs >= 86400) secs = 0;
  const hh24 = Math.floor(secs / 3600);
  const mi = Math.floor((secs % 3600) / 60);
  const ss = secs % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  let i = 0;
  let out = "";
  while (i < fmt.length) {
    if (fmt.startsWith("yyyy", i)) {
      out += String(y);
      i += 4;
      continue;
    }
    if (fmt.startsWith("yy", i)) {
      out += String(y).slice(-2);
      i += 2;
      continue;
    }
    if (fmt.startsWith("mmmm", i)) {
      out += MONTHS[m - 1];
      i += 4;
      continue;
    }
    if (fmt.startsWith("mmm", i)) {
      out += MONS[m - 1];
      i += 3;
      continue;
    }
    if (fmt.startsWith("mm", i)) {
      const prev = fmt[i - 1] || "";
      const next = fmt[i + 2] || "";
      const minute = /[hHsS:]/.test(prev) || next === ":";
      out += pad(minute ? mi : m);
      i += 2;
      continue;
    }
    if (fmt.startsWith("dd", i)) {
      out += pad(day);
      i += 2;
      continue;
    }
    if (fmt.startsWith("hh", i)) {
      out += pad(hh24);
      i += 2;
      continue;
    }
    if (fmt.startsWith("ss", i)) {
      out += pad(ss);
      i += 2;
      continue;
    }
    if (fmt.startsWith("AM/PM", i) || fmt.startsWith("am/pm", i)) {
      out += hh24 >= 12 ? "PM" : "AM";
      i += 5;
      continue;
    }
    if (fmt[i] === "m") {
      out += String(m);
      i++;
      continue;
    }
    if (fmt[i] === "d") {
      out += String(day);
      i++;
      continue;
    }
    if (fmt[i] === "h") {
      out += String(hh24 % 12 || 12);
      i++;
      continue;
    }
    out += fmt[i++];
  }
  return out;
}

export function a1ToIndex(token: string): { r: number; c: number } | null {
  const ref = parseCell(token, null);
  return ref ? { r: ref.r, c: ref.c } : null;
}

function walk(expr: Expr, fn: (ref: Ref) => Ref): Expr {
  if (expr.k === "ref") return { k: "ref", ref: fn(expr.ref) };
  if (expr.k === "range") return { k: "range", a: fn(expr.a), b: fn(expr.b) };
  if (expr.k === "neg") return { k: "neg", x: walk(expr.x, fn) };
  if (expr.k === "bin") return { k: "bin", op: expr.op, l: walk(expr.l, fn), r: walk(expr.r, fn) };
  if (expr.k === "call") return { k: "call", name: expr.name, args: expr.args.map((arg) => walk(arg, fn)) };
  if (expr.k === "name") return expr;
  return expr;
}

function printExpr(expr: Expr): string {
  if (expr.k === "num") return String(expr.n);
  if (expr.k === "bool") return expr.b ? "TRUE" : "FALSE";
  if (expr.k === "str") return `"${expr.s.replace(/"/g, '""')}"`;
  if (expr.k === "ref") return formatRef(expr.ref);
  if (expr.k === "range") return formatRef(expr.a) + ":" + formatRef(expr.b);
  if (expr.k === "name") return expr.name;
  if (expr.k === "neg") return "-" + printExpr(expr.x);
  if (expr.k === "bin") return printExpr(expr.l) + expr.op + printExpr(expr.r);
  return expr.name + "(" + expr.args.map(printExpr).join(",") + ")";
}

export function formulaDeps(formula: string): Ref[] {
  if (!formula.startsWith("=")) return [];
  const refs: Ref[] = [];
  const visit = (node: Expr) => {
    if (node.k === "ref") refs.push(node.ref);
    else if (node.k === "range") refs.push(node.a, node.b);
    else if (node.k === "neg") visit(node.x);
    else if (node.k === "bin") {
      visit(node.l);
      visit(node.r);
    } else if (node.k === "call") node.args.forEach(visit);
  };
  try {
    visit(parseFormula(formula));
  } catch {
    return [];
  }
  return refs;
}

export function shiftFormula(formula: string, dr: number, dc: number): string {
  if (!formula.startsWith("=") || (dr === 0 && dc === 0)) return formula;
  try {
    const expr = walk(parseFormula(formula), (ref) => ({
      ...ref,
      r: ref.absR ? ref.r : Math.max(0, ref.r + dr),
      c: ref.absC ? ref.c : Math.max(0, ref.c + dc),
    }));
    return "=" + printExpr(expr);
  } catch {
    return formula;
  }
}

/** Shift refs when rows or columns are inserted or deleted. A ref that pointed at a deleted row or column becomes #REF!. */
export function shiftFormulaStructure(formula: string, sheetName: string, axis: "row" | "col", at: number, n: number, del: boolean): string {
  if (!formula.startsWith("=")) return formula;
  const mapIndex = (index: number): number | null => {
    if (!del) return index >= at ? index + n : index;
    if (index >= at && index < at + n) return null;
    if (index >= at + n) return index - n;
    return index;
  };
  try {
    let changed = false;
    let dead = false;
    const expr = walk(parseFormula(formula), (ref) => {
      if (ref.sheet && ref.sheet !== sheetName) return ref;
      const next = { ...ref };
      const index = axis === "row" ? ref.r : ref.c;
      const mapped = mapIndex(index);
      if (mapped == null) {
        dead = true;
        return ref;
      }
      if (mapped !== index) changed = true;
      if (axis === "row") next.r = mapped;
      else next.c = mapped;
      return next;
    });
    if (dead) return "=#REF!";
    if (!changed) return formula;
    return "=" + printExpr(expr);
  } catch {
    return formula;
  }
}

/** Shift refs when a rectangle of cells slides left, right, up, or down. A ref whose cell was removed becomes #REF!. */
export function shiftFormulaCells(
  formula: string,
  sheetName: string,
  box: { r1: number; c1: number; r2: number; c2: number },
  dir: "left" | "right" | "up" | "down",
): string {
  if (!formula.startsWith("=")) return formula;
  const rowN = box.r2 - box.r1 + 1;
  const colN = box.c2 - box.c1 + 1;
  const mapPoint = (r: number, c: number): { r: number; c: number } | null => {
    if (dir === "left" || dir === "right") {
      if (r < box.r1 || r > box.r2) return { r, c };
      if (dir === "right") return c >= box.c1 ? { r, c: c + colN } : { r, c };
      if (c >= box.c1 && c <= box.c2) return null;
      if (c > box.c2) return { r, c: c - colN };
      return { r, c };
    }
    if (c < box.c1 || c > box.c2) return { r, c };
    if (dir === "down") return r >= box.r1 ? { r: r + rowN, c } : { r, c };
    if (r >= box.r1 && r <= box.r2) return null;
    if (r > box.r2) return { r: r - rowN, c };
    return { r, c };
  };
  try {
    let changed = false;
    let dead = false;
    const expr = walk(parseFormula(formula), (ref) => {
      if (ref.sheet && ref.sheet !== sheetName) return ref;
      const mapped = mapPoint(ref.r, ref.c);
      if (!mapped) {
        dead = true;
        return ref;
      }
      if (mapped.r !== ref.r || mapped.c !== ref.c) changed = true;
      return { ...ref, r: mapped.r, c: mapped.c };
    });
    if (dead) return "=#REF!";
    if (!changed) return formula;
    return "=" + printExpr(expr);
  } catch {
    return formula;
  }
}

export interface GridRead {
  raw(sheet: string, r: number, c: number): string;
  sheets(): string[];
  /** The cell's number format ("date", …) so date cells count as dates in arithmetic (TODAY()-A1 = days). */
  format?(sheet: string, r: number, c: number): string | undefined;
  /** Identity of this calculation. RAND and RANDBETWEEN stay fixed until the object changes. */
  token?: () => object;
  /** Named ranges on a sheet, used in place of A1:B2. */
  names?(sheet: string): { name: string; r1: number; c1: number; r2: number; c2: number }[];
}

const randDraws = new WeakMap<object, Map<string, number[]>>();

function drawRand(token: object, id: string, index: number): number {
  let bag = randDraws.get(token);
  if (!bag) {
    bag = new Map();
    randDraws.set(token, bag);
  }
  let seq = bag.get(id);
  if (!seq) {
    seq = [];
    bag.set(id, seq);
  }
  while (seq.length <= index) seq.push(Math.random());
  return seq[index]!;
}

function truthy(v: Value): boolean {
  if (v.t === "b") return v.b;
  if (v.t === "n") return v.n !== 0;
  if (v.t === "s") return v.s !== "";
  return false;
}

function num(v: Value): number | null {
  if (v.t === "n") return v.n;
  if (v.t === "b") return v.b ? 1 : 0;
  if (v.t === "s") return canonicalNumber(v.s);
  return null;
}

function text(v: Value): string {
  if (v.t === "s") return v.s;
  if (v.t === "n") return String(v.n);
  if (v.t === "b") return v.b ? "TRUE" : "FALSE";
  if (v.t === "e") return v.e;
  return "";
}

function sameKey(a: Value, b: Value): boolean {
  if (a.t === "n" && b.t === "n") return a.n === b.n;
  if (a.t === "b" && b.t === "b") return a.b === b.b;
  return text(a).toLowerCase() === text(b).toLowerCase();
}

function wildcardPattern(pattern: string): boolean {
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "~" && (pattern[i + 1] === "*" || pattern[i + 1] === "?" || pattern[i + 1] === "~")) {
      i++;
      continue;
    }
    if (ch === "*" || ch === "?") return true;
  }
  return false;
}

/** Sheets wildcard: `*` any run, `?` one character, `~` escapes `*`, `?`, or `~`. Blank cells do not match. */
function wildcardMatch(value: Value, pattern: string): boolean {
  if (value.t !== "s" || value.s === "") return false;
  let source = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "~" && (pattern[i + 1] === "*" || pattern[i + 1] === "?" || pattern[i + 1] === "~")) {
      source += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      continue;
    }
    if (ch === "*") {
      source += ".*";
      continue;
    }
    if (ch === "?") {
      source += ".";
      continue;
    }
    source += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(source + "$", "i").test(value.s);
}

function criteriaMatch(value: Value, crit: Value): boolean {
  if (crit.t === "s") {
    const m = /^(>=|<=|<>|>|<|=)([\s\S]*)$/.exec(crit.s);
    if (m && (m[1] === "=" || m[1] === "<>") && wildcardPattern(m[2])) {
      const ok = wildcardMatch(value, m[2]);
      return m[1] === "=" ? ok : !ok;
    }
    if (m) {
      const rest = m[2];
      const rhsN = canonicalNumber(rest.trim());
      const rhs: Value = rhsN != null ? { t: "n", n: rhsN } : { t: "s", s: rest };
      if (m[1] === "=") return sameKey(value, rhs);
      if (m[1] === "<>") return !sameKey(value, rhs);
      const ln = num(value);
      const rn = num(rhs);
      if (ln == null || rn == null) {
        const ls = text(value);
        const rs = text(rhs);
        if (m[1] === ">") return ls > rs;
        if (m[1] === "<") return ls < rs;
        if (m[1] === ">=") return ls >= rs;
        return ls <= rs;
      }
      if (m[1] === ">") return ln > rn;
      if (m[1] === "<") return ln < rn;
      if (m[1] === ">=") return ln >= rn;
      return ln <= rn;
    }
    if (wildcardPattern(crit.s)) return wildcardMatch(value, crit.s);
  }
  return sameKey(value, crit);
}

/** Parts of a Sheets date serial (epoch 1899-12-30), matching formatSerial. */
function serialParts(serial: number): { y: number; m: number; day: number; hh24: number; mi: number; ss: number; dow: number } {
  const whole = Math.floor(serial + 1e-8);
  let frac = serial - whole;
  if (frac < 0) frac = 0;
  const d = new Date(Date.UTC(1899, 11, 30) + whole * 86400000);
  let secs = Math.round(frac * 86400);
  if (secs >= 86400) secs = 0;
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hh24: Math.floor(secs / 3600),
    mi: Math.floor((secs % 3600) / 60),
    ss: secs % 60,
    dow: d.getUTCDay(),
  };
}

function monthShift(y: number, m: number, day: number, delta: number, end: boolean): { y: number; m: number; d: number } {
  const index = y * 12 + (m - 1) + Math.trunc(delta);
  const ny = Math.floor(index / 12);
  const nm0 = index - ny * 12;
  const dim = new Date(Date.UTC(ny, nm0 + 1, 0)).getUTCDate();
  return { y: ny, m: nm0 + 1, d: end ? dim : Math.min(Math.max(1, day), dim) };
}

function shiftedDate(serial: number, months: number, end: boolean): Value {
  if (!Number.isFinite(serial) || !Number.isFinite(months)) return { t: "e", e: "#NUM!" };
  const part = serialParts(serial);
  const shifted = monthShift(part.y, part.m, part.day, months, end);
  if (shifted.y < 1 || shifted.y > 9999) return { t: "e", e: "#NUM!" };
  return { t: "n", n: dateSerial(shifted.y, shifted.m, shifted.d), d: "date" };
}

function weekdayNumber(serial: number, type: number): Value {
  const dow = serialParts(serial).dow;
  if (type === 1) return { t: "n", n: dow + 1 };
  if (type === 2) return { t: "n", n: dow === 0 ? 7 : dow };
  if (type === 3) return { t: "n", n: dow === 0 ? 6 : dow - 1 };
  return { t: "e", e: "#NUM!" };
}

function weekNumber(serial: number, type: number): Value {
  if (type !== 1 && type !== 2) return { t: "e", e: "#NUM!" };
  const part = serialParts(serial);
  const jan1 = serialParts(dateSerial(part.y, 1, 1));
  const weekStart = type === 2 ? 1 : 0;
  const offset = (jan1.dow - weekStart + 7) % 7;
  const dayOfYear = Math.floor(serial + 1e-8) - Math.floor(dateSerial(part.y, 1, 1) + 1e-8);
  return { t: "n", n: Math.floor((dayOfYear + offset) / 7) + 1 };
}

function dateDiff(start: number, end: number, unit: string): Value {
  if (end < start) return { t: "e", e: "#NUM!" };
  const s = serialParts(start);
  const e = serialParts(end);
  const kind = unit.toUpperCase();
  if (kind === "D") return { t: "n", n: Math.floor(end) - Math.floor(start) };
  if (kind === "Y") {
    let years = e.y - s.y;
    if (e.m < s.m || (e.m === s.m && e.day < s.day)) years--;
    return { t: "n", n: years };
  }
  if (kind === "M") {
    let months = (e.y - s.y) * 12 + (e.m - s.m);
    if (e.day < s.day) months--;
    return { t: "n", n: months };
  }
  if (kind === "MD") {
    let days = e.day - s.day;
    if (days < 0) days += new Date(Date.UTC(e.y, e.m - 1, 0)).getUTCDate();
    return { t: "n", n: days };
  }
  if (kind === "YM") {
    let months = e.m - s.m;
    if (e.day < s.day) months--;
    if (months < 0) months += 12;
    return { t: "n", n: months };
  }
  if (kind === "YD") {
    let endSerial = dateSerial(s.y, e.m, e.day);
    if (endSerial < Math.floor(start)) endSerial = dateSerial(s.y + 1, e.m, e.day);
    return { t: "n", n: endSerial - Math.floor(start) };
  }
  return { t: "e", e: "#NUM!" };
}

function isWeekendSerial(serial: number): boolean {
  const dow = serialParts(serial).dow;
  return dow === 0 || dow === 6;
}

/** ROUNDUP is away from zero; ROUNDDOWN and TRUNC are toward zero. */
function roundDigits(n: number, digits: number, mode: "up" | "down"): number {
  const factor = 10 ** Math.trunc(digits);
  if (!Number.isFinite(n) || !Number.isFinite(factor) || factor === 0) return n;
  const scaled = n * factor;
  const nearest = Math.round(scaled);
  const use = Math.abs(scaled - nearest) < 1e-8 ? nearest : scaled;
  const abs = Math.abs(use);
  const whole = mode === "up" ? Math.ceil(abs - 1e-12) : Math.floor(abs + 1e-12);
  const out = (n < 0 ? -whole : whole) / factor;
  return Math.round(out * 1e12) / 1e12;
}

function multipleOf(n: number, sig: number, dir: "ceil" | "floor"): Value {
  if (!Number.isFinite(n) || !Number.isFinite(sig)) return { t: "e", e: "#NUM!" };
  if (sig === 0) return dir === "ceil" ? { t: "n", n: 0 } : { t: "e", e: "#DIV/0!" };
  if (n === 0) return { t: "n", n: 0 };
  if ((n > 0) !== (sig > 0)) return { t: "e", e: "#NUM!" };
  const q = n / sig;
  const nearest = Math.round(q);
  const use = Math.abs(q - nearest) < 1e-8 ? nearest : q;
  const k = dir === "ceil" ? Math.ceil(use - 1e-12) : Math.floor(use + 1e-12);
  return { t: "n", n: Math.round(k * sig * 1e12) / 1e12 };
}

function properCase(s: string): string {
  return s.toLowerCase().replace(/[a-z]+/g, (word) => word[0].toUpperCase() + word.slice(1));
}

function substituteText(text: string, old: string, next: string, instance: number | null): Value {
  if (!old) return { t: "e", e: "#VALUE!" };
  if (instance != null && instance < 1) return { t: "e", e: "#VALUE!" };
  if (instance == null) return { t: "s", s: text.split(old).join(next) };
  let seen = 0;
  let i = 0;
  while (i <= text.length - old.length) {
    if (text.slice(i, i + old.length) === old) {
      seen++;
      if (seen === instance) return { t: "s", s: text.slice(0, i) + next + text.slice(i + old.length) };
      i += old.length;
    } else i++;
  }
  return { t: "s", s: text };
}

function findText(hay: string, needle: string, start: number, insensitive: boolean): Value {
  if (start < 1 || !needle) return { t: "e", e: "#VALUE!" };
  const from = start - 1;
  if (from > hay.length) return { t: "e", e: "#VALUE!" };
  const at = (insensitive ? hay.toLowerCase() : hay).indexOf(insensitive ? needle.toLowerCase() : needle, from);
  return at < 0 ? { t: "e", e: "#VALUE!" } : { t: "n", n: at + 1 };
}

function stdevValue(ns: number[], population: boolean): Value {
  if (ns.length < (population ? 1 : 2)) return { t: "e", e: "#DIV/0!" };
  const mean = ns.reduce((a, b) => a + b, 0) / ns.length;
  const square = ns.reduce((a, n) => a + (n - mean) ** 2, 0);
  const div = population ? ns.length : ns.length - 1;
  return { t: "n", n: Math.sqrt(square / div) };
}

/** Inclusive percentile, the Sheets PERCENTILE / PERCENTILE.INC interpolation. */
function percentileInc(ns: number[], p: number): number | null {
  if (!ns.length || p < 0 || p > 1 || !Number.isFinite(p)) return null;
  const sorted = [...ns].sort((a, b) => a - b);
  const k = p * (sorted.length - 1);
  const lo = Math.floor(k);
  const hi = Math.ceil(k);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (k - lo) * (sorted[hi]! - sorted[lo]!);
}

/** First most-frequent number. Null when nothing repeats. */
function modeValue(ns: number[]): number | null {
  const counts = new Map<number, number>();
  let best: number | null = null;
  let bestCount = 1;
  for (const n of ns) {
    const count = (counts.get(n) ?? 0) + 1;
    counts.set(n, count);
    if (count > bestCount) {
      best = n;
      bestCount = count;
    }
  }
  return best;
}

function dateValueOf(raw: string): Value {
  const body = raw.trim();
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(body);
  let ymd: [number, number, number] | null = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  if (!ymd) {
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(body);
    if (us) ymd = [Number(us[3]), Number(us[1]), Number(us[2])];
  }
  if (!ymd) return { t: "e", e: "#VALUE!" };
  const [y, mo, d] = ymd;
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return { t: "e", e: "#VALUE!" };
  return { t: "n", n: dateSerial(y, mo, d), d: "date" };
}

function valueOfText(raw: string): Value {
  const text = raw.trim();
  if (!text) return { t: "e", e: "#VALUE!" };
  const plain = canonicalNumber(text);
  if (plain != null) return { t: "n", n: plain };
  const pct = /^(-?\d+(?:\.\d+)?)\s?%$/.exec(text);
  if (pct) return { t: "n", n: Number(pct[1]) / 100 };
  const money = /^(-?)\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(text);
  if (money) return { t: "n", n: Number(`${money[1]}${money[2].replace(/,/g, "")}${money[3] ?? ""}`) };
  const commas = /^(-?)(\d{1,3}(?:,\d{3})+)(\.\d+)?$/.exec(text);
  if (commas) return { t: "n", n: Number(`${commas[1]}${commas[2].replace(/,/g, "")}${commas[3] ?? ""}`) };
  return { t: "e", e: "#VALUE!" };
}

/** (1+rate)^nper, or null when the power is not a finite number. */
function compound(rate: number, nper: number): number | null {
  const pow = (1 + rate) ** nper;
  return Number.isFinite(pow) ? pow : null;
}

function paymentAmount(rate: number, nper: number, pv: number, fv: number, type: number): number | null {
  if (rate === 0) return -(pv + fv) / nper;
  const pow = compound(rate, nper);
  if (pow == null || pow === 1) return null;
  return (-fv - pv * pow) * rate / ((1 + rate * type) * (pow - 1));
}

function futureValue(rate: number, nper: number, pmt: number, pv: number, type: number): number | null {
  if (rate === 0) return -(pv + pmt * nper);
  const pow = compound(rate, nper);
  if (pow == null) return null;
  return -(pv * pow + pmt * (1 + rate * type) * (pow - 1) / rate);
}

function presentValue(rate: number, nper: number, pmt: number, fv: number, type: number): number | null {
  if (rate === 0) return -(fv + pmt * nper);
  const pow = compound(rate, nper);
  if (pow == null || pow === 0) return null;
  return (-fv - pmt * (1 + rate * type) * (pow - 1) / rate) / pow;
}

/** First cash flow is time 0. Returns null when the series has no sign change or Newton does not converge. */
function internalRate(flows: number[], guess: number): number | null {
  if (flows.length < 2 || !flows.some((n) => n > 0) || !flows.some((n) => n < 0)) return null;
  const guesses = [guess, 0.1, -0.1, 0.01, 0.05, 0.5, -0.5, 1, 5, -0.9];
  for (const start of guesses) {
    let rate = start;
    for (let i = 0; i < 80; i++) {
      if (rate <= -0.999999) break;
      let value = 0;
      let slope = 0;
      for (let t = 0; t < flows.length; t++) {
        const den = (1 + rate) ** t;
        if (!Number.isFinite(den) || den === 0) {
          value = Number.NaN;
          break;
        }
        value += flows[t] / den;
        if (t) slope -= (t * flows[t]) / (1 + rate) ** (t + 1);
      }
      if (!Number.isFinite(value)) break;
      if (Math.abs(value) < 1e-8) return rate;
      if (!Number.isFinite(slope) || slope === 0) break;
      const next = rate - value / slope;
      if (!Number.isFinite(next)) break;
      if (Math.abs(next - rate) < 1e-12) return Math.abs(value) < 1e-6 ? next : null;
      rate = next;
    }
  }
  return null;
}

/** Solve the loan equation for the periodic rate. A zero residual at rate 0 is an exact zero rate. */
function solveRate(nper: number, pmt: number, pv: number, fv: number, type: number, guess: number): number | null {
  const residual = (rate: number): number => {
    if (Math.abs(rate) < 1e-12) return pv + pmt * nper + fv;
    const pow = compound(rate, nper);
    if (pow == null) return Number.NaN;
    return pv * pow + pmt * (1 + rate * type) * (pow - 1) / rate + fv;
  };
  if (Math.abs(residual(0)) < 1e-7) return 0;
  const guesses = [guess, 0.1, 0.01, -0.01, 0.05, 0.5, -0.1, 1];
  for (const start of guesses) {
    let rate = start;
    for (let i = 0; i < 60; i++) {
      if (rate <= -0.999999) break;
      const value = residual(rate);
      if (!Number.isFinite(value)) break;
      if (Math.abs(value) < 1e-7) return rate;
      const step = Math.max(Math.abs(rate) * 1e-6, 1e-8);
      const slope = (residual(rate + step) - value) / step;
      if (!Number.isFinite(slope) || slope === 0) break;
      const next = rate - value / slope;
      if (!Number.isFinite(next)) break;
      if (Math.abs(next - rate) < 1e-12) return Math.abs(residual(next)) < 1e-4 ? next : null;
      rate = next;
    }
  }
  return null;
}

interface Area {
  sheet: string | null;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

const GRID_MAX_R = 1048575;
const GRID_MAX_C = 16383;

function areaFits(area: Area): boolean {
  return area.r1 >= 0 && area.c1 >= 0 && area.r2 >= area.r1 && area.c2 >= area.c1 && area.r2 <= GRID_MAX_R && area.c2 <= GRID_MAX_C;
}

function sheetOfAddress(raw: string): { sheet: string | null; body: string } | null {
  const text = raw.trim();
  if (!text) return null;
  if (text.startsWith("'")) {
    let name = "";
    let i = 1;
    while (i < text.length) {
      if (text[i] === "'" && text[i + 1] === "'") {
        name += "'";
        i += 2;
        continue;
      }
      if (text[i] === "'") {
        i++;
        break;
      }
      name += text[i++];
    }
    if (text[i] !== "!") return null;
    return { sheet: name, body: text.slice(i + 1).trim() };
  }
  const bang = text.lastIndexOf("!");
  if (bang > 0) return { sheet: text.slice(0, bang), body: text.slice(bang + 1).trim() };
  return { sheet: null, body: text };
}

function parseA1Area(raw: string): Area | null {
  const parts = sheetOfAddress(raw);
  if (!parts || !parts.body) return null;
  const [startText, endText] = parts.body.split(":");
  const start = parseCell((startText || "").trim(), parts.sheet);
  const end = endText ? parseCell(endText.trim(), parts.sheet) : start;
  if (!start || !end) return null;
  const area = {
    sheet: start.sheet,
    r1: Math.min(start.r, end.r),
    c1: Math.min(start.c, end.c),
    r2: Math.max(start.r, end.r),
    c2: Math.max(start.c, end.c),
  };
  return areaFits(area) ? area : null;
}

function r1c1Index(part: string | undefined, origin: number | undefined): number | null {
  if (part == null || part === "") return origin ?? null;
  if (part.startsWith("[")) {
    if (origin == null) return null;
    const delta = Number(part.slice(1, -1));
    return Number.isFinite(delta) ? origin + delta : null;
  }
  const n = Number(part);
  return Number.isFinite(n) && n >= 1 ? n - 1 : null;
}

function parseR1C1Area(raw: string, at?: { r: number; c: number }): Area | null {
  const parts = sheetOfAddress(raw);
  if (!parts || !parts.body) return null;
  const cells = parts.body.split(":");
  if (cells.length > 2) return null;
  const parsed = cells.map((token) => {
    const match = /^R(\d+|\[[-+]?\d+\])?C(\d+|\[[-+]?\d+\])?$/i.exec(token.trim());
    if (!match) return null;
    const r = r1c1Index(match[1], at?.r);
    const c = r1c1Index(match[2], at?.c);
    return r == null || c == null ? null : { r, c };
  });
  if (parsed.some((cell) => !cell)) return null;
  const start = parsed[0]!;
  const end = parsed[1] || start;
  const area = {
    sheet: parts.sheet,
    r1: Math.min(start.r, end.r),
    c1: Math.min(start.c, end.c),
    r2: Math.max(start.r, end.r),
    c2: Math.max(start.c, end.c),
  };
  return areaFits(area) ? area : null;
}

function addressText(row: number, col: number, abs: number, a1: boolean, sheetName: string): string | null {
  if (row < 1 || col < 1 || row > GRID_MAX_R + 1 || col > GRID_MAX_C + 1 || abs < 1 || abs > 4) return null;
  const absRow = abs === 1 || abs === 2;
  const absCol = abs === 1 || abs === 3;
  const body = a1
    ? `${absCol ? "$" : ""}${indexToCol(col - 1)}${absRow ? "$" : ""}${row}`
    : `${absRow ? "R" + row : "R[" + row + "]"}${absCol ? "C" + col : "C[" + col + "]"}`;
  if (!sheetName) return body;
  const quoted = /[^A-Za-z0-9_]/.test(sheetName) ? `'${sheetName.replace(/'/g, "''")}'` : sheetName;
  return quoted + "!" + body;
}

export function evaluate(grid: GridRead, sheet: string, raw: string, stack: string[] = [], at?: { r: number; c: number }): Value {
  if (!raw.startsWith("=")) {
    if (raw === "") return { t: "z" };
    if (raw.startsWith("'")) return { t: "s", s: raw.slice(1) };
    const plain = canonicalNumber(raw);
    if (plain != null) return { t: "n", n: plain };
    return { t: "s", s: raw };
  }
  let expr: Expr;
  try {
    expr = parseFormula(raw);
  } catch (err) {
    return { t: "e", e: err instanceof Error && err.message.startsWith("#") ? err.message : "#NAME?" };
  }
  let randIndex = 0;
  const nextRand = (): number => {
    const token = grid.token?.();
    if (!token) return Math.random();
    return drawRand(token, sheet + "!" + (at?.r ?? -1) + "," + (at?.c ?? -1), randIndex++);
  };
  const evalExpr = (node: Expr, seen: string[]): Value => {
    if (node.k === "num") return { t: "n", n: node.n };
    if (node.k === "bool") return { t: "b", b: node.b };
    if (node.k === "str") return { t: "s", s: node.s };
    if (node.k === "neg") {
      const inner = evalExpr(node.x, seen);
      if (inner.t === "e") return inner;
      const n = num(inner);
      return n == null ? { t: "e", e: "#VALUE!" } : { t: "n", n: -n };
    }
    if (node.k === "ref") return evalRef(node.ref, seen);
    if (node.k === "range") return { t: "e", e: "#VALUE!" };
    if (node.k === "name") {
      const area = nameArea(node.name);
      if (!area) return { t: "e", e: "#NAME?" };
      if (area.r1 === area.r2 && area.c1 === area.c2) return evalRef({ sheet: area.sheet, r: area.r1, c: area.c1, absR: false, absC: false }, seen);
      return { t: "e", e: "#VALUE!" };
    }
    if (node.k === "bin") return evalBin(node.op, evalExpr(node.l, seen), evalExpr(node.r, seen));
    return evalCall(node.name, node.args, seen);
  };
  function nameArea(name: string): Area | null {
    const want = name.toUpperCase();
    const lookup = (sheetName: string) => (grid.names?.(sheetName) || []).find((item) => item.name.toUpperCase() === want);
    const local = lookup(sheet);
    if (local) return { sheet, r1: local.r1, c1: local.c1, r2: local.r2, c2: local.c2 };
    for (const other of grid.sheets()) {
      if (other === sheet) continue;
      const hit = lookup(other);
      if (hit) return { sheet: other, r1: hit.r1, c1: hit.c1, r2: hit.r2, c2: hit.c2 };
    }
    return null;
  }
  const cellsIn = (area: Area, seen: string[]): Value[] => {
    const values: Value[] = [];
    for (let r = area.r1; r <= area.r2; r++) {
      for (let c = area.c1; c <= area.c2; c++) values.push(evalRef({ sheet: area.sheet, r, c, absR: false, absC: false }, seen));
    }
    return values;
  };
  const cellsOf = (node: Expr, seen: string[]): Value[] => {
    if (node.k === "call" && (node.name === "OFFSET" || node.name === "INDIRECT")) {
      const area = referenceBox(node, seen);
      return "t" in area ? [area] : cellsIn(area, seen);
    }
    if (node.k === "name") {
      const area = nameArea(node.name);
      return area ? cellsIn(area, seen) : [{ t: "e", e: "#NAME?" }];
    }
    if (node.k === "range") {
      return cellsIn({
        sheet: node.a.sheet || node.b.sheet,
        r1: Math.min(node.a.r, node.b.r),
        c1: Math.min(node.a.c, node.b.c),
        r2: Math.max(node.a.r, node.b.r),
        c2: Math.max(node.a.c, node.b.c),
      }, seen);
    }
    return [evalExpr(node, seen)];
  };
  const evalRef = (ref: Ref, seen: string[]): Value => {
    const name = ref.sheet || sheet;
    const id = name + "!" + ref.r + "," + ref.c;
    if (seen.includes(id)) return { t: "e", e: "#CYCLE!" };
    if (!grid.sheets().includes(name)) return { t: "e", e: "#REF!" };
    const value = evaluate(grid, name, grid.raw(name, ref.r, ref.c), [...seen, id], { r: ref.r, c: ref.c });
    if (value.t === "n" && !value.d && grid.format?.(name, ref.r, ref.c) === "date") return { ...value, d: "date" };
    return value;
  };
  function plainArea(node: Expr): Area | null {
    if (node.k === "range") {
      return {
        sheet: node.a.sheet || node.b.sheet,
        r1: Math.min(node.a.r, node.b.r),
        c1: Math.min(node.a.c, node.b.c),
        r2: Math.max(node.a.r, node.b.r),
        c2: Math.max(node.a.c, node.b.c),
      };
    }
    if (node.k === "ref") return { sheet: node.ref.sheet, r1: node.ref.r, c1: node.ref.c, r2: node.ref.r, c2: node.ref.c };
    if (node.k === "name") return nameArea(node.name);
    return null;
  }
  function argNumber(node: Expr | undefined, seen: string[]): number | Value {
    if (!node) return { t: "e", e: "#VALUE!" };
    const raw = evalExpr(node, seen);
    if (raw.t === "e") return raw;
    const n = num(raw);
    return n == null ? { t: "e", e: "#VALUE!" } : n;
  }
  function referenceBox(node: Expr, seen: string[]): Area | Value {
    if (node.k !== "call") return { t: "e", e: "#VALUE!" };
    if (node.name === "INDIRECT") {
      if (!node.args[0]) return { t: "e", e: "#VALUE!" };
      const raw = evalExpr(node.args[0], seen);
      if (raw.t === "e") return raw;
      let a1 = true;
      if (node.args[1]) {
        const flag = evalExpr(node.args[1], seen);
        if (flag.t === "e") return flag;
        a1 = truthy(flag);
      }
      const area = a1 ? parseA1Area(text(raw)) : parseR1C1Area(text(raw), at);
      if (!area) return { t: "e", e: "#REF!" };
      if (area.sheet && !grid.sheets().includes(area.sheet)) return { t: "e", e: "#REF!" };
      return area;
    }
    if (node.name === "OFFSET") {
      if (!node.args[0] || !node.args[1] || !node.args[2]) return { t: "e", e: "#VALUE!" };
      const base = plainArea(node.args[0]) || (node.args[0].k === "call" && (node.args[0].name === "OFFSET" || node.args[0].name === "INDIRECT") ? referenceBox(node.args[0], seen) : null);
      if (!base) return { t: "e", e: "#VALUE!" };
      if ("t" in base) return base;
      const rows = argNumber(node.args[1], seen);
      const cols = argNumber(node.args[2], seen);
      const height = node.args[3] ? argNumber(node.args[3], seen) : base.r2 - base.r1 + 1;
      const width = node.args[4] ? argNumber(node.args[4], seen) : base.c2 - base.c1 + 1;
      if (typeof rows !== "number") return rows;
      if (typeof cols !== "number") return cols;
      if (typeof height !== "number") return height;
      if (typeof width !== "number") return width;
      const h = Math.trunc(height);
      const w = Math.trunc(width);
      if (h < 1 || w < 1) return { t: "e", e: "#REF!" };
      const area = {
        sheet: base.sheet,
        r1: base.r1 + Math.trunc(rows),
        c1: base.c1 + Math.trunc(cols),
        r2: 0,
        c2: 0,
      };
      area.r2 = area.r1 + h - 1;
      area.c2 = area.c1 + w - 1;
      if (!areaFits(area)) return { t: "e", e: "#REF!" };
      if (area.sheet && !grid.sheets().includes(area.sheet)) return { t: "e", e: "#REF!" };
      return area;
    }
    return { t: "e", e: "#VALUE!" };
  }
  const evalBin = (op: string, l: Value, r: Value): Value => {
    if (l.t === "e") return l;
    if (r.t === "e") return r;
    if (op === "&") return { t: "s", s: text(l) + text(r) };
    const ln = num(l);
    const rn = num(r);
    if (ln == null || rn == null) {
      if (op === "=") return { t: "b", b: sameKey(l, r) };
      if (op === "<>") return { t: "b", b: !sameKey(l, r) };
      return { t: "e", e: "#VALUE!" };
    }
    const ld = l.t === "n" ? l.d : undefined;
    const rd = r.t === "n" ? r.d : undefined;
    if (op === "+") return ld && rd ? { t: "n", n: ln + rn } : { t: "n", n: ln + rn, ...(ld || rd ? { d: ld || rd } : {}) };
    if (op === "-") return ld && rd ? { t: "n", n: ln - rn } : { t: "n", n: ln - rn, ...(ld ? { d: ld } : {}) };
    if (op === "*") return { t: "n", n: ln * rn };
    if (op === "^") return { t: "n", n: ln ** rn };
    if (op === "/") return rn === 0 ? { t: "e", e: "#DIV/0!" } : { t: "n", n: ln / rn };
    if (op === ">") return { t: "b", b: ln > rn };
    if (op === "<") return { t: "b", b: ln < rn };
    if (op === ">=") return { t: "b", b: ln >= rn };
    if (op === "<=") return { t: "b", b: ln <= rn };
    if (op === "=") return { t: "b", b: ln === rn };
    if (op === "<>") return { t: "b", b: ln !== rn };
    return { t: "e", e: "#NAME?" };
  };
  const numbers = (args: Expr[], seen: string[]) => args.flatMap((arg) => cellsOf(arg, seen)).map(num).filter((n): n is number => n != null);
  type Box = { sheet: string | null; r1: number; r2: number; c1: number; c2: number };
  const boxOf = (node: Expr | undefined): Box | null => {
    if (node?.k === "range") {
      return {
        sheet: node.a.sheet || node.b.sheet,
        r1: Math.min(node.a.r, node.b.r),
        r2: Math.max(node.a.r, node.b.r),
        c1: Math.min(node.a.c, node.b.c),
        c2: Math.max(node.a.c, node.b.c),
      };
    }
    if (node?.k === "ref") return { sheet: node.ref.sheet, r1: node.ref.r, r2: node.ref.r, c1: node.ref.c, c2: node.ref.c };
    if (node?.k === "name") {
      const area = nameArea(node.name);
      return area ? { sheet: area.sheet, r1: area.r1, r2: area.r2, c1: area.c1, c2: area.c2 } : null;
    }
    return null;
  };
  const boxCount = (box: Box) => (box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1);
  const atBox = (box: Box, index: number, seen: string[]): Value => {
    const cols = box.c2 - box.c1 + 1;
    return evalRef({ sheet: box.sheet, r: box.r1 + Math.floor(index / cols), c: box.c1 + (index % cols), absR: false, absC: false }, seen);
  };
  const sameSize = (a: Box, b: Box) => a.r2 - a.r1 === b.r2 - b.r1 && a.c2 - a.c1 === b.c2 - b.c1;
  const evalCall = (name: string, args: Expr[], seen: string[]): Value => {
    const criteriaPairs = (start: number): { box: Box; crit: Value }[] | Value => {
      if (args.length < start + 2 || (args.length - start) % 2 !== 0) return { t: "e", e: "#VALUE!" };
      const pairs: { box: Box; crit: Value }[] = [];
      for (let i = start; i < args.length; i += 2) {
        const box = boxOf(args[i]);
        if (!box) return { t: "e", e: "#VALUE!" };
        const crit = evalExpr(args[i + 1], seen);
        if (crit.t === "e") return crit;
        pairs.push({ box, crit });
      }
      return pairs;
    };
    const matchedNumbers = (sumBox: Box, pairs: { box: Box; crit: Value }[]): number[] | Value => {
      if (pairs.some((pair) => !sameSize(pair.box, sumBox))) return { t: "e", e: "#VALUE!" };
      const nums: number[] = [];
      const count = boxCount(sumBox);
      for (let i = 0; i < count; i++) {
        let ok = true;
        for (const pair of pairs) {
          const cell = atBox(pair.box, i, seen);
          if (cell.t === "e") return cell;
          if (!criteriaMatch(cell, pair.crit)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const cell = atBox(sumBox, i, seen);
        if (cell.t === "e") return cell;
        const value = num(cell);
        if (value != null) nums.push(value);
      }
      return nums;
    };
    if (name === "SUM") return { t: "n", n: numbers(args, seen).reduce((a, b) => a + b, 0) };
    if (name === "AVERAGE") {
      const ns = numbers(args, seen);
      return ns.length ? { t: "n", n: ns.reduce((a, b) => a + b, 0) / ns.length } : { t: "e", e: "#DIV/0!" };
    }
    if (name === "MIN") {
      const ns = numbers(args, seen);
      return ns.length ? { t: "n", n: Math.min(...ns) } : { t: "n", n: 0 };
    }
    if (name === "MAX") {
      const ns = numbers(args, seen);
      return ns.length ? { t: "n", n: Math.max(...ns) } : { t: "n", n: 0 };
    }
    if (name === "COUNT") return { t: "n", n: numbers(args, seen).length };
    if (name === "CONCAT") {
      return { t: "s", s: args.flatMap((arg) => cellsOf(arg, seen)).map(text).join("") };
    }
    if (name === "IF") {
      const cond = evalExpr(args[0], seen);
      if (cond.t === "e") return cond;
      return evalExpr(truthy(cond) ? args[1] : args[2] || { k: "str", s: "" }, seen);
    }
    if (name === "VLOOKUP") {
      if (args[1]?.k !== "range") return { t: "e", e: "#VALUE!" };
      const key = evalExpr(args[0], seen);
      if (key.t === "e") return key;
      const index = num(evalExpr(args[2], seen));
      if (index == null || index < 1) return { t: "e", e: "#VALUE!" };
      let exact = true;
      if (args[3]) {
        const flag = evalExpr(args[3], seen);
        const approx = flag.t === "b" ? flag.b : flag.t === "n" ? flag.n !== 0 : flag.t === "s" && flag.s.toUpperCase() === "TRUE";
        exact = !approx;
      }
      const range = args[1];
      const sheetName = range.a.sheet || range.b.sheet || sheet;
      const r1 = Math.min(range.a.r, range.b.r);
      const r2 = Math.max(range.a.r, range.b.r);
      const c1 = Math.min(range.a.c, range.b.c);
      let approxRow = -1;
      for (let r = r1; r <= r2; r++) {
        const cell = evalRef({ sheet: sheetName, r, c: c1, absR: false, absC: false }, seen);
        if (exact) {
          if (sameKey(cell, key)) return evalRef({ sheet: sheetName, r, c: c1 + index - 1, absR: false, absC: false }, seen);
        } else {
          const ln = num(cell);
          const kn = num(key);
          if (ln != null && kn != null && ln <= kn) approxRow = r;
          else if (ln != null && kn != null && ln > kn) break;
        }
      }
      if (!exact && approxRow >= 0) return evalRef({ sheet: sheetName, r: approxRow, c: c1 + index - 1, absR: false, absC: false }, seen);
      return { t: "e", e: "#N/A" };
    }
    if (name === "INDEX") {
      if (args[0]?.k !== "range") return { t: "e", e: "#VALUE!" };
      const row = num(evalExpr(args[1], seen));
      const col = args[2] ? num(evalExpr(args[2], seen)) : 1;
      if (row == null || col == null || row < 1 || col < 1) return { t: "e", e: "#VALUE!" };
      const range = args[0];
      const r1 = Math.min(range.a.r, range.b.r);
      const c1 = Math.min(range.a.c, range.b.c);
      const r = r1 + row - 1;
      const c = c1 + col - 1;
      if (r > Math.max(range.a.r, range.b.r) || c > Math.max(range.a.c, range.b.c)) return { t: "e", e: "#REF!" };
      return evalRef({ sheet: range.a.sheet || range.b.sheet, r, c, absR: false, absC: false }, seen);
    }
    if (name === "MATCH") {
      if (args[1]?.k !== "range") return { t: "e", e: "#VALUE!" };
      const key = evalExpr(args[0], seen);
      if (key.t === "e") return key;
      const mode = args[2] ? num(evalExpr(args[2], seen)) : 1;
      const values = cellsOf(args[1], seen);
      if (mode === 0) {
        for (let i = 0; i < values.length; i++) if (sameKey(values[i], key)) return { t: "n", n: i + 1 };
        return { t: "e", e: "#N/A" };
      }
      let found = -1;
      for (let i = 0; i < values.length; i++) {
        const ln = num(values[i]);
        const kn = num(key);
        if (ln == null || kn == null) continue;
        if (mode === -1 ? ln >= kn : ln <= kn) found = i;
        else break;
      }
      return found >= 0 ? { t: "n", n: found + 1 } : { t: "e", e: "#N/A" };
    }
    if (name === "COUNTIF") {
      if (args[0]?.k !== "range") return { t: "e", e: "#VALUE!" };
      const crit = evalExpr(args[1], seen);
      if (crit.t === "e") return crit;
      return { t: "n", n: cellsOf(args[0], seen).filter((value) => criteriaMatch(value, crit)).length };
    }
    if (name === "SUMIF") {
      if (args[0]?.k !== "range") return { t: "e", e: "#VALUE!" };
      const crit = evalExpr(args[1], seen);
      if (crit.t === "e") return crit;
      const keys = cellsOf(args[0], seen);
      const sums = args[2] ? cellsOf(args[2], seen) : keys;
      let total = 0;
      for (let i = 0; i < keys.length; i++) if (criteriaMatch(keys[i], crit)) total += num(sums[i] || { t: "z" }) || 0;
      return { t: "n", n: total };
    }
    if (name === "TEXT") {
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const fmt = args[1] ? text(evalExpr(args[1], seen)) : "";
      if (value.t === "n" && /[yd]/i.test(fmt)) return { t: "s", s: formatSerial(value.n, fmt) };
      if (value.t === "n" && fmt.includes("%")) {
        const decimals = (fmt.split("%")[0].split(".")[1] || "").length;
        return { t: "s", s: (value.n * 100).toFixed(decimals) + "%" };
      }
      if (value.t === "n") return { t: "s", s: String(value.n) };
      return { t: "s", s: text(value) };
    }
    if (name === "TODAY") return { t: "n", n: todaySerial(), d: "date" };
    if (name === "NOW") return { t: "n", n: nowSerial(), d: "datetime" };
    if (name === "DATE") {
      const [y, m, day] = [0, 1, 2].map((i) => num(evalExpr(args[i], seen)));
      if (y == null || m == null || day == null) return { t: "e", e: "#VALUE!" };
      const ms = Date.UTC(Math.trunc(y), Math.trunc(m) - 1, Math.trunc(day)) - Date.UTC(1899, 11, 30);
      return { t: "n", n: Math.round(ms / 86400000), d: "date" };
    }
    if (name === "AND" || name === "OR") {
      const values = args.flatMap((arg) => cellsOf(arg, seen));
      const bad = values.find((value) => value.t === "e");
      if (bad) return bad;
      if (!values.length) return { t: "e", e: "#VALUE!" };
      const flags = values.map(truthy);
      return { t: "b", b: name === "AND" ? flags.every(Boolean) : flags.some(Boolean) };
    }
    if (name === "ROUND") {
      const n = num(evalExpr(args[0], seen));
      const digits = args[1] ? num(evalExpr(args[1], seen)) : 0;
      if (n == null || digits == null) return { t: "e", e: "#VALUE!" };
      const factor = 10 ** Math.trunc(digits);
      return { t: "n", n: Math.round(n * factor) / factor };
    }
    if (name === "LEN") {
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      return { t: "n", n: text(value).length };
    }
    if (name === "LEFT" || name === "RIGHT") {
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const count = args[1] ? num(evalExpr(args[1], seen)) : 1;
      if (count == null) return { t: "e", e: "#VALUE!" };
      const s = text(value);
      const n = Math.max(0, count);
      return { t: "s", s: name === "LEFT" ? s.slice(0, n) : s.slice(s.length - n) };
    }
    if (name === "MID") {
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const start = num(evalExpr(args[1], seen));
      const count = num(evalExpr(args[2], seen));
      if (start == null || count == null) return { t: "e", e: "#VALUE!" };
      const at = Math.max(0, start - 1);
      return { t: "s", s: text(value).slice(at, at + Math.max(0, count)) };
    }
    if (name === "COUNTA") return { t: "n", n: args.flatMap((arg) => cellsOf(arg, seen)).filter((value) => value.t !== "z" && !(value.t === "s" && value.s === "")).length };
    if (name === "CONCATENATE") return { t: "s", s: args.flatMap((arg) => cellsOf(arg, seen)).map(text).join("") };
    if (name === "UPPER" || name === "LOWER" || name === "TRIM") {
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const s = text(value);
      return { t: "s", s: name === "UPPER" ? s.toUpperCase() : name === "LOWER" ? s.toLowerCase() : s.trim().replace(/ +/g, " ") };
    }
    if (name === "NOT") {
      const value = evalExpr(args[0], seen);
      return value.t === "e" ? value : { t: "b", b: !truthy(value) };
    }
    if (name === "ABS" || name === "SQRT" || name === "INT") {
      const n = num(evalExpr(args[0], seen));
      if (n == null) return { t: "e", e: "#VALUE!" };
      if (name === "SQRT" && n < 0) return { t: "e", e: "#NUM!" };
      return { t: "n", n: name === "ABS" ? Math.abs(n) : name === "SQRT" ? Math.sqrt(n) : Math.floor(n) };
    }
    if (name === "MOD" || name === "POWER") {
      const a = num(evalExpr(args[0], seen));
      const b = num(evalExpr(args[1], seen));
      if (a == null || b == null) return { t: "e", e: "#VALUE!" };
      if (name === "MOD") return b === 0 ? { t: "e", e: "#DIV/0!" } : { t: "n", n: a - b * Math.floor(a / b) };
      return { t: "n", n: a ** b };
    }
    if (name === "PRODUCT") {
      const ns = numbers(args, seen);
      return { t: "n", n: ns.length ? ns.reduce((a, b) => a * b, 1) : 0 };
    }
    if (name === "MEDIAN") {
      const ns = numbers(args, seen).sort((a, b) => a - b);
      if (!ns.length) return { t: "e", e: "#NUM!" };
      const mid = ns.length >> 1;
      return { t: "n", n: ns.length % 2 ? ns[mid] : (ns[mid - 1] + ns[mid]) / 2 };
    }
    if (name === "IFERROR") {
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return evalExpr(args[1] || { k: "str", s: "" }, seen);
      return value;
    }
    if (name === "COUNTIFS") {
      const pairs = criteriaPairs(0);
      if (!Array.isArray(pairs)) return pairs;
      if (pairs.some((pair) => !sameSize(pair.box, pairs[0].box))) return { t: "e", e: "#VALUE!" };
      let count = 0;
      const n = boxCount(pairs[0].box);
      for (let i = 0; i < n; i++) {
        let ok = true;
        for (const pair of pairs) {
          const cell = atBox(pair.box, i, seen);
          if (cell.t === "e") return cell;
          if (!criteriaMatch(cell, pair.crit)) {
            ok = false;
            break;
          }
        }
        if (ok) count++;
      }
      return { t: "n", n: count };
    }
    if (name === "SUMIFS" || name === "AVERAGEIFS" || name === "MAXIFS" || name === "MINIFS") {
      const sumBox = boxOf(args[0]);
      if (!sumBox) return { t: "e", e: "#VALUE!" };
      const pairs = criteriaPairs(1);
      if (!Array.isArray(pairs)) return pairs;
      const nums = matchedNumbers(sumBox, pairs);
      if (!Array.isArray(nums)) return nums;
      if (name === "SUMIFS") return { t: "n", n: nums.reduce((a, b) => a + b, 0) };
      if (name === "AVERAGEIFS") return nums.length ? { t: "n", n: nums.reduce((a, b) => a + b, 0) / nums.length } : { t: "e", e: "#DIV/0!" };
      if (!nums.length) return { t: "n", n: 0 };
      let best = nums[0];
      for (const value of nums) best = name === "MAXIFS" ? Math.max(best, value) : Math.min(best, value);
      return { t: "n", n: best };
    }
    if (name === "AVERAGEIF") {
      const keys = boxOf(args[0]);
      if (!keys || !args[1]) return { t: "e", e: "#VALUE!" };
      const crit = evalExpr(args[1], seen);
      if (crit.t === "e") return crit;
      const sums = args[2] ? boxOf(args[2]) : keys;
      if (!sums) return { t: "e", e: "#VALUE!" };
      const nums = matchedNumbers(sums, [{ box: keys, crit }]);
      if (!Array.isArray(nums)) return nums;
      return nums.length ? { t: "n", n: nums.reduce((a, b) => a + b, 0) / nums.length } : { t: "e", e: "#DIV/0!" };
    }
    if (name === "IFS") {
      if (args.length < 2) return { t: "e", e: "#N/A" };
      for (let i = 0; i + 1 < args.length; i += 2) {
        const cond = evalExpr(args[i], seen);
        if (cond.t === "e") return cond;
        if (truthy(cond)) return evalExpr(args[i + 1], seen);
      }
      return { t: "e", e: "#N/A" };
    }
    if (name === "SWITCH") {
      if (args.length < 3) return { t: "e", e: "#N/A" };
      const exprValue = evalExpr(args[0], seen);
      if (exprValue.t === "e") return exprValue;
      const rest = args.length - 1;
      const hasDefault = rest % 2 === 1;
      const pairCount = hasDefault ? rest - 1 : rest;
      for (let i = 0; i < pairCount; i += 2) {
        const key = evalExpr(args[1 + i], seen);
        if (key.t === "e") return key;
        if (sameKey(exprValue, key)) return evalExpr(args[2 + i], seen);
      }
      if (hasDefault) return evalExpr(args[args.length - 1], seen);
      return { t: "e", e: "#N/A" };
    }
    if (name === "IFNA") {
      if (!args[0]) return { t: "e", e: "#N/A" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e" && value.e === "#N/A") return evalExpr(args[1] || { k: "str", s: "" }, seen);
      return value;
    }
    if (name === "XOR") {
      const values = args.flatMap((arg) => cellsOf(arg, seen));
      const bad = values.find((value) => value.t === "e");
      if (bad) return bad;
      if (!values.length) return { t: "e", e: "#VALUE!" };
      let nTrue = 0;
      for (const value of values) if (truthy(value)) nTrue++;
      return { t: "b", b: nTrue % 2 === 1 };
    }
    if (name === "NA") return { t: "e", e: "#N/A" };
    if (name === "ISBLANK" || name === "ISNUMBER" || name === "ISTEXT" || name === "ISERROR" || name === "ISNA" || name === "ISLOGICAL") {
      if (!args[0]) return { t: "e", e: "#N/A" };
      const value = evalExpr(args[0], seen);
      if (name === "ISERROR") return { t: "b", b: value.t === "e" };
      if (name === "ISNA") return { t: "b", b: value.t === "e" && value.e === "#N/A" };
      if (name === "ISLOGICAL") return { t: "b", b: value.t === "b" };
      if (value.t === "e") return value;
      if (name === "ISBLANK") return { t: "b", b: value.t === "z" };
      if (name === "ISNUMBER") return { t: "b", b: value.t === "n" };
      return { t: "b", b: value.t === "s" };
    }
    if (name === "ROUNDUP" || name === "ROUNDDOWN" || name === "TRUNC") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const n = num(value);
      if (n == null) return { t: "e", e: "#VALUE!" };
      let digits = 0;
      if (args[1]) {
        const raw = evalExpr(args[1], seen);
        if (raw.t === "e") return raw;
        const parsed = num(raw);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        digits = Math.trunc(parsed);
      }
      return { t: "n", n: roundDigits(n, digits, name === "ROUNDUP" ? "up" : "down") };
    }
    if (name === "CEILING" || name === "FLOOR") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const n = num(value);
      if (n == null) return { t: "e", e: "#VALUE!" };
      let sig = 1;
      if (args[1]) {
        const raw = evalExpr(args[1], seen);
        if (raw.t === "e") return raw;
        const parsed = num(raw);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        sig = parsed;
      }
      return multipleOf(n, sig, name === "CEILING" ? "ceil" : "floor");
    }
    if (name === "PROPER") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      return value.t === "e" ? value : { t: "s", s: properCase(text(value)) };
    }
    if (name === "SUBSTITUTE") {
      if (!args[0] || !args[1] || !args[2]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const old = evalExpr(args[1], seen);
      if (old.t === "e") return old;
      const next = evalExpr(args[2], seen);
      if (next.t === "e") return next;
      let instance: number | null = null;
      if (args[3]) {
        const raw = evalExpr(args[3], seen);
        if (raw.t === "e") return raw;
        const parsed = num(raw);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        instance = Math.trunc(parsed);
      }
      return substituteText(text(value), text(old), text(next), instance);
    }
    if (name === "REPLACE") {
      if (!args[0] || !args[1] || !args[2] || !args[3]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const startRaw = evalExpr(args[1], seen);
      if (startRaw.t === "e") return startRaw;
      const countRaw = evalExpr(args[2], seen);
      if (countRaw.t === "e") return countRaw;
      const next = evalExpr(args[3], seen);
      if (next.t === "e") return next;
      const start = num(startRaw);
      const count = num(countRaw);
      if (start == null || count == null || start < 1 || count < 0) return { t: "e", e: "#VALUE!" };
      const body = text(value);
      const at = Math.trunc(start) - 1;
      return { t: "s", s: body.slice(0, at) + text(next) + body.slice(at + Math.trunc(count)) };
    }
    if (name === "FIND" || name === "SEARCH") {
      if (!args[0] || !args[1]) return { t: "e", e: "#VALUE!" };
      const needle = evalExpr(args[0], seen);
      if (needle.t === "e") return needle;
      const hay = evalExpr(args[1], seen);
      if (hay.t === "e") return hay;
      let start = 1;
      if (args[2]) {
        const raw = evalExpr(args[2], seen);
        if (raw.t === "e") return raw;
        const parsed = num(raw);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        start = Math.trunc(parsed);
      }
      return findText(text(hay), text(needle), start, name === "SEARCH");
    }
    if (name === "VALUE") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      if (value.t === "n") return { t: "n", n: value.n };
      if (value.t !== "s") return { t: "e", e: "#VALUE!" };
      return valueOfText(value.s);
    }
    if (name === "REPT") {
      if (!args[0] || !args[1]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const timesRaw = evalExpr(args[1], seen);
      if (timesRaw.t === "e") return timesRaw;
      const times = num(timesRaw);
      if (times == null || times < 0) return { t: "e", e: "#VALUE!" };
      const body = text(value);
      const n = Math.trunc(times);
      if (body.length * n > 100000) return { t: "e", e: "#VALUE!" };
      return { t: "s", s: body.repeat(n) };
    }
    if (name === "EXACT") {
      if (!args[0] || !args[1]) return { t: "e", e: "#VALUE!" };
      const left = evalExpr(args[0], seen);
      if (left.t === "e") return left;
      const right = evalExpr(args[1], seen);
      if (right.t === "e") return right;
      return { t: "b", b: text(left) === text(right) };
    }
    if (name === "TEXTJOIN") {
      if (args.length < 3) return { t: "e", e: "#VALUE!" };
      const delim = evalExpr(args[0], seen);
      if (delim.t === "e") return delim;
      const ignore = evalExpr(args[1], seen);
      if (ignore.t === "e") return ignore;
      const skip = truthy(ignore);
      const parts: string[] = [];
      for (const arg of args.slice(2)) {
        for (const value of cellsOf(arg, seen)) {
          if (value.t === "e") return value;
          const empty = value.t === "z" || (value.t === "s" && value.s === "");
          if (skip && empty) continue;
          parts.push(text(value));
        }
      }
      return { t: "s", s: parts.join(text(delim)) };
    }
    if (name === "JOIN") {
      if (args.length < 2) return { t: "e", e: "#VALUE!" };
      const delim = evalExpr(args[0], seen);
      if (delim.t === "e") return delim;
      const parts: string[] = [];
      for (const arg of args.slice(1)) {
        const box = boxOf(arg);
        if (box && box.r1 !== box.r2 && box.c1 !== box.c2) return { t: "e", e: "#VALUE!" };
        for (const value of cellsOf(arg, seen)) {
          if (value.t === "e") return value;
          parts.push(text(value));
        }
      }
      return { t: "s", s: parts.join(text(delim)) };
    }
    if (name === "YEAR" || name === "MONTH" || name === "DAY" || name === "HOUR" || name === "MINUTE" || name === "SECOND" || name === "WEEKDAY") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const serial = num(value);
      if (serial == null) return { t: "e", e: "#VALUE!" };
      const part = serialParts(serial);
      if (name === "YEAR") return { t: "n", n: part.y };
      if (name === "MONTH") return { t: "n", n: part.m };
      if (name === "DAY") return { t: "n", n: part.day };
      if (name === "HOUR") return { t: "n", n: part.hh24 };
      if (name === "MINUTE") return { t: "n", n: part.mi };
      if (name === "SECOND") return { t: "n", n: part.ss };
      let type = 1;
      if (args[1]) {
        const raw = evalExpr(args[1], seen);
        if (raw.t === "e") return raw;
        const parsed = num(raw);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        type = Math.trunc(parsed);
      }
      return weekdayNumber(serial, type);
    }
    if (name === "EDATE" || name === "EOMONTH") {
      if (!args[0] || !args[1]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const rawMonths = evalExpr(args[1], seen);
      if (rawMonths.t === "e") return rawMonths;
      const serial = num(value);
      const months = num(rawMonths);
      if (serial == null || months == null) return { t: "e", e: "#VALUE!" };
      return shiftedDate(serial, months, name === "EOMONTH");
    }
    if (name === "XLOOKUP") {
      const look = boxOf(args[1]);
      const ret = boxOf(args[2]);
      if (!look || !ret || !args[0] || !sameSize(look, ret)) return { t: "e", e: "#VALUE!" };
      const key = evalExpr(args[0], seen);
      if (key.t === "e") return key;
      const n = boxCount(look);
      for (let i = 0; i < n; i++) {
        const cell = atBox(look, i, seen);
        if (cell.t === "e") return cell;
        if (sameKey(cell, key)) return atBox(ret, i, seen);
      }
      if (args[3]) return evalExpr(args[3], seen);
      return { t: "e", e: "#N/A" };
    }
    if (name === "HLOOKUP") {
      const range = args[1];
      if (range?.k !== "range" || !args[0] || !args[2]) return { t: "e", e: "#VALUE!" };
      const key = evalExpr(args[0], seen);
      if (key.t === "e") return key;
      const indexRaw = evalExpr(args[2], seen);
      if (indexRaw.t === "e") return indexRaw;
      const index = num(indexRaw);
      if (index == null || index < 1) return { t: "e", e: "#VALUE!" };
      let exact = true;
      if (args[3]) {
        const flag = evalExpr(args[3], seen);
        if (flag.t === "e") return flag;
        const approx = flag.t === "b" ? flag.b : flag.t === "n" ? flag.n !== 0 : flag.t === "s" && flag.s.toUpperCase() === "TRUE";
        exact = !approx;
      }
      const sheetName = range.a.sheet || range.b.sheet || sheet;
      const r1 = Math.min(range.a.r, range.b.r);
      const r2 = Math.max(range.a.r, range.b.r);
      const c1 = Math.min(range.a.c, range.b.c);
      const c2 = Math.max(range.a.c, range.b.c);
      const row = r1 + Math.trunc(index) - 1;
      if (row > r2) return { t: "e", e: "#REF!" };
      let approxCol = -1;
      for (let c = c1; c <= c2; c++) {
        const cell = evalRef({ sheet: sheetName, r: r1, c, absR: false, absC: false }, seen);
        if (cell.t === "e") return cell;
        if (exact) {
          if (sameKey(cell, key)) return evalRef({ sheet: sheetName, r: row, c, absR: false, absC: false }, seen);
        } else {
          const ln = num(cell);
          const kn = num(key);
          if (ln != null && kn != null && ln <= kn) approxCol = c;
          else if (ln != null && kn != null && ln > kn) break;
        }
      }
      if (!exact && approxCol >= 0) return evalRef({ sheet: sheetName, r: row, c: approxCol, absR: false, absC: false }, seen);
      return { t: "e", e: "#N/A" };
    }
    if (name === "CHOOSE") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const raw = evalExpr(args[0], seen);
      if (raw.t === "e") return raw;
      const index = num(raw);
      if (index == null) return { t: "e", e: "#VALUE!" };
      const at = Math.trunc(index);
      if (at < 1 || at >= args.length) return { t: "e", e: "#VALUE!" };
      return evalExpr(args[at], seen);
    }
    const oneNum = (): number | Value => {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const raw = evalExpr(args[0], seen);
      if (raw.t === "e") return raw;
      const n = num(raw);
      return n == null ? { t: "e", e: "#VALUE!" } : n;
    };
    if (name === "SIGN") {
      const n = oneNum();
      if (typeof n !== "number") return n;
      return { t: "n", n: n > 0 ? 1 : n < 0 ? -1 : 0 };
    }
    if (name === "EXP") {
      const n = oneNum();
      return typeof n === "number" ? { t: "n", n: Math.exp(n) } : n;
    }
    if (name === "LN") {
      const n = oneNum();
      if (typeof n !== "number") return n;
      return n <= 0 ? { t: "e", e: "#NUM!" } : { t: "n", n: Math.log(n) };
    }
    if (name === "LOG") {
      const n = oneNum();
      if (typeof n !== "number") return n;
      let base = 10;
      if (args[1]) {
        const raw = evalExpr(args[1], seen);
        if (raw.t === "e") return raw;
        const parsed = num(raw);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        base = parsed;
      }
      if (n <= 0 || base <= 0 || base === 1) return { t: "e", e: "#NUM!" };
      return { t: "n", n: Math.log(n) / Math.log(base) };
    }
    if (name === "PI") return { t: "n", n: Math.PI };
    if (name === "SUMSQ") {
      const ns = numbers(args, seen);
      return { t: "n", n: ns.reduce((a, b) => a + b * b, 0) };
    }
    if (name === "SUMPRODUCT") {
      if (!args.length) return { t: "e", e: "#VALUE!" };
      const boxes = args.map((arg) => boxOf(arg));
      if (boxes.some((box) => !box)) return { t: "e", e: "#VALUE!" };
      const first = boxes[0]!;
      if (boxes.some((box) => !sameSize(box!, first))) return { t: "e", e: "#VALUE!" };
      let sum = 0;
      for (let i = 0; i < boxCount(first); i++) {
        let prod = 1;
        for (const box of boxes) {
          const cell = atBox(box!, i, seen);
          if (cell.t === "e") return cell;
          prod *= num(cell) ?? 0;
        }
        sum += prod;
      }
      return { t: "n", n: sum };
    }
    if (name === "COUNTBLANK") {
      let blanks = 0;
      for (const arg of args) {
        for (const cell of cellsOf(arg, seen)) {
          if (cell.t === "z" || (cell.t === "s" && cell.s === "")) blanks++;
        }
      }
      return { t: "n", n: blanks };
    }
    if (name === "COUNTUNIQUE") {
      const keys = new Set<string>();
      for (const arg of args) {
        for (const cell of cellsOf(arg, seen)) {
          if (cell.t === "z" || cell.t === "e" || (cell.t === "s" && cell.s === "")) continue;
          keys.add(cell.t === "n" ? "n:" + cell.n : cell.t === "b" ? "b:" + cell.b : "s:" + cell.s);
        }
      }
      return { t: "n", n: keys.size };
    }
    if (name === "STDEV" || name === "STDEVP") return stdevValue(numbers(args, seen), name === "STDEVP");
    if (name === "VAR" || name === "VARP") {
      const spread = stdevValue(numbers(args, seen), name === "VARP");
      return spread.t === "n" ? { t: "n", n: spread.n * spread.n } : spread;
    }
    if (name === "LARGE" || name === "SMALL") {
      if (args.length < 2) return { t: "e", e: "#VALUE!" };
      const raw = evalExpr(args[args.length - 1], seen);
      if (raw.t === "e") return raw;
      const k = num(raw);
      if (k == null || k < 1) return { t: "e", e: "#NUM!" };
      const ns = numbers(args.slice(0, -1), seen).sort((a, b) => (name === "LARGE" ? b - a : a - b));
      const at = Math.trunc(k);
      return at > ns.length ? { t: "e", e: "#NUM!" } : { t: "n", n: ns[at - 1] };
    }
    if (name === "MODE") {
      const result = modeValue(numbers(args, seen));
      return result == null ? { t: "e", e: "#N/A" } : { t: "n", n: result };
    }
    if (name === "RANK") {
      if (!args[0] || !args[1]) return { t: "e", e: "#VALUE!" };
      const raw = evalExpr(args[0], seen);
      if (raw.t === "e") return raw;
      const value = num(raw);
      if (value == null) return { t: "e", e: "#VALUE!" };
      let ascending = false;
      if (args[2]) {
        const flag = evalExpr(args[2], seen);
        if (flag.t === "e") return flag;
        const parsed = num(flag);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        ascending = parsed !== 0;
      }
      const ns = numbers([args[1]], seen);
      if (!ns.includes(value)) return { t: "e", e: "#N/A" };
      let better = 0;
      for (const n of ns) if (ascending ? n < value : n > value) better++;
      return { t: "n", n: better + 1 };
    }
    if (name === "PERCENTILE" || name === "QUARTILE") {
      if (args.length < 2) return { t: "e", e: "#VALUE!" };
      const raw = evalExpr(args[args.length - 1], seen);
      if (raw.t === "e") return raw;
      const point = num(raw);
      if (point == null) return { t: "e", e: "#VALUE!" };
      let p = point;
      if (name === "QUARTILE") {
        const quart = Math.trunc(point);
        if (quart < 0 || quart > 4) return { t: "e", e: "#NUM!" };
        p = quart / 4;
      }
      const result = percentileInc(numbers(args.slice(0, -1), seen), p);
      return result == null ? { t: "e", e: "#NUM!" } : { t: "n", n: result };
    }
    if (name === "CHAR") {
      const n = oneNum();
      if (typeof n !== "number") return n;
      const code = Math.trunc(n);
      if (code < 1 || code > 0x10ffff) return { t: "e", e: "#VALUE!" };
      return { t: "s", s: String.fromCodePoint(code) };
    }
    if (name === "CODE") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      const body = text(value);
      if (!body) return { t: "e", e: "#VALUE!" };
      return { t: "n", n: body.codePointAt(0)! };
    }
    if (name === "REGEXMATCH" || name === "REGEXEXTRACT" || name === "REGEXREPLACE") {
      if (!args[0] || !args[1] || (name === "REGEXREPLACE" && !args[2])) return { t: "e", e: "#VALUE!" };
      const source = evalExpr(args[0], seen);
      if (source.t === "e") return source;
      const pattern = evalExpr(args[1], seen);
      if (pattern.t === "e") return pattern;
      let re: RegExp;
      try {
        re = new RegExp(text(pattern), name === "REGEXMATCH" ? "" : "g");
      } catch {
        return { t: "e", e: "#VALUE!" };
      }
      const body = text(source);
      if (name === "REGEXMATCH") return { t: "b", b: re.test(body) };
      if (name === "REGEXEXTRACT") {
        const found = new RegExp(re.source).exec(body);
        if (!found) return { t: "e", e: "#N/A" };
        return { t: "s", s: found[1] ?? found[0] };
      }
      const repl = evalExpr(args[2], seen);
      if (repl.t === "e") return repl;
      return { t: "s", s: body.replace(re, text(repl)) };
    }
    if (name === "TIME") {
      if (args.length < 3) return { t: "e", e: "#VALUE!" };
      const parts: number[] = [];
      for (const arg of args.slice(0, 3)) {
        const raw = evalExpr(arg, seen);
        if (raw.t === "e") return raw;
        const n = num(raw);
        if (n == null) return { t: "e", e: "#VALUE!" };
        parts.push(Math.trunc(n));
      }
      const [hh, mi, ss] = parts;
      if (hh < 0 || mi < 0 || ss < 0) return { t: "e", e: "#NUM!" };
      return { t: "n", n: (hh * 3600 + mi * 60 + ss) / 86400 };
    }
    if (name === "DATEVALUE") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const value = evalExpr(args[0], seen);
      if (value.t === "e") return value;
      if (value.t === "n") return { t: "n", n: Math.floor(value.n), d: "date" };
      return dateValueOf(text(value));
    }
    if (name === "DAYS") {
      if (!args[0] || !args[1]) return { t: "e", e: "#VALUE!" };
      const end = evalExpr(args[0], seen);
      if (end.t === "e") return end;
      const start = evalExpr(args[1], seen);
      if (start.t === "e") return start;
      const a = num(end);
      const b = num(start);
      if (a == null || b == null) return { t: "e", e: "#VALUE!" };
      return { t: "n", n: Math.floor(a) - Math.floor(b) };
    }
    if (name === "ROW" || name === "COLUMN") {
      const box = args[0] ? boxOf(args[0]) : at ? { sheet: null, r1: at.r, c1: at.c, r2: at.r, c2: at.c } : null;
      if (!box) return { t: "e", e: "#VALUE!" };
      return { t: "n", n: (name === "ROW" ? box.r1 : box.c1) + 1 };
    }
    if (name === "ROWS" || name === "COLUMNS") {
      const box = boxOf(args[0]);
      if (!box) return { t: "e", e: "#VALUE!" };
      return { t: "n", n: name === "ROWS" ? box.r2 - box.r1 + 1 : box.c2 - box.c1 + 1 };
    }
    if (name === "LOOKUP") {
      const look = boxOf(args[1]);
      if (!look || !args[0] || (look.r1 !== look.r2 && look.c1 !== look.c2)) return { t: "e", e: "#N/A" };
      const key = evalExpr(args[0], seen);
      if (key.t === "e") return key;
      const ret = args[2] ? boxOf(args[2]) : look;
      if (!ret) return { t: "e", e: "#VALUE!" };
      const count = boxCount(look);
      const keyNum = num(key);
      let found = -1;
      for (let i = 0; i < count; i++) {
        const cell = atBox(look, i, seen);
        if (cell.t === "e") return cell;
        if (keyNum != null) {
          const n = num(cell);
          if (n == null) continue;
          if (n <= keyNum) found = i;
          else break;
        } else if (sameKey(cell, key)) {
          found = i;
          break;
        }
      }
      if (found < 0 || found >= boxCount(ret)) return { t: "e", e: "#N/A" };
      return atBox(ret, found, seen);
    }
    if (name === "XMATCH") {
      const look = boxOf(args[1]);
      if (!look || !args[0]) return { t: "e", e: "#VALUE!" };
      const key = evalExpr(args[0], seen);
      if (key.t === "e") return key;
      let mode = 0;
      if (args[2]) {
        const raw = evalExpr(args[2], seen);
        if (raw.t === "e") return raw;
        const parsed = num(raw);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        mode = Math.trunc(parsed);
      }
      const count = boxCount(look);
      if (mode === 0) {
        for (let i = 0; i < count; i++) {
          const cell = atBox(look, i, seen);
          if (cell.t === "e") return cell;
          if (sameKey(cell, key)) return { t: "n", n: i + 1 };
        }
        return { t: "e", e: "#N/A" };
      }
      const keyNum = num(key);
      if (keyNum == null || (mode !== 1 && mode !== -1)) return { t: "e", e: "#N/A" };
      let found = -1;
      for (let i = 0; i < count; i++) {
        const cell = atBox(look, i, seen);
        if (cell.t === "e") return cell;
        const n = num(cell);
        if (n == null) continue;
        if (mode === 1 && n <= keyNum) found = i;
        if (mode === -1 && n >= keyNum) return { t: "n", n: i + 1 };
      }
      return found < 0 ? { t: "e", e: "#N/A" } : { t: "n", n: found + 1 };
    }
    const holidayDays = (from: number): Set<number> | Value => {
      const days = new Set<number>();
      for (const arg of args.slice(from)) {
        for (const cell of cellsOf(arg, seen)) {
          if (cell.t === "e") return cell;
          const n = num(cell);
          if (n != null) days.add(Math.floor(n));
        }
      }
      return days;
    };
    if (name === "DATEDIF") {
      if (args.length < 3) return { t: "e", e: "#VALUE!" };
      const start = evalExpr(args[0], seen);
      if (start.t === "e") return start;
      const end = evalExpr(args[1], seen);
      if (end.t === "e") return end;
      const unit = evalExpr(args[2], seen);
      if (unit.t === "e") return unit;
      const a = num(start);
      const b = num(end);
      if (a == null || b == null) return { t: "e", e: "#VALUE!" };
      return dateDiff(a, b, text(unit));
    }
    if (name === "WEEKNUM") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const raw = evalExpr(args[0], seen);
      if (raw.t === "e") return raw;
      const serial = num(raw);
      if (serial == null) return { t: "e", e: "#VALUE!" };
      let type = 1;
      if (args[1]) {
        const flag = evalExpr(args[1], seen);
        if (flag.t === "e") return flag;
        const parsed = num(flag);
        if (parsed == null) return { t: "e", e: "#VALUE!" };
        type = Math.trunc(parsed);
      }
      return weekNumber(serial, type);
    }
    if (name === "NETWORKDAYS") {
      if (!args[0] || !args[1]) return { t: "e", e: "#VALUE!" };
      const start = evalExpr(args[0], seen);
      if (start.t === "e") return start;
      const end = evalExpr(args[1], seen);
      if (end.t === "e") return end;
      const a = num(start);
      const b = num(end);
      if (a == null || b == null) return { t: "e", e: "#VALUE!" };
      const holidays = holidayDays(2);
      if (!(holidays instanceof Set)) return holidays;
      const sign = b < a ? -1 : 1;
      let count = 0;
      for (let day = Math.floor(Math.min(a, b)); day <= Math.floor(Math.max(a, b)); day++) {
        if (isWeekendSerial(day) || holidays.has(day)) continue;
        count++;
      }
      return { t: "n", n: count * sign };
    }
    if (name === "WORKDAY") {
      if (!args[0] || !args[1]) return { t: "e", e: "#VALUE!" };
      const start = evalExpr(args[0], seen);
      if (start.t === "e") return start;
      const daysRaw = evalExpr(args[1], seen);
      if (daysRaw.t === "e") return daysRaw;
      const origin = num(start);
      const days = num(daysRaw);
      if (origin == null || days == null) return { t: "e", e: "#VALUE!" };
      const holidays = holidayDays(2);
      if (!(holidays instanceof Set)) return holidays;
      let left = Math.trunc(days);
      let cursor = Math.floor(origin);
      if (left === 0) return isWeekendSerial(cursor) || holidays.has(cursor) ? { t: "e", e: "#NUM!" } : { t: "n", n: cursor, d: "date" };
      const step = left > 0 ? 1 : -1;
      while (left !== 0) {
        cursor += step;
        if (isWeekendSerial(cursor) || holidays.has(cursor)) continue;
        left -= step;
      }
      return { t: "n", n: cursor, d: "date" };
    }
    const readNum = (index: number, fallback?: number): number | Value => {
      if (!args[index]) return fallback === undefined ? { t: "e", e: "#VALUE!" } : fallback;
      const raw = evalExpr(args[index], seen);
      if (raw.t === "e") return raw;
      const n = num(raw);
      return n == null ? { t: "e", e: "#VALUE!" } : n;
    };
    const asNum = (value: number | Value): value is number => typeof value === "number";
    if (name === "PMT" || name === "FV" || name === "PV") {
      const rate = readNum(0);
      const nper = readNum(1);
      const third = readNum(2);
      const fourth = readNum(3, 0);
      const typeRaw = readNum(4, 0);
      if (!asNum(rate)) return rate;
      if (!asNum(nper)) return nper;
      if (!asNum(third)) return third;
      if (!asNum(fourth)) return fourth;
      if (!asNum(typeRaw)) return typeRaw;
      if (rate <= -1 || nper === 0 || (typeRaw !== 0 && typeRaw !== 1)) return { t: "e", e: "#NUM!" };
      const result = name === "PMT"
        ? paymentAmount(rate, nper, third, fourth, typeRaw)
        : name === "FV"
          ? futureValue(rate, nper, third, fourth, typeRaw)
          : presentValue(rate, nper, third, fourth, typeRaw);
      return result == null || !Number.isFinite(result) ? { t: "e", e: "#NUM!" } : { t: "n", n: result };
    }
    if (name === "NPV") {
      const rate = readNum(0);
      if (!asNum(rate)) return rate;
      if (rate <= -1) return { t: "e", e: "#NUM!" };
      const flows = numbers(args.slice(1), seen);
      if (!flows.length) return { t: "e", e: "#NUM!" };
      let sum = 0;
      for (let i = 0; i < flows.length; i++) sum += flows[i]! / (1 + rate) ** (i + 1);
      return Number.isFinite(sum) ? { t: "n", n: sum } : { t: "e", e: "#NUM!" };
    }
    if (name === "IRR") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const guess = readNum(1, 0.1);
      if (!asNum(guess)) return guess;
      if (guess <= -1) return { t: "e", e: "#NUM!" };
      const result = internalRate(numbers([args[0]], seen), guess);
      return result == null ? { t: "e", e: "#NUM!" } : { t: "n", n: result };
    }
    if (name === "RATE") {
      const nper = readNum(0);
      const pmt = readNum(1);
      const pv = readNum(2);
      const fv = readNum(3, 0);
      const typeRaw = readNum(4, 0);
      const guess = readNum(5, 0.1);
      if (!asNum(nper)) return nper;
      if (!asNum(pmt)) return pmt;
      if (!asNum(pv)) return pv;
      if (!asNum(fv)) return fv;
      if (!asNum(typeRaw)) return typeRaw;
      if (!asNum(guess)) return guess;
      if (nper <= 0 || (typeRaw !== 0 && typeRaw !== 1) || guess <= -1) return { t: "e", e: "#NUM!" };
      const result = solveRate(nper, pmt, pv, fv, typeRaw, guess);
      return result == null ? { t: "e", e: "#NUM!" } : { t: "n", n: result };
    }
    if (name === "ADDRESS") {
      const row = readNum(0);
      const col = readNum(1);
      const abs = readNum(2, 1);
      if (!asNum(row)) return row;
      if (!asNum(col)) return col;
      if (!asNum(abs)) return abs;
      let a1 = true;
      if (args[3]) {
        const flag = evalExpr(args[3], seen);
        if (flag.t === "e") return flag;
        a1 = truthy(flag);
      }
      let sheetName = "";
      if (args[4]) {
        const label = evalExpr(args[4], seen);
        if (label.t === "e") return label;
        sheetName = text(label);
      }
      const written = addressText(Math.trunc(row), Math.trunc(col), Math.trunc(abs), a1, sheetName);
      return written == null ? { t: "e", e: "#VALUE!" } : { t: "s", s: written };
    }
    if (name === "OFFSET" || name === "INDIRECT") {
      const area = referenceBox({ k: "call", name, args }, seen);
      if ("t" in area) return area;
      return evalRef({ sheet: area.sheet, r: area.r1, c: area.c1, absR: false, absC: false }, seen);
    }
    if (name === "SPARKLINE") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const values = cellsOf(args[0], seen);
      const err = values.find((value) => value.t === "e");
      if (err) return err;
      const nums = values.map(num).filter((n): n is number => n != null);
      if (!nums.length) return { t: "e", e: "#N/A" };
      let sparkKind: "line" | "bar" = "line";
      if (args[1]) {
        const label = evalExpr(args[1], seen);
        if (label.t === "e") return label;
        const word = text(label).trim().toLowerCase();
        if (word === "bar" || word === "column") sparkKind = "bar";
        else if (word !== "line") return { t: "e", e: "#VALUE!" };
      }
      return { t: "s", s: nums.join(", "), spark: nums, sparkKind };
    }
    if (name === "IMAGE") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const target = evalExpr(args[0], seen);
      if (target.t === "e") return target;
      const url = text(target).trim();
      if (!/^https?:\/\//i.test(url) && !/^data:image\//i.test(url)) return { t: "e", e: "#VALUE!" };
      let imageMode = 1;
      if (args[1]) {
        const flag = evalExpr(args[1], seen);
        if (flag.t === "e") return flag;
        const n = num(flag);
        if (n == null || n < 1 || n > 4 || n !== Math.trunc(n)) return { t: "e", e: "#VALUE!" };
        imageMode = n;
      }
      let imageH = 0;
      let imageW = 0;
      if (imageMode === 4) {
        if (!args[2] || !args[3]) return { t: "e", e: "#VALUE!" };
        const height = evalExpr(args[2], seen);
        const width = evalExpr(args[3], seen);
        if (height.t === "e") return height;
        if (width.t === "e") return width;
        const hn = num(height);
        const wn = num(width);
        if (hn == null || wn == null || hn <= 0 || wn <= 0) return { t: "e", e: "#NUM!" };
        imageH = hn;
        imageW = wn;
      }
      return { t: "s", s: url, image: url, imageMode, ...(imageMode === 4 ? { imageH, imageW } : {}) };
    }
    if (name === "HYPERLINK") {
      if (!args[0]) return { t: "e", e: "#VALUE!" };
      const target = evalExpr(args[0], seen);
      if (target.t === "e") return target;
      const href = text(target).trim();
      if (!href) return { t: "e", e: "#VALUE!" };
      let label = href;
      if (args[1]) {
        const nameText = evalExpr(args[1], seen);
        if (nameText.t === "e") return nameText;
        label = text(nameText);
      }
      return { t: "s", s: label, link: href };
    }
    if (name === "RAND") return { t: "n", n: nextRand() };
    if (name === "RANDBETWEEN") {
      const low = readNum(0);
      const high = readNum(1);
      if (!asNum(low)) return low;
      if (!asNum(high)) return high;
      const a = Math.trunc(low);
      const b = Math.trunc(high);
      if (a > b) return { t: "e", e: "#NUM!" };
      return { t: "n", n: a + Math.floor(nextRand() * (b - a + 1)) };
    }
    return { t: "e", e: "#NAME?" };
  };
  return evalExpr(expr, stack);
}

function grouped(n: number, decimals: number): string {
  const sign = n < 0 ? "-" : "";
  const [whole, frac] = Math.abs(n).toFixed(decimals).split(".");
  return sign + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? "." + frac : "");
}

function scientificText(n: number): string {
  if (n === 0) return "0.00E+00";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  let exp = Math.floor(Math.log10(abs));
  let digits = (abs / 10 ** exp).toFixed(2);
  if (digits === "10.00") {
    digits = "1.00";
    exp += 1;
  }
  return sign + digits + "E" + (exp < 0 ? "-" : "+") + String(Math.abs(exp)).padStart(2, "0");
}

function moneyText(n: number): string {
  return grouped(Math.abs(n), 2);
}

function durationText(n: number): string {
  const sign = n < 0 ? "-" : "";
  let secs = Math.round(Math.abs(n) * 86400);
  const hours = Math.floor(secs / 3600);
  secs -= hours * 3600;
  const minutes = Math.floor(secs / 60);
  const seconds = secs % 60;
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${sign}${hours}:${pad(minutes)}:${pad(seconds)}`;
}

function fmtSections(pattern: string): string[] {
  const sections: string[] = [];
  let cur = "";
  let quote = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '"') {
      quote = !quote;
      cur += ch;
      continue;
    }
    if (ch === ";" && !quote) {
      sections.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  sections.push(cur);
  return sections;
}

function datePattern(section: string): boolean {
  let quote = false;
  let body = "";
  for (let i = 0; i < section.length; i++) {
    const ch = section[i];
    if (ch === '"') {
      quote = !quote;
      continue;
    }
    if (ch === "\\" && !quote) {
      i++;
      continue;
    }
    if (!quote) body += ch;
  }
  return /[ydh]/i.test(body) && !/[#0]/.test(body);
}

function unquoteFmt(section: string): string {
  let out = "";
  let quote = false;
  for (let i = 0; i < section.length; i++) {
    const ch = section[i];
    if (ch === '"') {
      quote = !quote;
      continue;
    }
    if (ch === "\\" && !quote) {
      if (i + 1 < section.length) out += section[++i];
      continue;
    }
    out += ch;
  }
  return out;
}

/** Apply a Sheets-style pattern: #,##0.00, 0%, €#,##0.00, yyyy-mm-dd, or positive;negative;zero. */
export function applyNumFmt(n: number, pattern: string): string {
  const sections = fmtSections(pattern);
  const positive = sections[0] ?? "";
  if (n < 0 && sections[1]) return formatFmtSection(Math.abs(n), sections[1]);
  if (n < 0) return "-" + formatFmtSection(Math.abs(n), positive);
  if (n === 0 && sections[2]) return formatFmtSection(0, sections[2]);
  return formatFmtSection(n, positive);
}

function formatFmtSection(n: number, section: string): string {
  if (datePattern(section)) return formatSerial(n, unquoteFmt(section));
  const chars: { ch: string; mask: boolean }[] = [];
  let quote = false;
  let percent = false;
  for (let i = 0; i < section.length; i++) {
    const ch = section[i];
    if (ch === '"') {
      quote = !quote;
      continue;
    }
    if (ch === "\\" && !quote) {
      if (i + 1 < section.length) chars.push({ ch: section[++i], mask: false });
      continue;
    }
    if (!quote && ch === "%") percent = true;
    const mask = !quote && (ch === "0" || ch === "#" || ch === "," || ch === ".");
    chars.push({ ch, mask });
  }
  let first = -1;
  let last = -1;
  chars.forEach((item, i) => {
    if (!item.mask || item.ch === ",") return;
    if (first < 0) first = i;
    last = i;
  });
  if (first < 0) return chars.map((item) => item.ch).join("");
  const mask = chars.slice(first, last + 1).map((item) => item.ch).join("");
  const prefix = chars.slice(0, first).map((item) => item.ch).join("");
  const suffix = chars.slice(last + 1).map((item) => item.ch).join("").replace(/^,+/, "");
  const value = percent ? n * 100 : n;
  const [intMask, fracMask = ""] = mask.split(".");
  const grouping = intMask.includes(",");
  const minInt = (intMask.match(/0/g) || []).length;
  const minFrac = (fracMask.match(/0/g) || []).length;
  const maxFrac = (fracMask.match(/[0#]/g) || []).length;
  let text = Math.abs(value).toFixed(maxFrac);
  if (maxFrac > minFrac) {
    const [whole0, frac0 = ""] = text.split(".");
    const trimmed = frac0.replace(/0+$/, "");
    const frac = trimmed.length < minFrac ? frac0.slice(0, minFrac) : trimmed;
    text = frac ? whole0 + "." + frac : whole0;
  }
  const [wholeText, fracText = ""] = text.split(".");
  let whole = wholeText.padStart(Math.max(minInt, 1), "0");
  if (grouping) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const shown = mask.includes(".") && (fracText || minFrac) ? whole + "." + fracText : whole;
  return prefix + shown + suffix;
}

export function displayValue(value: Value, format = "general", numFmt?: string): string {
  if (value.t === "e") return value.e;
  if (value.t === "z") return "";
  if (value.t === "b") return value.b ? "TRUE" : "FALSE";
  if (value.t === "s") return value.s;
  const fmt = numFmt || "";
  if (format === "custom" && fmt) return applyNumFmt(value.n, fmt);
  if (format === "scientific") return scientificText(value.n);
  if (format === "accounting") return value.n === 0 ? "$ -" : value.n < 0 ? `$ (${moneyText(value.n)})` : `$ ${moneyText(value.n)}`;
  if (format === "financial") return value.n < 0 ? `($${moneyText(value.n)})` : `$${moneyText(value.n)}`;
  if (format === "time") return formatSerial(value.n, /h/i.test(fmt) ? fmt : "hh:mm:ss");
  if (format === "datetime") return formatSerial(value.n, /[yd]/i.test(fmt) ? fmt : "yyyy-mm-dd hh:mm");
  if (format === "duration") return durationText(value.n);
  if (format === "date" || (/[yd]/i.test(fmt) && /m/i.test(fmt))) return formatSerial(value.n, fmt || "yyyy-mm-dd");
  if (format === "general" && !fmt && value.d) return formatSerial(value.n, value.d === "date" ? "yyyy-mm-dd" : "yyyy-mm-dd hh:mm");
  if (format === "number") {
    const decimals = fmt.includes(".") ? (fmt.split(".")[1] || "").replace(/[^0#]/g, "").length : 2;
    // "#,##0" / "#,##0.00": thousands separators with the given decimals (Sheets' format for typed "1,000").
    if (fmt.includes(",")) return (value.n < 0 ? "-" : "") + grouped(Math.abs(value.n), fmt.includes(".") ? decimals : 0);
    return value.n.toFixed(decimals || 2);
  }
  if (format === "percent" || fmt.includes("%")) {
    const decimals = ((fmt.includes("%") ? fmt.split("%")[0] : "").split(".")[1] || "").length;
    return (value.n * 100).toFixed(format === "percent" && !fmt ? 0 : decimals) + "%";
  }
  if (format === "currency" || fmt.includes("$")) {
    const decimals = fmt.includes(".") ? (fmt.split(".")[1] || "").replace(/[^0#]/g, "").length : 2;
    return (value.n < 0 ? "-$" : "$") + grouped(Math.abs(value.n), decimals);
  }
  if (Number.isInteger(value.n)) return String(value.n);
  return String(Math.round(value.n * 1e6) / 1e6);
}

/**
 * Sheets-style typed entry: "1,000", "$5", "-$1,234.50", "50%", "2026-01-05", "1/5/2026" become numbers with a
 * matching format (so they sum, sort and compare as numbers). Anything else returns null and stays as typed.
 */
export function parseTyped(raw: string): { v: string; format: "number" | "currency" | "percent" | "date"; numFmt?: string } | null {
  const text = raw.trim();
  let m = /^(-?)\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(text);
  if (m) return { v: String(Number(`${m[1]}${m[2]!.replace(/,/g, "")}${m[3] ?? ""}`)), format: "currency" };
  m = /^(-?\d+(?:\.\d+)?)\s?%$/.exec(text);
  if (m) return { v: String(Number((Number(m[1]) / 100).toPrecision(15))), format: "percent" };
  m = /^(-?)(\d{1,3}(?:,\d{3})+)(\.\d+)?$/.exec(text);
  if (m) return { v: String(Number(`${m[1]}${m[2]!.replace(/,/g, "")}${m[3] ?? ""}`)), format: "number", numFmt: m[3] ? "#,##0." + "0".repeat(m[3].length - 1) : "#,##0" };
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text) ?? null;
  let ymd: [number, number, number] | null = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  if (!ymd) {
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    if (us) ymd = [Number(us[3]), Number(us[1]), Number(us[2])];
  }
  if (ymd) {
    const [y, mo, d] = ymd;
    const probe = new Date(Date.UTC(y, mo - 1, d));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
    return { v: String(dateSerial(y, mo, d)), format: "date" };
  }
  return null;
}
