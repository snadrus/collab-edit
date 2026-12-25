/** Quick sticky capture, author initials, and labeled sticky clusters. */

import {
  type Board,
  type FrameObject,
  type Point,
  type StickyObject,
  contentBounds,
  findObject,
  groupIntoFrame,
  makeSticky,
  nextZ,
} from "./model.ts";

export const STICKY_GAP = 16;
export const STICKY_SIZE = 180;

/** Initials shown on a sticky. "Ada Lovelace" → "AL", "Owner" → "O". */
export function authorInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return parts.map((part) => part[0]!.toUpperCase()).join("");
}

export function dropSticky(board: Board, point: Point, author?: string): StickyObject {
  const sticky = makeSticky(point.x - STICKY_SIZE / 2, point.y - STICKY_SIZE / 2, nextZ(board), "", author);
  board.objects.push(sticky);
  return sticky;
}

/** Place the next sticky immediately to the right of the one just committed. */
export function nextStickyBeside(board: Board, current: StickyObject, author?: string): StickyObject {
  const sticky = makeSticky(current.x + current.w + STICKY_GAP, current.y, nextZ(board), "", author || current.author);
  if (current.frameId) sticky.frameId = current.frameId;
  board.objects.push(sticky);
  return sticky;
}

export function stickiesOf(board: Board, ids: string[]): StickyObject[] {
  return ids
    .map((id) => findObject(board, id))
    .filter((obj): obj is StickyObject => !!obj && obj.type === "sticky");
}

/** Arrange selected stickies in a compact grid, then wrap them in a labeled cluster frame. */
export function clusterStickies(board: Board, ids: string[], title = "Cluster"): FrameObject | null {
  const stickies = stickiesOf(board, ids).filter((obj) => !obj.locked);
  if (stickies.length < 2) return null;
  stickies.sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
  const bounds = contentBounds(
    board,
    stickies.map((obj) => obj.id),
  );
  if (!bounds) return null;
  const cols = Math.max(1, Math.ceil(Math.sqrt(stickies.length)));
  const originX = bounds.x;
  const originY = bounds.y;
  stickies.forEach((sticky, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    sticky.x = originX + col * (STICKY_SIZE + STICKY_GAP);
    sticky.y = originY + row * (STICKY_SIZE + STICKY_GAP);
    sticky.w = STICKY_SIZE;
    sticky.h = STICKY_SIZE;
  });
  return groupIntoFrame(
    board,
    stickies.map((obj) => obj.id),
    title.trim() || "Cluster",
  );
}
