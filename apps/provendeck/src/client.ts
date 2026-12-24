import { restoreDoc } from "../../../src/shared/doc.ts";
import { loadRecord, saveRecord } from "../../../p2p/src/idb.ts";
import { hostBase, routePath, shareLink } from "../../../p2p/src/host-base.ts";
import { appendRoleShareRows, liveShareLink, roleTokenFromHash } from "../../../p2p/src/roles.ts";
import { hexAlpha } from "../../../packages/core/src/palette.ts";
import { DeckClient } from "./sync.ts";
import type { DeckThread } from "./model.ts";
import {
  type Deck,
  type DeckObject,
  type Layout,
  type ShapeKind,
  applyLayout,
  blankDeck,
  cellKey,
  cloneDeck,
  emptyText,
  makeSlide,
  newId,
  parseDeck,
  sanitizeDeckThread,
  serializeDeck,
  templateDeck,
  textPlain,
  type TemplateName,
} from "./model.ts";
import { type DeckOp, apply, insertDelta, invert, moveSlideOp } from "./ot.ts";
import { type FidelityReport, exportPptx, importPptx } from "./pptx.ts";
import { exportPdf } from "./pdf.ts";
import { type PresentApi, mountPresent } from "./present.ts";

const STORE_KEY = "deck:local";
const SID = sessionStorage.getItem("provendeck-sid") || crypto.randomUUID().replace(/-/g, "").slice(0, 16);
sessionStorage.setItem("provendeck-sid", SID);

const MAX_BYTES = 1_200_000;
const MAX_EDGE = 1600;

let deck: Deck = blankDeck();
let slideIndex = 0;
let selectedId: string | null = null;
let zoom = 1;
let undoStack: DeckOp[][] = [];
let redoStack: DeckOp[][] = [];
let saveTimer = 0;
let editing = false;
let role: "edit" | "comment" | "view" = "edit";
let live = false;
let owner = false;
let selfColor = "#188038";
let selfName = "Guest";
let ws: WebSocket | null = null;
let client: DeckClient | null = null;
let threads: DeckThread[] = [];
let remotes: { sid: string; name: string; color: string; slide: string; obj: string | null }[] = [];
let deckId = "";
let liveReady = false;
let fidelity: FidelityReport | null = null;
let present: PresentApi | null = null;

function deckW(): number {
  return deck.size.w;
}

function deckH(): number {
  return deck.size.h;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

function phone(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

function canEdit(): boolean {
  return role === "edit";
}

function canComment(): boolean {
  return role === "edit" || role === "comment";
}

function displayName(): string {
  try {
    return (localStorage.getItem("fifolders:display-name") || "").trim().slice(0, 40) || (owner ? "Owner" : "Guest");
  } catch {
    return owner ? "Owner" : "Guest";
  }
}

function roomId(): string {
  const path = routePath();
  const match = path.match(/^\/d\/([^/]+)\/?$/);
  return match ? match[1] : "";
}

function send(msg: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function sendSel(): void {
  if (!live) return;
  send({ t: "sel", slide: slide().id, obj: selectedId });
}

function slide() {
  return deck.slides[slideIndex] || deck.slides[0];
}

function selected(): DeckObject | undefined {
  return slide().objects.find((obj) => obj.id === selectedId);
}

function setStatus(text: string): void {
  $("#status").textContent = text;
}

function announce(text: string): void {
  $("#live").textContent = text;
}

async function persist(): Promise<void> {
  setStatus("Saving…");
  const payload = { ...deck, ...(threads.length ? { threads } : {}) };
  if (live && deckId) {
    // The owner hub persists the shared file, including role tokens. A guest copy never keeps those tokens.
    if (!owner) {
      await saveRecord({
        key: "deck:" + deckId,
        kind: "deck",
        id: deckId,
        title: deck.title,
        updated: Date.now(),
        rev: client?.rev || 0,
        data: { title: deck.title, rev: client?.rev || 0, deck: payload, threads },
      });
    }
    setStatus(owner ? "Saved on this device" : "Live");
    return;
  }
  await saveRecord({
    key: STORE_KEY,
    kind: "deck",
    id: "local",
    title: deck.title,
    updated: Date.now(),
    rev: 0,
    data: payload,
  });
  setStatus("Saved on this device");
}

function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void persist(), 200);
}

function commit(ops: DeckOp[], recordUndo = true, redraw = true): void {
  if (!ops.length || !canEdit()) return;
  if (recordUndo) {
    undoStack.push(invert(deck, ops));
    redoStack = [];
  }
  if (live && client) {
    const wire = client.push(ops);
    deck = client.view();
    if (wire) send({ t: "op", reqId: wire.reqId, rev: wire.baseRev, ops: wire.delta.ops, delta: wire.delta });
  } else {
    deck = apply(deck, ops);
  }
  if (slideIndex >= deck.slides.length) slideIndex = deck.slides.length - 1;
  if (redraw) render();
  scheduleSave();
}

function undo(): void {
  if (!canEdit()) return;
  const ops = undoStack.pop();
  if (!ops) return;
  redoStack.push(invert(deck, ops));
  commit(ops, false);
}

function redo(): void {
  if (!canEdit()) return;
  const ops = redoStack.pop();
  if (!ops) return;
  undoStack.push(invert(deck, ops));
  commit(ops, false);
}

function maxZ(): number {
  return slide().objects.reduce((n, obj) => Math.max(n, obj.z), 0);
}

function minZ(): number {
  return slide().objects.reduce((n, obj) => Math.min(n, obj.z), 0);
}

function placeholderLabel(role?: string): string {
  if (role === "title") return "Click to add title";
  if (role === "subtitle") return "Click to add subtitle";
  if (role === "body") return "Click to add body";
  if (role === "left") return "Click to add text";
  if (role === "right") return "Click to add text";
  return "";
}

function objText(obj: DeckObject): string {
  if (obj.type === "text") return textPlain(obj.text);
  if (obj.type === "shape") return textPlain(obj.text);
  return "";
}

function replaceTextOps(obj: DeckObject, next: string, slideId = slide().id): DeckOp[] {
  const current = objText(obj);
  if (current === next) return [];
  const target = obj.type === "shape" ? { kind: "shape" as const, objId: obj.id } : { kind: "obj" as const, objId: obj.id };
  const before = restoreDoc(obj.type === "text" ? obj.text : obj.type === "shape" ? obj.text || emptyText() : emptyText());
  const ops: DeckOp[] = [];
  if (before.text.length > 1) {
    ops.push({ t: "text:op", slideId, target, delta: { ops: [{ t: "d", n: before.text.length - 1 }] }, sid: SID });
  }
  if (next) ops.push({ t: "text:op", slideId, target, delta: insertDelta(next, 0), sid: SID });
  return ops;
}

function renderFilmstrip(): void {
  const strip = $("#filmstrip");
  strip.innerHTML = "";
  deck.slides.forEach((item, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "thumb" + (i === slideIndex ? " on" : "");
    btn.draggable = true;
    btn.dataset.index = String(i);
    btn.setAttribute("aria-label", "Slide " + (i + 1));
    btn.setAttribute("aria-current", i === slideIndex ? "true" : "false");
    const mini = document.createElement("div");
    mini.className = "mini";
    mini.style.background = item.bg?.startsWith("data:") ? deck.theme.bg : item.bg || deck.theme.bg;
    const title = item.objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    mini.textContent = title && title.type === "text" ? textPlain(title.text) || "Slide " + (i + 1) : "Slide " + (i + 1);
    const num = document.createElement("div");
    num.className = "num";
    num.textContent = String(i + 1) + (item.hidden ? " · hidden" : "");
    const faces = document.createElement("div");
    faces.className = "faces";
    for (const peer of remotes.filter((person) => person.slide === item.id)) {
      const face = document.createElement("span");
      face.className = "avatar";
      face.style.background = peer.color;
      face.title = peer.name;
      face.dataset.sid = peer.sid;
      face.textContent = (peer.name.trim()[0] || "?").toUpperCase();
      faces.append(face);
    }
    btn.append(mini, num, faces);
    const openSlide = () => {
      flushEditing();
      slideIndex = i;
      selectedId = null;
      render();
      sendSel();
    };
    btn.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      openSlide();
    });
    btn.addEventListener("click", () => {
      if (slideIndex !== i) openSlide();
    });
    btn.addEventListener("dragstart", (event) => {
      event.dataTransfer?.setData("text/plain", String(i));
    });
    btn.addEventListener("dragover", (event) => event.preventDefault());
    btn.addEventListener("drop", (event) => {
      event.preventDefault();
      const from = Number(event.dataTransfer?.getData("text/plain"));
      if (!Number.isFinite(from) || from === i) return;
      const moving = deck.slides[from];
      const op = moveSlideOp(deck, moving.id, i);
      if (op) commit([op]);
      slideIndex = i;
      render();
    });
    strip.append(btn);
  });
}

