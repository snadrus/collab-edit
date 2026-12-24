import { applyDoc, invert as invertDelta, restoreDoc, snapshotDoc } from "../../../src/shared/doc.ts";
import { type Delta, isNoop, transform as transformDelta } from "../../../src/shared/delta.ts";
import {
  type Deck,
  type DeckObject,
  type DeckSignature,
  type DeckTheme,
  type DeckVersion,
  type GridSnapshot,
  type GridSource,
  type Layout,
  type Slide,
  type TextDoc,
  cellKey,
  cloneDeck,
  emptyText,
  findObject,
  findSlide,
} from "./model.ts";

export type TextTarget =
  | { kind: "obj"; objId: string }
  | { kind: "shape"; objId: string }
  | { kind: "cell"; objId: string; cell: string }
  | { kind: "notes" };

export type SlidePatch = {
  layout?: Layout;
  bg?: string | null;
  hidden?: boolean;
  notes?: TextDoc;
};

export type ObjPatch = {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  z?: number;
  fill?: string | null;
  stroke?: string | null;
  strokeW?: number | null;
  font?: string | null;
  size?: number | null;
  color?: string | null;
  src?: string;
  alt?: string;
  rows?: number;
  cols?: number;
  cells?: Record<string, TextDoc>;
  text?: TextDoc;
  placeholder?: string | null;
  shape?: string;
  source?: GridSource;
  snapshot?: GridSnapshot;
  mode?: "live" | "snapshot";
  embed?: Record<string, unknown>;
};

export type ThemePatch = Partial<DeckTheme>;

export type DeckOp =
  | { t: "slide:insert"; index: number; slide: Slide; sid: string }
  | { t: "slide:delete"; slideId: string; index: number }
  | { t: "slide:move"; slideId: string; from: number; to: number; order: string[]; base: string[] }
  | { t: "slide:update"; slideId: string; patch: SlidePatch }
  | { t: "obj:insert"; slideId: string; object: DeckObject }
  | { t: "obj:delete"; slideId: string; objId: string }
  | { t: "obj:patch"; slideId: string; objId: string; patch: ObjPatch }
  | { t: "obj:zorder"; slideId: string; objId: string; z: number }
  | { t: "text:op"; slideId: string; target: TextTarget; delta: Delta; sid: string }
  | { t: "theme:update"; patch: ThemePatch }
  | { t: "version:name"; id: string; name: string; at: number; author?: string; deckHash?: string; snapshot?: Deck; remove?: boolean }
  | { t: "version:restore"; id: string; snapshot: Deck; versions: DeckVersion[] }
  | { t: "sig:add"; signature: DeckSignature };

export interface DeckDelta {
  ops: DeckOp[];
  sid?: string;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function slideIndex(deck: Deck, id: string): number {
  return deck.slides.findIndex((slide) => slide.id === id);
}

function readText(deck: Deck, slideId: string, target: TextTarget): TextDoc | null {
  const slide = findSlide(deck, slideId);
  if (!slide) return null;
  if (target.kind === "notes") return slide.notes || emptyText();
  const obj = findObject(slide, target.objId);
  if (!obj) return null;
  if (target.kind === "obj" && obj.type === "text") return obj.text;
  if (target.kind === "shape" && obj.type === "shape") return obj.text || emptyText();
  if (target.kind === "cell" && obj.type === "table") return obj.cells[target.cell] || emptyText();
  return null;
}

function writeText(deck: Deck, slideId: string, target: TextTarget, text: TextDoc): void {
  const slide = findSlide(deck, slideId);
  if (!slide) return;
  if (target.kind === "notes") {
    slide.notes = text;
    return;
  }
  const obj = findObject(slide, target.objId);
  if (!obj) return;
  if (target.kind === "obj" && obj.type === "text") obj.text = text;
  else if (target.kind === "shape" && obj.type === "shape") obj.text = text;
  else if (target.kind === "cell" && obj.type === "table") obj.cells[target.cell] = text;
}

function applyPatchObj(obj: DeckObject, patch: ObjPatch): void {
  const rec = obj as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete rec[key];
    else rec[key] = clone(value);
  }
}

function applySlidePatch(slide: Slide, patch: SlidePatch): void {
  if (patch.layout !== undefined) slide.layout = patch.layout;
  if (patch.bg !== undefined) {
    if (patch.bg === null) delete slide.bg;
    else slide.bg = patch.bg;
  }
  if (patch.hidden !== undefined) {
    if (patch.hidden) slide.hidden = true;
    else delete slide.hidden;
  }
  if (patch.notes !== undefined) slide.notes = clone(patch.notes);
}

