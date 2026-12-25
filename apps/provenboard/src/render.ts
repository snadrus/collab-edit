/** Paint the infinite canvas, objects, connectors, selection, and minimap. */

import { authorInitials } from "./brainstorm.ts";
import { allAnchors, isAnchorTarget, routeConnector } from "./connectors.ts";
import { type Board, type BoardObject, type Camera, type Point, framesInOrder } from "./model.ts";
import { type VoteSession, eligibleForVote, objectVoteTotal, voterDotsOn } from "./voting.ts";

export interface VotePaint {
  session: VoteSession | null;
  canVote: boolean;
  selfSid: string;
  remaining: number;
  topIds: string[];
}

export function worldFromClient(viewport: HTMLElement, camera: Camera, clientX: number, clientY: number): Point {
  const rect = viewport.getBoundingClientRect();
  return {
    x: (clientX - rect.left - camera.x) / camera.zoom,
    y: (clientY - rect.top - camera.y) / camera.zoom,
  };
}

export function clientFromWorld(viewport: HTMLElement, camera: Camera, point: Point): Point {
  const rect = viewport.getBoundingClientRect();
  return {
    x: rect.left + camera.x + point.x * camera.zoom,
    y: rect.top + camera.y + point.y * camera.zoom,
  };
}

function shapeStyle(obj: BoardObject): string {
  if (obj.type !== "shape") return "";
  if (obj.shape === "ellipse") return "border-radius:50%;";
  if (obj.shape === "roundRect") return "border-radius:16px;";
  if (obj.shape === "diamond") return "clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%);";
  return "";
}

function objectEl(board: Board, obj: BoardObject, selected: boolean, editing: boolean, vote?: VotePaint | null): HTMLElement {
  const el = document.createElement("div");
  el.className = `obj ${obj.type}${selected ? " selected" : ""}${obj.locked ? " locked" : ""}`;
  el.dataset.objId = obj.id;
  el.dataset.objType = obj.type;
  el.dataset.x = String(Math.round(obj.x));
  el.dataset.y = String(Math.round(obj.y));
  el.dataset.z = String(obj.z);
  el.style.left = obj.x + "px";
  el.style.top = obj.y + "px";
  el.style.width = obj.w + "px";
  el.style.height = obj.h + "px";
  el.style.zIndex = String(obj.z);
  if (obj.type === "sticky") {
    el.style.background = obj.fill;
    el.dataset.fill = obj.fill;
    const body = document.createElement("div");
    body.className = "obj-text";
    body.contentEditable = editing ? "true" : "false";
    body.style.fontSize = obj.textSize + "px";
    body.textContent = obj.text;
    el.append(body);
    if (obj.author) {
      const who = document.createElement("div");
      who.className = "author";
      who.dataset.author = obj.author;
      who.title = obj.author;
      who.textContent = authorInitials(obj.author);
      el.append(who);
    }
  } else if (obj.type === "shape") {
    el.dataset.shape = obj.shape;
    el.style.background = obj.fill;
    el.style.border = `2px solid ${obj.stroke}`;
    el.style.cssText += shapeStyle(obj);
    const body = document.createElement("div");
    body.className = "obj-text";
    body.contentEditable = editing ? "true" : "false";
    body.style.fontSize = obj.textSize + "px";
    body.textContent = obj.text;
    el.append(body);
  } else if (obj.type === "text") {
    const body = document.createElement("div");
    body.className = "obj-text";
    body.contentEditable = editing ? "true" : "false";
    body.style.fontSize = obj.textSize + "px";
    body.style.color = obj.color;
    body.textContent = obj.text;
    el.append(body);
  } else if (obj.type === "frame") {
    el.dataset.frameOrder = String(obj.order);
    const label = document.createElement("div");
    label.className = "frame-label";
    label.textContent = obj.title;
    el.append(label);
  } else if (obj.type === "image") {
    const img = document.createElement("img");
    img.src = obj.src;
    img.alt = obj.alt;
    el.append(img);
  } else if (obj.type === "stroke") {
    el.dataset.strokeKind = obj.kind;
    el.style.pointerEvents = "none";
  } else if (obj.type === "connector") {
    const routed = routeConnector(board, obj);
    el.dataset.fromX = String(Math.round(routed.from.x));
    el.dataset.fromY = String(Math.round(routed.from.y));
    el.dataset.toX = String(Math.round(routed.to.x));
    el.dataset.toY = String(Math.round(routed.to.y));
    if (obj.from.t === "anchor") {
      el.dataset.fromId = obj.from.id;
      el.dataset.fromAnchor = obj.from.anchor;
    }
    if (obj.to.t === "anchor") {
      el.dataset.toId = obj.to.id;
      el.dataset.toAnchor = obj.to.anchor;
    }
    el.style.pointerEvents = "none";
    el.style.background = "transparent";
    el.style.border = "0";
  }
  if (selected && obj.type !== "connector" && obj.type !== "stroke") {
    for (const corner of ["nw", "ne", "sw", "se"]) {
      const handle = document.createElement("div");
      handle.className = "handle " + corner;
      handle.dataset.handle = corner;
      el.append(handle);
    }
  }
  if (vote?.session && eligibleForVote(board, obj, vote.session)) {
    const total = objectVoteTotal(obj, vote.session.id);
    const ended = vote.session.state === "ended";
    if (total > 0 || (vote.canVote && vote.session.state === "open")) {
      const badge = document.createElement("div");
      badge.className = "vote-badge";
      badge.dataset.voteCount = String(total);
      badge.textContent = String(total);
      el.append(badge);
    }
    if (vote.topIds.includes(obj.id) && (ended || total > 0)) {
      el.classList.add("vote-top");
      el.dataset.voteTop = "true";
    }
    if (vote.canVote && vote.session.state === "open") {
      const mine = voterDotsOn(obj, vote.session.id, vote.selfSid);
      const controls = document.createElement("div");
      controls.className = "vote-controls";
      const minus = document.createElement("button");
      minus.type = "button";
      minus.className = "vote-minus";
      minus.dataset.voteObj = obj.id;
      minus.dataset.voteDelta = "-1";
      minus.setAttribute("aria-label", "Remove vote");
      minus.textContent = "−";
      minus.disabled = mine <= 0;
      const plus = document.createElement("button");
      plus.type = "button";
      plus.className = "vote-plus";
      plus.dataset.voteObj = obj.id;
      plus.dataset.voteDelta = "1";
      plus.setAttribute("aria-label", "Add vote");
      plus.textContent = "+";
      plus.disabled = vote.remaining <= 0 && mine >= 0;
      controls.append(minus, plus);
      el.append(controls);
    }
  }
  return el;
}

