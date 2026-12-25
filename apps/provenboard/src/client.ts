import { nearestAnchor, rerouteConnectors } from "./connectors.ts";
import {
  BOARD_EXT,
  BOARD_MIME,
  type Board,
  type Camera,
  type Point,
  BoardHistory,
  assignFrameContainment,
  blankBoard,
  bringToFront,
  cloneBoard,
  contentBounds,
  deleteObjects,
  findObject,
  groupIntoFrame,
  makeImage,
  moveObjects,
  nextZ,
  sendToBack,
  serializeBoard,
  setLocked,
} from "./model.ts";
import { downloadBlob, exportJson, exportPdf, exportPngBlob, exportSvg, importBoard } from "./export.ts";
import { fitCamera, renderFrames, renderMinimap, renderWorld, worldFromClient } from "./render.ts";
import {
  TOOL_KEYS,
  type Tool,
  finishConnector,
  finishFrame,
  finishStroke,
  hitObject,
  isShapeTool,
  placeShape,
  placeSticky,
  placeText,
  resizeObject,
} from "./tools.ts";

const STORE_KEY = "board:local";
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

let board: Board = blankBoard();
let camera: Camera = { x: 80, y: 80, zoom: 1 };
let tool: Tool = "select";
let selection: string[] = [];
let editingId: string | null = null;
let history = new BoardHistory();
let spaceDown = false;
let minimapOn = true;
let saveTimer = 0;
let world: HTMLElement;
let drag: Drag | null = null;
let pinch: { dist: number; zoom: number; cx: number; cy: number } | null = null;
const pointers = new Map<number, Point>();

type Drag =
  | { kind: "pan"; x: number; y: number; cx: number; cy: number }
  | { kind: "move"; ids: string[]; x: number; y: number; start: Board }
  | { kind: "resize"; id: string; handle: string; start: Board }
  | { kind: "stroke"; points: Point[] }
  | { kind: "connector"; from: Point; to: Point }
  | { kind: "frame"; from: Point; to: Point }
  | { kind: "marquee"; from: Point; to: Point };

function phone(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

function viewport(): HTMLElement {
  return $("#viewport");
}

function setStatus(text: string): void {
  $("#status").textContent = text;
}

function announce(text: string): void {
  $("#live").textContent = text;
}

function commit(): void {
  history.push(board);
}

function persist(): void {
  window.clearTimeout(saveTimer);
  setStatus("Saving…");
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(STORE_KEY, serializeBoard({ ...board, camera }));
      setStatus("Saved on this device");
    } catch {
      setStatus("Could not save");
    }
  }, 200);
}

function loadLocal(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    board = importBoard(raw);
    camera = { ...board.camera };
  } catch {
    board = blankBoard();
  }
}

function setTool(next: Tool): void {
  tool = next;
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.dataset.tool === next ? "true" : "false");
  });
  viewport().style.cursor = next === "hand" ? "grab" : next === "select" ? "default" : "crosshair";
  render();
}

function viewSize(): { w: number; h: number } {
  const rect = viewport().getBoundingClientRect();
  return { w: rect.width, h: rect.height };
}

function worldPoint(event: { clientX: number; clientY: number }): Point {
  return worldFromClient(viewport(), camera, event.clientX, event.clientY);
}

function zoomAt(clientX: number, clientY: number, nextZoom: number): void {
  const rect = viewport().getBoundingClientRect();
  const before = worldFromClient(viewport(), camera, clientX, clientY);
  camera.zoom = Math.min(4, Math.max(0.1, nextZoom));
  camera.x = clientX - rect.left - before.x * camera.zoom;
  camera.y = clientY - rect.top - before.y * camera.zoom;
  render();
}

function zoomToFit(): void {
  const bounds = contentBounds(board);
  const { w, h } = viewSize();
  camera = bounds ? fitCamera(bounds, w, h) : { x: 80, y: 80, zoom: 1 };
  render();
}

function zoomToSelection(): void {
  const bounds = contentBounds(board, selection);
  if (!bounds) return zoomToFit();
  const { w, h } = viewSize();
  camera = fitCamera(bounds, w, h);
  render();
}

function jumpToFrame(id: string): void {
  const frame = findObject(board, id);
  if (!frame) return;
  const { w, h } = viewSize();
  camera = fitCamera(frame, w, h);
  selection = [id];
  render();
}

