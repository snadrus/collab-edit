/** Tool names, hit testing, and object creation helpers for the canvas. */

import { hitConnector, snapEnd } from "./connectors.ts";
import {
  type Board,
  type BoardObject,
  type ConnectorEnd,
  type Point,
  type ShapeKind,
  type StrokeKind,
  findObject,
  makeConnector,
  makeFrame,
  makeShape,
  makeSticky,
  makeStroke,
  makeText,
  nextZ,
} from "./model.ts";

export type Tool =
  | "select"
  | "hand"
  | "sticky"
  | "rect"
  | "roundRect"
  | "ellipse"
  | "diamond"
  | "connector"
  | "pen"
  | "marker"
  | "text"
  | "frame"
  | "image"
  | "laser"
  | "comment";

export const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  h: "hand",
  s: "sticky",
  r: "rect",
  o: "ellipse",
  d: "diamond",
  c: "connector",
  p: "pen",
  m: "marker",
  t: "text",
  f: "frame",
  l: "laser",
};

export function isShapeTool(tool: Tool): tool is "rect" | "roundRect" | "ellipse" | "diamond" {
  return tool === "rect" || tool === "roundRect" || tool === "ellipse" || tool === "diamond";
}

export function hitObject(board: Board, point: Point): BoardObject | null {
  const objects = [...board.objects].sort((a, b) => b.z - a.z || b.id.localeCompare(a.id));
  for (const obj of objects) {
    if (obj.type === "connector") {
      if (hitConnector(board, obj, point)) return obj;
      continue;
    }
    if (obj.type === "stroke") {
      if (point.x >= obj.x && point.y >= obj.y && point.x <= obj.x + obj.w && point.y <= obj.y + obj.h) return obj;
      continue;
    }
    if (point.x >= obj.x && point.y >= obj.y && point.x <= obj.x + obj.w && point.y <= obj.y + obj.h) return obj;
  }
  return null;
}

export function placeSticky(board: Board, point: Point, author?: string): BoardObject {
  const obj = makeSticky(point.x - 90, point.y - 90, nextZ(board), "", author);
  board.objects.push(obj);
  return obj;
}

export function placeShape(board: Board, shape: ShapeKind, point: Point): BoardObject {
  const obj = makeShape(shape, point.x - 80, point.y - 50, nextZ(board));
  board.objects.push(obj);
  return obj;
}

export function placeText(board: Board, point: Point): BoardObject {
  const obj = makeText(point.x, point.y, nextZ(board), "Text");
  board.objects.push(obj);
  return obj;
}

export function finishStroke(board: Board, kind: StrokeKind, points: Point[], color: string): BoardObject | null {
  if (points.length < 2) return null;
  const obj = makeStroke(kind, points, nextZ(board), color);
  board.objects.push(obj);
  return obj;
}

export function finishFrame(board: Board, a: Point, b: Point): BoardObject {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const w = Math.max(80, Math.abs(b.x - a.x));
  const h = Math.max(80, Math.abs(b.y - a.y));
  const order = board.objects.filter((obj) => obj.type === "frame").length + 1;
  const frame = makeFrame(x, y, w, h, 0, order);
  board.objects.push(frame);
  return frame;
}

export function finishConnector(board: Board, from: Point, to: Point): BoardObject {
  const start: ConnectorEnd = snapEnd(board, from);
  const end: ConnectorEnd = snapEnd(board, to, start.t === "anchor" ? start.id : undefined);
  const obj = makeConnector(start, end, nextZ(board));
  board.objects.push(obj);
  return obj;
}

export function resizeObject(obj: BoardObject, handle: string, point: Point): void {
  if (obj.locked || obj.type === "connector" || obj.type === "stroke") return;
  let { x, y, w, h } = obj;
  const right = x + w;
  const bottom = y + h;
  if (handle.includes("w")) {
    x = Math.min(point.x, right - 24);
    w = right - x;
  }
  if (handle.includes("e")) w = Math.max(24, point.x - x);
  if (handle.includes("n")) {
    y = Math.min(point.y, bottom - 24);
    h = bottom - y;
  }
  if (handle.includes("s")) h = Math.max(24, point.y - y);
  obj.x = x;
  obj.y = y;
  obj.w = w;
  obj.h = h;
}

export function objectById(board: Board, id: string | null): BoardObject | undefined {
  return id ? findObject(board, id) : undefined;
}
