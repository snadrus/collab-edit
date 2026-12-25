/** Smart connector anchors, snapping, and re-routing. */

import {
  ANCHORS,
  type AnchorName,
  type Board,
  type BoardObject,
  type ConnectorEnd,
  type ConnectorObject,
  type Point,
  findObject,
  pointsBounds,
} from "./model.ts";

export const SNAP_RADIUS = 18;

export function isAnchorTarget(obj: BoardObject): boolean {
  return obj.type === "sticky" || obj.type === "shape" || obj.type === "text" || obj.type === "image" || obj.type === "frame";
}

export function anchorPoint(obj: BoardObject, anchor: AnchorName): Point {
  const cx = obj.x + obj.w / 2;
  const cy = obj.y + obj.h / 2;
  if (anchor === "top") return { x: cx, y: obj.y };
  if (anchor === "right") return { x: obj.x + obj.w, y: cy };
  if (anchor === "bottom") return { x: cx, y: obj.y + obj.h };
  if (anchor === "left") return { x: obj.x, y: cy };
  return { x: cx, y: cy };
}

export function allAnchors(obj: BoardObject): { anchor: AnchorName; point: Point }[] {
  return ANCHORS.map((anchor) => ({ anchor, point: anchorPoint(obj, anchor) }));
}

export function resolveEnd(board: Board, end: ConnectorEnd): Point {
  if (end.t === "point") return { x: end.x, y: end.y };
  const obj = findObject(board, end.id);
  if (!obj) return { x: 0, y: 0 };
  return anchorPoint(obj, end.anchor);
}

export function nearestAnchor(
  board: Board,
  point: Point,
  opts?: { excludeId?: string; radius?: number },
): { id: string; anchor: AnchorName; point: Point; dist: number } | null {
  const radius = opts?.radius ?? SNAP_RADIUS;
  let best: { id: string; anchor: AnchorName; point: Point; dist: number } | null = null;
  for (const obj of board.objects) {
    if (!isAnchorTarget(obj) || obj.id === opts?.excludeId) continue;
    for (const item of allAnchors(obj)) {
      const dist = Math.hypot(item.point.x - point.x, item.point.y - point.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = { id: obj.id, anchor: item.anchor, point: item.point, dist };
      }
    }
  }
  return best;
}

export function snapEnd(board: Board, point: Point, excludeId?: string): ConnectorEnd {
  const hit = nearestAnchor(board, point, { excludeId });
  if (hit) return { t: "anchor", id: hit.id, anchor: hit.anchor };
  return { t: "point", x: point.x, y: point.y };
}

export function routeConnector(board: Board, connector: ConnectorObject): { from: Point; to: Point; path: Point[] } {
  const from = resolveEnd(board, connector.from);
  const to = resolveEnd(board, connector.to);
  return { from, to, path: [from, to] };
}

export function connectorBox(from: Point, to: Point, pad = 8): { x: number; y: number; w: number; h: number } {
  return pointsBounds([from, to], pad);
}

/** Recompute every connector's endpoints and bounding box after objects move or resize. */
export function rerouteConnectors(board: Board): void {
  for (const obj of board.objects) {
    if (obj.type !== "connector") continue;
    const routed = routeConnector(board, obj);
    const box = connectorBox(routed.from, routed.to);
    obj.x = box.x;
    obj.y = box.y;
    obj.w = box.w;
    obj.h = box.h;
  }
}

export function hitConnector(board: Board, connector: ConnectorObject, point: Point, slop = 8): boolean {
  const { from, to } = routeConnector(board, connector);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1) return Math.hypot(point.x - from.x, point.y - from.y) <= slop;
  let t = ((point.x - from.x) * dx + (point.y - from.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const px = from.x + t * dx;
  const py = from.y + t * dy;
  return Math.hypot(point.x - px, point.y - py) <= slop;
}