export function applyOp(deck: Deck, op: DeckOp): Deck {
  const next = cloneDeck(deck);
  if (op.t === "slide:insert") {
    if (next.slides.some((slide) => slide.id === op.slide.id)) return next;
    const index = Math.max(0, Math.min(op.index, next.slides.length));
    next.slides.splice(index, 0, clone(op.slide));
    return next;
  }
  if (op.t === "slide:delete") {
    const i = slideIndex(next, op.slideId);
    if (i < 0) return next;
    if (next.slides.length <= 1) return next;
    next.slides.splice(i, 1);
    return next;
  }
  if (op.t === "slide:move") {
    if (op.order?.length) {
      const map = new Map(next.slides.map((slide) => [slide.id, slide]));
      const ordered: Slide[] = [];
      for (const id of op.order) {
        const slide = map.get(id);
        if (slide) {
          ordered.push(slide);
          map.delete(id);
        }
      }
      for (const slide of next.slides) if (map.has(slide.id)) ordered.push(slide);
      next.slides = ordered;
      return next;
    }
    const i = slideIndex(next, op.slideId);
    if (i < 0) return next;
    const [slide] = next.slides.splice(i, 1);
    const to = Math.max(0, Math.min(op.to, next.slides.length));
    next.slides.splice(to, 0, slide);
    return next;
  }
  if (op.t === "slide:update") {
    const slide = findSlide(next, op.slideId);
    if (slide) applySlidePatch(slide, op.patch);
    return next;
  }
  if (op.t === "obj:insert") {
    const slide = findSlide(next, op.slideId);
    if (!slide || slide.objects.some((obj) => obj.id === op.object.id)) return next;
    slide.objects.push(clone(op.object));
    return next;
  }
  if (op.t === "obj:delete") {
    const slide = findSlide(next, op.slideId);
    if (!slide) return next;
    slide.objects = slide.objects.filter((obj) => obj.id !== op.objId);
    return next;
  }
  if (op.t === "obj:patch") {
    const slide = findSlide(next, op.slideId);
    const obj = slide && findObject(slide, op.objId);
    if (obj) applyPatchObj(obj, op.patch);
    return next;
  }
  if (op.t === "obj:zorder") {
    const slide = findSlide(next, op.slideId);
    const obj = slide && findObject(slide, op.objId);
    if (obj) obj.z = op.z;
    return next;
  }
  if (op.t === "text:op") {
    const current = readText(next, op.slideId, op.target);
    if (!current || isNoop(op.delta)) return next;
    try {
      writeText(next, op.slideId, op.target, snapshotDoc(applyDoc(restoreDoc(current), op.delta)));
    } catch {
      return next;
    }
    return next;
  }
  if (op.t === "theme:update") {
    next.theme = { ...next.theme, ...op.patch };
    return next;
  }
  if (op.t === "version:name") {
    const versions = next.versions ? [...next.versions] : [];
    if (op.remove) {
      next.versions = versions.filter((item) => item.id !== op.id);
      if (!next.versions.length) delete next.versions;
      return next;
    }
    const i = versions.findIndex((item) => item.id === op.id);
    const prev = i >= 0 ? versions[i] : undefined;
    const row: DeckVersion = {
      id: op.id,
      name: op.name,
      at: op.at,
      ...(op.author || prev?.author ? { author: op.author || prev?.author } : {}),
      ...(op.deckHash || prev?.deckHash ? { deckHash: op.deckHash || prev?.deckHash } : {}),
      ...(op.snapshot || prev?.snapshot ? { snapshot: clone(op.snapshot || prev!.snapshot!) } : {}),
    };
    if (i >= 0) versions[i] = row;
    else versions.push(row);
    next.versions = versions;
    return next;
  }
  if (op.t === "version:restore") {
    const signatures = next.signatures;
    const restored = clone(op.snapshot);
    next.title = restored.title;
    next.size = restored.size;
    next.theme = restored.theme;
    next.slides = restored.slides;
    if (restored.comments) next.comments = restored.comments;
    else delete next.comments;
    if (restored.threads) next.threads = restored.threads;
    else delete next.threads;
    next.versions = clone(op.versions);
    if (signatures) next.signatures = signatures;
    else delete next.signatures;
    return next;
  }
  if (op.t === "sig:add") {
    const signatures = next.signatures ? [...next.signatures] : [];
    if (!signatures.some((item) => item.id === op.signature.id)) signatures.push(clone(op.signature));
    next.signatures = signatures;
    return next;
  }
  return next;
}