function paintSelectionBar(): void {
  const bar = $("#sel-toolbar");
  if (tool !== "select" || !selection.length) {
    bar.hidden = true;
    return;
  }
  const bounds = contentBounds(board, selection);
  if (!bounds) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const rect = viewport().getBoundingClientRect();
  const left = rect.left + camera.x + bounds.x * camera.zoom;
  const top = rect.top + camera.y + bounds.y * camera.zoom - 44;
  bar.style.left = Math.max(8, left) + "px";
  bar.style.top = Math.max(64, top) + "px";
  const first = findObject(board, selection[0]);
  if (first && first.type === "sticky") ($("#sel-color") as HTMLInputElement).value = first.fill;
  if (first && first.type === "shape") ($("#sel-color") as HTMLInputElement).value = first.fill;
  if (first && (first.type === "sticky" || first.type === "shape" || first.type === "text")) {
    ($("#sel-size") as HTMLInputElement).value = String(first.textSize);
  }
}

function render(): void {
  syncEditingText();
  rerouteConnectors(board);
  ($("#title") as HTMLInputElement).value = board.title;
  $("#zoom-label").textContent = Math.round(camera.zoom * 100) + "%";
  renderWorld({
    world,
    board,
    camera,
    selection,
    editingId,
    showAnchors: tool === "connector" || drag?.kind === "connector",
    connectorPreview: drag?.kind === "connector" ? { from: drag.from, to: drag.to } : null,
    strokePreview:
      drag?.kind === "stroke"
        ? { points: drag.points, color: tool === "marker" ? "#fbbc04" : "#202124", width: tool === "marker" ? 16 : 3, marker: tool === "marker" }
        : null,
  });
  renderFrames($("#frames-list"), board, selection[0] || null);
  renderFrames($("#frames-sheet-list"), board, selection[0] || null);
  const mini = $("#minimap") as HTMLCanvasElement;
  mini.hidden = !minimapOn;
  if (minimapOn) {
    const { w, h } = viewSize();
    renderMinimap(mini, board, camera, w, h);
  }
  paintSelectionBar();
  if (editingId) {
    const el = world.querySelector(`[data-obj-id="${editingId}"] .obj-text`) as HTMLElement | null;
    if (el) {
      el.addEventListener("input", () => {
        syncEditingText();
        persist();
      });
      if (document.activeElement !== el) {
        el.focus();
        queueMicrotask(() => el.focus());
      }
    }
  }
  (window as unknown as { __board: unknown }).__board = api();
}

function api() {
  return {
    ready: true,
    board: () => cloneBoard(board),
    camera: () => ({ ...camera }),
    selection: () => [...selection],
    tool: () => tool,
    setTool,
    zoomToFit,
    zoomToSelection,
  };
}

function syncEditingText(): void {
  if (!editingId) return;
  const el = world.querySelector(`[data-obj-id="${editingId}"] .obj-text`) as HTMLElement | null;
  const obj = findObject(board, editingId);
  if (el && obj && (obj.type === "sticky" || obj.type === "shape" || obj.type === "text")) {
    obj.text = el.textContent || "";
  }
}

function applyTextEdit(): void {
  syncEditingText();
  editingId = null;
}

function startEdit(id: string): void {
  const obj = findObject(board, id);
  if (!obj || obj.locked) return;
  if (obj.type !== "sticky" && obj.type !== "shape" && obj.type !== "text") return;
  editingId = id;
  render();
  const el = world.querySelector(`[data-obj-id="${id}"] .obj-text`) as HTMLElement | null;
  if (!el) return;
  el.focus();
  queueMicrotask(() => el.focus());
}

async function addImageFile(file: File): Promise<void> {
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image"));
    image.src = src;
  });
  commit();
  const max = 320;
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const obj = makeImage(80, 80, Math.max(40, img.width * scale), Math.max(40, img.height * scale), nextZ(board), src, file.name);
  board.objects.push(obj);
  selection = [obj.id];
  persist();
  render();
}

function fileTitle(ext: string): string {
  return (board.title || "Untitled board").replace(/[\\/]/g, " ") + ext;
}

