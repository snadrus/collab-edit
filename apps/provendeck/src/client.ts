import { restoreDoc } from "../../../src/shared/doc.ts";
import { listRecords, loadRecord, saveRecord } from "../../../p2p/src/idb.ts";
import { hostBase, routePath, shareLink } from "../../../p2p/src/host-base.ts";
import { appendRoleShareRows, joinRoomFragment, liveShareLink, roleTokenFromHash, splitRoomFragment } from "../../../p2p/src/roles.ts";
import { readPrivateVersion, splitPrivateFragment } from "../../../p2p/src/private-link.ts";
import { hexAlpha } from "../../../packages/core/src/palette.ts";
import { type Book, emptyBook } from "../../felanumio/src/ot.ts";
import { DeckClient } from "./sync.ts";
import type { DeckThread, GridEmbedObject } from "./model.ts";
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
  parseDeckFile,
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
import {
  type GridHost,
  SNAPSHOT_BADGE,
  formatUpdatedAt,
  makeGridEmbed,
  refreshEmbed,
  resolveEmbed,
  snapshotFromBook,
} from "./embed.ts";
import { listVersions, nameVersion, previewVersion, restoreVersion } from "./versions.ts";
import {
  SIGN_COST,
  SIGN_PURPOSE,
  type DeckSigner,
  addSignature,
  deckContentHash,
  deckSignState,
  methodLabel,
  passkeySignerFromPrf,
  signDeck,
  signerFromPrivateKey,
  verifyDeck,
} from "./sign.ts";
import { loadPasskey } from "@provenstorage/sponsored-client";
import { type Hex } from "viem";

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
let previewDeck: Deck | null = null;
let previewId: string | null = null;
let gridUnavailable = false;
let signResults: { stored: { signer: string; method: "wallet" | "passkey"; timestamp: number; name?: string }; status: string }[] = [];
let embedPaint = 0;
let hubUp = false;
let reconnectTimer = 0;
let offlineOps: DeckOp[][] = [];
let ownerAway = false;
const OFFLINE_CHIP = "Offline — changes queued locally";
const AWAY_BANNER = "Owner is away — read-only";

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
  return role === "edit" && !ownerAway;
}

function browserOffline(): boolean {
  return navigator.onLine === false;
}

function hubDisconnected(): boolean {
  return live && liveReady && !hubUp;
}

function isOffline(): boolean {
  return browserOffline() || hubDisconnected();
}

function queued(): boolean {
  return offlineOps.length > 0 || !!(client?.inflight || client?.pending);
}

function paintOfflineChip(): void {
  let chip = document.getElementById("offline-chip");
  if (!chip) {
    chip = document.createElement("div");
    chip.id = "offline-chip";
    chip.dataset.testid = "offline-chip";
    chip.setAttribute("role", "status");
    chip.setAttribute("aria-live", "polite");
    chip.hidden = true;
    document.body.append(chip);
  }
  const offline = isOffline();
  chip.hidden = !offline;
  chip.textContent = OFFLINE_CHIP;
  document.body.dataset.offline = offline ? "1" : "0";
  document.body.dataset.queued = queued() ? "1" : "0";
  if (offline) setStatus(OFFLINE_CHIP);
  else if (queued()) setStatus("Syncing…");
  else if (live) setStatus(owner ? "Saved on this device" : "Live");
}

function persistQueue(): void {
  if (!deckId) return;
  try {
    sessionStorage.setItem("provendeck-queue:" + deckId, JSON.stringify(offlineOps));
  } catch {
    // Private mode still keeps the in-memory queue.
  }
}

function restoreQueue(): void {
  if (!deckId) return;
  try {
    const raw = sessionStorage.getItem("provendeck-queue:" + deckId);
    if (!raw) return;
    const parsed = JSON.parse(raw) as DeckOp[][];
    if (Array.isArray(parsed)) offlineOps = parsed.filter((ops) => Array.isArray(ops) && ops.length);
  } catch {
    offlineOps = [];
  }
}

function enqueueOps(ops: DeckOp[]): void {
  if (!ops.length) return;
  offlineOps.push(ops);
  persistQueue();
  paintOfflineChip();
}

let flushing = false;

