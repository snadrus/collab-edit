/** ProvenBoard `.psboard` document model. Coordinates are world pixels on an infinite canvas. */

import { type Thread, sanitizeThread } from "../../../packages/core/src/threads.ts";

export const BOARD_V = 1;
export const BOARD_TYPE = "board";
export const BOARD_MIME = "application/vnd.felaboard+json";
export const BOARD_EXT = ".psboard";
export const BOARD_DIR = "/ProvenBoard";

export type ShapeKind = "rect" | "roundRect" | "ellipse" | "diamond";
export type AnchorName = "top" | "right" | "bottom" | "left" | "center";
export type StrokeKind = "pen" | "marker";
export type ObjectType = "sticky" | "shape" | "text" | "connector" | "stroke" | "frame" | "image";

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ConnectorEnd =
  | { t: "anchor"; id: string; anchor: AnchorName }
  | { t: "point"; x: number; y: number };

export interface ObjBase extends Box {
  id: string;
  z: number;
  locked?: boolean;
  frameId?: string;
  /** Per-session ballots. Keys are `"v." + voteSessionId + ":" + voterSid`. Excluded from the freeze hash. */
  votes?: Record<string, number>;
}

export interface StickyObject extends ObjBase {
  type: "sticky";
  text: string;
  fill: string;
  textSize: number;
  author?: string;
}

export interface ShapeObject extends ObjBase {
  type: "shape";
  shape: ShapeKind;
  fill: string;
  stroke: string;
  text: string;
  textSize: number;
}

export interface TextObject extends ObjBase {
  type: "text";
  text: string;
  color: string;
  textSize: number;
}

export interface ConnectorObject extends ObjBase {
  type: "connector";
  from: ConnectorEnd;
  to: ConnectorEnd;
  stroke: string;
  arrow: boolean;
  label?: string;
}

export interface StrokeObject extends ObjBase {
  type: "stroke";
  kind: StrokeKind;
  color: string;
  width: number;
  points: Point[];
}

export interface FrameObject extends ObjBase {
  type: "frame";
  title: string;
  order: number;
}

export interface ImageObject extends ObjBase {
  type: "image";
  src: string;
  alt: string;
}

export type BoardObject =
  | StickyObject
  | ShapeObject
  | TextObject
  | ConnectorObject
  | StrokeObject
  | FrameObject
  | ImageObject;

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface VoteSession {
  id: Id;
  by: string;
  budget: number;
  scope?: Id;
  state: "open" | "ended";
  anonymous: boolean;
  startedAt: number;
  endedAt?: number;
}

export type FreezeMethod = "wallet" | "passkey";

/** Signed design freeze. Snapshot is the restorable title + objects at signing time. */
export interface BoardFreeze {
  id: Id;
  signer: string;
  name?: string;
  method: FreezeMethod;
  timestamp: number;
  purpose: string;
  contentHash: string;
  pieceCid: string;
  message: string;
  signature: string;
  snapshot: BoardSnapshot;
}

export interface BoardSnapshot {
  title: string;
  objects: BoardObject[];
}

export interface Board {
  v: 1;
  type: "board";
  title: string;
  objects: BoardObject[];
  camera: Camera;
  /** Dot-vote rounds. Persisted with the board and excluded from the freeze hash. */
  voteSessions?: VoteSession[];
  /** Signed design freezes. Persisted with the board and excluded from the freeze hash. */
  freezes?: BoardFreeze[];
  /** Optional owner lock. When true, the hub rejects non-owner board mutations. Excluded from the freeze hash. */
  lockedByOwner?: boolean;
  /** Last recorded Filecoin PieceCID for this board. Excluded from the freeze hash. */
  pieceCid?: string;
}

export type Id = string;

export interface BoardAnchor {
  x: number;
  y: number;
  obj?: Id;
  frame?: Id;
}

export interface BoardThread extends Thread {
  anchor: BoardAnchor;
}

export const SHAPE_KINDS: ShapeKind[] = ["rect", "roundRect", "ellipse", "diamond"];
export const ANCHORS: AnchorName[] = ["top", "right", "bottom", "left", "center"];
export const STICKY_FILLS = ["#fde293", "#fbbc04", "#f28b82", "#a7ffeb", "#d7aefb", "#aecbfa", "#ffffff"];
export const DEFAULT_FILL = "#fde293";
export const DEFAULT_STROKE = "#202124";
export const DEFAULT_TEXT = "#202124";
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;