function fitCanvas(): void {
  const canvas = $("#canvas");
  const wrap = $("#canvas-wrap");
  canvas.style.width = deckW() + "px";
  canvas.style.height = deckH() + "px";
  if (phone()) {
    const scale = Math.min(1, (wrap.clientWidth - 16) / deckW());
    canvas.style.transform = `scale(${scale})`;
    wrap.style.minHeight = deckH() * scale + 16 + "px";
  } else {
    canvas.style.transform = `scale(${zoom})`;
    wrap.style.minHeight = "";
  }
}

function renderCanvas(): void {
  const canvas = $("#canvas");
  const current = slide();
  if (current.bg?.startsWith("data:")) {
    canvas.style.background = `${deck.theme.bg} url("${current.bg}") center / cover no-repeat`;
  } else {
    canvas.style.background = current.bg || deck.theme.bg;
  }
  canvas.innerHTML = "";
  const objects = [...current.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  for (const obj of objects) {
    const el = document.createElement("div");
    el.className = "obj " + obj.type + (obj.id === selectedId ? " selected" : "");
    el.dataset.objId = obj.id;
    el.dataset.z = String(obj.z);
    el.dataset.x = String(obj.x);
    el.dataset.y = String(obj.y);
    if (obj.type === "text" && obj.placeholder) el.dataset.placeholder = obj.placeholder;
    el.tabIndex = 0;
    el.style.left = obj.x + "px";
    el.style.top = obj.y + "px";
    el.style.width = obj.w + "px";
    el.style.height = obj.h + "px";
    el.style.zIndex = String(obj.z);
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", obj.type === "text" ? (obj.placeholder || "Text box") : obj.type);
    if (obj.type === "text" || obj.type === "shape") {
      if (obj.type === "shape") {
        el.style.background = obj.shape === "line" || obj.shape === "arrow" ? "transparent" : obj.fill || "#fbbc04";
        el.style.border = `${obj.strokeW || 2}px solid ${obj.stroke || "#202124"}`;
        if (obj.shape === "ellipse") el.style.borderRadius = "50%";
        if (obj.shape === "line" || obj.shape === "arrow") {
          el.style.border = "0";
          el.style.background = `linear-gradient(${obj.stroke || "#202124"}, ${obj.stroke || "#202124"}) center / 100% ${obj.strokeW || 3}px no-repeat`;
        }
      } else {
        if (obj.fill) el.style.background = obj.fill;
        el.style.fontFamily = obj.font || deck.theme.font;
        el.style.fontSize = (obj.size || 22) + "px";
        el.style.color = obj.color || deck.theme.color;
      }
      const edit = document.createElement("div");
      edit.className = "edit";
      const plain = objText(obj);
      if (!plain && obj.type === "text" && obj.placeholder) {
        edit.classList.add("placeholder");
        edit.textContent = placeholderLabel(obj.placeholder);
      } else {
        edit.textContent = plain;
      }
      if (!phone()) {
        edit.contentEditable = "true";
        edit.spellcheck = false;
        edit.addEventListener("focus", () => {
          editing = true;
          selectedId = obj.id;
          edit.dataset.before = objText(obj);
          edit.dataset.slideId = slide().id;
          edit.dataset.objId = obj.id;
          if (edit.classList.contains("placeholder")) {
            edit.classList.remove("placeholder");
            edit.textContent = "";
          }
        });
        edit.addEventListener("input", () => {
          const slideId = edit.dataset.slideId || slide().id;
          const host = deck.slides.find((item) => item.id === slideId) || slide();
          const current = host.objects.find((item) => item.id === obj.id);
          if (!current) return;
          const next = edit.textContent || "";
          if (live) {
            commit(replaceTextOps(current, next, slideId), false, false);
            return;
          }
          if (current.type === "text") current.text = emptyText(next);
          if (current.type === "shape") current.text = emptyText(next);
        });
        edit.addEventListener("blur", () => {
          editing = false;
          const next = edit.textContent || "";
          const before = edit.dataset.before || "";
          const slideId = edit.dataset.slideId || slide().id;
          const host = deck.slides.find((item) => item.id === slideId) || slide();
          const current = host.objects.find((item) => item.id === obj.id) || obj;
          if (live) {
            const undoOps = replaceTextOps(current, before, slideId);
            if (undoOps.length) {
              undoStack.push(undoOps);
              redoStack = [];
            }
            render();
            scheduleSave();
            return;
          }
          if (current.type === "text") current.text = emptyText(before);
          if (current.type === "shape") current.text = emptyText(before);
          commit(replaceTextOps(current, next, slideId));
        });
      }
      el.append(edit);
    } else if (obj.type === "image") {
      const img = document.createElement("img");
      img.src = obj.src;
      img.alt = obj.alt;
      el.append(img);
    } else if (obj.type === "table") {
      const table = document.createElement("table");
      for (let r = 0; r < obj.rows; r++) {
        const tr = document.createElement("tr");
        for (let c = 0; c < obj.cols; c++) {
          const td = document.createElement("td");
          td.textContent = textPlain(obj.cells[cellKey(r, c)]);
          tr.append(td);
        }
        table.append(tr);
      }
      el.append(table);
    } else if (obj.type === "grid") {
      el.textContent = "Grid";
    } else {
      el.textContent = obj.signature.purpose || "Signature";
    }
    if (obj.id === selectedId) {
      for (const corner of ["nw", "ne", "sw", "se"]) {
        const handle = document.createElement("div");
        handle.className = "handle " + corner;
        handle.dataset.corner = corner;
        el.append(handle);
      }
    }
    const peer = remotes.find((person) => person.obj === obj.id && person.slide === current.id);
    if (peer) {
      el.classList.add("remote-sel");
      el.style.setProperty("--peer", peer.color);
      el.style.outline = `2px solid ${peer.color}`;
      const tag = document.createElement("div");
      tag.className = "peer-name";
      tag.style.background = peer.color;
      tag.textContent = peer.name;
      el.append(tag);
    }
    canvas.append(el);
  }
  fitCanvas();
}

function renderProps(): void {
  const obj = selected();
  ($("#prop-fill") as HTMLInputElement).value = obj && obj.type === "shape" ? obj.fill || "#fbbc04" : obj && obj.type === "text" ? obj.fill || "#ffffff" : "#ffffff";
  ($("#prop-stroke") as HTMLInputElement).value = obj && obj.type === "shape" ? obj.stroke || "#202124" : "#202124";
  ($("#prop-font") as HTMLSelectElement).value = obj && obj.type === "text" ? obj.font || "Roboto" : "Roboto";
  ($("#prop-size") as HTMLInputElement).value = String(obj && obj.type === "text" ? obj.size || 22 : 22);
  ($("#prop-z") as HTMLInputElement).value = String(obj ? obj.z : 1);
  ($("#prop-bg") as HTMLInputElement).value = slide().bg || deck.theme.bg;
  ($("#prop-hidden") as HTMLInputElement).checked = !!slide().hidden;
  ($("#layout") as HTMLSelectElement).value = slide().layout;
}

function paintAvatars(): void {
  const root = $("#avatars");
  if (!root) return;
  root.innerHTML = "";
  const people = [{ sid: SID, name: selfName, color: selfColor }, ...remotes];
  for (const person of people) {
    const el = document.createElement("div");
    el.className = "avatar";
    el.style.background = person.sid === SID ? hexAlpha(person.color, 0.85) : person.color;
    el.title = person.name;
    el.dataset.sid = person.sid;
    el.textContent = (person.name.trim()[0] || "?").toUpperCase();
    root.append(el);
  }
}

function paintRole(): void {
  const banner = $("#role-banner");
  if (!banner) return;
  banner.hidden = role === "edit";
  banner.textContent = role === "comment" ? "Commenting" : role === "view" ? "Viewing" : "";
  document.body.dataset.role = role;
}

function paintComments(): void {
  const list = $("#comment-list");
  if (!list) return;
  list.innerHTML = "";
  const open = threads.filter((thread) => !thread.resolved);
  for (const thread of open) {
    const card = document.createElement("article");
    card.className = "note";
    card.dataset.threadId = thread.id;
    const who = document.createElement("div");
    who.className = "who";
    const slideNo = deck.slides.findIndex((item) => item.id === thread.slide) + 1;
    who.textContent = thread.name + " · Slide " + (slideNo || "?") + (thread.obj ? " · object" : "");
    const text = document.createElement("p");
    text.className = "note-text";
    text.textContent = thread.text;
    card.append(who, text);
    if (thread.assignee) {
      const assigned = document.createElement("div");
      assigned.className = "who";
      assigned.textContent = "Assigned to " + thread.assignee;
      card.append(assigned);
    }
    for (const reply of thread.replies) {
      const row = document.createElement("div");
      row.className = "note-reply";
      row.textContent = reply.name + ": " + reply.text;
      card.append(row);
    }
    if (thread.reactions?.length) {
      const reacts = document.createElement("div");
      reacts.className = "who";
      reacts.textContent = thread.reactions.map((item) => item.emoji).join(" ");
      card.append(reacts);
    }
    const actions = document.createElement("div");
    actions.className = "note-actions";
    if (canComment()) {
      const reply = document.createElement("button");
      reply.type = "button";
      reply.textContent = "Reply";
      reply.addEventListener("click", () => {
        const next = window.prompt("Reply");
        if (!next?.trim()) return;
        send({ t: "comment:reply", id: thread.id, replyId: newId("r").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20), text: next.trim() });
      });
      const react = document.createElement("button");
      react.type = "button";
      react.textContent = "👍";
      react.addEventListener("click", () => send({ t: "comment:react", id: thread.id, emoji: "👍" }));
      const assign = document.createElement("button");
      assign.type = "button";
      assign.textContent = "Assign";
      assign.addEventListener("click", () => {
        const name = window.prompt("Assign to", thread.assignee || "");
        if (name == null) return;
        send({ t: "comment:assign", id: thread.id, assignee: name });
      });
      actions.append(reply, react, assign);
    }
    if (owner) {
      const resolve = document.createElement("button");
      resolve.type = "button";
      resolve.className = "resolve-btn";
      resolve.textContent = "Resolve";
      resolve.addEventListener("click", () => send({ t: "comment:resolve", id: thread.id, resolved: true }));
      actions.append(resolve);
    }
    card.append(actions);
    list.append(card);
  }
}