function svgLayer(board: Board, preview?: { from: Point; to: Point } | null, strokePreview?: { points: Point[]; color: string; width: number; marker: boolean } | null): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "ink-layer");
  svg.style.cssText = "position:absolute;left:0;top:0;overflow:visible;pointer-events:none;";
  const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
  defs.innerHTML = `<marker id="board-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#202124"/></marker>`;
  svg.append(defs);
  for (const obj of board.objects) {
    if (obj.type === "stroke") {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", obj.points.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" "));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", obj.color);
      path.setAttribute("stroke-width", String(obj.width));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      if (obj.kind === "marker") path.setAttribute("opacity", "0.45");
      path.dataset.objId = obj.id;
      svg.append(path);
    }
    if (obj.type === "connector") {
      const { from, to } = routeConnector(board, obj);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(from.x));
      line.setAttribute("y1", String(from.y));
      line.setAttribute("x2", String(to.x));
      line.setAttribute("y2", String(to.y));
      line.setAttribute("stroke", obj.stroke);
      line.setAttribute("stroke-width", "2");
      if (obj.arrow) line.setAttribute("marker-end", "url(#board-arrow)");
      line.dataset.objId = obj.id;
      svg.append(line);
      if (obj.label) {
        const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
        text.setAttribute("x", String((from.x + to.x) / 2));
        text.setAttribute("y", String((from.y + to.y) / 2 - 6));
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("font-size", "12");
        text.textContent = obj.label;
        svg.append(text);
      }
    }
  }
  if (preview) {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", String(preview.from.x));
    line.setAttribute("y1", String(preview.from.y));
    line.setAttribute("x2", String(preview.to.x));
    line.setAttribute("y2", String(preview.to.y));
    line.setAttribute("stroke", "#0b57d0");
    line.setAttribute("stroke-width", "2");
    line.setAttribute("stroke-dasharray", "4 3");
    svg.append(line);
  }
  if (strokePreview && strokePreview.points.length) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", strokePreview.points.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" "));
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", strokePreview.color);
    path.setAttribute("stroke-width", String(strokePreview.width));
    path.setAttribute("stroke-linecap", "round");
    if (strokePreview.marker) path.setAttribute("opacity", "0.45");
    svg.append(path);
  }
  return svg;
}