const SHAPE_SET = new Set<string>(SHAPE_KINDS);
const ANCHOR_SET = new Set<string>(ANCHORS);
const TYPE_SET = new Set<string>(["sticky", "shape", "text", "connector", "stroke", "frame", "image"]);

export function newId(prefix = "id"): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return prefix + "-" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function cloneBoard(board: Board): Board {
  return structuredClone(board);
}

export function blankBoard(title = "Untitled board"): Board {
  return {
    v: 1,
    type: "board",
    title: clip(title, 200) || "Untitled board",
    objects: [],
    camera: { x: 0, y: 0, zoom: 1 },
  };
}

export function nextZ(board: Board): number {
  return board.objects.reduce((n, obj) => Math.max(n, obj.z), 0) + 1;
}

export function findObject(board: Board, id: string): BoardObject | undefined {
  return board.objects.find((obj) => obj.id === id);
}

export function objectsInFrame(board: Board, frameId: string): BoardObject[] {
  return board.objects.filter((obj) => obj.frameId === frameId && obj.id !== frameId);
}

export function framesInOrder(board: Board): FrameObject[] {
  return board.objects
    .filter((obj): obj is FrameObject => obj.type === "frame")
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function contentBounds(board: Board, ids?: string[]): Box | null {
  const list = ids ? board.objects.filter((obj) => ids.includes(obj.id)) : board.objects;
  if (!list.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const obj of list) {
    minX = Math.min(minX, obj.x);
    minY = Math.min(minY, obj.y);
    maxX = Math.max(maxX, obj.x + obj.w);
    maxY = Math.max(maxY, obj.y + obj.h);
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

export function moveObjects(board: Board, ids: string[], dx: number, dy: number): void {
  const moving = new Set(ids);
  for (const id of ids) {
    const obj = findObject(board, id);
    if (obj?.type === "frame") {
      for (const child of objectsInFrame(board, obj.id)) moving.add(child.id);
    }
  }
  for (const obj of board.objects) {
    if (!moving.has(obj.id) || obj.locked) continue;
    obj.x += dx;
    obj.y += dy;
    if (obj.type === "stroke") {
      obj.points = obj.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    }
    if (obj.type === "connector") {
      if (obj.from.t === "point") {
        obj.from = { t: "point", x: obj.from.x + dx, y: obj.from.y + dy };
      }
      if (obj.to.t === "point") {
        obj.to = { t: "point", x: obj.to.x + dx, y: obj.to.y + dy };
      }
    }
  }
}

export function bringToFront(board: Board, ids: string[]): void {
  let z = nextZ(board);
  for (const id of ids) {
    const obj = findObject(board, id);
    if (!obj || obj.locked) continue;
    obj.z = z++;
  }
}

export function sendToBack(board: Board, ids: string[]): void {
  const min = board.objects.reduce((n, obj) => Math.min(n, obj.z), 0);
  let z = min - ids.length;
  for (const id of ids) {
    const obj = findObject(board, id);
    if (!obj || obj.locked) continue;
    obj.z = z++;
  }
}

export function setLocked(board: Board, ids: string[], locked: boolean): void {
  for (const id of ids) {
    const obj = findObject(board, id);
    if (obj) obj.locked = locked;
  }
}

export function deleteObjects(board: Board, ids: string[]): void {
  const drop = new Set(ids);
  for (const id of ids) {
    const obj = findObject(board, id);
    if (obj?.type === "frame") {
      for (const child of objectsInFrame(board, obj.id)) delete child.frameId;
    }
  }
  board.objects = board.objects.filter((obj) => {
    if (drop.has(obj.id)) return false;
    if (obj.type === "connector") {
      if (obj.from.t === "anchor" && drop.has(obj.from.id)) return false;
      if (obj.to.t === "anchor" && drop.has(obj.to.id)) return false;
    }
    return true;
  });
}

export function groupIntoFrame(board: Board, ids: string[], title = "Frame"): FrameObject | null {
  const members = ids
    .map((id) => findObject(board, id))
    .filter((obj): obj is BoardObject => !!obj && obj.type !== "frame" && obj.type !== "connector");
  if (!members.length) return null;
  const bounds = contentBounds(board, members.map((obj) => obj.id));
  if (!bounds) return null;
  const pad = 24;
  const order = framesInOrder(board).reduce((n, frame) => Math.max(n, frame.order), 0) + 1;
  const frame: FrameObject = {
    type: "frame",
    id: newId("frm"),
    x: bounds.x - pad,
    y: bounds.y - pad,
    w: bounds.w + pad * 2,
    h: bounds.h + pad * 2,
    z: Math.min(...members.map((obj) => obj.z)) - 1,
    title: clip(title, 80) || "Frame",
    order,
  };
  for (const obj of members) obj.frameId = frame.id;
  board.objects.push(frame);
  return frame;
}

export function assignFrameContainment(board: Board, frame: FrameObject): void {
  for (const obj of board.objects) {
    if (obj.id === frame.id || obj.type === "frame" || obj.type === "connector") continue;
    const cx = obj.x + obj.w / 2;
    const cy = obj.y + obj.h / 2;
    if (cx >= frame.x && cy >= frame.y && cx <= frame.x + frame.w && cy <= frame.y + frame.h) {
      obj.frameId = frame.id;
    }
  }
}

export function makeSticky(x: number, y: number, z: number, text = "", author?: string): StickyObject {
  const sticky: StickyObject = { type: "sticky", id: newId("stk"), x, y, w: 180, h: 180, z, text, fill: DEFAULT_FILL, textSize: 16 };
  const who = clip(author, 40);
  if (who) sticky.author = who;
  return sticky;
}

export function ballotKey(voteSessionId: string, voterSid: string): string {
  return "v." + voteSessionId + ":" + voterSid;
}

export function sanitizeVotes(input: unknown): Record<string, number> | undefined {
  if (!isRecord(input)) return undefined;
  const votes: Record<string, number> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!key.startsWith("v.") || key.length > 180) continue;
    const n = typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    if (n > 0) votes[key.slice(0, 180)] = Math.min(99, n);
  }
  return Object.keys(votes).length ? votes : undefined;
}

export function sanitizeVoteSession(input: unknown): VoteSession | null {
  if (!isRecord(input)) return null;
  const id = clip(input.id, 80);
  if (!id) return null;
  const budget = Math.min(99, Math.max(1, Math.floor(finite(input.budget, 3))));
  const session: VoteSession = {
    id,
    by: clip(input.by, 80) || "guest",
    budget,
    state: input.state === "ended" ? "ended" : "open",
    anonymous: input.anonymous === true,
    startedAt: Math.max(0, finite(input.startedAt, 0)),
  };
  const scope = clip(input.scope, 80);
  if (scope) session.scope = scope;
  const endedAt = finite(input.endedAt, NaN);
  if (session.state === "ended" && Number.isFinite(endedAt)) session.endedAt = endedAt;
  return session;
}

export function makeShape(shape: ShapeKind, x: number, y: number, z: number): ShapeObject {
  return {
    type: "shape",
    id: newId("shp"),
    shape,
    x,
    y,
    w: 160,
    h: 100,
    z,
    fill: "#ffffff",
    stroke: DEFAULT_STROKE,
    text: "",
    textSize: 16,
  };
}

export function makeText(x: number, y: number, z: number, text = "Text"): TextObject {
  return { type: "text", id: newId("txt"), x, y, w: 200, h: 48, z, text, color: DEFAULT_TEXT, textSize: 20 };
}

export function makeFrame(x: number, y: number, w: number, h: number, z: number, order: number): FrameObject {
  return { type: "frame", id: newId("frm"), x, y, w: Math.max(80, w), h: Math.max(80, h), z, title: "Frame", order };
}

export function makeStroke(kind: StrokeKind, points: Point[], z: number, color: string): StrokeObject {
  const box = pointsBounds(points, kind === "marker" ? 16 : 3);
  return {
    type: "stroke",
    id: newId("str"),
    kind,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    z,
    color,
    width: kind === "marker" ? 16 : 3,
    points,
  };
}

export function makeImage(x: number, y: number, w: number, h: number, z: number, src: string, alt = "Image"): ImageObject {
  return { type: "image", id: newId("img"), x, y, w, h, z, src, alt };
}

export function makeConnector(from: ConnectorEnd, to: ConnectorEnd, z: number): ConnectorObject {
  return {
    type: "connector",
    id: newId("con"),
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    z,
    from,
    to,
    stroke: DEFAULT_STROKE,
    arrow: true,
  };
}

export function pointsBounds(points: Point[], pad = 0): Box {
  if (!points.length) return { x: 0, y: 0, w: 1, h: 1 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX - pad, y: minY - pad, w: Math.max(1, maxX - minX + pad * 2), h: Math.max(1, maxY - minY + pad * 2) };
}

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\u0000/g, "").slice(0, max) : "";
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function color(value: unknown, fallback: string): string {
  const raw = clip(value, 32).trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw) ? raw : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function sanitizeEnd(value: unknown): ConnectorEnd | null {
  if (!isRecord(value)) return null;
  if (value.t === "anchor" || value.kind === "object") {
    const id = clip(value.id, 80);
    const anchor = typeof value.anchor === "string" && ANCHOR_SET.has(value.anchor) ? (value.anchor as AnchorName) : "center";
    if (!id) return null;
    return { t: "anchor", id, anchor };
  }
  if (value.t === "point" || value.kind === "point" || (typeof value.x === "number" && typeof value.y === "number" && !value.id)) {
    return { t: "point", x: finite(value.x, 0), y: finite(value.y, 0) };
  }
  return null;
}

