import { restoreDoc } from "../../../src/shared/doc.ts";
import { loadRecord, saveRecord } from "../../../p2p/src/idb.ts";
import {
  type Deck,
  type DeckObject,
  type Layout,
  type ShapeKind,
  DECK_H,
  DECK_W,
  applyLayout,
  blankDeck,
  cellKey,
  cloneDeck,
  emptyText,
  makeSlide,
  newId,
  parseDeck,
  serializeDeck,
  templateDeck,
  textPlain,
  type TemplateName,
} from "./model.ts";
import { type DeckOp, apply, insertDelta, invert, moveSlideOp } from "./ot.ts";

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

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

function phone(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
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
  await saveRecord({
    key: STORE_KEY,
    kind: "deck",
    id: "local",
    title: deck.title,
    updated: Date.now(),
    rev: 0,
    data: deck,
  });
  setStatus("Saved on this device");
}

function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void persist(), 200);
}

function commit(ops: DeckOp[], recordUndo = true): void {
  if (!ops.length) return;
  if (recordUndo) {
    undoStack.push(invert(deck, ops));
    redoStack = [];
  }
  deck = apply(deck, ops);
  if (slideIndex >= deck.slides.length) slideIndex = deck.slides.length - 1;
  render();
  scheduleSave();
}

function undo(): void {
  const ops = undoStack.pop();
  if (!ops) return;
  redoStack.push(invert(deck, ops));
  deck = apply(deck, ops);
  if (slideIndex >= deck.slides.length) slideIndex = Math.max(0, deck.slides.length - 1);
  render();
  scheduleSave();
}

function redo(): void {
  const ops = redoStack.pop();
  if (!ops) return;
  undoStack.push(invert(deck, ops));
  deck = apply(deck, ops);
  render();
  scheduleSave();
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

function replaceTextOps(obj: DeckObject, next: string): DeckOp[] {
  const current = objText(obj);
  if (current === next) return [];
  const target = obj.type === "shape" ? { kind: "shape" as const, objId: obj.id } : { kind: "obj" as const, objId: obj.id };
  const before = restoreDoc(obj.type === "text" ? obj.text : obj.type === "shape" ? obj.text || emptyText() : emptyText());
  const ops: DeckOp[] = [];
  if (before.text.length > 1) {
    ops.push({ t: "text:op", slideId: slide().id, target, delta: { ops: [{ t: "d", n: before.text.length - 1 }] }, sid: SID });
  }
  if (next) ops.push({ t: "text:op", slideId: slide().id, target, delta: insertDelta(next, 0), sid: SID });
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
    mini.style.background = item.bg || deck.theme.bg;
    const title = item.objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    mini.textContent = title && title.type === "text" ? textPlain(title.text) || "Slide " + (i + 1) : "Slide " + (i + 1);
    const num = document.createElement("div");
    num.className = "num";
    num.textContent = String(i + 1) + (item.hidden ? " · hidden" : "");
    btn.append(mini, num);
    btn.addEventListener("click", () => {
      slideIndex = i;
      selectedId = null;
      render();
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
  if (phone()) {
    const scale = Math.min(1, (wrap.clientWidth - 16) / DECK_W);
    canvas.style.transform = `scale(${scale})`;
    canvas.style.width = DECK_W + "px";
    canvas.style.height = DECK_H + "px";
    wrap.style.minHeight = DECK_H * scale + 16 + "px";
  } else {
    canvas.style.transform = `scale(${zoom})`;
    wrap.style.minHeight = "";
  }
}

function renderCanvas(): void {
  const canvas = $("#canvas");
  const current = slide();
  canvas.style.background = current.bg || deck.theme.bg;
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
          if (edit.classList.contains("placeholder")) {
            edit.classList.remove("placeholder");
            edit.textContent = "";
          }
        });
        edit.addEventListener("input", () => {
          const live = slide().objects.find((item) => item.id === obj.id);
          if (!live) return;
          const next = edit.textContent || "";
          if (live.type === "text") live.text = emptyText(next);
          if (live.type === "shape") live.text = emptyText(next);
        });
        edit.addEventListener("blur", () => {
          editing = false;
          const next = edit.textContent || "";
          const before = edit.dataset.before || "";
          const live = slide().objects.find((item) => item.id === obj.id) || obj;
          if (live.type === "text") live.text = emptyText(before);
          if (live.type === "shape") live.text = emptyText(before);
          commit(replaceTextOps(live, next));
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

function render(): void {
  ($("#title") as HTMLInputElement).value = deck.title;
  ($("#notes") as HTMLTextAreaElement).value = textPlain(slide().notes);
  renderFilmstrip();
  renderCanvas();
  renderProps();
  (window as unknown as { __deck: unknown }).__deck = api();
}

function api() {
  return {
    ready: true,
    deck: () => deck,
    slideIndex: () => slideIndex,
    selected: () => selectedId,
    text: (placeholder: string) => {
      const obj = slide().objects.find((item) => item.type === "text" && item.placeholder === placeholder);
      return obj && obj.type === "text" ? textPlain(obj.text) : "";
    },
    object: (id: string) => slide().objects.find((obj) => obj.id === id) || null,
  };
}

function canvasPoint(event: PointerEvent): { x: number; y: number } {
  const canvas = $("#canvas");
  const box = canvas.getBoundingClientRect();
  const scale = box.width / DECK_W;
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
    const obj = selected();
    if (!obj) return;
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
    if (!drag) return;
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
  $("#insert-btn").setAttribute("aria-expanded", "false");
  $("#arrange-btn").setAttribute("aria-expanded", "false");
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
  if (kind === "center") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { x: (DECK_W - obj.w) / 2 } }]);
  if (kind === "right") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { x: DECK_W - obj.w } }]);
  if (kind === "top") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { y: 0 } }]);
  if (kind === "middle") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { y: (DECK_H - obj.h) / 2 } }]);
  if (kind === "bottom") commit([{ t: "obj:patch", slideId: slide().id, objId: obj.id, patch: { y: DECK_H - obj.h } }]);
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