async function runExport(kind: string): Promise<void> {
  applyTextEdit();
  rerouteConnectors(board);
  if (kind === "json") downloadBlob(exportJson({ ...board, camera }), fileTitle(BOARD_EXT), BOARD_MIME);
  if (kind === "svg") downloadBlob(exportSvg(board), fileTitle(".svg"), "image/svg+xml");
  if (kind === "pdf") downloadBlob(exportPdf(board) as BlobPart, fileTitle(".pdf"), "application/pdf");
  if (kind === "png") {
    const blob = await exportPngBlob(board);
    downloadBlob(blob, fileTitle(".png"), "image/png");
  }
  $("#export-pop").hidden = true;
  $("#export-sheet").hidden = true;
}

async function openBoardFile(file: File): Promise<void> {
  const raw = await file.text();
  commit();
  board = importBoard(raw);
  camera = { ...board.camera };
  selection = [];
  persist();
  render();
  announce("Opened board");
}

function onPointerDown(event: PointerEvent): void {
  if (event.button === 1 || tool === "hand" || spaceDown || (phone() && tool === "select" && pointers.size === 0 && event.pointerType === "touch" && !hitObject(board, worldPoint(event)))) {
    drag = { kind: "pan", x: event.clientX, y: event.clientY, cx: camera.x, cy: camera.y };
    viewport().setPointerCapture(event.pointerId);
    return;
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 2) {
    const pts = [...pointers.values()];
    pinch = {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      zoom: camera.zoom,
      cx: (pts[0].x + pts[1].x) / 2,
      cy: (pts[0].y + pts[1].y) / 2,
    };
    drag = null;
    return;
  }
  const point = worldPoint(event);
  applyTextEdit();
  if (tool === "sticky") {
    commit();
    const obj = placeSticky(board, point);
    selection = [obj.id];
    persist();
    setTool("select");
    startEdit(obj.id);
    return;
  }
  if (isShapeTool(tool)) {
    commit();
    const obj = placeShape(board, tool, point);
    selection = [obj.id];
    persist();
    setTool("select");
    return;
  }
  if (tool === "text") {
    commit();
    const obj = placeText(board, point);
    selection = [obj.id];
    persist();
    setTool("select");
    startEdit(obj.id);
    return;
  }
  if (tool === "pen" || tool === "marker") {
    drag = { kind: "stroke", points: [point] };
    viewport().setPointerCapture(event.pointerId);
    return;
  }
  if (tool === "connector") {
    const snap = nearestAnchor(board, point);
    drag = { kind: "connector", from: snap ? snap.point : point, to: point };
    viewport().setPointerCapture(event.pointerId);
    render();
    return;
  }
  if (tool === "frame") {
    drag = { kind: "frame", from: point, to: point };
    viewport().setPointerCapture(event.pointerId);
    return;
  }
  if (tool === "image") {
    ($("#file-image") as HTMLInputElement).click();
    return;
  }
  const handle = (event.target as HTMLElement).dataset.handle;
  const host = (event.target as HTMLElement).closest("[data-obj-id]") as HTMLElement | null;
  if (handle && host?.dataset.objId) {
    commit();
    drag = { kind: "resize", id: host.dataset.objId, handle, start: cloneBoard(board) };
    viewport().setPointerCapture(event.pointerId);
    return;
  }
  const hit = host?.dataset.objId ? findObject(board, host.dataset.objId) : hitObject(board, point);
  if (hit) {
    if (!selection.includes(hit.id)) selection = event.shiftKey ? [...selection, hit.id] : [hit.id];
    if (!hit.locked) {
      commit();
      drag = { kind: "move", ids: [...selection], x: point.x, y: point.y, start: cloneBoard(board) };
      viewport().setPointerCapture(event.pointerId);
    }
    render();
    return;
  }
  selection = [];
  if (phone()) {
    drag = { kind: "pan", x: event.clientX, y: event.clientY, cx: camera.x, cy: camera.y };
    viewport().setPointerCapture(event.pointerId);
  }
  render();
}

function onPointerMove(event: PointerEvent): void {
  if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pinch && pointers.size === 2) {
    const pts = [...pointers.values()];
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (pinch.dist > 0) zoomAt(pinch.cx, pinch.cy, pinch.zoom * (dist / pinch.dist));
    return;
  }
  if (!drag) return;
  if (drag.kind === "pan") {
    camera.x = drag.cx + (event.clientX - drag.x);
    camera.y = drag.cy + (event.clientY - drag.y);
    render();
    return;
  }
  const point = worldPoint(event);
  if (drag.kind === "move") {
    board = cloneBoard(drag.start);
    moveObjects(board, drag.ids, point.x - drag.x, point.y - drag.y);
    rerouteConnectors(board);
    render();
    return;
  }
  if (drag.kind === "resize") {
    board = cloneBoard(drag.start);
    const obj = findObject(board, drag.id);
    if (obj) resizeObject(obj, drag.handle, point);
    rerouteConnectors(board);
    render();
    return;
  }
  if (drag.kind === "stroke") {
    drag.points.push(point);
    render();
    return;
  }
  if (drag.kind === "connector") {
    const snap = nearestAnchor(board, point);
    drag.to = snap ? snap.point : point;
    render();
    return;
  }
  if (drag.kind === "frame") {
    drag.to = point;
  }
}