export function apply(deck: Deck, delta: DeckDelta | DeckOp[]): Deck {
  const ops = Array.isArray(delta) ? delta : delta.ops;
  let next = deck;
  for (const op of ops) next = applyOp(next, op);
  return next;
}

function sameTarget(a: TextTarget, b: TextTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "notes") return true;
  if (a.kind === "cell" && b.kind === "cell") return a.objId === b.objId && a.cell === b.cell;
  if ((a.kind === "obj" || a.kind === "shape") && (b.kind === "obj" || b.kind === "shape")) return a.objId === b.objId;
  return false;
}

function targetObjId(target: TextTarget): string | null {
  return target.kind === "notes" ? null : target.objId;
}

function dropKeys<T extends Record<string, unknown>>(ours: T, applied: T): T {
  const out = { ...ours };
  for (const key of Object.keys(applied)) {
    if (applied[key] !== undefined) delete out[key];
  }
  return out;
}

function shiftInsertIndex(index: number, appliedIndex: number, appliedSid: string, incomingSid: string): number {
  if (index > appliedIndex) return index + 1;
  if (index < appliedIndex) return index;
  return incomingSid > appliedSid ? index + 1 : index;
}

function transformOne(applied: DeckOp, ours: DeckOp, weWin: boolean): DeckOp[] {
  if (ours.t === "slide:insert" && applied.t === "slide:insert") {
    if (ours.slide.id === applied.slide.id) return weWin ? [ours] : [];
    return [{ ...ours, index: shiftInsertIndex(ours.index, applied.index, applied.sid, ours.sid) }];
  }
  if (ours.t === "slide:insert" && applied.t === "slide:delete") {
    if (ours.slide.id === applied.slideId) return [];
    return [{ ...ours, index: ours.index > applied.index ? ours.index - 1 : ours.index }];
  }
  if (ours.t === "slide:insert" && applied.t === "slide:move") {
    const order = applied.order || [];
    const base = applied.base || [];
    if (!order.length) return [ours];
    const successor = base[ours.index];
    if (!successor) return [{ ...ours, index: order.length }];
    const mapped = order.indexOf(successor);
    return [{ ...ours, index: mapped < 0 ? order.length : mapped }];
  }
  if (ours.t === "slide:delete") {
    if (applied.t === "slide:delete" && applied.slideId === ours.slideId) return [];
    if (applied.t === "slide:insert" && applied.slide.id === ours.slideId) return [];
    if (applied.t === "slide:insert") {
      return [{ ...ours, index: ours.index >= applied.index ? ours.index + 1 : ours.index }];
    }
    if (applied.t === "slide:delete") {
      return [{ ...ours, index: ours.index > applied.index ? ours.index - 1 : ours.index }];
    }
    return [ours];
  }
  if (ours.t === "slide:move") {
    if (applied.t === "slide:delete" && applied.slideId === ours.slideId) return [];
    if (applied.t === "slide:move") return weWin ? [ours] : [];
    let order = [...(ours.order || [])];
    let base = [...(ours.base || [])];
    if (applied.t === "slide:delete") {
      order = order.filter((id) => id !== applied.slideId);
      base = base.filter((id) => id !== applied.slideId);
    }
    if (applied.t === "slide:insert" && !order.includes(applied.slide.id)) {
      const successor = base[applied.index];
      const at = successor ? order.indexOf(successor) : order.length;
      order.splice(at < 0 ? order.length : at, 0, applied.slide.id);
      const baseAt = Math.max(0, Math.min(applied.index, base.length));
      base.splice(baseAt, 0, applied.slide.id);
    }
    return [{ ...ours, order, base }];
  }

  const oursSlide = "slideId" in ours ? ours.slideId : null;
  if (oursSlide && applied.t === "slide:delete" && applied.slideId === oursSlide) return [];
  if (oursSlide && applied.t === "slide:insert" && applied.slide.id === oursSlide && ours.t !== "slide:insert") {
    // Concurrent insert of the same id is handled above; other ops on a not-yet-inserted slide stay.
  }

  if (ours.t === "obj:insert") {
    if (applied.t === "obj:insert" && applied.slideId === ours.slideId && applied.object.id === ours.object.id) {
      return weWin ? [ours] : [];
    }
    if (applied.t === "obj:delete" && applied.slideId === ours.slideId && applied.objId === ours.object.id) return [];
    return [ours];
  }
  if (ours.t === "obj:delete") {
    if (applied.t === "obj:delete" && applied.slideId === ours.slideId && applied.objId === ours.objId) return [];
    return [ours];
  }
  if (ours.t === "obj:patch" || ours.t === "obj:zorder" || ours.t === "text:op") {
    const objId = ours.t === "text:op" ? targetObjId(ours.target) : ours.objId;
    if (objId && applied.t === "obj:delete" && applied.slideId === ours.slideId && applied.objId === objId) return [];
  }
  if (ours.t === "obj:patch") {
    if (applied.t === "obj:patch" && applied.slideId === ours.slideId && applied.objId === ours.objId) {
      if (weWin) return [ours];
      const patch = dropKeys(ours.patch as Record<string, unknown>, applied.patch as Record<string, unknown>) as ObjPatch;
      return Object.keys(patch).length ? [{ ...ours, patch }] : [];
    }
    if (applied.t === "obj:zorder" && applied.slideId === ours.slideId && applied.objId === ours.objId && ours.patch.z !== undefined) {
      if (weWin) return [ours];
      const patch = { ...ours.patch };
      delete patch.z;
      return Object.keys(patch).length ? [{ ...ours, patch }] : [];
    }
    return [ours];
  }
  if (ours.t === "obj:zorder") {
    if (applied.t === "obj:zorder" && applied.slideId === ours.slideId && applied.objId === ours.objId) return weWin ? [ours] : [];
    if (applied.t === "obj:patch" && applied.slideId === ours.slideId && applied.objId === ours.objId && applied.patch.z !== undefined) {
      return weWin ? [ours] : [];
    }
    return [ours];
  }
  if (ours.t === "slide:update") {
    if (applied.t === "slide:update" && applied.slideId === ours.slideId) {
      if (weWin) return [ours];
      const patch = dropKeys(ours.patch as Record<string, unknown>, applied.patch as Record<string, unknown>) as SlidePatch;
      return Object.keys(patch).length ? [{ ...ours, patch }] : [];
    }
    return [ours];
  }
  if (ours.t === "text:op") {
    if (applied.t === "text:op" && applied.slideId === ours.slideId && sameTarget(applied.target, ours.target)) {
      const delta = transformDelta(ours.delta, applied.delta, weWin);
      return isNoop(delta) ? [] : [{ ...ours, delta }];
    }
    return [ours];
  }
  if (ours.t === "theme:update") {
    if (applied.t === "theme:update") {
      if (weWin) return [ours];
      const patch = dropKeys(ours.patch as Record<string, unknown>, applied.patch as Record<string, unknown>) as ThemePatch;
      return Object.keys(patch).length ? [{ ...ours, patch }] : [];
    }
    return [ours];
  }
  if (ours.t === "version:name") {
    if (applied.t === "version:name" && applied.id === ours.id) return weWin ? [ours] : [];
    return [ours];
  }
  if (ours.t === "version:restore") {
    if (applied.t === "version:restore") return weWin ? [ours] : [];
    return [ours];
  }
  if (ours.t === "sig:add") {
    if (applied.t === "sig:add" && applied.signature.id === ours.signature.id) return weWin ? [ours] : [];
    return [ours];
  }
  return [ours];
}

