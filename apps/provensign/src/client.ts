import { Annotator, type Tool } from "./annotate.ts";
import {
  type Annotation,
  type PdfSession,
  REDACT_LABEL,
  blankSession,
  sha256Hex,
} from "./model.ts";
import { openPdfBytes, readFormWidgets, writeIncremental, type FormWidget } from "./pdf-write.ts";
import {
  type OutlineItem,
  type PageView,
  fitWidthScale,
  openDocument,
  readOutline,
  renderPage,
  renderThumb,
} from "./render.ts";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

let session: PdfSession = blankSession();
let baseBytes: Uint8Array | null = null;
let fileBytes: Uint8Array | null = null;
let pdfDoc: Awaited<ReturnType<typeof openDocument>> | null = null;
let pageViews = new Map<number, PageView>();
let widgets: FormWidget[] = [];
let currentPage = 1;
let zoom = 1;
let fitWidth = true;
let annotator: Annotator | null = null;
let outline: OutlineItem[] = [];

function phone(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

function setStatus(text: string): void {
  $("#status").textContent = text;
}

function announce(text: string): void {
  $("#live").textContent = text;
}

function pageIndicator(): void {
  const total = pdfDoc?.numPages || 0;
  $("#page-indicator").textContent = total ? `Page ${currentPage} of ${total}` : "Page 0 of 0";
}

function saveBlob(bytes: Uint8Array, name: string): void {
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function savePdf(): Promise<Uint8Array> {
  if (!baseBytes) throw new Error("Open a PDF first");
  session.baseLength = baseBytes.length;
  session.baseSha256 = await sha256Hex(baseBytes);
  const saved = await writeIncremental(baseBytes, session);
  fileBytes = saved;
  setStatus("Saved annotations");
  return saved;
}

async function downloadPdf(): Promise<void> {
  const saved = await savePdf();
  const name = (session.title || "document").replace(/\.pdf$/i, "") + ".pdf";
  saveBlob(saved, name);
}

function paintNotes(): void {
  const list = $("#note-list");
  list.replaceChildren();
  const notes = session.annotations.filter((item) => item.kind === "note");
  if (!notes.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No sticky notes yet.";
    list.append(empty);
    return;
  }
  for (const note of notes) {
    const card = document.createElement("article");
    card.className = "note";
    card.dataset.annotId = note.id;
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = `Page ${note.page}`;
    const body = document.createElement("textarea");
    body.rows = 3;
    body.value = note.text || "";
    body.setAttribute("aria-label", "Sticky note");
    body.addEventListener("change", () => {
      note.text = body.value;
      annotator?.paint();
    });
    card.append(who, body);
    list.append(card);
  }
}

function paintOutline(): void {
  const nav = $("#outline");
  nav.replaceChildren();
  const add = (items: OutlineItem[], depth: number) => {
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "outline-item";
      btn.style.paddingLeft = `${8 + depth * 12}px`;
      btn.textContent = item.title;
      btn.addEventListener("click", () => goToPage(item.page));
      nav.append(btn);
      if (item.items.length) add(item.items, depth + 1);
    }
  };
  if (!outline.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No outline in this PDF.";
    nav.append(empty);
    return;
  }
  add(outline, 0);
}

async function paintThumbs(): Promise<void> {
  const strip = $("#thumbs");
  strip.replaceChildren();
  if (!pdfDoc) return;
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "thumb" + (i === currentPage ? " on" : "");
    btn.dataset.page = String(i);
    btn.setAttribute("aria-label", `Page ${i}`);
    const canvas = document.createElement("canvas");
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = String(i);
    btn.append(canvas, num);
    btn.addEventListener("click", () => goToPage(i));
    strip.append(btn);
    const page = await pdfDoc.getPage(i);
    await renderThumb(page, canvas, phone() ? 72 : 112);
  }
}

function availableWidth(): number {
  const stage = $("#stage");
  return Math.max(160, stage.clientWidth);
}

async function paintPages(): Promise<void> {
  const host = $("#pages");
  host.replaceChildren();
  pageViews = new Map();
  if (!pdfDoc) return;
  const first = await pdfDoc.getPage(1);
  const base = first.getViewport({ scale: 1 });
  if (fitWidth) zoom = fitWidthScale(base.width, availableWidth());
  ($("#zoom") as HTMLSelectElement).value = String(zoom);
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const wrap = document.createElement("div");
    wrap.className = "page";
    wrap.dataset.page = String(i);
    wrap.id = `page-${i}`;
    host.append(wrap);
    const view = await renderPage(page, zoom, wrap);
    pageViews.set(i, view);
    annotator?.bindPage(wrap);
  }
  annotator?.paint();
  pageIndicator();
}

function goToPage(page: number): void {
  if (!pdfDoc) return;
  currentPage = Math.min(pdfDoc.numPages, Math.max(1, page));
  pageIndicator();
  document.querySelectorAll(".thumb").forEach((el) => el.classList.toggle("on", (el as HTMLElement).dataset.page === String(currentPage)));
  document.getElementById(`page-${currentPage}`)?.scrollIntoView({ block: "start" });
}

