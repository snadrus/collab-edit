/** Live cursors, selection halos, drag/stroke previews, and laser trails. Never persisted. */

import { clientFromWorld } from "./render.ts";
import { type Board, type Camera, type Point, findObject } from "./model.ts";
import { pinWorld } from "./sync.ts";
import type { BoardThread } from "./model.ts";
import type { ChatBubble, FloatReact } from "./workshop.ts";

export interface PeerPresence {
  sid: string;
  name: string;
  color: string;
  x: number;
  y: number;
  view: { x: number; y: number; zoom: number };
  tool: string;
  selection: string[];
  editing: string | null;
  role?: string;
  follow?: string | null;
}

export interface PeerPreview {
  sid: string;
  name: string;
  color: string;
  kind: "drag" | "resize" | "stroke" | "connector";
  ids: string[];
  data: unknown;
}

export interface LaserTrail {
  sid: string;
  color: string;
  points: { x: number; y: number; at: number }[];
  active: boolean;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function phoneLayout(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches;
}

export function renderPresence(opts: {
  overlay: HTMLElement;
  viewport: HTMLElement;
  camera: Camera;
  board: Board;
  peers: PeerPresence[];
  previews: PeerPreview[];
  lasers: LaserTrail[];
  threads: BoardThread[];
  selfSid: string;
  chats?: ChatBubble[];
  reacts?: FloatReact[];
  selfChat?: ChatBubble | null;
}): void {
  const { overlay, viewport, camera, board, peers, previews, lasers, threads } = opts;
  overlay.replaceChildren();
  const phone = phoneLayout();

  for (const peer of peers) {
    if (peer.sid === opts.selfSid) continue;
    const screen = clientFromWorld(viewport, camera, { x: peer.x, y: peer.y });
    const cursor = document.createElement("div");
    cursor.className = "peer-cursor";
    cursor.dataset.sid = peer.sid;
    cursor.dataset.peerTool = peer.tool || "select";
    cursor.style.left = screen.x - viewport.getBoundingClientRect().left + "px";
    cursor.style.top = screen.y - viewport.getBoundingClientRect().top + "px";
    cursor.style.setProperty("--peer", peer.color);
    const pointer = document.createElement("div");
    pointer.className = "peer-pointer";
    pointer.style.borderTopColor = peer.color;
    const label = document.createElement("div");
    label.className = "peer-label";
    label.style.background = peer.color;
    const who = document.createElement("span");
    who.className = "peer-name";
    who.textContent = phone ? initials(peer.name) : peer.name;
    const badge = document.createElement("span");
    badge.className = "peer-tool";
    badge.dataset.toolBadge = peer.tool || "select";
    badge.textContent = peer.tool || "select";
    label.append(who, badge);
    cursor.append(pointer, label);
    overlay.append(cursor);

    for (const id of peer.selection || []) {
      const obj = findObject(board, id);
      if (!obj) continue;
      const halo = document.createElement("div");
      halo.className = "peer-halo";
      halo.dataset.sid = peer.sid;
      halo.dataset.haloId = id;
      const tl = clientFromWorld(viewport, camera, { x: obj.x, y: obj.y });
      halo.style.left = tl.x - viewport.getBoundingClientRect().left + "px";
      halo.style.top = tl.y - viewport.getBoundingClientRect().top + "px";
      halo.style.width = obj.w * camera.zoom + "px";
      halo.style.height = obj.h * camera.zoom + "px";
      halo.style.borderColor = peer.color;
      const tag = document.createElement("div");
      tag.className = "peer-halo-name";
      tag.style.background = peer.color;
      tag.textContent = phone ? initials(peer.name) : peer.name;
      halo.append(tag);
      overlay.append(halo);
    }
  }

  for (const preview of previews) {
    paintPreview(overlay, viewport, camera, board, preview);
  }

  const now = Date.now();
  for (const laser of lasers) {
    const live = laser.points.filter((pt) => now - pt.at < 900);
    laser.points = live;
    if (!live.length) continue;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("laser-trail");
    svg.dataset.sid = laser.sid;
    svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;";
    const rect = viewport.getBoundingClientRect();
    const d = live
      .map((pt, i) => {
        const screen = clientFromWorld(viewport, camera, pt);
        return `${i ? "L" : "M"} ${screen.x - rect.left} ${screen.y - rect.top}`;
      })
      .join(" ");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", laser.color);
    path.setAttribute("stroke-width", "4");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("opacity", laser.active ? "0.9" : "0.45");
    svg.append(path);
    overlay.append(svg);
  }

  for (const thread of threads) {
    if (thread.resolved) continue;
    const hostId = thread.anchor.obj || thread.anchor.frame;
    const host = hostId ? findObject(board, hostId) : undefined;
    const world = host ? { x: host.x + host.w, y: host.y } : pinWorld(board, thread.anchor);
    const screen = clientFromWorld(viewport, camera, world);
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "comment-pin";
    pin.dataset.threadId = thread.id;
    pin.dataset.objId = thread.anchor.obj || "";
    pin.style.left = screen.x - viewport.getBoundingClientRect().left + "px";
    pin.style.top = screen.y - viewport.getBoundingClientRect().top + "px";
    pin.style.background = thread.color;
    pin.title = thread.name + ": " + thread.text;
    pin.textContent = "💬";
    overlay.append(pin);
  }

  const chats = [...(opts.chats || [])];
  if (opts.selfChat && opts.selfChat.until > now) chats.push(opts.selfChat);
  for (const chat of chats) {
    if (chat.until <= now) continue;
    const screen = clientFromWorld(viewport, camera, { x: chat.x, y: chat.y });
    const bubble = document.createElement("div");
    bubble.className = "cursor-chat";
    bubble.dataset.sid = chat.sid;
    bubble.style.left = screen.x - viewport.getBoundingClientRect().left + 14 + "px";
    bubble.style.top = screen.y - viewport.getBoundingClientRect().top - 28 + "px";
    bubble.style.borderColor = chat.color;
    bubble.textContent = chat.text;
    overlay.append(bubble);
  }

  for (const react of opts.reacts || []) {
    if (react.until <= now) continue;
    const screen = clientFromWorld(viewport, camera, { x: react.x, y: react.y });
    const el = document.createElement("div");
    el.className = "float-react";
    el.dataset.sid = react.sid;
    el.dataset.emoji = react.emoji;
    el.style.left = screen.x - viewport.getBoundingClientRect().left + "px";
    el.style.top = screen.y - viewport.getBoundingClientRect().top + "px";
    el.textContent = react.emoji;
    overlay.append(el);
  }
}

function paintPreview(overlay: HTMLElement, viewport: HTMLElement, camera: Camera, board: Board, preview: PeerPreview): void {
  const rect = viewport.getBoundingClientRect();
  const data = preview.data && typeof preview.data === "object" ? (preview.data as Record<string, unknown>) : {};
  if (preview.kind === "drag" || preview.kind === "resize") {
    const dx = typeof data.dx === "number" ? data.dx : 0;
    const dy = typeof data.dy === "number" ? data.dy : 0;
    for (const id of preview.ids) {
      const obj = findObject(board, id);
      if (!obj) continue;
      const x = preview.kind === "resize" && typeof data.x === "number" ? data.x : obj.x + dx;
      const y = preview.kind === "resize" && typeof data.y === "number" ? data.y : obj.y + dy;
      const w = preview.kind === "resize" && typeof data.w === "number" ? data.w : obj.w;
      const h = preview.kind === "resize" && typeof data.h === "number" ? data.h : obj.h;
      const ghost = document.createElement("div");
      ghost.className = "peer-preview";
      ghost.dataset.sid = preview.sid;
      ghost.dataset.kind = preview.kind;
      ghost.dataset.previewId = id;
      const tl = clientFromWorld(viewport, camera, { x, y });
      ghost.style.left = tl.x - rect.left + "px";
      ghost.style.top = tl.y - rect.top + "px";
      ghost.style.width = w * camera.zoom + "px";
      ghost.style.height = h * camera.zoom + "px";
      ghost.style.borderColor = preview.color;
      overlay.append(ghost);
    }
    return;
  }
  if (preview.kind === "stroke") {
    const points = Array.isArray(data.points) ? (data.points as Point[]) : [];
    if (points.length < 1) return;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("peer-stroke-preview");
    svg.dataset.sid = preview.sid;
    svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;";
    const d = points
      .map((pt, i) => {
        const screen = clientFromWorld(viewport, camera, pt);
        return `${i ? "L" : "M"} ${screen.x - rect.left} ${screen.y - rect.top}`;
      })
      .join(" ");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", preview.color);
    path.setAttribute("stroke-width", String((typeof data.width === "number" ? data.width : 3) * camera.zoom));
    path.setAttribute("stroke-linecap", "round");
    svg.append(path);
    overlay.append(svg);
    return;
  }
  if (preview.kind === "connector") {
    const from = data.from && typeof data.from === "object" ? (data.from as Point) : null;
    const to = data.to && typeof data.to === "object" ? (data.to as Point) : null;
    if (!from || !to) return;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("peer-connector-preview");
    svg.dataset.sid = preview.sid;
    svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;";
    const a = clientFromWorld(viewport, camera, from);
    const b = clientFromWorld(viewport, camera, to);
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", String(a.x - rect.left));
    line.setAttribute("y1", String(a.y - rect.top));
    line.setAttribute("x2", String(b.x - rect.left));
    line.setAttribute("y2", String(b.y - rect.top));
    line.setAttribute("stroke", preview.color);
    line.setAttribute("stroke-width", "2");
    line.setAttribute("stroke-dasharray", "4 3");
    svg.append(line);
    overlay.append(svg);
  }
}

export function pushLaser(trail: LaserTrail, point: Point, active: boolean): void {
  trail.active = active;
  if (active) trail.points.push({ x: point.x, y: point.y, at: Date.now() });
  if (trail.points.length > 40) trail.points.splice(0, trail.points.length - 40);
}