function sanitizeBox(raw: Record<string, unknown>, fallback: Box): Box {
  return {
    x: finite(raw.x, fallback.x),
    y: finite(raw.y, fallback.y),
    w: Math.max(1, finite(raw.w, fallback.w)),
    h: Math.max(1, finite(raw.h, fallback.h)),
  };
}

export function sanitizeObject(input: unknown): BoardObject | null {
  if (!isRecord(input) || typeof input.type !== "string" || !TYPE_SET.has(input.type)) return null;
  const id = clip(input.id, 80) || newId("obj");
  const z = finite(input.z, 1);
  const locked = input.locked === true ? true : undefined;
  const frameId = clip(input.frameId, 80) || undefined;
  const votes = sanitizeVotes(input.votes);
  const base = { id, z, ...(locked ? { locked } : {}), ...(frameId ? { frameId } : {}), ...(votes ? { votes } : {}) };

  if (input.type === "sticky") {
    const box = sanitizeBox(input, { x: 0, y: 0, w: 180, h: 180 });
    const sticky: StickyObject = {
      type: "sticky",
      ...base,
      ...box,
      text: clip(input.text, 4000),
      fill: color(input.fill, DEFAULT_FILL),
      textSize: Math.min(72, Math.max(10, finite(input.textSize, 16))),
    };
    const author = clip(input.author, 40);
    if (author) sticky.author = author;
    return sticky;
  }
  if (input.type === "shape") {
    const shape = typeof input.shape === "string" && SHAPE_SET.has(input.shape) ? (input.shape as ShapeKind) : "rect";
    const box = sanitizeBox(input, { x: 0, y: 0, w: 160, h: 100 });
    return {
      type: "shape",
      ...base,
      ...box,
      shape,
      fill: color(input.fill, "#ffffff"),
      stroke: color(input.stroke, DEFAULT_STROKE),
      text: clip(input.text, 4000),
      textSize: Math.min(72, Math.max(10, finite(input.textSize, 16))),
    };
  }
  if (input.type === "text") {
    const box = sanitizeBox(input, { x: 0, y: 0, w: 200, h: 48 });
    return {
      type: "text",
      ...base,
      ...box,
      text: clip(input.text, 8000),
      color: color(input.color, DEFAULT_TEXT),
      textSize: Math.min(96, Math.max(10, finite(input.textSize, 20))),
    };
  }
  if (input.type === "connector") {
    const from = sanitizeEnd(input.from);
    const to = sanitizeEnd(input.to);
    if (!from || !to) return null;
    const box = sanitizeBox(input, { x: 0, y: 0, w: 1, h: 1 });
    const connector: ConnectorObject = {
      type: "connector",
      ...base,
      ...box,
      from,
      to,
      stroke: color(input.stroke, DEFAULT_STROKE),
      arrow: input.arrow !== false,
    };
    const label = clip(input.label, 200);
    if (label) connector.label = label;
    return connector;
  }
  if (input.type === "stroke") {
    const kind: StrokeKind = input.kind === "marker" ? "marker" : "pen";
    const points = Array.isArray(input.points)
      ? input.points
          .filter(isRecord)
          .map((p) => ({ x: finite(p.x, 0), y: finite(p.y, 0) }))
          .slice(0, 4000)
      : [];
    if (points.length < 1) return null;
    const box = sanitizeBox(input, pointsBounds(points, kind === "marker" ? 16 : 3));
    return {
      type: "stroke",
      ...base,
      ...box,
      kind,
      color: color(input.color, kind === "marker" ? "#fbbc04" : DEFAULT_STROKE),
      width: Math.min(48, Math.max(1, finite(input.width, kind === "marker" ? 16 : 3))),
      points,
    };
  }
  if (input.type === "frame") {
    const box = sanitizeBox(input, { x: 0, y: 0, w: 320, h: 240 });
    return {
      type: "frame",
      ...base,
      ...box,
      title: clip(input.title, 80) || "Frame",
      order: Math.max(1, Math.floor(finite(input.order, 1))),
    };
  }
  if (input.type === "image") {
    const src = typeof input.src === "string" ? input.src.slice(0, 2_000_000) : "";
    if (!src.startsWith("data:image/")) return null;
    const box = sanitizeBox(input, { x: 0, y: 0, w: 240, h: 180 });
    return { type: "image", ...base, ...box, src, alt: clip(input.alt, 200) || "Image" };
  }
  return null;
}