function openComments(): void {
  if (phone()) {
    const sheet = $("#comment-sheet");
    const panel = $("#comments");
    sheet.innerHTML = "";
    panel.hidden = false;
    sheet.append(panel);
    const close = document.createElement("button");
    close.type = "button";
    close.id = "comment-sheet-close";
    close.textContent = "Close";
    close.addEventListener("click", () => {
      sheet.hidden = true;
      $("#props").before(panel);
      panel.hidden = true;
    });
    sheet.append(close);
    sheet.hidden = false;
    paintComments();
    return;
  }
  $("#comments").hidden = false;
  paintComments();
}

function render(): void {
  ($("#title") as HTMLInputElement).value = deck.title;
  ($("#notes") as HTMLTextAreaElement).value = textPlain(slide().notes);
  ($("#notes") as HTMLTextAreaElement).dataset.slideId = slide().id;
  renderFilmstrip();
  renderCanvas();
  renderProps();
  paintAvatars();
  paintRole();
  paintComments();
  paintFidelity();
  present?.refresh();
  (window as unknown as { __deck: unknown }).__deck = api();
}

function api() {
  return {
    ready: !live || liveReady,
    deck: () => deck,
    slideIndex: () => slideIndex,
    selected: () => selectedId,
    text: (placeholder: string) => {
      const obj = slide().objects.find((item) => item.type === "text" && item.placeholder === placeholder);
      return obj && obj.type === "text" ? textPlain(obj.text) : "";
    },
    object: (id: string) => slide().objects.find((obj) => obj.id === id) || null,
    role: () => role,
    threads: () => threads,
    remotes: () => remotes,
    fidelity: () => fidelity,
    present: () => present,
    forceOp: (ops: DeckOp[]) => {
      if (!live || !client) return;
      const wire = client.push(ops);
      if (wire) send({ t: "op", reqId: wire.reqId, rev: wire.baseRev, ops: wire.delta.ops, delta: wire.delta });
    },
  };
}