export function renderWorld(opts: {
  world: HTMLElement;
  board: Board;
  camera: Camera;
  selection: string[];
  editingId: string | null;
  showAnchors: boolean;
  connectorPreview?: { from: Point; to: Point } | null;
  strokePreview?: { points: Point[]; color: string; width: number; marker: boolean } | null;
  vote?: VotePaint | null;
}): void {
  const { world, board, camera, selection, editingId, showAnchors } = opts;
  world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
  world.replaceChildren();
  world.append(svgLayer(board, opts.connectorPreview, opts.strokePreview));
  const selected = new Set(selection);
  const objects = [...board.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  for (const obj of objects) {
    if (obj.type === "stroke") continue;
    world.append(objectEl(board, obj, selected.has(obj.id), editingId === obj.id, opts.vote));
  }
  if (showAnchors) {
    for (const obj of board.objects) {
      if (!isAnchorTarget(obj)) continue;
      for (const item of allAnchors(obj)) {
        const dot = document.createElement("div");
        dot.className = "anchor-dot";
        dot.dataset.anchorId = obj.id;
        dot.dataset.anchor = item.anchor;
        dot.style.left = item.point.x + "px";
        dot.style.top = item.point.y + "px";
        world.append(dot);
      }
    }
  }
}

export function renderFrames(list: HTMLElement, board: Board, activeId: string | null): void {
  list.replaceChildren();
  const frames = framesInOrder(board);
  if (!frames.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No frames yet";
    list.append(empty);
    return;
  }
  for (const frame of frames) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "frame-item" + (frame.id === activeId ? " on" : "");
    btn.dataset.frameId = frame.id;
    btn.textContent = `${frame.order}. ${frame.title}`;
    list.append(btn);
  }
}

export function renderMinimap(canvas: HTMLCanvasElement, board: Board, camera: Camera, viewW: number, viewH: number): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  const objs = board.objects;
  if (!objs.length) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const obj of objs) {
    minX = Math.min(minX, obj.x);
    minY = Math.min(minY, obj.y);
    maxX = Math.max(maxX, obj.x + obj.w);
    maxY = Math.max(maxY, obj.y + obj.h);
  }
  const pad = 40;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  const sx = w / Math.max(1, maxX - minX);
  const sy = h / Math.max(1, maxY - minY);
  const s = Math.min(sx, sy);
  for (const obj of objs) {
    ctx.fillStyle = obj.type === "sticky" ? (obj.fill || "#fde293") : obj.type === "frame" ? "#e8eaed" : "#dadce0";
    ctx.fillRect((obj.x - minX) * s, (obj.y - minY) * s, Math.max(2, obj.w * s), Math.max(2, obj.h * s));
  }
  const vx = (-camera.x / camera.zoom - minX) * s;
  const vy = (-camera.y / camera.zoom - minY) * s;
  const vw = (viewW / camera.zoom) * s;
  const vh = (viewH / camera.zoom) * s;
  ctx.strokeStyle = "#0b57d0";
  ctx.strokeRect(vx, vy, vw, vh);
}

export function fitCamera(bounds: { x: number; y: number; w: number; h: number }, viewW: number, viewH: number, pad = 48): Camera {
  const zoom = Math.max(0.1, Math.min(4, Math.min((viewW - pad * 2) / Math.max(1, bounds.w), (viewH - pad * 2) / Math.max(1, bounds.h))));
  return {
    zoom,
    x: (viewW - bounds.w * zoom) / 2 - bounds.x * zoom,
    y: (viewH - bounds.h * zoom) / 2 - bounds.y * zoom,
  };
}