function onPointerUp(event: PointerEvent): void {
  pointers.delete(event.pointerId);
  if (pointers.size < 2) pinch = null;
  if (drag) {
    if (drag.kind === "stroke") {
      commit();
      finishStroke(board, tool === "marker" ? "marker" : "pen", drag.points, tool === "marker" ? "#fbbc04" : "#202124");
      persist();
    } else if (drag.kind === "connector") {
      commit();
      const obj = finishConnector(board, drag.from, drag.to);
      rerouteConnectors(board);
      selection = [obj.id];
      persist();
      setTool("select");
    } else if (drag.kind === "frame") {
      commit();
      const frame = finishFrame(board, drag.from, drag.to);
      if (frame.type === "frame") assignFrameContainment(board, frame);
      selection = [frame.id];
      persist();
      setTool("select");
    } else if (drag.kind === "move" || drag.kind === "resize") {
      persist();
    }
    drag = null;
    render();
  }
  if (editingId) {
    const el = world.querySelector(`[data-obj-id="${editingId}"] .obj-text`) as HTMLElement | null;
    el?.focus();
    queueMicrotask(() => el?.focus());
  }
}

function bindViewport(): void {
  const view = viewport();
  world = document.createElement("div");
  world.className = "world";
  world.id = "world";
  view.append(world);
  view.addEventListener("pointerdown", onPointerDown);
  view.addEventListener("pointermove", onPointerMove);
  view.addEventListener("pointerup", onPointerUp);
  view.addEventListener("pointercancel", onPointerUp);
  view.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
      zoomAt(event.clientX, event.clientY, camera.zoom * factor);
    },
    { passive: false },
  );
  view.addEventListener("dblclick", (event) => {
    const hit = hitObject(board, worldPoint(event));
    if (hit) startEdit(hit.id);
  });
}