function canvasPoint(event: PointerEvent): { x: number; y: number } {
  const canvas = $("#canvas");
  const box = canvas.getBoundingClientRect();
  const scale = box.width / deckW();
  return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
}

function bindCanvas(): void {
  const canvas = $("#canvas");
  let drag: { id: string; dx: number; dy: number; resize?: string; start: DeckObject; aspect: number } | null = null;

  canvas.addEventListener("pointerdown", (event) => {
    const target = event.target as HTMLElement;
    const handle = target.closest(".handle") as HTMLElement | null;
    const objEl = target.closest(".obj") as HTMLElement | null;
    if (!objEl) {
      selectedId = null;
      renderCanvas();
      return;
    }
    const id = objEl.dataset.objId || "";
    selectedId = id;
    sendSel();
    const obj = selected();
    if (!obj) return;
    if (!canEdit()) return;
    const pt = canvasPoint(event);
    drag = {
      id,
      dx: pt.x - obj.x,
      dy: pt.y - obj.y,
      resize: handle?.dataset.corner,
      start: structuredClone(obj),
      aspect: obj.w / Math.max(1, obj.h),
    };
    objEl.setPointerCapture(event.pointerId);
    if (phone() && (obj.type === "text" || obj.type === "shape") && !handle) {
      // selection first; tap-to-edit happens on click if the pointer did not move
    }
    canvas.querySelectorAll(".obj").forEach((node) => node.classList.toggle("selected", (node as HTMLElement).dataset.objId === id));
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!drag || !canEdit()) return;
    const obj = selected();
    if (!obj) return;
    const pt = canvasPoint(event);
    if (drag.resize) {
      let x = drag.start.x;
      let y = drag.start.y;
      let w = drag.start.w;
      let h = drag.start.h;
      if (drag.resize.includes("e")) w = Math.max(24, pt.x - x);
      if (drag.resize.includes("s")) h = Math.max(24, pt.y - y);
      if (drag.resize.includes("w")) {
        w = Math.max(24, drag.start.x + drag.start.w - pt.x);
        x = drag.start.x + drag.start.w - w;
      }
      if (drag.resize.includes("n")) {
        h = Math.max(24, drag.start.y + drag.start.h - pt.y);
        y = drag.start.y + drag.start.h - h;
      }
      if (event.shiftKey) {
        h = Math.max(24, w / drag.aspect);
      }
      obj.x = x;
      obj.y = y;
      obj.w = w;
      obj.h = h;
    } else {
      obj.x = pt.x - drag.dx;
      obj.y = pt.y - drag.dy;
    }
    const el = canvas.querySelector(`[data-obj-id="${obj.id}"]`) as HTMLElement | null;
    if (el) {
      el.style.left = obj.x + "px";
      el.style.top = obj.y + "px";
      el.style.width = obj.w + "px";
      el.style.height = obj.h + "px";
      el.dataset.x = String(obj.x);
      el.dataset.y = String(obj.y);
    }
  });

  const endDrag = (event: PointerEvent) => {
    if (!drag) return;
    const obj = slide().objects.find((item) => item.id === drag!.id);
    const start = drag.start;
    const moved = obj && (obj.x !== start.x || obj.y !== start.y || obj.w !== start.w || obj.h !== start.h);
    if (obj && moved) {
      const patch = { x: obj.x, y: obj.y, w: obj.w, h: obj.h };
      obj.x = start.x;
      obj.y = start.y;
      obj.w = start.w;
      obj.h = start.h;
      commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch }]);
    } else if (phone() && obj && (obj.type === "text" || obj.type === "shape") && !drag.resize) {
      openTextSheet(obj);
    }
    drag = null;
    void event;
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
}

function openTextSheet(obj: DeckObject): void {
  const sheet = $("#text-sheet");
  const input = $("#text-sheet-input") as HTMLTextAreaElement;
  sheet.hidden = false;
  input.value = objText(obj);
  input.dataset.objId = obj.id;
  input.focus();
  placeSheet();
}

function placeSheet(): void {
  const sheet = $("#text-sheet");
  const vv = window.visualViewport;
  if (!vv) return;
  const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  sheet.style.bottom = offset + "px";
}

function closeMenus(): void {
  $("#insert-pop").hidden = true;
  $("#arrange-pop").hidden = true;
  $("#file-pop").hidden = true;
  $("#insert-btn").setAttribute("aria-expanded", "false");
  $("#arrange-btn").setAttribute("aria-expanded", "false");
  $("#file-btn").setAttribute("aria-expanded", "false");
}

function insertObject(kind: string): void {
  const z = maxZ() + 1;
  let object: DeckObject;
  if (kind === "text") {
    object = { type: "text", id: newId("text"), x: 160, y: 200, w: 360, h: 80, z, text: emptyText(), size: 22, font: deck.theme.font, color: deck.theme.color };
  } else if (kind === "rect" || kind === "ellipse" || kind === "arrow" || kind === "line") {
    object = { type: "shape", id: newId(kind), shape: kind as ShapeKind, x: 180, y: 220, w: kind === "line" || kind === "arrow" ? 240 : 200, h: kind === "line" || kind === "arrow" ? 24 : 140, z, fill: "#fbbc04", stroke: "#202124", strokeW: 2 };
  } else if (kind === "table") {
    const cells: Record<string, ReturnType<typeof emptyText>> = {};
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cells[cellKey(r, c)] = emptyText();
    object = { type: "table", id: newId("table"), rows: 3, cols: 3, cells, x: 160, y: 200, w: 480, h: 180, z };
  } else {
    return;
  }
  commit([{ t: "obj:insert", slideId: slide().id, object }]);
  selectedId = object.id;
  render();
}