export function sanitizeCamera(input: unknown): Camera {
  if (!isRecord(input)) return { x: 0, y: 0, zoom: 1 };
  return {
    x: finite(input.x, 0),
    y: finite(input.y, 0),
    zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, finite(input.zoom, 1))),
  };
}

export function sanitizeBoard(input: unknown): Board {
  if (!isRecord(input)) throw new Error("Not a ProvenBoard file");
  if (input.v !== 1) throw new Error("Unsupported board version");
  if (input.type !== "board") throw new Error("Not a board");
  const board = blankBoard(clip(input.title, 200) || "Untitled board");
  board.camera = sanitizeCamera(input.camera);
  const seen = new Set<string>();
  const objects = Array.isArray(input.objects) ? input.objects : [];
  for (const item of objects) {
    const obj = sanitizeObject(item);
    if (!obj || seen.has(obj.id)) continue;
    seen.add(obj.id);
    board.objects.push(obj);
  }
  const ids = new Set(board.objects.map((obj) => obj.id));
  for (const obj of board.objects) {
    if (obj.frameId && !ids.has(obj.frameId)) delete obj.frameId;
    if (obj.type === "connector") {
      if (obj.from.t === "anchor" && !ids.has(obj.from.id)) obj.from = { t: "point", x: obj.x, y: obj.y };
      if (obj.to.t === "anchor" && !ids.has(obj.to.id)) obj.to = { t: "point", x: obj.x + obj.w, y: obj.y + obj.h };
    }
  }
  const sessions = Array.isArray(input.voteSessions) ? input.voteSessions : [];
  const seenSessions = new Set<string>();
  const voteSessions: VoteSession[] = [];
  for (const item of sessions) {
    const session = sanitizeVoteSession(item);
    if (!session || seenSessions.has(session.id)) continue;
    seenSessions.add(session.id);
    voteSessions.push(session);
  }
  if (voteSessions.length) board.voteSessions = voteSessions;
  const freezes = Array.isArray(input.freezes) ? input.freezes : [];
  const seenFreezes = new Set<string>();
  const cleanFreezes: BoardFreeze[] = [];
  for (const item of freezes) {
    const freeze = sanitizeFreeze(item);
    if (!freeze || seenFreezes.has(freeze.id)) continue;
    seenFreezes.add(freeze.id);
    cleanFreezes.push(freeze);
  }
  if (cleanFreezes.length) board.freezes = cleanFreezes;
  if (input.lockedByOwner === true) board.lockedByOwner = true;
  const pieceCid = clip(input.pieceCid, 200);
  if (pieceCid) board.pieceCid = pieceCid;
  return board;
}

