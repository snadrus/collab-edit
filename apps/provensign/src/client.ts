import { hostBase, routePath, shareLink } from "../../../p2p/src/host-base.ts";
import { appendRoleShareRows, joinRoomFragment, liveShareLink, roleTokenFromHash, splitRoomFragment } from "../../../p2p/src/roles.ts";
import { hexAlpha } from "../../../packages/core/src/palette.ts";
import { Annotator, type Tool } from "./annotate.ts";
import {
  type Annotation,
  type PdfSession,
  type PdfThread,
  type Rect,
  REDACT_LABEL,
  blankSession,
  sanitizePdfThread,
  sha256Hex,
} from "./model.ts";
import { bytesToBase64, base64ToBytes } from "../../../p2p/src/pdf-hub.ts";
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
import { pdfRectFromClient, clientRectFromPdf } from "./render.ts";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

const SID = sessionStorage.getItem("provensign-sid") || crypto.randomUUID().replace(/-/g, "").slice(0, 16);
sessionStorage.setItem("provensign-sid", SID);

type Role = "edit" | "comment" | "view" | "signer";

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
let threads: PdfThread[] = [];
let role: Role = "edit";
let owner = false;
let live = false;
let liveReady = false;
let locked = false;
let pdfId = "";
let ws: WebSocket | null = null;
let selfName = "Guest";
let selfColor = "#188038";
let remotes: { sid: string; name: string; color: string; page: number; annot: string | null }[] = [];
let lastSent = "";
let pendingAnchor: { page: number; rect?: Rect; quote: string; annotation?: string } | null = null;

type CommentAnchor = { page: number; rect?: Rect; quote: string; annotation?: string };
const rejects: { reason: string; t?: string }[] = [];