async function imageFromFile(file: File): Promise<{ src: string; alt: string; w: number; h: number } | null> {
  if (!file.type.startsWith("image/")) {
    announce("Choose an image file");
    return null;
  }
  const src0 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("image failed"));
    el.src = src0;
  });
  let src = src0;
  const nw = img.naturalWidth || 1;
  const nh = img.naturalHeight || 1;
  if (file.size > MAX_BYTES || Math.max(nw, nh) > MAX_EDGE) {
    const scale = Math.min(1, MAX_EDGE / Math.max(nw, nh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(nw * scale));
    canvas.height = Math.max(1, Math.round(nh * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    src = canvas.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.85);
  }
  const fit = Math.min(1, 480 / nw, 320 / nh);
  return { src, alt: file.name, w: Math.max(24, Math.round(nw * fit)), h: Math.max(24, Math.round(nh * fit)) };
}

function arrange(kind: string): void {
  const obj = selected();
  if (!obj && !kind.startsWith("distribute")) return;
  if (kind === "front" && obj) commit([{ t: "obj:zorder", slideId: slide().id, objId: obj.id, z: maxZ() + 1 }]);
  if (kind === "back" && obj) commit([{ t: "obj:zorder", slideId: slide().id, objId: obj.id, z: minZ() - 1 }]);
  if (!obj) return;
  if (kind === "left") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { x: 0 } }]);
  if (kind === "center") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { x: (deckW() - obj.w) / 2 } }]);
  if (kind === "right") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { x: deckW() - obj.w } }]);
  if (kind === "top") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { y: 0 } }]);
  if (kind === "middle") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { y: (deckH() - obj.h) / 2 } }]);
  if (kind === "bottom") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { y: deckH() - obj.h } }]);
  if (kind === "distribute-h" || kind === "distribute-v") {
    const objs = [...slide().objects].sort((a, b) => (kind === "distribute-h" ? a.x - b.x : a.y - b.y));
    if (objs.length < 3) return;
    const first = objs[0];
    const last = objs[objs.length - 1];
    const ops: DeckOp[] = [];
    if (kind === "distribute-h") {
      const span = last.x - first.x;
      objs.forEach((item, i) => {
        if (i === 0 || i === objs.length - 1) return;
        ops.push({ t: "obj:patch", slideId: slide().id, objId: item.id, patch: { x: first.x + (span * i) / (objs.length - 1) } });
      });
    } else {
      const span = last.y - first.y;
      objs.forEach((item, i) => {
        if (i === 0 || i === objs.length - 1) return;
        ops.push({ t: "obj:patch", slideId: slide().id, objId: item.id, patch: { y: first.y + (span * i) / (objs.length - 1) } });
      });
    }
    commit(ops);
  }
}

function flushNotes(): void {
  const notes = $("#notes") as HTMLTextAreaElement | null;
  if (!notes) return;
  if (!notes.dataset.slideId) notes.dataset.slideId = slide().id;
  if (document.activeElement === notes) notes.blur();
  else notes.dispatchEvent(new Event("change"));
}

function flushEditing(): void {
  const active = document.activeElement as HTMLElement | null;
  if (active && active.classList.contains("edit")) active.blur();
  flushNotes();
}