async function loadBytes(bytes: Uint8Array, title: string): Promise<void> {
  const loaded = await openPdfBytes(bytes, title.replace(/\.pdf$/i, "") || "Untitled PDF");
  baseBytes = loaded.base;
  fileBytes = loaded.bytes;
  session = loaded.session;
  if (!session.title || session.title === "Untitled PDF") session.title = title.replace(/\.pdf$/i, "") || "Untitled PDF";
  ($("#title") as HTMLInputElement).value = session.title;
  widgets = await readFormWidgets(baseBytes);
  pdfDoc = await openDocument(baseBytes);
  outline = await readOutline(pdfDoc);
  currentPage = 1;
  $("#empty").hidden = true;
  $("#workspace").hidden = false;
  paintOutline();
  await paintPages();
  await paintThumbs();
  paintNotes();
  setStatus("Opened on this device");
  announce(`Opened ${session.title}`);
  (window as unknown as { __pdf: unknown }).__pdf = api();
}

async function openFile(file: File): Promise<void> {
  const buf = new Uint8Array(await file.arrayBuffer());
  await loadBytes(buf, file.name);
}

function setTool(tool: Tool): void {
  annotator?.setTool(tool);
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.dataset.tool === tool ? "true" : "false");
    btn.classList.toggle("on", btn.dataset.tool === tool);
  });
  if (tool === "highlight" || tool === "underline" || tool === "strikeout") {
    annotator?.applyMarkupFromSelection(tool);
  }
  if (tool === "form-value") annotator?.paint();
}

function bindUi(): void {
  annotator = new Annotator({
    session: () => session,
    pageView: (page) => pageViews.get(page),
    widgets: () => widgets,
    onChange: () => {
      annotator?.paint();
      paintNotes();
      setStatus("Unsaved annotations");
    },
    onNote: (annot: Annotation) => {
      $("#notes-pane").hidden = false;
      paintNotes();
      const area = document.querySelector(`[data-annot-id="${annot.id}"] textarea`) as HTMLTextAreaElement | null;
      area?.focus();
    },
  });

  $("#open-btn").addEventListener("click", () => ($("#file-pdf") as HTMLInputElement).click());
  $("#empty-open").addEventListener("click", () => ($("#file-pdf") as HTMLInputElement).click());
  $("#file-pdf").addEventListener("change", () => {
    const file = ($("#file-pdf") as HTMLInputElement).files?.[0];
    if (file) void openFile(file);
  });
  $("#download-btn").addEventListener("click", () => {
    void downloadPdf().catch((err) => setStatus(err instanceof Error ? err.message : "Could not save"));
  });
  $("#title").addEventListener("change", () => {
    session.title = ($("#title") as HTMLInputElement).value.trim() || "Untitled PDF";
  });
  $("#zoom").addEventListener("change", () => {
    fitWidth = false;
    zoom = Number(($("#zoom") as HTMLSelectElement).value) || 1;
    void paintPages();
  });
  $("#fit-width").addEventListener("click", () => {
    fitWidth = true;
    void paintPages();
  });
  $("#notes-btn").addEventListener("click", () => {
    $("#notes-pane").hidden = !$("#notes-pane").hidden;
    paintNotes();
  });
  $("#sidebar-toggle").addEventListener("click", () => {
    $("#sidebar").classList.toggle("open");
  });
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => setTool((btn.dataset.tool || "select") as Tool));
  });
  $("#stage").addEventListener("scroll", () => {
    const pages = [...document.querySelectorAll<HTMLElement>(".page")];
    const top = $("#stage").getBoundingClientRect().top + 24;
    let best = currentPage;
    for (const page of pages) {
      if (page.getBoundingClientRect().top <= top + 40) best = Number(page.dataset.page || best);
    }
    if (best !== currentPage) {
      currentPage = best;
      pageIndicator();
    }
  });

  const onDrag = (event: DragEvent) => {
    event.preventDefault();
    document.body.classList.add("drop-target");
  };
  window.addEventListener("dragover", onDrag);
  window.addEventListener("dragleave", () => document.body.classList.remove("drop-target"));
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    document.body.classList.remove("drop-target");
    const file = event.dataTransfer?.files?.[0];
    if (file && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) void openFile(file);
  });
  window.addEventListener("resize", () => {
    document.body.classList.toggle("phone", phone());
    if (fitWidth && pdfDoc) void paintPages();
  });
}

function api() {
  return {
    ready: true,
    session: () => session,
    baseLength: () => session.baseLength,
    baseSha256: () => session.baseSha256,
    pageCount: () => pdfDoc?.numPages || 0,
    saveBytes: () => savePdf(),
    openBytes: (bytes: Uint8Array, title = "reopen.pdf") => loadBytes(bytes, title),
    redactLabel: REDACT_LABEL,
  };
}

async function boot(): Promise<void> {
  document.body.classList.toggle("phone", phone());
  bindUi();
  setTool("select");
  pageIndicator();
  (window as unknown as { __pdf: unknown }).__pdf = api();
}

void boot();