function phone(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

function p2p(): boolean {
  return !!(window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__;
}

function roomId(): string {
  const path = routePath();
  const match = path.match(/^\/d\/([^/]+)\/?$/);
  return match ? match[1] : "";
}

function displayName(): string {
  try {
    return (localStorage.getItem("fifolders:display-name") || "").trim().slice(0, 40) || (owner ? "Owner" : "Guest");
  } catch {
    return owner ? "Owner" : "Guest";
  }
}

function canEdit(): boolean {
  return role === "edit" && !locked;
}

function canComment(): boolean {
  return (role === "edit" || role === "comment") && !locked;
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

function send(msg: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function sendSel(): void {
  if (!live) return;
  send({ t: "sel", page: currentPage, annot: null });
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

function snapshotAnnots(): string {
  return JSON.stringify(session.annotations);
}

function syncAnnots(): void {
  if (!live || !liveReady || !canEdit()) {
    lastSent = snapshotAnnots();
    return;
  }
  const prev = lastSent ? (JSON.parse(lastSent) as Annotation[]) : [];
  const prevMap = new Map(prev.map((item) => [item.id, item]));
  const nextMap = new Map(session.annotations.map((item) => [item.id, item]));
  for (const annot of session.annotations) {
    const old = prevMap.get(annot.id);
    if (!old) send({ t: "annot:add", annot });
    else if (JSON.stringify(old) !== JSON.stringify(annot)) send({ t: "annot:update", id: annot.id, annot });
  }
  for (const annot of prev) {
    if (!nextMap.has(annot.id)) send({ t: "annot:delete", id: annot.id });
  }
  lastSent = snapshotAnnots();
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
    body.disabled = !canEdit();
    body.addEventListener("change", () => {
      if (!canEdit()) return;
      note.text = body.value;
      annotator?.paint();
      syncAnnots();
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
  paintCommentMarks();
  pageIndicator();
}

function paintCommentMarks(): void {
  document.querySelectorAll(".comment-mark").forEach((el) => el.remove());
  for (const thread of threads.filter((item) => !item.resolved && item.rect)) {
    const view = pageViews.get(thread.page);
    const pageEl = document.getElementById(`page-${thread.page}`);
    if (!view || !pageEl || !thread.rect) continue;
    const box = clientRectFromPdf(view.viewport, thread.rect);
    const mark = document.createElement("div");
    mark.className = "comment-mark";
    mark.dataset.threadId = thread.id;
    mark.style.left = `${box.left}px`;
    mark.style.top = `${box.top}px`;
    mark.style.width = `${Math.max(box.width, 8)}px`;
    mark.style.height = `${Math.max(box.height, 8)}px`;
    pageEl.append(mark);
  }
}

function goToPage(page: number): void {
  if (!pdfDoc) return;
  currentPage = Math.min(pdfDoc.numPages, Math.max(1, page));
  pageIndicator();
  document.querySelectorAll(".thumb").forEach((el) => el.classList.toggle("on", (el as HTMLElement).dataset.page === String(currentPage)));
  document.getElementById(`page-${currentPage}`)?.scrollIntoView({ block: "start" });
  sendSel();
}

function paintAvatars(): void {
  const root = $("#avatars");
  if (!root) return;
  root.replaceChildren();
  const people = [{ sid: SID, name: selfName, color: selfColor, page: currentPage }, ...remotes];
  for (const person of people) {
    const el = document.createElement("div");
    el.className = "avatar";
    el.style.background = person.sid === SID ? hexAlpha(person.color, 0.85) : person.color;
    el.title = person.name + " · page " + person.page;
    el.dataset.sid = person.sid;
    el.dataset.page = String(person.page);
    el.textContent = (person.name.trim()[0] || "?").toUpperCase();
    root.append(el);
  }
}

function paintRole(): void {
  const banner = $("#role-banner");
  document.body.dataset.role = role;
  document.body.dataset.locked = locked ? "1" : "0";
  if (!banner) return;
  if (locked) {
    banner.hidden = false;
    banner.textContent = "Locked after signing";
    return;
  }
  banner.hidden = role === "edit";
  banner.textContent = role === "comment" ? "Commenting" : role === "view" ? "Viewing" : role === "signer" ? "Signing" : "";
}

function paintComments(): void {
  const list = $("#comment-list");
  if (!list) return;
  list.replaceChildren();
  const open = threads.filter((thread) => !thread.resolved);
  if (!open.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No comments yet.";
    list.append(empty);
  }
  for (const thread of open) {
    const card = document.createElement("article");
    card.className = "note";
    card.dataset.threadId = thread.id;
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = thread.name + " · Page " + thread.page + (thread.quote ? " · “" + thread.quote.slice(0, 40) + "”" : "");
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
        const replyId = ("r" + Math.random().toString(36).slice(2, 12)).slice(0, 20);
        send({ t: "comment:reply", id: thread.id, replyId, text: next.trim() });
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
    if (owner && canComment()) {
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
  const form = $("#comment-form");
  if (form) form.hidden = !canComment();
}

function captureSelection(): CommentAnchor {
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.rangeCount) {
    const range = sel.getRangeAt(0);
    const box = range.getBoundingClientRect();
    const pageEl = document.elementFromPoint(box.left + 1, box.top + 1)?.closest(".page") as HTMLElement | null;
    const page = Number(pageEl?.dataset.page || currentPage);
    const view = pageViews.get(page);
    if (pageEl && view && box.width > 1 && box.height > 1) {
      return { page, rect: pdfRectFromClient(view.viewport, pageEl.getBoundingClientRect(), box), quote: sel.toString().slice(0, 240) };
    }
    return { page: currentPage, quote: sel.toString().slice(0, 240) };
  }
  return { page: currentPage, quote: "" };
}

function openComments(): void {
  pendingAnchor = captureSelection();
  if (phone()) {
    const sheet = $("#comment-sheet");
    const panel = $("#comments");
    sheet.replaceChildren();
    panel.hidden = false;
    sheet.append(panel);
    const close = document.createElement("button");
    close.type = "button";
    close.id = "comment-sheet-close";
    close.textContent = "Close";
    close.addEventListener("click", () => {
      sheet.hidden = true;
      $("#workspace").append(panel);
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

async function loadBytes(bytes: Uint8Array, title: string): Promise<void> {
  const loaded = await openPdfBytes(bytes, title.replace(/\.pdf$/i, "") || "Untitled PDF");
  baseBytes = loaded.base;
  fileBytes = loaded.bytes;
  if (!liveReady) session = loaded.session;
  else {
    session.baseSha256 = loaded.session.baseSha256;
    session.baseLength = loaded.session.baseLength;
  }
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
  paintComments();
  paintAvatars();
  setStatus(live ? (owner ? "Saved on this device" : "Live") : "Opened on this device");
  announce(`Opened ${session.title}`);
  lastSent = snapshotAnnots();
  (window as unknown as { __pdf: unknown }).__pdf = api();
}

async function openFile(file: File): Promise<void> {
  if (live && !owner) return;
  const buf = new Uint8Array(await file.arrayBuffer());
  await loadBytes(buf, file.name);
  if (live && owner && baseBytes) {
    send({
      t: "base:replace",
      base: bytesToBase64(baseBytes),
      baseSha256: session.baseSha256,
      baseLength: session.baseLength,
      title: session.title,
    });
  }
}

function setTool(tool: Tool): void {
  if (!canEdit() && tool !== "select") tool = "select";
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

async function openShare(): Promise<void> {
  if (!p2p()) return;
  if (!pdfId) {
    if (!baseBytes) {
      setStatus("Open a PDF first");
      return;
    }
    session.threads = threads;
    const created = await fetch("/api/pdfs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session, title: session.title, base: bytesToBase64(baseBytes) }),
    }).then((res) => res.json()) as { id: string };
    const secret = localStorage.getItem("felarumi-secret:pdf:" + created.id) || "";
    const parts = splitRoomFragment(location.hash);
    const hash = joinRoomFragment({ secret: secret || parts.secret, token: "", fp: parts.fp });
    const search = location.search || "";
    location.href = (hostBase() || "/provensign") + "/d/" + created.id + search + (hash ? "#" + hash : "");
    return;
  }
  const dialog = $("#share-dialog");
  const rows = $("#role-links");
  rows.replaceChildren();
  appendRoleShareRows(rows, shareLink(location.href));
  dialog.hidden = false;
  ($("#share-close") as HTMLButtonElement).focus();
}

function connectLive(id: string): void {
  live = true;
  pdfId = id;
  owner = localStorage.getItem("felarumi-owner:pdf:" + id) === "1";
  selfName = displayName();
  if (ws) {
    ws.onclose = null;
    ws.close();
  }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/pdf?pdf=${encodeURIComponent(id)}`);
  ws.onopen = () => {
    send({ t: "hello", sid: SID, name: selfName, token: roleTokenFromHash() || undefined });
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
    if (msg.t === "init") {
      const next = msg.session as PdfSession;
      session = next;
      threads = ((msg.threads as unknown[]) || next.threads || []).map((item) => sanitizePdfThread(item)).filter((item): item is PdfThread => !!item);
      role = msg.role === "comment" || msg.role === "view" || msg.role === "signer" ? msg.role : "edit";
      locked = msg.locked === true || (session.signatures && session.signatures.length > 0);
      const self = msg.self as { name?: string; color?: string };
      selfName = self?.name || selfName;
      selfColor = self?.color || selfColor;
      remotes = ((msg.presence as typeof remotes) || []).filter((person) => person.sid && person.sid !== SID);
      liveReady = true;
      lastSent = snapshotAnnots();
      paintRole();
      paintAvatars();
      paintComments();
      const base = typeof msg.base === "string" ? msg.base : "";
      if (base) {
        void loadBytes(base64ToBytes(base), String(msg.title || session.title || "Untitled PDF"));
      }
      sendSel();
    } else if (msg.t === "annot:add" && msg.annot) {
      const annot = msg.annot as Annotation;
      session.annotations = session.annotations.filter((item) => item.id !== annot.id).concat(annot);
      lastSent = snapshotAnnots();
      annotator?.paint();
      paintNotes();
    } else if (msg.t === "annot:update" && msg.annot) {
      const annot = msg.annot as Annotation;
      session.annotations = session.annotations.map((item) => (item.id === annot.id ? annot : item));
      lastSent = snapshotAnnots();
      annotator?.paint();
      paintNotes();
    } else if (msg.t === "annot:delete") {
      session.annotations = session.annotations.filter((item) => item.id !== msg.id);
      lastSent = snapshotAnnots();
      annotator?.paint();
      paintNotes();
    } else if (msg.t === "field:add" || msg.t === "field:update" || msg.t === "field:complete") {
      const field = msg.field as PdfSession["fields"][number];
      if (field?.id) session.fields = session.fields.filter((item) => item.id !== field.id).concat(field);
    } else if (msg.t === "field:delete") {
      session.fields = session.fields.filter((item) => item.id !== msg.id);
    } else if (msg.t === "sig:append" && msg.signature) {
      const signature = msg.signature as PdfSession["signatures"][number];
      session.signatures = session.signatures.filter((item) => item.id !== signature.id).concat(signature);
      locked = true;
      paintRole();
      paintComments();
      setTool("select");
    } else if (msg.t === "sel" || msg.t === "join") {
      const sid = typeof msg.sid === "string" ? msg.sid : "";
      if (!sid || sid === SID) return;
      remotes = remotes.filter((person) => person.sid !== sid);
      remotes.push({
        sid,
        name: String(msg.name || "Guest"),
        color: String(msg.color || "#1a73e8"),
        page: typeof msg.page === "number" ? msg.page : 1,
        annot: typeof msg.annot === "string" ? msg.annot : null,
      });
      paintAvatars();
    } else if (msg.t === "bye") {
      remotes = remotes.filter((person) => person.sid !== msg.sid);
      paintAvatars();
    } else if (msg.t === "thread") {
      const thread = sanitizePdfThread(msg.thread);
      if (!thread) return;
      threads = threads.filter((item) => item.id !== thread.id).concat(thread);
      paintComments();
      paintCommentMarks();
    } else if (msg.t === "threadgone") {
      threads = threads.filter((item) => item.id !== msg.id);
      paintComments();
      paintCommentMarks();
    } else if (msg.t === "title" && typeof msg.title === "string") {
      session.title = msg.title;
      ($("#title") as HTMLInputElement).value = msg.title;
    } else if (msg.t === "access") {
      if (typeof msg.banner === "string" && /away|read-only/i.test(msg.banner)) role = "view";
      else role = msg.role === "comment" || msg.role === "view" || msg.role === "signer" ? msg.role : "edit";
      if (msg.locked === true) locked = true;
      paintRole();
      paintComments();
      setTool("select");
    } else if (msg.t === "reject") {
      rejects.push({ reason: String(msg.reason || msg.error || ""), t: typeof msg.t === "string" ? msg.t : undefined });
      setStatus(String(msg.reason || "Rejected"));
    }
  };
}

function bindUi(): void {
  annotator = new Annotator({
    session: () => session,
    pageView: (page) => pageViews.get(page),
    widgets: () => widgets,
    canAnnotate: () => canEdit() || (!live && !locked),
    onChange: () => {
      annotator?.paint();
      paintNotes();
      syncAnnots();
      setStatus(live ? "Syncing…" : "Unsaved annotations");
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
  $("#share").addEventListener("click", () => {
    void openShare();
  });
  $("#copy-link")?.addEventListener("click", () => {
    const href = liveShareLink(shareLink(location.href));
    void navigator.clipboard.writeText(href).then(() => {
      ($("#copy-link") as HTMLButtonElement).textContent = "Copied";
      window.setTimeout(() => {
        ($("#copy-link") as HTMLButtonElement).textContent = "Copy Link";
      }, 1500);
    }).catch(() => announce(href));
  });
  $("#share-close").addEventListener("click", () => {
    $("#share-dialog").hidden = true;
  });
  $("#title").addEventListener("change", () => {
    session.title = ($("#title") as HTMLInputElement).value.trim() || "Untitled PDF";
    if (live && canEdit()) send({ t: "title", title: session.title });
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
  $("#comments-btn").addEventListener("click", () => openComments());
  $("#comment-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!canComment()) return;
    const input = $("#comment-input") as HTMLTextAreaElement;
    const text = input.value.trim();
    if (!text) return;
    const anchor = pendingAnchor || captureSelection();
    const id = ("c" + Math.random().toString(36).slice(2, 12)).slice(0, 20);
    if (live) {
      send({
        t: "comment:add",
        id,
        text,
        page: anchor.page,
        rect: anchor.rect,
        quote: anchor.quote,
        annotation: anchor.annotation,
      });
    } else {
      const thread = sanitizePdfThread({
        id: id.length >= 6 ? id : id + "xxxxxx",
        sid: SID,
        name: selfName,
        color: selfColor,
        text,
        ts: Date.now(),
        quote: anchor.quote,
        resolved: false,
        replies: [],
        page: anchor.page,
        rect: anchor.rect,
      });
      if (thread) threads = threads.concat(thread);
      paintComments();
      paintCommentMarks();
    }
    input.value = "";
    pendingAnchor = null;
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
      sendSel();
      paintAvatars();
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
    role: () => role,
    locked: () => locked,
    rejects: () => rejects.slice(),
    send: (msg: unknown) => send(msg),
    threads: () => threads,
  };
}

async function boot(): Promise<void> {
  document.body.classList.toggle("phone", phone());
  bindUi();
  setTool("select");
  pageIndicator();
  paintRole();
  paintAvatars();
  (window as unknown as { __pdf: unknown }).__pdf = api();
  const id = roomId();
  if (p2p() && id) connectLive(id);
}

void boot();