function saveBlob(bytes: BlobPart, name: string, type: string): void {
  const blob = new Blob([bytes], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function fileTitle(ext: string): string {
  return (deck.title || "Untitled") + ext;
}

function paintFidelity(): void {
  const banner = $("#fidelity");
  if (!banner) return;
  const items = fidelity?.items || [];
  banner.hidden = !items.length;
  if (!items.length) return;
  $("#fidelity-summary").textContent = items.length === 1 ? "1 item was skipped or approximated during import" : items.length + " items were skipped or approximated during import";
  const list = $("#fidelity-list");
  list.innerHTML = "";
  for (const item of items) {
    const li = document.createElement("li");
    li.textContent = "Slide " + item.slide + ": " + item.reason + " (" + item.kind + ")";
    list.append(li);
  }
}

function applyImportedDeck(next: Deck, report?: FidelityReport | null): void {
  deck = next;
  slideIndex = 0;
  selectedId = null;
  undoStack = [];
  redoStack = [];
  fidelity = report && report.items.length ? report : null;
  threads = (deck.threads || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
  paintFidelity();
  render();
  scheduleSave();
}

async function importPptxFile(file: File): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await importPptx(bytes);
  applyImportedDeck(result.deck, result.report);
  announce(result.report.items.length ? "Imported with a fidelity report" : "Imported presentation");
}

async function importPsdeckFile(file: File): Promise<void> {
  applyImportedDeck(parseDeck(await file.text()), null);
  announce("Imported presentation");
}

async function downloadPptx(): Promise<void> {
  flushEditing();
  const bytes = await exportPptx({ ...deck, ...(threads.length ? { threads } : {}) });
  saveBlob(bytes as BlobPart, fileTitle(".pptx"), "application/vnd.openxmlformats-officedocument.presentationml.presentation");
}

async function downloadPdf(notes: boolean): Promise<void> {
  flushEditing();
  const bytes = await exportPdf(deck, { notes });
  saveBlob(bytes as BlobPart, fileTitle(".pdf"), "application/pdf");
}

function downloadPsdeck(): void {
  flushEditing();
  saveBlob(serializeDeck({ ...deck, ...(threads.length ? { threads } : {}) }), fileTitle(".psdeck"), "application/vnd.feladeck+json");
}

function runFileAction(kind: string): void {
  closeMenus();
  if (kind === "import-pptx") ($("#file-pptx") as HTMLInputElement).click();
  if (kind === "import-psdeck") ($("#file-deck") as HTMLInputElement).click();
  if (kind === "download-psdeck") downloadPsdeck();
  if (kind === "download-pptx") void downloadPptx();
  if (kind === "download-pdf") $("#pdf-dialog").hidden = false;
}

function bindUi(): void {
  $("#title").addEventListener("change", () => {
    if (!canEdit()) return;
    deck = { ...deck, title: ($("#title") as HTMLInputElement).value || "Untitled presentation" };
    if (live) send({ t: "title", title: deck.title });
    scheduleSave();
    render();
  });
  $("#new-slide").addEventListener("click", () => {
    flushEditing();
    const next = makeSlide("title-body");
    commit([{ t: "slide:insert", index: slideIndex + 1, slide: next, sid: SID }]);
    slideIndex += 1;
    selectedId = null;
    render();
  });
  $("#layout").addEventListener("change", () => {
    flushEditing();
    const layout = ($("#layout") as HTMLSelectElement).value as Layout;
    const next = applyLayout(slide(), layout);
    const ops: DeckOp[] = [
      { t: "slide:update", slideId: slide().id, patch: { layout } },
    ];
    const currentIds = new Set(slide().objects.map((obj) => obj.id));
    const nextIds = new Set(next.objects.map((obj) => obj.id));
    for (const obj of slide().objects) if (!nextIds.has(obj.id)) ops.push({ t: "obj:delete", slideId: slide().id, objId: obj.id });
    for (const obj of next.objects) {
      if (!currentIds.has(obj.id)) ops.push({ t: "obj:insert", slideId: slide().id, object: obj });
      else ops.push({ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { x: obj.x, y: obj.y, w: obj.w, h: obj.h, z: obj.z, placeholder: obj.placeholder ?? null, text: obj.type === "text" ? obj.text : undefined } });
    }
    commit(ops);
  });
  $("#insert-btn").addEventListener("click", () => {
    const pop = $("#insert-pop");
    pop.hidden = !pop.hidden;
    $("#insert-btn").setAttribute("aria-expanded", pop.hidden ? "false" : "true");
  });
  $("#arrange-btn").addEventListener("click", () => {
    const pop = $("#arrange-pop");
    pop.hidden = !pop.hidden;
    $("#arrange-btn").setAttribute("aria-expanded", pop.hidden ? "false" : "true");
  });
  $("#insert-pop").addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest("button");
    if (!btn) return;
    const kind = btn.dataset.insert || "";
    closeMenus();
    if (kind === "image") ($("#file-image") as HTMLInputElement).click();
    else insertObject(kind);
  });
  $("#arrange-pop").addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest("button");
    if (!btn) return;
    closeMenus();
    arrange(btn.dataset.arrange || "");
  });
  $("#undo").addEventListener("click", undo);
  $("#redo").addEventListener("click", redo);
  $("#zoom").addEventListener("change", () => {
    zoom = Number(($("#zoom") as HTMLSelectElement).value) || 1;
    fitCanvas();
  });
  $("#notes").addEventListener("focus", () => {
    ($("#notes") as HTMLTextAreaElement).dataset.slideId = slide().id;
  });
  $("#notes").addEventListener("change", () => {
    const notes = $("#notes") as HTMLTextAreaElement;
    const slideId = notes.dataset.slideId || slide().id;
    const host = deck.slides.find((item) => item.id === slideId) || slide();
    const next = notes.value;
    const current = textPlain(host.notes);
    if (current === next) return;
    const ops: DeckOp[] = [];
    const before = restoreDoc(host.notes || emptyText());
    if (before.text.length > 1) ops.push({ t: "text:op", slideId, target: { kind: "notes" }, delta: { ops: [{ t: "d", n: before.text.length - 1 }] }, sid: SID });
    if (next) ops.push({ t: "text:op", slideId, target: { kind: "notes" }, delta: insertDelta(next, 0), sid: SID });
    commit(ops);
  });
  $("#prop-fill").addEventListener("change", () => {
    const obj = selected();
    if (!obj) return;
    commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { fill: ($("#prop-fill") as HTMLInputElement).value } }]);
  });
  $("#prop-stroke").addEventListener("change", () => {
    const obj = selected();
    if (!obj || obj.type !== "shape") return;
    commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { stroke: ($("#prop-stroke") as HTMLInputElement).value } }]);
  });
  $("#prop-font").addEventListener("change", () => {
    const obj = selected();
    if (!obj || obj.type !== "text") return;
    commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { font: ($("#prop-font") as HTMLSelectElement).value } }]);
  });
  $("#prop-size").addEventListener("change", () => {
    const obj = selected();
    if (!obj || obj.type !== "text") return;
    commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { size: Number(($("#prop-size") as HTMLInputElement).value) } }]);
  });
  $("#prop-z").addEventListener("change", () => {
    const obj = selected();
    if (!obj) return;
    commit([{ t: "obj:zorder", slideId: slide().id, objId: obj.id, z: Number(($("#prop-z") as HTMLInputElement).value) }]);
  });
  $("#prop-bg").addEventListener("change", () => {
    commit([{ t: "slide:update", slideId: slide().id, patch: { bg: ($("#prop-bg") as HTMLInputElement).value } }]);
  });
  $("#prop-hidden").addEventListener("change", () => {
    commit([{ t: "slide:update", slideId: slide().id, patch: { hidden: ($("#prop-hidden") as HTMLInputElement).checked } }]);
  });
  $("#dup-slide").addEventListener("click", () => {
    const copy = cloneDeck({ ...deck, slides: [slide()] }).slides[0];
    copy.id = newId("slide");
    copy.objects = copy.objects.map((obj) => ({ ...obj, id: newId(obj.type) }));
    commit([{ t: "slide:insert", index: slideIndex + 1, slide: copy, sid: SID }]);
    slideIndex += 1;
    render();
  });
  $("#del-slide").addEventListener("click", () => {
    if (deck.slides.length <= 1) return;
    const id = slide().id;
    const index = slideIndex;
    commit([{ t: "slide:delete", slideId: id, index }]);
    slideIndex = Math.min(index, deck.slides.length - 1);
    selectedId = null;
    render();
  });
  document.querySelectorAll("[data-template]").forEach((btn) => {
    btn.addEventListener("click", () => {
      deck = templateDeck((btn as HTMLElement).dataset.template as TemplateName);
      slideIndex = 0;
      selectedId = null;
      undoStack = [];
      redoStack = [];
      render();
      scheduleSave();
    });
  });
  $("#file-btn").addEventListener("click", () => {
    const pop = $("#file-pop");
    pop.hidden = !pop.hidden;
    $("#file-btn").setAttribute("aria-expanded", pop.hidden ? "false" : "true");
  });
  $("#file-pop").addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest("button");
    if (!btn) return;
    runFileAction(btn.dataset.file || "");
  });
  $("#download").addEventListener("click", () => downloadPsdeck());
  $("#upload").addEventListener("click", () => ($("#file-deck") as HTMLInputElement).click());
  $("#file-deck").addEventListener("change", async () => {
    const input = $("#file-deck") as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    await importPsdeckFile(file);
  });
  $("#file-pptx").addEventListener("change", async () => {
    const input = $("#file-pptx") as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      await importPptxFile(file);
    } catch (err) {
      announce(err instanceof Error ? err.message : "Could not import .pptx");
    }
  });
  $("#fidelity-dismiss").addEventListener("click", () => {
    fidelity = null;
    paintFidelity();
  });
  $("#pdf-go").addEventListener("click", () => {
    const notes = ($("#pdf-notes") as HTMLInputElement).checked;
    $("#pdf-dialog").hidden = true;
    void downloadPdf(notes);
  });
  $("#pdf-close").addEventListener("click", () => {
    $("#pdf-dialog").hidden = true;
  });
  const stop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("dragenter", (event) => {
    stop(event);
    document.body.classList.add("drop-target");
  });
  document.addEventListener("dragover", stop);
  document.addEventListener("dragleave", (event) => {
    if (event.target === document.documentElement || event.target === document.body) document.body.classList.remove("drop-target");
  });
  document.addEventListener("drop", (event) => {
    stop(event);
    document.body.classList.remove("drop-target");
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    const name = file.name.toLowerCase();
    if (name.endsWith(".pptx")) void importPptxFile(file).catch((err) => announce(err instanceof Error ? err.message : "Could not import .pptx"));
    else if (name.endsWith(".psdeck") || file.type === "application/json") void importPsdeckFile(file);
  });
  $("#file-image").addEventListener("change", async () => {
    const file = ($("#file-image") as HTMLInputElement).files?.[0];
    ($("#file-image") as HTMLInputElement).value = "";
    if (!file) return;
    const image = await imageFromFile(file);
    if (!image) return;
    const object: DeckObject = { type: "image", id: newId("img"), src: image.src, alt: image.alt, x: 160, y: 160, w: image.w, h: image.h, z: maxZ() + 1 };
    commit([{ t: "obj:insert", slideId: slide().id, object }]);
    selectedId = object.id;
    render();
  });
  $("#comments-btn").addEventListener("click", () => openComments());
  $("#comment-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!canComment()) return;
    const input = $("#comment-input") as HTMLTextAreaElement;
    const text = input.value.trim();
    if (!text) return;
    const id = ("c" + Math.random().toString(36).slice(2, 12)).slice(0, 20);
    const thread = {
      t: "comment:add",
      id,
      text,
      slide: slide().id,
      obj: selectedId || undefined,
      quote: selectedId ? "object" : "slide",
    };
    send(thread);
    input.value = "";
  });
  $("#comment-input").addEventListener("input", () => {
    const input = $("#comment-input") as HTMLTextAreaElement;
    const pop = $("#mention-pop");
    const at = input.value.lastIndexOf("@");
    if (at < 0) {
      pop.hidden = true;
      return;
    }
    const query = input.value.slice(at + 1).toLowerCase();
    const names = [selfName, ...remotes.map((person) => person.name)].filter((name, i, all) => all.indexOf(name) === i && name.toLowerCase().includes(query));
    pop.innerHTML = "";
    for (const name of names.slice(0, 6)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "@" + name;
      btn.addEventListener("click", () => {
        input.value = input.value.slice(0, at) + "@" + name + " ";
        pop.hidden = true;
        input.focus();
      });
      pop.append(btn);
    }
    pop.hidden = !names.length;
  });
  $("#share").addEventListener("click", () => void openShare());
  $("#share-close").addEventListener("click", () => {
    $("#share-dialog").hidden = true;
  });
  $("#copy-link").addEventListener("click", () => {
    const url = liveShareLink(shareLink(location.href));
    void navigator.clipboard.writeText(url).then(() => {
      $("#copy-link").textContent = "Copied";
      window.setTimeout(() => {
        $("#copy-link").textContent = "🔗 Copy Link";
      }, 1500);
    }).catch(() => announce(url));
  });
  $("#overflow-btn").addEventListener("click", () => {
    $("#overflow-pop").hidden = false;
    $("#overflow-btn").setAttribute("aria-expanded", "true");
  });
  $("#overflow-close").addEventListener("click", () => {
    $("#overflow-pop").hidden = true;
    $("#overflow-btn").setAttribute("aria-expanded", "false");
  });
  $("#overflow-pop").addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest("button");
    if (!btn) return;
    const kind = btn.dataset.overflow;
    $("#overflow-pop").hidden = true;
    if (kind === "insert") {
      $("#insert-pop").hidden = false;
      $("#insert-pop").style.position = "fixed";
      $("#insert-pop").style.left = "0";
      $("#insert-pop").style.right = "0";
      $("#insert-pop").style.bottom = "0";
      $("#insert-pop").style.top = "auto";
    }
    if (kind === "arrange") {
      $("#arrange-pop").hidden = false;
      $("#arrange-pop").style.position = "fixed";
      $("#arrange-pop").style.left = "0";
      $("#arrange-pop").style.right = "0";
      $("#arrange-pop").style.bottom = "0";
      $("#arrange-pop").style.top = "auto";
    }
    if (kind === "layout") {
      const next = prompt("Layout: title, title-body, two-col, section, blank", slide().layout);
      if (next && ["title", "title-body", "two-col", "section", "blank"].includes(next)) {
        ($("#layout") as HTMLSelectElement).value = next;
        $("#layout").dispatchEvent(new Event("change"));
      }
    }
    if (kind === "new") $("#new-slide").click();
    if (kind === "file") {
      $("#file-pop").hidden = false;
      $("#file-btn").setAttribute("aria-expanded", "true");
    }
    if (kind === "present") present?.start();
  });
  $("#text-sheet-done").addEventListener("click", () => {
    const input = $("#text-sheet-input") as HTMLTextAreaElement;
    const obj = slide().objects.find((item) => item.id === input.dataset.objId);
    $("#text-sheet").hidden = true;
    if (obj) commit(replaceTextOps(obj, input.value));
  });
  $("#text-sheet-input").addEventListener("input", () => {
    const input = $("#text-sheet-input") as HTMLTextAreaElement;
    const obj = slide().objects.find((item) => item.id === input.dataset.objId);
    if (!obj) return;
    const edit = document.querySelector(`[data-obj-id="${obj.id}"] .edit`);
    if (edit) edit.textContent = input.value;
  });
  window.visualViewport?.addEventListener("resize", placeSheet);
  window.visualViewport?.addEventListener("scroll", placeSheet);
  window.addEventListener("resize", () => {
    fitCanvas();
    document.body.classList.toggle("phone", phone());
  });

  document.addEventListener("keydown", (event) => {
    const meta = event.ctrlKey || event.metaKey;
    if (meta && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (meta && event.key.toLowerCase() === "y") {
      event.preventDefault();
      redo();
      return;
    }
    if (present?.active() && !present.exploring()) return;
    if (editing || (event.target as HTMLElement).closest("input, textarea, [contenteditable=true]")) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      const obj = selected();
      if (!obj) return;
      event.preventDefault();
      commit([{ t: "obj:delete", slideId: slide().id, objId: obj.id }]);
      selectedId = null;
      render();
    }
    const obj = selected();
    if (obj && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const patch = {
        x: obj.x + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0),
        y: obj.y + (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0),
      };
      commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch }]);
    }
    if (event.key === "PageDown") {
      slideIndex = Math.min(deck.slides.length - 1, slideIndex + 1);
      selectedId = null;
      render();
    }
    if (event.key === "PageUp") {
      slideIndex = Math.max(0, slideIndex - 1);
      selectedId = null;
      render();
    }
    if (event.key === "Tab") {
      const ids = [...slide().objects].sort((a, b) => a.z - b.z).map((item) => item.id);
      if (!ids.length) return;
      event.preventDefault();
      const i = selectedId ? ids.indexOf(selectedId) : -1;
      selectedId = ids[(i + (event.shiftKey ? ids.length - 1 : 1)) % ids.length];
      render();
      (document.querySelector(`[data-obj-id="${selectedId}"]`) as HTMLElement | null)?.focus();
    }
  });
}

