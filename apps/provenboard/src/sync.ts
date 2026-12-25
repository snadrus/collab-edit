/** Owner-sequenced ProvenBoard ops with per-object, per-key last-writer-wins. */

import { rerouteConnectors, resolveEnd } from "./connectors.ts";
import {
  type Board,
  type BoardObject,
  type ConnectorEnd,
  type ConnectorObject,
  type Point,
  cloneBoard,
  findObject,
  moveObjects,
  objectsInFrame,
  sanitizeObject,
} from "./model.ts";

export type OrderWhere = "front" | "back" | "forward" | "backward";

export interface LwwState {
  board: Board;
  rev: number;
  clocks: Record<string, Record<string, number>>;
  deleted: Record<string, number>;
}

export function emptyLww(board: Board, rev = 0): LwwState {
  return { board: cloneBoard(board), rev, clocks: {}, deleted: {} };
}

function clockOf(state: LwwState, id: string, key: string): number {
  return state.clocks[id]?.[key] || 0;
}

function stamp(state: LwwState, id: string, key: string, rev: number): void {
  if (!state.clocks[id]) state.clocks[id] = {};
  state.clocks[id][key] = rev;
}

function gone(state: LwwState, id: string): boolean {
  return !!state.deleted[id] && !findObject(state.board, id);
}

function idsOf(msg: Record<string, unknown>): string[] {
  if (Array.isArray(msg.ids)) return msg.ids.filter((id): id is string => typeof id === "string" && !!id).slice(0, 200);
  if (typeof msg.id === "string" && msg.id) return [msg.id];
  return [];
}

function nextZ(board: Board): number {
  return board.objects.reduce((n, obj) => Math.max(n, obj.z), 0) + 1;
}

function detachConnectors(board: Board, drop: Set<string>): void {
  for (const obj of board.objects) {
    if (obj.type !== "connector") continue;
    if (obj.from.t === "anchor" && drop.has(obj.from.id)) {
      const pt = resolveEnd(board, obj.from);
      obj.from = { t: "point", x: pt.x, y: pt.y };
    }
    if (obj.to.t === "anchor" && drop.has(obj.to.id)) {
      const pt = resolveEnd(board, obj.to);
      obj.to = { t: "point", x: pt.x, y: pt.y };
    }
  }
}

function applyPatch(obj: BoardObject, patch: Record<string, unknown>, state: LwwState, rev: number): void {
  const next: Record<string, unknown> = { ...obj };
  for (const [key, value] of Object.entries(patch)) {
    if (key === "id" || key === "type") continue;
    if (clockOf(state, obj.id, key) > rev) continue;
    next[key] = value;
    stamp(state, obj.id, key, rev);
  }
  const clean = sanitizeObject({ ...next, id: obj.id, type: obj.type });
  if (!clean) return;
  const at = state.board.objects.findIndex((item) => item.id === obj.id);
  if (at >= 0) state.board.objects[at] = clean;
}