function flushQueue(): void {
  if (flushing || isOffline() || !client || !live) return;
  flushing = true;
  try {
    while (offlineOps.length) {
      const ops = offlineOps[0];
      const wire = client.push(ops);
      if (!wire) break;
      // Shift before send: the p2p socket delivers the ack synchronously, and that ack flushes again.
      offlineOps.shift();
      persistQueue();
      send({ t: "op", reqId: wire.reqId, rev: wire.baseRev, ops: wire.delta.ops, delta: wire.delta });
    }
    deck = client.view();
    paintOfflineChip();
    if (!queued()) setStatus(owner ? "Saved on this device" : "Live");
  } finally {
    flushing = false;
  }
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

function viewDeck(): Deck {
  return previewDeck || deck;
}

function slide() {
  const current = viewDeck();
  return current.slides[slideIndex] || current.slides[0];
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
  if (!isOffline()) setStatus("Saving…");
  const payload = { ...deck, ...(threads.length ? { threads } : {}) };
  if (live && deckId) {
    // The owner hub persists the shared file, including role tokens. A guest copy never keeps those tokens.
    if (!owner || isOffline()) {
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
    if (!isOffline()) setStatus(owner ? "Saved on this device" : "Live");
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
  if (isOffline()) setStatus(OFFLINE_CHIP);
  else setStatus("Saved on this device");
}

function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void persist(), 200);
}

function commit(ops: DeckOp[], recordUndo = true, redraw = true): void {
  if (!ops.length || !canEdit() || previewDeck) return;
  if (recordUndo) {
    undoStack.push(invert(deck, ops));
    redoStack = [];
  }
  if (live && client && isOffline()) {
    deck = apply(deck, ops);
    enqueueOps(ops);
  } else if (live && client) {
    const wire = client.push(ops);
    deck = client.view();
    if (wire) send({ t: "op", reqId: wire.reqId, rev: wire.baseRev, ops: wire.delta.ops, delta: wire.delta });
  } else {
    deck = apply(deck, ops);
  }
  if (slideIndex >= deck.slides.length) slideIndex = deck.slides.length - 1;
  if (redraw) render();
  scheduleSave();
  paintOfflineChip();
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
  viewDeck().slides.forEach((item, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "thumb" + (i === slideIndex ? " on" : "");
    btn.draggable = true;
    btn.dataset.index = String(i);
    btn.setAttribute("aria-label", "Slide " + (i + 1));
    btn.setAttribute("aria-current", i === slideIndex ? "true" : "false");
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", i === slideIndex ? "true" : "false");
    btn.tabIndex = i === slideIndex ? 0 : -1;
    const mini = document.createElement("div");
    mini.className = "mini";
    mini.style.background = item.bg?.startsWith("data:") ? viewDeck().theme.bg : item.bg || viewDeck().theme.bg;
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
  canvas.style.marginRight = "";
  canvas.style.marginBottom = "";
  if (phone()) {
    const scale = Math.min(1, Math.max(0.1, (wrap.clientWidth - 16) / deckW()));
    canvas.style.transformOrigin = "top left";
    canvas.style.transform = `scale(${scale})`;
    canvas.style.marginRight = deckW() * (scale - 1) + "px";
    canvas.style.marginBottom = deckH() * (scale - 1) + "px";
    wrap.style.minHeight = "";
  } else {
    canvas.style.transformOrigin = "center center";
    canvas.style.transform = `scale(${zoom})`;
    wrap.style.minHeight = "";
  }
}

function renderCanvas(): void {
  const canvas = $("#canvas");
  const current = slide();
  const theme = viewDeck().theme;
  if (current.bg?.startsWith("data:")) {
    canvas.style.background = `${theme.bg} url("${current.bg}") center / cover no-repeat`;
  } else {
    canvas.style.background = current.bg || theme.bg;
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
        el.style.fontFamily = obj.font || theme.font;
        el.style.fontSize = (obj.size || 22) + "px";
        el.style.color = obj.color || theme.color;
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
        edit.contentEditable = canEdit() && !previewDeck ? "true" : "false";
        edit.spellcheck = false;
        edit.addEventListener("focus", () => {
          if (!canEdit() || previewDeck) {
            edit.blur();
            return;
          }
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
          if (!canEdit() || previewDeck) {
            edit.textContent = objText(obj);
            return;
          }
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
          void paintSign();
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
    } else if (obj.type === "grid-embed") {
      paintGridEmbed(el, obj);
    } else if (obj.type === "grid") {
      el.textContent = "Grid";
    } else if (obj.type === "sig") {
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
  if (ownerAway) {
    banner.hidden = false;
    banner.textContent = AWAY_BANNER;
    banner.setAttribute("role", "status");
    document.body.dataset.role = "view";
    return;
  }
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

function paintTable(root: HTMLElement, headers: string[], rows: string[][]): void {
  const table = document.createElement("table");
  if (headers.length) {
    const tr = document.createElement("tr");
    for (const header of headers) {
      const th = document.createElement("th");
      th.textContent = header;
      tr.append(th);
    }
    table.append(tr);
  }
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const cell of row) {
      const td = document.createElement("td");
      td.textContent = cell;
      tr.append(td);
    }
    table.append(tr);
  }
  root.append(table);
}

function paintGridEmbed(el: HTMLElement, obj: GridEmbedObject): void {
  const wrap = document.createElement("div");
  wrap.className = "embed-body";
  paintTable(wrap, obj.snapshot.headers, obj.snapshot.rows);
  const meta = document.createElement("div");
  meta.className = "embed-meta";
  const badge = document.createElement("span");
  badge.className = obj.mode === "live" ? "embed-live" : "embed-badge";
  badge.dataset.embedBadge = obj.id;
  badge.textContent = obj.mode === "live" ? "Live" : SNAPSHOT_BADGE;
  const stamp = document.createElement("span");
  stamp.className = "embed-time";
  stamp.dataset.embedTime = obj.id;
  stamp.textContent = obj.snapshot.updatedAt ? "Updated " + formatUpdatedAt(obj.snapshot.updatedAt) : "";
  const refresh = document.createElement("button");
  refresh.type = "button";
  refresh.className = "embed-refresh";
  refresh.dataset.embedRefresh = obj.id;
  refresh.textContent = "Refresh";
  refresh.addEventListener("pointerdown", (event) => event.stopPropagation());
  refresh.addEventListener("click", (event) => {
    event.stopPropagation();
    void refreshGrid(obj.id);
  });
  meta.append(badge, stamp, refresh);
  el.append(wrap, meta);
  const token = ++embedPaint;
  void resolveEmbed(gridHost(), obj).then((resolved) => {
    if (token > embedPaint + 50) return;
    const host = document.querySelector(`[data-obj-id="${obj.id}"]`);
    if (!host) return;
    const body = host.querySelector(".embed-body");
    if (body) {
      body.innerHTML = "";
      paintTable(body as HTMLElement, resolved.snapshot.headers, resolved.snapshot.rows);
    }
    const liveBadge = host.querySelector(`[data-embed-badge="${obj.id}"]`);
    if (liveBadge) {
      liveBadge.textContent = resolved.live ? "Live" : SNAPSHOT_BADGE;
      liveBadge.className = resolved.live ? "embed-live" : "embed-badge";
    }
    const time = host.querySelector(`[data-embed-time="${obj.id}"]`);
    if (time) time.textContent = resolved.updatedAt ? "Updated " + formatUpdatedAt(resolved.updatedAt) : "";
  });
}

function render(): void {
  const shown = viewDeck();
  ($("#title") as HTMLInputElement).value = shown.title;
  ($("#title") as HTMLInputElement).readOnly = !!previewDeck || !canEdit();
  ($("#notes") as HTMLTextAreaElement).value = textPlain(slide().notes);
  ($("#notes") as HTMLTextAreaElement).dataset.slideId = slide().id;
  ($("#notes") as HTMLTextAreaElement).readOnly = !!previewDeck || !canEdit();
  document.body.classList.toggle("previewing", !!previewDeck);
  $("#preview-banner").hidden = !previewDeck;
  renderFilmstrip();
  renderCanvas();
  renderProps();
  paintAvatars();
  paintRole();
  paintComments();
  paintFidelity();
  paintHistory();
  void paintSign();
  present?.refresh();
  (window as unknown as { __deck: unknown }).__deck = api();
}

function bookFromRecord(data: unknown): Book | null {
  if (!data || typeof data !== "object") return null;
  const rec = data as { book?: Book; sheets?: Book["sheets"] };
  if (rec.book && Array.isArray(rec.book.sheets)) return rec.book;
  if (Array.isArray(rec.sheets)) return rec as Book;
  return null;
}

function gridHost(): GridHost {
  const injected = (window as unknown as { __gridHost?: GridHost }).__gridHost;
  return {
    async listWorkbooks() {
      if (injected) return injected.listWorkbooks();
      const rows = await listRecords("book");
      return rows.map((row) => {
        const book = bookFromRecord(row.data) || emptyBook();
        return {
          bookId: row.id,
          path: "/ProvenGrid/" + (row.title || "Untitled") + ".psgrid",
          title: row.title || "Untitled spreadsheet",
          sheets: book.sheets.map((sheet) => sheet.name),
        };
      });
    },
    async readWorkbook(source) {
      if (gridUnavailable) return null;
      if (injected) return injected.readWorkbook(source);
      if (source.bookId) {
        const saved = await loadRecord("book:" + source.bookId);
        return bookFromRecord(saved?.data);
      }
      if (source.path) {
        const rows = await listRecords("book");
        const hit = rows.find((row) => source.path?.includes(row.title) || source.path?.includes(row.id));
        return hit ? bookFromRecord(hit.data) : null;
      }
      if (source.cid) {
        const rows = await listRecords("book");
        const hit = rows.find((row) => row.id === source.cid);
        return hit ? bookFromRecord(hit.data) : null;
      }
      return null;
    },
  };
}

async function refreshGrid(objId: string): Promise<void> {
  const hostSlide = deck.slides.find((item) => item.objects.some((obj) => obj.id === objId));
  const obj = hostSlide?.objects.find((item) => item.id === objId);
  if (!hostSlide || !obj || obj.type !== "grid-embed" || !canEdit() || previewDeck) return;
  const next = await refreshEmbed(gridHost(), obj);
  commit([{ t: "obj:patch", slideId: hostSlide.id, objId, patch: { snapshot: next.snapshot, mode: next.mode } }]);
}

function paintHistory(): void {
  const list = $("#history-list");
  if (!list) return;
  const rows = listVersions(deck);
  const stamp = rows.map((row) => row.id + ":" + (row.name || "") + ":" + row.at).join("|") || "empty";
  if (list.dataset.stamp === stamp) return;
  list.dataset.stamp = stamp;
  list.innerHTML = "";
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No saved versions yet.";
    list.append(empty);
    return;
  }
  for (const row of rows) {
    const card = document.createElement("article");
    card.className = "history-card";
    card.dataset.versionId = row.id;
    const title = document.createElement("strong");
    title.textContent = row.name || "Saved version";
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = (row.author || "Unknown") + " · " + formatUpdatedAt(row.at);
    const preview = document.createElement("button");
    preview.type = "button";
    preview.dataset.previewVersion = row.id;
    preview.textContent = "Preview";
    const restore = document.createElement("button");
    restore.type = "button";
    restore.dataset.restoreVersion = row.id;
    restore.textContent = "Restore this version";
    card.append(title, who, preview, restore);
    list.append(card);
  }
}

function openHistory(): void {
  paintHistory();
  if (phone()) {
    const sheet = $("#history-sheet");
    const panel = $("#history");
    sheet.innerHTML = "";
    panel.hidden = false;
    $("#history-close").hidden = true;
    sheet.append(panel);
    const close = document.createElement("button");
    close.type = "button";
    close.id = "history-sheet-close";
    close.textContent = "Close";
    close.addEventListener("click", () => closeHistory());
    sheet.append(close);
    sheet.hidden = false;
    return;
  }
  $("#history").hidden = false;
}

function closeHistory(): void {
  const sheet = $("#history-sheet");
  const panel = $("#history");
  if (sheet && !sheet.hidden) {
    sheet.hidden = true;
    $("#props").before(panel);
  }
  $("#history-close").hidden = false;
  panel.hidden = true;
}

function openPreview(id: string): void {
  const next = previewVersion(deck, id);
  if (!next) return;
  previewDeck = next;
  previewId = id;
  slideIndex = 0;
  selectedId = null;
  $("#preview-label").textContent = "Previewing " + (deck.versions?.find((item) => item.id === id)?.name || "a saved version");
  render();
}

function closePreview(): void {
  previewDeck = null;
  previewId = null;
  render();
}

function restoreNamed(id: string): void {
  if (!canEdit()) return;
  const result = restoreVersion(deck, id, displayName());
  if (!result) return;
  previewDeck = null;
  previewId = null;
  const ops: DeckOp[] = [
    { t: "version:name", id: result.before.id, name: result.before.name || "Before restore", at: result.before.at, author: result.before.author, deckHash: result.before.deckHash, snapshot: result.before.snapshot },
    { t: "version:restore", id, snapshot: result.deck, versions: result.deck.versions || [] },
  ];
  if (live && client) commit(ops);
  else {
    deck = result.deck;
    undoStack = [];
    redoStack = [];
    slideIndex = 0;
    selectedId = null;
    render();
    scheduleSave();
  }
}

async function nameThisVersion(): Promise<void> {
  if (!canEdit() || previewDeck) return;
  const name = window.prompt("Name this version");
  if (!name?.trim()) return;
  const { version } = nameVersion(deck, name.trim(), displayName());
  commit([{ t: "version:name", id: version.id, name: version.name || name.trim(), at: version.at, author: version.author, deckHash: version.deckHash, snapshot: version.snapshot }]);
}

async function paintSign(): Promise<void> {
  const stamp = $("#gold-stamp");
  if (!stamp) return;
  signResults = await verifyDeck(deck);
  const state = deckSignState(signResults);
  stamp.hidden = state === "unsigned";
  stamp.classList.toggle("modified", state !== "valid");
  stamp.textContent = state === "valid" ? "Verified" : state === "modified" ? "Modified after signing" : state === "invalid" ? "Invalid signature" : "Verified";
  const list = $("#verify-list");
  if (!list || $("#verify-dialog").hidden) return;
  paintVerifyList();
}

function paintVerifyList(): void {
  const list = $("#verify-list");
  list.innerHTML = "";
  if (!signResults.length) {
    list.textContent = "This deck is not signed.";
    return;
  }
  for (const row of signResults) {
    const card = document.createElement("article");
    card.className = "history-card";
    card.dataset.signer = row.stored.signer;
    card.dataset.method = methodLabel(row.stored.method);
    card.dataset.status = row.status;
    const who = document.createElement("div");
    who.textContent = (row.stored.name || row.stored.signer) + " · " + methodLabel(row.stored.method);
    const when = document.createElement("div");
    when.className = "who";
    when.textContent = formatUpdatedAt(row.stored.timestamp);
    const status = document.createElement("div");
    status.className = "verify-status";
    status.textContent = row.status;
    card.append(who, when, status);
    list.append(card);
  }
}

function openSign(): void {
  $("#sign-purpose").textContent = SIGN_PURPOSE;
  $("#sign-cost").textContent = SIGN_COST;
  $("#sign-dialog").hidden = false;
}

async function walletSigner(): Promise<DeckSigner> {
  const injected = (window as unknown as { __deckWalletSigner?: DeckSigner; __deckWalletKey?: Hex }).__deckWalletSigner;
  if (injected) return injected;
  const key = (window as unknown as { __deckWalletKey?: Hex }).__deckWalletKey;
  if (key) return signerFromPrivateKey(key, "wallet", displayName());
  const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  if (!eth) throw new Error("Connect a wallet to sign.");
  const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  const address = accounts?.[0];
  if (!address) throw new Error("The wallet returned no account.");
  return {
    method: "wallet",
    address,
    name: displayName(),
    async sign(message: string) {
      const hex = "0x" + [...new TextEncoder().encode(message)].map((b) => b.toString(16).padStart(2, "0")).join("");
      return String(await eth.request({ method: "personal_sign", params: [hex, address] }));
    },
  };
}

async function prfFromPasskey(): Promise<Uint8Array | null> {
  const stored = loadPasskey();
  if (!stored || !navigator.credentials?.get) return null;
  try {
    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: Uint8Array.from(atob(stored.credentialId.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0)) }],
        userVerification: "required",
        extensions: { prf: { eval: { first: new TextEncoder().encode("ProvenDeck-sign-v1") } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    const ext = cred?.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } } | undefined;
    const first = ext?.prf?.results?.first;
    return first ? new Uint8Array(first) : null;
  } catch {
    return null;
  }
}

async function passkeySigner(): Promise<DeckSigner> {
  const injected = (window as unknown as { __deckPasskeySigner?: DeckSigner; __deckPasskeyKey?: Hex }).__deckPasskeySigner;
  if (injected) return injected;
  const key = (window as unknown as { __deckPasskeyKey?: Hex }).__deckPasskeyKey;
  if (key) return signerFromPrivateKey(key, "passkey", displayName());
  const prf = await prfFromPasskey();
  if (!prf) throw new Error("No passkey signer is available.");
  return passkeySignerFromPrf(prf, displayName());
}

async function finishSign(kind: "wallet" | "passkey"): Promise<void> {
  try {
    const signer = kind === "wallet" ? await walletSigner() : await passkeySigner();
    const stored = await signDeck(deck, signer);
    commit([{ t: "sig:add", signature: stored }]);
    $("#sign-dialog").hidden = true;
    announce("Signed with " + methodLabel(stored.method));
  } catch (err) {
    announce(err instanceof Error ? err.message : "Could not sign");
  }
}

async function openGridDialog(): Promise<void> {
  const books = await gridHost().listWorkbooks();
  const bookSel = $("#grid-book") as HTMLSelectElement;
  const sheetSel = $("#grid-sheet") as HTMLSelectElement;
  bookSel.innerHTML = "";
  for (const book of books) {
    const opt = document.createElement("option");
    opt.value = book.bookId || book.path || book.title;
    opt.textContent = book.title;
    opt.dataset.sheets = book.sheets.join("\n");
    opt.dataset.path = book.path || "";
    opt.dataset.cid = book.cid || "";
    bookSel.append(opt);
  }
  $("#grid-empty").hidden = books.length > 0;
  const fillSheets = () => {
    sheetSel.innerHTML = "";
    const sheets = (bookSel.selectedOptions[0]?.dataset.sheets || "Sheet1").split("\n").filter(Boolean);
    for (const name of sheets.length ? sheets : ["Sheet1"]) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      sheetSel.append(opt);
    }
  };
  bookSel.onchange = fillSheets;
  fillSheets();
  $("#grid-dialog").hidden = false;
}

async function insertGridEmbed(): Promise<void> {
  const bookSel = $("#grid-book") as HTMLSelectElement;
  const sheet = ($("#grid-sheet") as HTMLSelectElement).value || "Sheet1";
  const range = ($("#grid-range") as HTMLInputElement).value || "A1:B4";
  const bookId = bookSel.value;
  const path = bookSel.selectedOptions[0]?.dataset.path;
  const cid = bookSel.selectedOptions[0]?.dataset.cid;
  const source = { bookId, path: path || undefined, cid: cid || undefined, sheet, range };
  const book = await gridHost().readWorkbook(source);
  const snapshot = (book && snapshotFromBook(book, sheet, range)) || { headers: [], rows: [], updatedAt: Date.now() };
  const object = makeGridEmbed(source, snapshot, { x: 120, y: 180, w: 640, h: 240, z: maxZ() + 1 });
  if (!book) object.mode = "snapshot";
  $("#grid-dialog").hidden = true;
  commit([{ t: "obj:insert", slideId: slide().id, object }]);
  selectedId = object.id;
  render();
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
    versions: () => deck.versions || [],
    signatures: () => deck.signatures || [],
    signState: () => deckSignState(signResults),
    contentHash: () => deckContentHash(deck),
    previewId: () => previewId,
    queued: () => queued(),
    offline: () => isOffline(),
    ownerAway: () => ownerAway,
    copyState: () => ({
      raw: JSON.stringify({
        kind: "feladeck-p2p",
        title: deck.title,
        deck: { ...deck, ...(threads.length ? { threads } : {}) },
      }),
      title: deck.title,
      rev: client?.rev || 0,
      dirty: queued() || ownerAway,
    }),
    setGridUnavailable: (on: boolean) => {
      gridUnavailable = on;
      render();
    },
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

function closeComments(): void {
  const sheet = $("#comment-sheet");
  const panel = $("#comments");
  if (sheet && !sheet.hidden) {
    sheet.hidden = true;
    $("#props").before(panel);
  }
  panel.hidden = true;
}

function closeOverlays(): boolean {
  const dialogs = ["#share-dialog", "#sign-dialog", "#verify-dialog", "#pdf-dialog", "#grid-dialog"];
  for (const sel of dialogs) {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (el && !el.hidden) {
      el.hidden = true;
      return true;
    }
  }
  if (!$("#comment-sheet").hidden) {
    closeComments();
    return true;
  }
  if (!$("#history-sheet").hidden || !$("#history").hidden) {
    closeHistory();
    return true;
  }
  if (!$("#text-sheet").hidden) {
    $("#text-sheet").hidden = true;
    return true;
  }
  if (!$("#overflow-pop").hidden) {
    $("#overflow-pop").hidden = true;
    $("#overflow-btn").setAttribute("aria-expanded", "false");
    return true;
  }
  if (!$("#insert-pop").hidden || !$("#arrange-pop").hidden || !$("#file-pop").hidden) {
    closeMenus();
    return true;
  }
  if (!$("#comments").hidden) {
    $("#comments").hidden = true;
    return true;
  }
  return false;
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
    if (previewDeck) return;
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
    else if (kind === "grid") void openGridDialog();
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
  $("#history-btn").addEventListener("click", () => openHistory());
  $("#history-close").addEventListener("click", () => closeHistory());
  $("#name-version").addEventListener("click", () => void nameThisVersion());
  $("#history").addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest("button");
    if (!btn) return;
    if (btn.dataset.previewVersion) openPreview(btn.dataset.previewVersion);
    if (btn.dataset.restoreVersion) restoreNamed(btn.dataset.restoreVersion);
  });
  $("#preview-close").addEventListener("click", () => closePreview());
  $("#preview-restore").addEventListener("click", () => {
    if (previewId) restoreNamed(previewId);
  });
  $("#sign-btn").addEventListener("click", () => openSign());
  $("#sign-close").addEventListener("click", () => {
    $("#sign-dialog").hidden = true;
  });
  $("#sign-wallet").addEventListener("click", () => void finishSign("wallet"));
  $("#sign-passkey").addEventListener("click", () => void finishSign("passkey"));
  $("#gold-stamp").addEventListener("click", () => {
    $("#verify-dialog").hidden = false;
    paintVerifyList();
  });
  $("#verify-close").addEventListener("click", () => {
    $("#verify-dialog").hidden = true;
  });
  $("#grid-insert").addEventListener("click", () => void insertGridEmbed());
  $("#grid-close").addEventListener("click", () => {
    $("#grid-dialog").hidden = true;
  });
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
    if (kind === "history") openHistory();
    if (kind === "sign") openSign();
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
    if (event.key === "Escape") {
      if (closeOverlays()) {
        event.preventDefault();
        return;
      }
    }
    const film = (event.target as HTMLElement).closest("#filmstrip");
    if (film && (event.key === "ArrowDown" || event.key === "ArrowRight" || event.key === "ArrowUp" || event.key === "ArrowLeft")) {
      event.preventDefault();
      const delta = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
      slideIndex = Math.min(deck.slides.length - 1, Math.max(0, slideIndex + delta));
      selectedId = null;
      render();
      ($("#filmstrip .thumb.on") as HTMLElement | null)?.focus();
      sendSel();
      return;
    }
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
      const target = event.target as HTMLElement;
      if (!target.closest("#canvas")) return;
      const ids = [...slide().objects].sort((a, b) => a.z - b.z).map((item) => item.id);
      if (!ids.length) return;
      const focusedId = target.closest("[data-obj-id]")?.getAttribute("data-obj-id") || selectedId;
      const i = focusedId ? ids.indexOf(focusedId) : -1;
      if (!event.shiftKey && i === ids.length - 1) return;
      if (event.shiftKey && i <= 0) return;
      event.preventDefault();
      selectedId = ids[i < 0 ? (event.shiftKey ? ids.length - 1 : 0) : i + (event.shiftKey ? -1 : 1)];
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
    const parts = splitRoomFragment(location.hash);
    const hash = joinRoomFragment({ secret: secret || parts.secret, token: "", fp: parts.fp });
    location.href = (hostBase() || "/provendeck") + "/d/" + created.id + location.search + (hash ? "#" + hash : "");
    return;
  }
  const dialog = $("#share-dialog");
  const rows = $("#role-links");
  rows.innerHTML = "";
  if (p2p) appendRoleShareRows(rows, shareLink(location.href));
  const fp = splitPrivateFragment(location.hash).fp;
  if (fp) {
    const priv = document.createElement("button");
    priv.type = "button";
    priv.id = "copy-private-link";
    priv.textContent = "Copy private link";
    priv.addEventListener("click", () => {
      const url = liveShareLink(shareLink(location.href));
      void navigator.clipboard.writeText(url).then(() => {
        priv.textContent = "Copied";
        window.setTimeout(() => {
          priv.textContent = "Copy private link";
        }, 1500);
      }).catch(() => announce(url));
    });
    rows.append(priv);
  }
  dialog.hidden = false;
  ($("#share-close") as HTMLButtonElement).focus();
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
  if (!client) client = new DeckClient(SID);
  restoreQueue();
  if (ws) {
    ws.onclose = null;
    ws.close();
  }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/deck?deck=${encodeURIComponent(id)}`);
  ws.onopen = () => {
    hubUp = true;
    send({ t: "hello", sid: SID, name: selfName, token: roleTokenFromHash() || undefined });
    paintOfflineChip();
  };
  ws.onclose = () => {
    hubUp = false;
    paintOfflineChip();
    window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(() => {
      if (navigator.onLine === false) return;
      connectLive(id);
    }, 800);
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
    if (msg.t === "init") {
      const next = parseDeck(serializeDeck(msg.deck as Deck));
      client!.load(next, Number(msg.rev) || 0);
      deck = client!.view();
      role = msg.role === "comment" || msg.role === "view" ? msg.role : "edit";
      ownerAway = false;
      const self = msg.self as { name?: string; color?: string };
      selfName = self?.name || selfName;
      selfColor = self?.color || selfColor;
      threads = ((msg.threads as unknown[]) || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
      remotes = ((msg.presence as typeof remotes) || []).filter((person) => person.sid && person.sid !== SID);
      liveReady = true;
      hubUp = true;
      present?.handleMessage(msg);
      flushQueue();
      render();
      sendSel();
      paintOfflineChip();
    } else if (msg.t === "ack" && client) {
      const next = client.ack(Number(msg.reqId), (msg.assignedRev as number | null) ?? null, Number(msg.serverRev), (msg.delta as { ops: DeckOp[] } | null) || null);
      deck = client.view();
      if (next) send({ t: "op", reqId: next.reqId, rev: next.baseRev, ops: next.delta.ops, delta: next.delta });
      flushQueue();
      paintOfflineChip();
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
      ownerAway = typeof msg.banner === "string" && /away|read-only/i.test(msg.banner) && role === "view";
      if (ownerAway) role = "view";
      paintRole();
      render();
      const wait = document.querySelector("#p2p-wait") as HTMLElement | null;
      if (wait && ownerAway) {
        wait.hidden = false;
        wait.textContent = AWAY_BANNER;
      }
    } else if (msg.t === "reject") {
      present?.handleMessage(msg);
      if (client) deck = client.view();
      if (!editing) render();
    } else if (typeof msg.t === "string" && (msg.t.startsWith("present:") || msg.t.startsWith("qa:"))) {
      present?.handleMessage(msg);
    }
  };
}

async function loadPrivateDeck(): Promise<boolean> {
  const injected = (window as unknown as { __p2pPrivateDeck?: { deck: Deck; title: string } }).__p2pPrivateDeck;
  if (injected?.deck) {
    deck = parseDeck(serializeDeck(injected.deck));
    if (injected.title) deck.title = injected.title;
    threads = (deck.threads || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
    return true;
  }
  if (!splitPrivateFragment(location.hash).fp) return false;
  try {
    const bytes = await readPrivateVersion();
    if (!bytes) return false;
    deck = parseDeckFile(new TextDecoder().decode(bytes));
    threads = (deck.threads || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
    return true;
  } catch {
    announce("Could not open this private presentation");
    return false;
  }
}

function bindConnectivity(): void {
  window.addEventListener("offline", () => paintOfflineChip());
  window.addEventListener("online", () => {
    paintOfflineChip();
    if (live && deckId && (!ws || ws.readyState !== WebSocket.OPEN)) connectLive(deckId);
    else flushQueue();
    paintOfflineChip();
  });
  paintOfflineChip();
}

async function boot(): Promise<void> {
  const id = roomId();
  const p2p = (window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__;
  bindConnectivity();
  window.addEventListener("provendeck-private", () => {
    void loadPrivateDeck().then((ok) => {
      if (ok) render();
    });
  });
  if (p2p && id) {
    bindCanvas();
    bindUi();
    bindPresent();
    connectLive(id);
    render();
    (window as unknown as { __deck: unknown }).__deck = api();
    return;
  }
  const openedPrivate = await loadPrivateDeck();
  if (!openedPrivate) {
    const saved = await loadRecord(STORE_KEY);
    if (saved?.data && typeof saved.data === "object") {
      try {
        deck = parseDeckFile(JSON.stringify(saved.data));
        threads = (deck.threads || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
      } catch {
        try {
          deck = parseDeck(serializeDeck(saved.data as Deck));
          threads = (deck.threads || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
        } catch {
          deck = blankDeck();
        }
      }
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