async function openShare(): Promise<void> {
  const p2p = (window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__;
  if (p2p && !deckId) {
    const created = await fetch("/api/decks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ deck, title: deck.title }) }).then((res) => res.json()) as { id: string };
    const secret = localStorage.getItem("felarumi-secret:deck:" + created.id) || "";
    location.href = (hostBase() || "/provendeck") + "/d/" + created.id + location.search + (secret ? "#" + secret : "");
    return;
  }
  const dialog = $("#share-dialog");
  const rows = $("#role-links");
  rows.innerHTML = "";
  if (p2p) appendRoleShareRows(rows, shareLink(location.href));
  dialog.hidden = false;
}

function applyRemoteDeck(next: Deck): void {
  deck = next;
  if (slideIndex >= deck.slides.length) slideIndex = Math.max(0, deck.slides.length - 1);
  render();
}

function connectLive(id: string): void {
  live = true;
  deckId = id;
  owner = localStorage.getItem("felarumi-owner:deck:" + id) === "1";
  selfName = displayName();
  client = new DeckClient(SID);
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/deck?deck=${encodeURIComponent(id)}`);
  ws.onopen = () => send({ t: "hello", sid: SID, name: selfName, token: roleTokenFromHash() || undefined });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
    if (msg.t === "init") {
      const next = parseDeck(serializeDeck(msg.deck as Deck));
      client!.load(next, Number(msg.rev) || 0);
      deck = client!.view();
      role = msg.role === "comment" || msg.role === "view" ? msg.role : "edit";
      const self = msg.self as { name?: string; color?: string };
      selfName = self?.name || selfName;
      selfColor = self?.color || selfColor;
      threads = ((msg.threads as unknown[]) || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
      remotes = ((msg.presence as typeof remotes) || []).filter((person) => person.sid && person.sid !== SID);
      liveReady = true;
      present?.handleMessage(msg);
      render();
      sendSel();
    } else if (msg.t === "ack" && client) {
      const next = client.ack(Number(msg.reqId), (msg.assignedRev as number | null) ?? null, Number(msg.serverRev), (msg.delta as { ops: DeckOp[] } | null) || null);
      deck = client.view();
      if (next) send({ t: "op", reqId: next.reqId, rev: next.baseRev, ops: next.delta.ops, delta: next.delta });
      if (!editing) render();
    } else if (msg.t === "op" && client) {
      client.remote(String(msg.sid), (msg.delta as { ops: DeckOp[]; sid?: string }) || { ops: msg.ops as DeckOp[] }, Number(msg.rev));
      deck = client.view();
      if (!editing) render();
      else {
        renderFilmstrip();
        paintAvatars();
      }
    } else if (msg.t === "sel" || msg.t === "join") {
      const sid = typeof msg.sid === "string" ? msg.sid : "";
      if (!sid || sid === SID) return;
      remotes = remotes.filter((person) => person.sid !== sid);
      remotes.push({
        sid,
        name: String(msg.name || "Guest"),
        color: String(msg.color || "#1a73e8"),
        slide: String(msg.slide || deck.slides[0]?.id || ""),
        obj: typeof msg.obj === "string" ? msg.obj : null,
      });
      if (!editing) render();
      else {
        renderFilmstrip();
        paintAvatars();
      }
    } else if (msg.t === "bye") {
      remotes = remotes.filter((person) => person.sid !== msg.sid);
      if (!editing) render();
      else paintAvatars();
    } else if (msg.t === "thread") {
      const thread = sanitizeDeckThread(msg.thread);
      if (!thread) return;
      threads = threads.filter((item) => item.id !== thread.id).concat(thread);
      paintComments();
    } else if (msg.t === "threadgone") {
      threads = threads.filter((item) => item.id !== msg.id);
      paintComments();
    } else if (msg.t === "title" && typeof msg.title === "string") {
      deck = { ...deck, title: msg.title };
      if (!editing) render();
    } else if (msg.t === "access") {
      role = msg.role === "comment" || msg.role === "view" ? msg.role : "edit";
      paintRole();
    } else if (msg.t === "reject") {
      present?.handleMessage(msg);
      if (client) deck = client.view();
      if (!editing) render();
    } else if (typeof msg.t === "string" && (msg.t.startsWith("present:") || msg.t.startsWith("qa:"))) {
      present?.handleMessage(msg);
    }
  };
}

async function boot(): Promise<void> {
  const id = roomId();
  const p2p = (window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__;
  if (p2p && id) {
    bindCanvas();
    bindUi();
    bindPresent();
    connectLive(id);
    render();
    (window as unknown as { __deck: unknown }).__deck = api();
    return;
  }
  const saved = await loadRecord(STORE_KEY);
  if (saved?.data && typeof saved.data === "object") {
    try {
      deck = parseDeck(serializeDeck(saved.data as Deck));
      threads = (deck.threads || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
    } catch {
      deck = blankDeck();
    }
  }
  bindCanvas();
  bindUi();
  bindPresent();
  render();
  (window as unknown as { __deck: unknown }).__deck = api();
}

function bindPresent(): void {
  present = mountPresent({
    deck: () => deck,
    slideIndex: () => slideIndex,
    setSlideIndex: (index) => {
      slideIndex = index;
    },
    live: () => live,
    sid: () => SID,
    send,
    announce,
    phone,
    renderEditor: () => render(),
    flushNotes,
  });
}

void boot();