/**
 * Transform `incoming` so it applies after `applied`.
 * Both deltas are assumed to have been created against the same deck.
 * Concurrent slide inserts at the same index are ordered by session id.
 */
export function transform(incoming: DeckDelta, applied: DeckDelta, incomingWins: boolean): DeckDelta {
  let pending = applied.ops.map((op) => clone(op));
  const out: DeckOp[] = [];
  for (const op of incoming.ops) {
    let pieces: DeckOp[] = [clone(op)];
    for (const other of pending) {
      const next: DeckOp[] = [];
      for (const piece of pieces) next.push(...transformOne(other, piece, incomingWins));
      pieces = next;
    }
    out.push(...pieces);
    const shifted: DeckOp[] = [];
    for (const other of pending) shifted.push(...transformOne(op, other, !incomingWins));
    pending = shifted;
  }
  return { ops: out, sid: incoming.sid };
}

export function invertOp(deck: Deck, op: DeckOp): DeckOp[] {
  if (op.t === "slide:insert") {
    const index = Math.max(0, Math.min(op.index, deck.slides.length));
    return [{ t: "slide:delete", slideId: op.slide.id, index }];
  }
  if (op.t === "slide:delete") {
    const i = slideIndex(deck, op.slideId);
    if (i < 0) return [];
    return [{ t: "slide:insert", index: i, slide: clone(deck.slides[i]), sid: "undo" }];
  }
  if (op.t === "slide:move") {
    const i = slideIndex(deck, op.slideId);
    if (i < 0) return [];
    const order = deck.slides.map((slide) => slide.id);
    return [{ t: "slide:move", slideId: op.slideId, from: op.to, to: i, order, base: order }];
  }
  if (op.t === "slide:update") {
    const slide = findSlide(deck, op.slideId);
    if (!slide) return [];
    const patch: SlidePatch = {};
    if (op.patch.layout !== undefined) patch.layout = slide.layout;
    if (op.patch.bg !== undefined) patch.bg = slide.bg ?? null;
    if (op.patch.hidden !== undefined) patch.hidden = slide.hidden === true;
    if (op.patch.notes !== undefined) patch.notes = clone(slide.notes || emptyText());
    return [{ t: "slide:update", slideId: op.slideId, patch }];
  }
  if (op.t === "obj:insert") {
    return [{ t: "obj:delete", slideId: op.slideId, objId: op.object.id }];
  }
  if (op.t === "obj:delete") {
    const slide = findSlide(deck, op.slideId);
    const obj = slide && findObject(slide, op.objId);
    if (!obj) return [];
    return [{ t: "obj:insert", slideId: op.slideId, object: clone(obj) }];
  }
  if (op.t === "obj:patch") {
    const slide = findSlide(deck, op.slideId);
    const obj = slide && findObject(slide, op.objId);
    if (!obj) return [];
    const rec = obj as unknown as Record<string, unknown>;
    const patch: ObjPatch = {};
    for (const key of Object.keys(op.patch) as (keyof ObjPatch)[]) {
      const prev = rec[key];
      (patch as Record<string, unknown>)[key] = prev === undefined ? null : clone(prev);
    }
    return [{ t: "obj:patch", slideId: op.slideId, objId: op.objId, patch }];
  }
  if (op.t === "obj:zorder") {
    const slide = findSlide(deck, op.slideId);
    const obj = slide && findObject(slide, op.objId);
    if (!obj) return [];
    return [{ t: "obj:zorder", slideId: op.slideId, objId: op.objId, z: obj.z }];
  }
  if (op.t === "text:op") {
    const current = readText(deck, op.slideId, op.target);
    if (!current) return [];
    try {
      const delta = invertDelta(op.delta, restoreDoc(current));
      return [{ t: "text:op", slideId: op.slideId, target: op.target, delta, sid: op.sid }];
    } catch {
      return [];
    }
  }
  if (op.t === "theme:update") {
    const patch: ThemePatch = {};
    for (const key of Object.keys(op.patch) as (keyof DeckTheme)[]) patch[key] = deck.theme[key];
    return [{ t: "theme:update", patch }];
  }
  if (op.t === "version:name") {
    const prev = deck.versions?.find((item) => item.id === op.id);
    if (!prev) return [{ t: "version:name", id: op.id, name: "", at: op.at, remove: true }];
    return [{
      t: "version:name",
      id: prev.id,
      name: prev.name || "",
      at: prev.at,
      ...(prev.author ? { author: prev.author } : {}),
      ...(prev.deckHash ? { deckHash: prev.deckHash } : {}),
      ...(prev.snapshot ? { snapshot: clone(prev.snapshot) } : {}),
    }];
  }
  if (op.t === "version:restore") {
    return [{
      t: "version:restore",
      id: op.id,
      snapshot: clone({ ...deck, versions: undefined, signatures: undefined }),
      versions: clone(deck.versions || []),
    }];
  }
  if (op.t === "sig:add") {
    return [];
  }
  return [];
}

export function invert(deck: Deck, delta: DeckDelta | DeckOp[]): DeckOp[] {
  const ops = Array.isArray(delta) ? delta : delta.ops;
  const inverses: DeckOp[] = [];
  let current = deck;
  for (const op of ops) {
    inverses.push(...invertOp(current, op));
    current = applyOp(current, op);
  }
  return inverses.reverse();
}

export function insertDelta(text: string, at: number): Delta {
  const ops: Delta["ops"] = [];
  if (at > 0) ops.push({ t: "r", n: at });
  ops.push({ t: "i", s: text });
  return { ops };
}

export function moveSlideOp(deck: Deck, slideId: string, to: number): DeckOp | null {
  const from = slideIndex(deck, slideId);
  if (from < 0) return null;
  const dest = Math.max(0, Math.min(to, deck.slides.length - 1));
  const base = deck.slides.map((slide) => slide.id);
  const order = [...base];
  const [id] = order.splice(from, 1);
  order.splice(dest, 0, id);
  return { t: "slide:move", slideId, from, to: dest, order, base };
}

export { cellKey };