function flushEditing(): void {
  const active = document.activeElement as HTMLElement | null;
  if (active && active.classList.contains("edit")) active.blur();
}

function bindUi(): void {
  $("#title").addEventListener("change", () => {
    deck = { ...deck, title: ($("#title") as HTMLInputElement).value || "Untitled presentation" };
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
  $("#notes").addEventListener("change", () => {
    const next = ($("#notes") as HTMLTextAreaElement).value;
    const current = textPlain(slide().notes);
    if (current === next) return;
    const ops: DeckOp[] = [];
    const before = restoreDoc(slide().notes || emptyText());
    if (before.text.length > 1) ops.push({ t: "text:op", slideId: slide().id, target: { kind: "notes" }, delta: { ops: [{ t: "d", n: before.text.length - 1 }] }, sid: SID });
    if (next) ops.push({ t: "text:op", slideId: slide().id, target: { kind: "notes" }, delta: insertDelta(next, 0), sid: SID });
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
  $("#download").addEventListener("click", () => {
    const blob = new Blob([serializeDeck(deck)], { type: "application/vnd.feladeck+json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (deck.title || "Untitled") + ".psdeck";
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $("#upload").addEventListener("click", () => ($("#file-deck") as HTMLInputElement).click());
  $("#file-deck").addEventListener("change", async () => {
    const file = ($("#file-deck") as HTMLInputElement).files?.[0];
    if (!file) return;
    deck = parseDeck(await file.text());
    slideIndex = 0;
    selectedId = null;
    render();
    scheduleSave();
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
  $("#share").addEventListener("click", () => announce("Share is available in a later phase"));
  $("#present").addEventListener("click", () => announce("Present is available in a later phase"));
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

async function boot(): Promise<void> {
  const saved = await loadRecord(STORE_KEY);
  if (saved?.data && typeof saved.data === "object") {
    try {
      deck = parseDeck(serializeDeck(saved.data as Deck));
    } catch {
      deck = blankDeck();
    }
  }
  bindCanvas();
  bindUi();
  render();
  (window as unknown as { __deck: unknown }).__deck = api();
}

void boot();