function bindUi(): void {
  $("#title").addEventListener("focus", () => {
    applyTextEdit();
    persist();
  });
  $("#title").addEventListener("change", () => {
    board.title = ($("#title") as HTMLInputElement).value || "Untitled board";
    persist();
    render();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => setTool((btn.dataset.tool || "select") as Tool));
  });
  document.querySelectorAll<HTMLButtonElement>("[data-phone-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.phoneTool;
      if (kind === "shape") setTool("rect");
      else setTool((kind || "select") as Tool);
    });
  });
  $("#more-btn").addEventListener("click", () => {
    $("#more-sheet").hidden = false;
  });
  $("#more-close").addEventListener("click", () => {
    $("#more-sheet").hidden = true;
  });
  document.querySelectorAll<HTMLButtonElement>("[data-more]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.more || "";
      $("#more-sheet").hidden = true;
      if (kind === "frames") $("#frames-sheet").hidden = false;
      else if (kind === "export") $("#export-sheet").hidden = false;
      else if (kind === "open") ($("#file-board") as HTMLInputElement).click();
      else if (kind === "image") ($("#file-image") as HTMLInputElement).click();
      else setTool(kind as Tool);
    });
  });
  $("#frames-sheet-close").addEventListener("click", () => {
    $("#frames-sheet").hidden = true;
  });
  $("#export-sheet-close").addEventListener("click", () => {
    $("#export-sheet").hidden = true;
  });
  const jump = (event: Event) => {
    const btn = (event.target as HTMLElement).closest("[data-frame-id]") as HTMLElement | null;
    if (btn?.dataset.frameId) jumpToFrame(btn.dataset.frameId);
  };
  $("#frames-list").addEventListener("click", jump);
  $("#frames-sheet-list").addEventListener("click", jump);
  $("#open-btn").addEventListener("click", () => ($("#file-board") as HTMLInputElement).click());
  $("#export-btn").addEventListener("click", () => {
    const pop = $("#export-pop");
    pop.hidden = !pop.hidden;
    const rect = $("#export-btn").getBoundingClientRect();
    pop.style.top = rect.bottom + 4 + "px";
    pop.style.right = "12px";
    pop.style.left = "auto";
  });
  document.querySelectorAll<HTMLButtonElement>("[data-export]").forEach((btn) => {
    btn.addEventListener("click", () => void runExport(btn.dataset.export || ""));
  });
  ($("#file-board") as HTMLInputElement).addEventListener("change", (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) void openBoardFile(file);
    (event.target as HTMLInputElement).value = "";
  });
  ($("#file-image") as HTMLInputElement).addEventListener("change", (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) void addImageFile(file);
    (event.target as HTMLInputElement).value = "";
  });
  $("#zoom-in").addEventListener("click", () => {
    const rect = viewport().getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, camera.zoom * 1.15);
  });
  $("#zoom-out").addEventListener("click", () => {
    const rect = viewport().getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, camera.zoom / 1.15);
  });
  $("#zoom-fit").addEventListener("click", () => zoomToFit());
  $("#minimap-toggle").addEventListener("click", () => {
    minimapOn = !minimapOn;
    $("#minimap-toggle").setAttribute("aria-pressed", minimapOn ? "true" : "false");
    render();
  });
  $("#sel-color").addEventListener("input", () => {
    const value = ($("#sel-color") as HTMLInputElement).value;
    commit();
    for (const id of selection) {
      const obj = findObject(board, id);
      if (!obj || obj.locked) continue;
      if (obj.type === "sticky" || obj.type === "shape") obj.fill = value;
      if (obj.type === "text") obj.color = value;
      if (obj.type === "stroke") obj.color = value;
      if (obj.type === "connector") obj.stroke = value;
    }
    persist();
    render();
  });
  $("#sel-size").addEventListener("change", () => {
    const size = Number(($("#sel-size") as HTMLInputElement).value) || 16;
    commit();
    for (const id of selection) {
      const obj = findObject(board, id);
      if (obj && (obj.type === "sticky" || obj.type === "shape" || obj.type === "text")) obj.textSize = size;
    }
    persist();
    render();
  });
  $("#sel-lock").addEventListener("click", () => {
    commit();
    const locked = selection.some((id) => findObject(board, id)?.locked);
    setLocked(board, selection, !locked);
    persist();
    render();
  });
  $("#sel-front").addEventListener("click", () => {
    commit();
    bringToFront(board, selection);
    persist();
    render();
  });
  $("#sel-back").addEventListener("click", () => {
    commit();
    sendToBack(board, selection);
    persist();
    render();
  });
  $("#sel-frame").addEventListener("click", () => {
    commit();
    const frame = groupIntoFrame(board, selection);
    if (frame) selection = [frame.id];
    persist();
    render();
  });
  $("#sel-delete").addEventListener("click", () => {
    commit();
    deleteObjects(board, selection);
    selection = [];
    persist();
    render();
  });
  window.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    const typing = !!(editingId || target.closest("input, textarea, [contenteditable=true]") || (target as HTMLElement).isContentEditable);
    if (event.code === "Space" && !typing) {
      spaceDown = true;
      event.preventDefault();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      applyTextEdit();
      const next = event.shiftKey ? history.redo(board) : history.undo(board);
      if (next) {
        board = next;
        persist();
        render();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
      event.preventDefault();
      const next = history.redo(board);
      if (next) {
        board = next;
        persist();
        render();
      }
      return;
    }
    if (typing) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      if (!selection.length) return;
      commit();
      deleteObjects(board, selection);
      selection = [];
      persist();
      render();
      return;
    }
    if (event.shiftKey && (event.code === "Digit1" || event.key === "1" || event.key === "!")) {
      event.preventDefault();
      zoomToFit();
      return;
    }
    if (event.shiftKey && (event.code === "Digit2" || event.key === "2" || event.key === "@")) {
      event.preventDefault();
      zoomToSelection();
      return;
    }
    const mapped = TOOL_KEYS[event.key.toLowerCase()];
    if (mapped && !event.ctrlKey && !event.metaKey) setTool(mapped);
  });
  window.addEventListener("keyup", (event) => {
    if (event.code === "Space") spaceDown = false;
  });
}

function boot(): void {
  document.body.classList.toggle("phone", phone());
  loadLocal();
  bindViewport();
  bindUi();
  setTool("select");
  render();
}

boot();