function shiftStroke(obj: BoardObject, dx: number, dy: number): void {
  if (obj.type !== "stroke") return;
  obj.points = obj.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

function shiftConnector(obj: BoardObject, dx: number, dy: number): void {
  if (obj.type !== "connector") return;
  if (obj.from.t === "point") obj.from = { t: "point", x: obj.from.x + dx, y: obj.from.y + dy };
  if (obj.to.t === "point") obj.to = { t: "point", x: obj.to.x + dx, y: obj.to.y + dy };
}

export function applyBoardOp(state: LwwState, msg: Record<string, unknown>, rev: number): { ok: boolean; error?: string } {
  const t = typeof msg.t === "string" ? msg.t : "";
  if (t === "obj:add" || t === "conn:add") {
    const raw = msg.object && typeof msg.object === "object" ? msg.object : msg.connector && typeof msg.connector === "object" ? msg.connector : msg;
    const obj = sanitizeObject(raw);
    if (!obj) return { ok: false, error: "bad object" };
    if (t === "conn:add" && obj.type !== "connector") return { ok: false, error: "bad connector" };
    if (findObject(state.board, obj.id) || state.deleted[obj.id]) return { ok: false, error: "duplicate id" };
    state.board.objects.push(obj);
    stamp(state, obj.id, "*", rev);
    rerouteConnectors(state.board);
    return { ok: true };
  }
  if (t === "obj:update" || t === "conn:update") {
    const id = typeof msg.id === "string" ? msg.id : "";
    if (!id) return { ok: false, error: "missing id" };
    if (gone(state, id) || (state.deleted[id] && state.deleted[id] >= rev)) return { ok: true };
    const obj = findObject(state.board, id);
    if (!obj) return { ok: true };
    const patch = msg.patch && typeof msg.patch === "object" && !Array.isArray(msg.patch) ? (msg.patch as Record<string, unknown>) : {};
    applyPatch(obj, patch, state, rev);
    rerouteConnectors(state.board);
    return { ok: true };
  }
  if (t === "obj:move") {
    const ids = idsOf(msg);
    if (!ids.length) return { ok: false, error: "missing ids" };
    let dx = typeof msg.dx === "number" && Number.isFinite(msg.dx) ? msg.dx : 0;
    let dy = typeof msg.dy === "number" && Number.isFinite(msg.dy) ? msg.dy : 0;
    if (typeof msg.id === "string" && typeof msg.x === "number" && typeof msg.y === "number") {
      const obj = findObject(state.board, msg.id);
      if (obj) {
        dx = msg.x - obj.x;
        dy = msg.y - obj.y;
      }
    }
    const moving = new Set<string>();
    for (const id of ids) {
      const obj = findObject(state.board, id);
      if (!obj || (state.deleted[id] && state.deleted[id] >= rev)) continue;
      if (clockOf(state, id, "x") > rev || clockOf(state, id, "y") > rev) continue;
      moving.add(id);
      if (obj.type === "frame") {
        for (const child of objectsInFrame(state.board, obj.id)) moving.add(child.id);
      }
    }
    if (moving.size) {
      moveObjects(state.board, [...moving], dx, dy);
      for (const id of moving) {
        stamp(state, id, "x", rev);
        stamp(state, id, "y", rev);
        const obj = findObject(state.board, id);
        if (obj?.type === "stroke") stamp(state, id, "points", rev);
      }
    }
    rerouteConnectors(state.board);
    return { ok: true };
  }
  if (t === "obj:delete" || t === "conn:delete") {
    const ids = idsOf(msg);
    const drop = new Set<string>();
    for (const id of ids) {
      const obj = findObject(state.board, id);
      if (!obj) {
        state.deleted[id] = Math.max(state.deleted[id] || 0, rev);
        continue;
      }
      if (t === "conn:delete" && obj.type !== "connector") continue;
      drop.add(id);
      if (obj.type === "frame") {
        for (const child of objectsInFrame(state.board, obj.id)) delete child.frameId;
      }
    }
    detachConnectors(state.board, drop);
    state.board.objects = state.board.objects.filter((obj) => !drop.has(obj.id));
    for (const id of drop) state.deleted[id] = rev;
    rerouteConnectors(state.board);
    return { ok: true };
  }
  if (t === "obj:order") {
    const ids = idsOf(msg);
    const where = msg.where === "back" || msg.where === "forward" || msg.where === "backward" ? msg.where : "front";
    const list = [...state.board.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
    if (where === "front") {
      let z = nextZ(state.board);
      for (const id of ids) {
        const obj = findObject(state.board, id);
        if (!obj || (state.deleted[id] && state.deleted[id] >= rev)) continue;
        if (clockOf(state, id, "z") > rev) continue;
        obj.z = z++;
        stamp(state, id, "z", rev);
      }
    } else if (where === "back") {
      const min = state.board.objects.reduce((n, obj) => Math.min(n, obj.z), 0);
      let z = min - ids.length;
      for (const id of ids) {
        const obj = findObject(state.board, id);
        if (!obj || (state.deleted[id] && state.deleted[id] >= rev)) continue;
        if (clockOf(state, id, "z") > rev) continue;
        obj.z = z++;
        stamp(state, id, "z", rev);
      }
    } else if (where === "forward") {
      for (const id of ids) {
        const obj = findObject(state.board, id);
        if (!obj) continue;
        const i = list.findIndex((item) => item.id === id);
        const swap = i >= 0 ? list[i + 1] : undefined;
        if (!swap) continue;
        const z = obj.z;
        obj.z = swap.z === z ? z + 1 : swap.z;
        swap.z = z;
        stamp(state, id, "z", rev);
        stamp(state, swap.id, "z", rev);
      }
    } else {
      for (const id of ids) {
        const obj = findObject(state.board, id);
        if (!obj) continue;
        const i = list.findIndex((item) => item.id === id);
        const swap = i > 0 ? list[i - 1] : undefined;
        if (!swap) continue;
        const z = obj.z;
        obj.z = swap.z === z ? z - 1 : swap.z;
        swap.z = z;
        stamp(state, id, "z", rev);
        stamp(state, swap.id, "z", rev);
      }
    }
    return { ok: true };
  }
  if (t === "obj:reparent") {
    const ids = idsOf(msg);
    const frame = msg.frame === null ? null : typeof msg.frame === "string" && msg.frame ? msg.frame : null;
    if (frame && !findObject(state.board, frame)) return { ok: false, error: "missing frame" };
    for (const id of ids) {
      const obj = findObject(state.board, id);
      if (!obj || obj.type === "frame") continue;
      if (clockOf(state, id, "frameId") > rev) continue;
      if (frame) obj.frameId = frame;
      else delete obj.frameId;
      stamp(state, id, "frameId", rev);
    }
    return { ok: true };
  }
  if (t === "text:update") {
    const id = typeof msg.id === "string" ? msg.id : "";
    const text = typeof msg.text === "string" ? msg.text.slice(0, 8000) : "";
    if (!id) return { ok: false, error: "missing id" };
    if (gone(state, id) || (state.deleted[id] && state.deleted[id] >= rev)) return { ok: true };
    const obj = findObject(state.board, id);
    if (!obj) return { ok: true };
    if (clockOf(state, id, "text") > rev) return { ok: true };
    if (obj.type === "sticky" || obj.type === "shape" || obj.type === "text") obj.text = text;
    if (obj.type === "frame") obj.title = text.slice(0, 80) || obj.title;
    stamp(state, id, "text", rev);
    return { ok: true };
  }
  if (t === "title" && typeof msg.title === "string") {
    if ((state.clocks.__board?.title || 0) > rev) return { ok: true };
    state.board.title = msg.title.slice(0, 200) || "Untitled board";
    stamp(state, "__board", "title", rev);
    return { ok: true };
  }
  return { ok: false, error: "unknown op" };
}

export function pinWorld(board: Board, anchor: { x: number; y: number; obj?: string; frame?: string }): Point {
  const hostId = anchor.obj || anchor.frame;
  const host = hostId ? findObject(board, hostId) : undefined;
  if (host) return { x: host.x + anchor.x, y: host.y + anchor.y };
  return { x: anchor.x, y: anchor.y };
}

export function connectorEnds(board: Board, obj: ConnectorObject): { from: Point; to: Point } {
  return { from: resolveEnd(board, obj.from), to: resolveEnd(board, obj.to) };
}

export type { ConnectorEnd };