export function sanitizeSnapshot(input: unknown): BoardSnapshot | null {
  if (!isRecord(input)) return null;
  const title = clip(input.title, 200) || "Untitled board";
  const objects: BoardObject[] = [];
  const seen = new Set<string>();
  const raw = Array.isArray(input.objects) ? input.objects : [];
  for (const item of raw) {
    const obj = sanitizeObject(item);
    if (!obj || seen.has(obj.id)) continue;
    seen.add(obj.id);
    const copy = { ...obj };
    delete copy.votes;
    objects.push(copy);
  }
  return { title, objects };
}

export function sanitizeFreeze(input: unknown): BoardFreeze | null {
  if (!isRecord(input)) return null;
  const id = clip(input.id, 80);
  const signer = clip(input.signer, 80);
  const method: FreezeMethod | null = input.method === "passkey" ? "passkey" : input.method === "wallet" ? "wallet" : null;
  const timestamp = finite(input.timestamp, NaN);
  const purpose = clip(input.purpose, 200);
  const contentHash = clip(input.contentHash, 80).toLowerCase();
  const pieceCid = clip(input.pieceCid, 200);
  const message = typeof input.message === "string" ? input.message.replace(/\u0000/g, "").slice(0, 4000) : "";
  const signature = clip(input.signature, 200);
  const snapshot = sanitizeSnapshot(input.snapshot);
  if (!id || !signer || !method || !Number.isFinite(timestamp) || !purpose || !contentHash || !message || !signature || !snapshot) {
    return null;
  }
  const freeze: BoardFreeze = { id, signer, method, timestamp, purpose, contentHash, pieceCid, message, signature, snapshot };
  const name = clip(input.name, 40);
  if (name) freeze.name = name;
  return freeze;
}

export function parseBoard(raw: string): Board {
  return sanitizeBoard(JSON.parse(raw) as unknown);
}

export function parseBoardFile(raw: string): Board {
  const parsed: unknown = JSON.parse(raw);
  if (isRecord(parsed) && parsed.board) {
    const board = sanitizeBoard(parsed.board);
    if (typeof parsed.title === "string" && parsed.title.trim()) board.title = clip(parsed.title, 200);
    return board;
  }
  return sanitizeBoard(parsed);
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  const rec = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec).sort()) {
    if (rec[key] === undefined) continue;
    out[key] = stable(rec[key]);
  }
  return out;
}

function objectsForHash(objects: BoardObject[]): BoardObject[] {
  return objects.map((obj) => {
    if (!obj.votes) return obj;
    const copy = { ...obj };
    delete copy.votes;
    return copy;
  });
}

/** Canonical JSON with sorted keys and objects ordered by z then id. Ready for freeze hashing. Votes stay off the hash. */
export function canonicalBoard(board: Board): string {
  const clean = sanitizeBoard(board);
  const objects = objectsForHash([...clean.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id)));
  return JSON.stringify(stable({ v: 1, type: "board", title: clean.title, camera: clean.camera, objects }));
}

export function serializeBoard(board: Board): string {
  const clean = sanitizeBoard(board);
  const objects = [...clean.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  const payload: Record<string, unknown> = { v: 1, type: "board", title: clean.title, camera: clean.camera, objects };
  if (clean.voteSessions?.length) payload.voteSessions = clean.voteSessions;
  if (clean.freezes?.length) payload.freezes = clean.freezes;
  if (clean.lockedByOwner) payload.lockedByOwner = true;
  if (clean.pieceCid) payload.pieceCid = clean.pieceCid;
  return JSON.stringify(stable(payload));
}

export function sanitizeBoardThread(input: unknown): BoardThread | null {
  const thread = sanitizeThread(input);
  if (!thread || !isRecord(input)) return null;
  const raw = isRecord(input.anchor) ? input.anchor : input;
  const x = finite(raw.x, 0);
  const y = finite(raw.y, 0);
  const obj = clip(raw.obj, 80) || undefined;
  const frame = clip(raw.frame, 80) || undefined;
  return { ...thread, anchor: { x, y, ...(obj ? { obj } : {}), ...(frame ? { frame } : {}) } };
}

export function validateBoard(input: unknown): { ok: true; board: Board } | { ok: false; error: string } {
  try {
    return { ok: true, board: sanitizeBoard(input) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid board" };
  }
}

export class BoardHistory {
  private undoStack: Board[] = [];
  private redoStack: Board[] = [];

  push(board: Board): void {
    this.undoStack.push(cloneBoard(board));
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack = [];
  }

  undo(current: Board): Board | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(cloneBoard(current));
    return prev;
  }

  redo(current: Board): Board | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(cloneBoard(current));
    return next;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
