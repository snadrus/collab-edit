import { hostBase, routePath, shareLink } from "../../../p2p/src/host-base.ts";
import { appendRoleShareRows, joinRoomFragment, liveShareLink, roleTokenFromHash, splitRoomFragment } from "../../../p2p/src/roles.ts";
import { readPrivateVersion, splitPrivateFragment } from "../../../p2p/src/private-link.ts";
import { hexAlpha } from "../../../packages/core/src/palette.ts";
import { Annotator, type Tool } from "./annotate.ts";
import {
  type FieldIdentity,
  completeField,
  defaultFieldRect,
  fieldCaption,
  isAssignedTo,
  nextIncompleteField,
  placeField,
  requiredIncomplete,
  signatureFieldFor,
  todayStamp,
} from "./fields.ts";
import {
  type Annotation,
  type PdfSession,
  type PdfSignature,
  type PdfThread,
  type Rect,
  type SignField,
  type SignFieldKind,
  type SignRequest,
  REDACT_LABEL,
  blankSession,
  sanitizePdfThread,
  sha256Hex,
} from "./model.ts";
import {
  ALL_SIGNED_BANNER,
  addFieldToRequest,
  allRequestedSigned,
  declineRequest,
  markRequestSigned,
  requestMatches,
  requestStatusLabel,
  requestsOf,
} from "./requests.ts";
import { bytesToBase64, base64ToBytes } from "../../../p2p/src/pdf-hub.ts";
import { openPdfBytes, readFormWidgets, writeIncremental, type FormWidget } from "./pdf-write.ts";
import { appendSignatureUpdate } from "./pdf-sign-write.ts";
import {
  auditFromVerify,
  auditJsonFileName,
  auditPdfFileName,
  auditSummaryJson,
  auditSummaryPdf,
  byteIntegrityOf,
  declinesFromPdf,
  declinesFromRequests,
  type AuditSummary,
} from "./audit.ts";
import { parseProvenSignRecords } from "./verify.ts";
import {
  NO_HOST_NOTICE,
  SIGN_COST,
  SIGN_PURPOSE,
  UPLOAD_FIRST_NOTE,
  addSignature,
  ensureBasePieceCid,
  methodLabel,
  needsBaseUpload,
  passkeySignerFromPrf,
  pdfHost,
  signPdf,
  signerFromPrivateKey,
  type PdfSigner,
} from "./sign.ts";
import { TAMPERED, verifyPdf, verifySessionSignatures, type PdfVerifyResult } from "./verify.ts";
import { type Hex } from "viem";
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
let verifyResult: PdfVerifyResult | null = null;
let standaloneBytes: Uint8Array | null = null;
let standaloneName = "";
let standaloneResult: PdfVerifyResult | null = null;
let standaloneAudit: AuditSummary | null = null;
let walletCalls = 0;
let passkeyCalls = 0;
let walletAddress = "";
let pendingPlace: { page: number; rect: Rect } | null = null;
let placeDrag: { page: number; start: { x: number; y: number }; current: { x: number; y: number } } | null = null;
let nextFieldId = "";
let hubUp = false;
let ownerAway = false;
let reconnectTimer = 0;
let liveRev = 0;
const OFFLINE_CHIP = "Offline — changes queued locally";
const AWAY_CHIP = "Offline — owner is away";
const AWAY_BANNER = "Owner is away — read-only";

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

function signed(): boolean {
  return session.signatures.length > 0;
}

function applyLock(): void {
  locked = signed() || locked;
  paintRole();
  paintComments();
  setTool("select");
  paintStamps();
  paintFields();
  paintCeremony();
  void paintVerify();
}

function browserOffline(): boolean {
  return navigator.onLine === false;
}

function hubDisconnected(): boolean {
  return live && liveReady && !hubUp;
}

function isOffline(): boolean {
  return browserOffline() || hubDisconnected() || ownerAway;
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
  chip.textContent = ownerAway ? AWAY_CHIP : OFFLINE_CHIP;
  document.body.dataset.offline = offline ? "1" : "0";
  if (offline) setStatus(chip.textContent);
}

function canEdit(): boolean {
  return role === "edit" && !locked && !signed() && !ownerAway;
}

function canComment(): boolean {
  return (role === "edit" || role === "comment") && !locked && !signed() && !ownerAway;
}

function canSign(): boolean {
  if (ownerAway) return false;
  return !live || role === "edit" || role === "signer" || owner;
}

function canPlace(): boolean {
  return canEdit() && session.signatures.length === 0;
}

function canFill(): boolean {
  return canSign();
}

function selfIdentity(): FieldIdentity {
  return { sid: SID, name: selfName || displayName(), wallet: walletAddress };
}

function myRequest(): SignRequest | undefined {
  return requestsOf(session).find((item) => requestMatches(item, selfIdentity()));
}

function setStatus(text: string): void {
  $("#status").textContent = text;
}

function announce(text: string): void {
  $("#live").textContent = text;
}

function pageIndicator(): void {
  const total = pdfDoc?.numPages || 0;
  const text = total ? `Page ${currentPage} of ${total}` : "Page 0 of 0";
  $("#page-indicator").textContent = text;
  const phoneCounter = document.querySelector("#page-indicator-phone") as HTMLElement | null;
  if (phoneCounter) {
    phoneCounter.textContent = text;
    phoneCounter.hidden = !phone() || !total;
  }
}

function send(msg: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function sendSel(): void {
  if (!live) return;
  send({ t: "sel", page: currentPage, annot: null });
}

function copyBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function saveBlob(bytes: Uint8Array, name: string, type = "application/pdf"): void {
  const copy = copyBytes(bytes);
  const blob = new Blob([copy as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function verifyMode(): boolean {
  const params = new URLSearchParams(location.search);
  if (params.get("verify") === "1") return true;
  const spa = params.get("spa") || "";
  const path = routePath();
  return path === "/verify" || path === "/verify/" || spa === "/verify" || spa === "/verify/" || /\/verify\/?$/.test(location.pathname);
}

async function currentPdfBytes(): Promise<Uint8Array> {
  if (!baseBytes) throw new Error("Open a PDF first");
  if (signed() && fileBytes) return fileBytes;
  session.baseLength = baseBytes.length;
  session.baseSha256 = await sha256Hex(baseBytes);
  if (session.annotations.length || session.fields.length || session.threads.length) {
    const saved = await writeIncremental(baseBytes, session);
    fileBytes = saved;
    return saved;
  }
  fileBytes = fileBytes && fileBytes.length >= baseBytes.length ? fileBytes : baseBytes;
  return fileBytes;
}

async function savePdf(): Promise<Uint8Array> {
  if (!baseBytes) throw new Error("Open a PDF first");
  if (signed()) await ensureSignedBytes();
  if (signed() && fileBytes) {
    setStatus("Signed");
    return copyBytes(fileBytes);
  }
  const saved = await currentPdfBytes();
  if (!signed()) setStatus("Saved annotations");
  return copyBytes(saved);
}

async function downloadPdf(): Promise<void> {
  const saved = await savePdf();
  if (saved.length < 5 || String.fromCharCode(saved[0], saved[1], saved[2], saved[3], saved[4]) !== "%PDF-") {
    throw new Error("Saved PDF is missing its header");
  }
  const name = (session.title || "document").replace(/\.pdf$/i, "") + ".pdf";
  saveBlob(saved, name);
}

function currentFileName(): string {
  const title = (session.title || "document").replace(/\.pdf$/i, "");
  return title + ".pdf";
}

async function editorAudit(): Promise<AuditSummary> {
  const result = await currentVerify();
  return auditFromVerify(result, currentFileName(), declinesFromRequests(session.requests));
}

async function downloadAuditPdf(summary: AuditSummary): Promise<void> {
  const bytes = auditSummaryPdf(summary);
  saveBlob(bytes, auditPdfFileName(summary.fileName), "application/pdf");
}

function downloadAuditJson(summary: AuditSummary): void {
  const text = auditSummaryJson(summary);
  saveBlob(new TextEncoder().encode(text), auditJsonFileName(summary.fileName), "application/json");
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
    btn.setAttribute("role", "listitem");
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
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", `Page ${i}`);
    host.append(wrap);
    const view = await renderPage(page, zoom, wrap);
    pageViews.set(i, view);
    annotator?.bindPage(wrap);
    bindPlaceFields(wrap);
  }
  annotator?.paint();
  paintCommentMarks();
  paintStamps();
  paintFields();
  paintCeremony();
  pageIndicator();
}

function paintStamps(): void {
  document.querySelectorAll(".gold-stamp-mark").forEach((el) => el.remove());
  for (const stored of session.signatures) {
    const page = stored.page || 1;
    const view = pageViews.get(page);
    const pageEl = document.getElementById(`page-${page}`);
    const rect = stored.rect || { x: 340, y: 700, w: 196, h: 52 };
    if (!view || !pageEl) continue;
    const box = clientRectFromPdf(view.viewport, rect);
    const mark = document.createElement("div");
    mark.className = "gold-stamp-mark";
    mark.dataset.sigId = stored.id;
    mark.style.left = `${box.left}px`;
    mark.style.top = `${box.top}px`;
    mark.style.width = `${Math.max(box.width, 48)}px`;
    mark.style.height = `${Math.max(box.height, 28)}px`;
    mark.textContent = "Signed · " + methodLabel(stored.method);
    pageEl.append(mark);
  }
}

function paintFields(): void {
  document.querySelectorAll(".sign-field").forEach((el) => el.remove());
  const who = selfIdentity();
  for (const field of session.fields) {
    const view = pageViews.get(field.page);
    const pageEl = document.getElementById(`page-${field.page}`);
    if (!view || !pageEl) continue;
    const box = clientRectFromPdf(view.viewport, field.rect);
    const mark = document.createElement("button");
    mark.type = "button";
    mark.className = "sign-field";
    mark.dataset.fieldId = field.id;
    mark.dataset.kind = field.kind;
    mark.style.left = `${box.left}px`;
    mark.style.top = `${box.top}px`;
    mark.style.width = `${Math.max(box.width, 36)}px`;
    mark.style.height = `${Math.max(box.height, 22)}px`;
    mark.textContent = fieldCaption(field);
    const mine = isAssignedTo(field, who) && !!(field.assignee || "").trim();
    if (mine) mark.classList.add("mine");
    if (field.completed) mark.classList.add("done");
    if (field.id === nextFieldId) mark.classList.add("next");
    mark.title = (field.assignee ? field.assignee + " · " : "") + field.kind + (field.required ? " · required" : "");
    mark.addEventListener("click", (event) => {
      event.stopPropagation();
      void fillField(field);
    });
    pageEl.append(mark);
  }
}

function paintFieldPanel(): void {
  const fields = $("#field-list");
  const requests = $("#request-list");
  if (!fields || !requests) return;
  fields.replaceChildren();
  requests.replaceChildren();
  if (!session.fields.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No signature fields yet.";
    fields.append(empty);
  }
  for (const field of session.fields) {
    const card = document.createElement("article");
    card.className = "field-row";
    card.dataset.fieldId = field.id;
    const title = document.createElement("div");
    title.textContent = `${field.kind} · page ${field.page}` + (field.required ? " · required" : "");
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = (field.assignee || "Unassigned") + (field.completed ? " · completed" : "");
    card.append(title, who);
    if (canPlace()) {
      const required = document.createElement("button");
      required.type = "button";
      required.textContent = field.required ? "Make optional" : "Make required";
      required.addEventListener("click", () => {
        field.required = field.required ? undefined : true;
        if (live) send({ t: "field:update", id: field.id, field });
        paintFieldPanel();
        paintFields();
      });
      card.append(required);
    }
    fields.append(card);
  }
  const list = requestsOf(session);
  if (!list.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No sign requests yet.";
    requests.append(empty);
  }
  for (const req of list) {
    const card = document.createElement("article");
    card.className = "request-row";
    card.dataset.requestId = req.id;
    card.dataset.status = req.status;
    const title = document.createElement("div");
    title.textContent = req.name || req.signer || "Signer";
    const status = document.createElement("div");
    status.className = "who";
    status.textContent = requestStatusLabel(req);
    card.append(title, status);
    requests.append(card);
  }
  const decline = $("#decline-btn");
  if (decline) decline.hidden = !(canFill() && myRequest()?.status === "pending");
}

function paintCeremony(): void {
  const nextBtn = $("#next-field");
  const banner = $("#complete-banner");
  if (banner) {
    banner.hidden = !allRequestedSigned(session);
    banner.textContent = ALL_SIGNED_BANNER;
  }
  if (!nextBtn) return;
  const next = canFill() ? nextIncompleteField(session, selfIdentity()) : null;
  nextBtn.hidden = !next;
  paintFieldPanel();
}

function jumpToField(field: SignField): void {
  nextFieldId = field.id;
  goToPage(field.page);
  const pageEl = document.getElementById(`page-${field.page}`);
  const mark = pageEl?.querySelector(`[data-field-id="${field.id}"]`) as HTMLElement | null;
  mark?.scrollIntoView({ block: "center", inline: "nearest" });
  paintFields();
}

async function fillField(field: SignField): Promise<void> {
  if (!canFill()) return;
  if ((field.assignee || "").trim() && !isAssignedTo(field, selfIdentity())) {
    setStatus("This field is assigned to someone else");
    return;
  }
  if (field.kind === "signature") {
    jumpToField(field);
    openSign();
    return;
  }
  if (field.completed) return;
  let value = field.value || "";
  if (field.kind === "date") value = todayStamp();
  else {
    const typed = window.prompt(field.kind === "initials" ? "Initials" : field.label || "Text", value);
    if (typed == null) return;
    value = typed.trim();
    if (!value && field.required) {
      setStatus("This field is required");
      return;
    }
  }
  completeField(session, field.id, selfIdentity(), value);
  if (live) send({ t: "field:complete", id: field.id, value, wallet: walletAddress || undefined });
  paintFields();
  paintCeremony();
}

function currentFieldKind(): SignFieldKind {
  const value = ($("#field-kind") as HTMLSelectElement | null)?.value || "signature";
  return value === "initials" || value === "date" || value === "text" ? value : "signature";
}

function bindPlaceFields(pageEl: HTMLElement): void {
  pageEl.addEventListener("pointerdown", (event) => {
    if (!canPlace() || annotator?.tool !== "place-fields") return;
    const page = Number(pageEl.dataset.page || "0");
    const view = pageViews.get(page);
    if (!view) return;
    const box = pageEl.getBoundingClientRect();
    const start = pdfPointFromClientSafe(view, box, event.clientX, event.clientY);
    placeDrag = { page, start, current: start };
    pageEl.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  pageEl.addEventListener("pointermove", (event) => {
    if (!placeDrag || placeDrag.page !== Number(pageEl.dataset.page || "0")) return;
    const view = pageViews.get(placeDrag.page);
    if (!view) return;
    placeDrag.current = pdfPointFromClientSafe(view, pageEl.getBoundingClientRect(), event.clientX, event.clientY);
  });
  pageEl.addEventListener("pointerup", (event) => {
    if (!placeDrag || !canPlace()) {
      placeDrag = null;
      return;
    }
    const a = placeDrag.start;
    const b = placeDrag.current;
    const page = placeDrag.page;
    placeDrag = null;
    const dragged = Math.abs(b.x - a.x) >= 8 && Math.abs(b.y - a.y) >= 8;
    const kind = currentFieldKind();
    const rect = dragged
      ? { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
      : defaultFieldRect(kind, a);
    pendingPlace = { page, rect };
    $("#place-dialog").hidden = false;
    ($("#place-assignee") as HTMLInputElement).focus();
    void event;
  });
}

function pdfPointFromClientSafe(view: PageView, pageBox: DOMRect, clientX: number, clientY: number): { x: number; y: number } {
  const x = clientX - pageBox.left;
  const y = clientY - pageBox.top;
  const [pdfX, pdfY] = view.viewport.convertToPdfPoint(x, y);
  return { x: pdfX, y: pdfY };
}

function savePlacedField(): void {
  if (!pendingPlace || !canPlace()) return;
  const assignee = ($("#place-assignee") as HTMLInputElement).value.trim();
  const required = ($("#place-required") as HTMLInputElement).checked;
  const field = placeField(session, {
    kind: currentFieldKind(),
    page: pendingPlace.page,
    rect: pendingPlace.rect,
    assignee,
    required,
  });
  const req = addFieldToRequest(session, field);
  pendingPlace = null;
  $("#place-dialog").hidden = true;
  if (live) {
    send({ t: "field:add", field });
    if (req) send({ t: "request:add", request: req });
  }
  paintFields();
  paintCeremony();
  setStatus("Placed " + field.kind + " field");
}

async function ensureSignedBytes(): Promise<void> {
  if (!baseBytes || !session.signatures.length) return;
  if (fileBytes && fileBytes.length > baseBytes.length && parseProvenSignRecords(fileBytes).length > 0) return;
  let current = baseBytes;
  session.baseLength = baseBytes.length;
  session.baseSha256 = await sha256Hex(baseBytes);
  if (session.annotations.length || session.fields.length || session.threads.length) {
    current = await writeIncremental(baseBytes, { ...session, signatures: [] });
  }
  for (const stored of session.signatures) {
    current = (await appendSignatureUpdate(current, stored, session.baseLength)).bytes;
  }
  fileBytes = current;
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
    el.setAttribute("role", "listitem");
    el.style.background = person.sid === SID ? hexAlpha(person.color, 0.85) : person.color;
    el.title = person.name + " · page " + person.page;
    el.setAttribute("aria-label", person.name + " · page " + person.page);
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
  if (locked || signed()) {
    banner.hidden = false;
    banner.textContent = "Locked after signing";
    ($("#title") as HTMLInputElement).readOnly = true;
    paintCeremony();
    return;
  }
  if (ownerAway) {
    banner.hidden = false;
    banner.textContent = AWAY_BANNER;
    ($("#title") as HTMLInputElement).readOnly = true;
    paintCeremony();
    paintOfflineChip();
    return;
  }
  ($("#title") as HTMLInputElement).readOnly = false;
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

function closeFields(): void {
  const sheet = $("#fields-sheet");
  const panel = $("#fields-pane");
  if (sheet && !sheet.hidden) {
    sheet.hidden = true;
    $("#workspace").append(panel);
  }
  panel.hidden = true;
}

function openFields(): void {
  paintFieldPanel();
  if (phone()) {
    const sheet = $("#fields-sheet");
    const panel = $("#fields-pane");
    sheet.replaceChildren();
    panel.hidden = false;
    sheet.append(panel);
    const close = document.createElement("button");
    close.type = "button";
    close.id = "fields-sheet-close";
    close.textContent = "Close";
    close.addEventListener("click", () => closeFields());
    sheet.append(close);
    sheet.hidden = false;
    return;
  }
  $("#fields-pane").hidden = false;
}

async function copySignerLink(): Promise<void> {
  if (!p2p() || !pdfId) {
    setStatus("Share this PDF first");
    return;
  }
  const links = (window as unknown as { __p2p?: { shareLinks?: () => { signer?: string; live: string } } }).__p2p?.shareLinks?.();
  const href = links?.signer || links?.live || location.href;
  try {
    await navigator.clipboard.writeText(href);
    setStatus("Copied Signer link");
  } catch {
    announce(href);
  }
}

function confirmDecline(): void {
  if (ownerAway) {
    setStatus(AWAY_BANNER);
    return;
  }
  const req = myRequest();
  if (!req || req.status !== "pending") {
    setStatus("No pending request to decline");
    return;
  }
  const reason = ($("#decline-reason") as HTMLTextAreaElement).value.trim();
  if (!reason) {
    setStatus("Enter a reason to decline");
    return;
  }
  try {
    declineRequest(session, req.id, selfIdentity(), reason);
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Could not decline");
    return;
  }
  if (live) send({ t: "request:decline", id: req.id, reason, wallet: walletAddress || undefined });
  $("#decline-dialog").hidden = true;
  paintCeremony();
  setStatus("Declined to sign");
  announce("Declined to sign");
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
  if (session.signatures.length) locked = true;
  paintOutline();
  await paintPages();
  await paintThumbs();
  paintNotes();
  paintComments();
  paintAvatars();
  paintRole();
  await ensureSignedBytes();
  paintFields();
  paintCeremony();
  await paintVerify();
  setStatus(session.signatures.length ? "Signed" : live ? (owner ? "Saved on this device" : "Live") : "Opened on this device");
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
  if (tool === "place-fields" && !canPlace()) tool = "select";
  if (!canEdit() && tool !== "select") tool = "select";
  annotator?.setTool(tool);
  const kindWrap = $("#field-kind-wrap");
  if (kindWrap) kindWrap.hidden = tool !== "place-fields";
  document.querySelectorAll<HTMLButtonElement>("#toolbar [data-tool]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.dataset.tool === tool ? "true" : "false");
    btn.classList.toggle("on", btn.dataset.tool === tool);
  });
  document.body.removeAttribute("aria-pressed");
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
    hubUp = true;
    send({ t: "hello", sid: SID, name: selfName, token: roleTokenFromHash() || undefined, wallet: walletAddress || undefined });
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
      const next = msg.session as PdfSession;
      session = next;
      threads = ((msg.threads as unknown[]) || next.threads || []).map((item) => sanitizePdfThread(item)).filter((item): item is PdfThread => !!item);
      role = msg.role === "comment" || msg.role === "view" || msg.role === "signer" ? msg.role : "edit";
      ownerAway = false;
      liveRev = Number(msg.rev) || 0;
      locked = msg.locked === true || (session.signatures && session.signatures.length > 0);
      liveReady = true;
      hubUp = true;
      paintOfflineChip();
      const self = msg.self as { name?: string; color?: string };
      selfName = self?.name || selfName;
      selfColor = self?.color || selfColor;
      remotes = ((msg.presence as typeof remotes) || []).filter((person) => person.sid && person.sid !== SID);
      lastSent = snapshotAnnots();
      paintRole();
      paintAvatars();
      paintComments();
      const file = typeof msg.file === "string" && msg.file ? msg.file : typeof msg.base === "string" ? msg.base : "";
      if (file) {
        void loadBytes(base64ToBytes(file), String(msg.title || session.title || "Untitled PDF"));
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
      paintFields();
      paintCeremony();
    } else if (msg.t === "field:delete") {
      session.fields = session.fields.filter((item) => item.id !== msg.id);
      paintFields();
      paintCeremony();
    } else if (msg.t === "request:add" && msg.request) {
      const request = msg.request as SignRequest;
      session.requests = requestsOf(session).filter((item) => item.id !== request.id).concat(request);
      paintCeremony();
    } else if (msg.t === "request:decline" && (msg.request || msg.id)) {
      const request = (msg.request as SignRequest) || requestsOf(session).find((item) => item.id === msg.id);
      if (request) session.requests = requestsOf(session).map((item) => (item.id === request.id ? request : item));
      paintCeremony();
      announce("A signer declined to sign");
    } else if (msg.t === "sig:append" && msg.signature) {
      const signature = msg.signature as PdfSession["signatures"][number];
      session.signatures = session.signatures.filter((item) => item.id !== signature.id).concat(signature);
      if (typeof msg.basePieceCid === "string" && msg.basePieceCid) session.basePieceCid = msg.basePieceCid;
      if (typeof msg.file === "string" && msg.file) fileBytes = base64ToBytes(msg.file);
      markRequestSigned(session, { wallet: signature.signer, name: signature.name });
      applyLock();
      setStatus("Signed");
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
      role = msg.role === "comment" || msg.role === "view" || msg.role === "signer" ? msg.role : "edit";
      ownerAway = typeof msg.banner === "string" && /away|read-only/i.test(msg.banner);
      if (ownerAway) role = "view";
      if (msg.locked === true) locked = true;
      paintRole();
      paintComments();
      paintCeremony();
      setTool("select");
      paintOfflineChip();
      const wait = document.querySelector("#p2p-wait") as HTMLElement | null;
      if (wait && ownerAway) {
        wait.hidden = false;
        wait.textContent = AWAY_BANNER;
      }
    } else if (msg.t === "reject") {
      rejects.push({ reason: String(msg.reason || msg.error || ""), t: typeof msg.t === "string" ? msg.t : undefined });
      setStatus(String(msg.reason || "Rejected"));
    }
  };
}

function purposeText(): string {
  const input = $("#sign-purpose-input") as HTMLInputElement | null;
  return (input?.value || "").trim() || SIGN_PURPOSE;
}

function openSign(): void {
  if (!baseBytes) {
    setStatus("Open a PDF first");
    return;
  }
  if (!canSign()) {
    setStatus("You cannot sign this PDF");
    return;
  }
  const purpose = purposeText();
  $("#sign-purpose").textContent = purpose;
  $("#sign-cost").textContent = SIGN_COST;
  const upload = needsBaseUpload(session);
  $("#sign-upload").hidden = !upload;
  $("#sign-upload").textContent = UPLOAD_FIRST_NOTE;
  const host = pdfHost();
  const missingHost = upload && !host?.ensureBasePieceCid;
  $("#sign-host-notice").hidden = !missingHost;
  $("#sign-host-notice").textContent = NO_HOST_NOTICE;
  $("#sign-dialog").hidden = false;
}

function closeVerify(): void {
  const sheet = $("#sign-sheet");
  const panel = $("#signatures");
  if (sheet && !sheet.hidden) {
    sheet.hidden = true;
    $("#workspace").append(panel);
  }
  panel.hidden = true;
}

function openVerify(): void {
  void paintVerify();
  if (phone()) {
    const sheet = $("#sign-sheet");
    const panel = $("#signatures");
    sheet.replaceChildren();
    panel.hidden = false;
    sheet.append(panel);
    sheet.hidden = false;
    return;
  }
  $("#signatures").hidden = false;
}

async function currentVerify(): Promise<PdfVerifyResult> {
  if (signed()) await ensureSignedBytes();
  if (fileBytes && signed()) return verifyPdf(fileBytes);
  if (baseBytes) return verifySessionSignatures(baseBytes, session.signatures, session.basePieceCid || "");
  return { status: "Unsigned", tampered: false, baseSha256: "", baseLength: 0, basePieceCid: "", signers: [] };
}

async function paintVerify(): Promise<void> {
  verifyResult = await currentVerify();
  const overall = $("#verify-overall");
  if (overall) overall.textContent = verifyResult.status === "Unsigned" ? "Unsigned" : verifyResult.status;
  const sha = $("#verify-sha");
  const length = $("#verify-length");
  const cid = $("#verify-cid");
  const fileName = $("#verify-filename");
  const integrity = $("#verify-integrity");
  if (fileName) fileName.textContent = currentFileName();
  if (sha) sha.textContent = verifyResult.baseSha256 || session.baseSha256;
  if (length) length.textContent = String(verifyResult.baseLength || session.baseLength);
  if (integrity) integrity.textContent = byteIntegrityOf(verifyResult);
  if (cid) cid.textContent = verifyResult.basePieceCid || session.basePieceCid || "";
  const list = $("#verify-list");
  if (!list) return;
  list.replaceChildren();
  if (!verifyResult.signers.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "This PDF is not signed.";
    list.append(empty);
    return;
  }
  for (const row of verifyResult.signers) {
    const card = document.createElement("article");
    card.className = "signer-row";
    card.dataset.signer = row.record.signer;
    card.dataset.method = methodLabel(row.record.method);
    card.dataset.status = row.status;
    const who = document.createElement("div");
    who.textContent = (row.record.name || row.record.signer) + " · " + methodLabel(row.record.method);
    const addr = document.createElement("div");
    addr.className = "who";
    addr.textContent = row.record.signer;
    const when = document.createElement("div");
    when.className = "who";
    when.textContent = new Date(row.record.timestamp).toISOString() + " · " + row.record.purpose;
    const status = document.createElement("div");
    status.className = "verify-status";
    status.textContent = verifyResult.tampered ? TAMPERED : row.status;
    card.append(who, addr, when, status);
    list.append(card);
  }
}

async function walletSigner(): Promise<PdfSigner> {
  const injected = (window as unknown as { __pdfWalletSigner?: PdfSigner; __pdfWalletKey?: Hex }).__pdfWalletSigner;
  if (injected) return injected;
  const key = (window as unknown as { __pdfWalletKey?: Hex }).__pdfWalletKey;
  if (key) return signerFromPrivateKey(key, "wallet", displayName());
  const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  if (!eth) throw new Error("Connect a wallet to sign.");
  walletCalls += 1;
  const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  const address = accounts?.[0];
  if (!address) throw new Error("The wallet returned no account.");
  return {
    method: "wallet",
    address,
    name: displayName(),
    async sign(message: string) {
      walletCalls += 1;
      const hex = "0x" + [...new TextEncoder().encode(message)].map((b) => b.toString(16).padStart(2, "0")).join("");
      return String(await eth.request({ method: "personal_sign", params: [hex, address] }));
    },
  };
}

async function passkeySigner(): Promise<PdfSigner> {
  const injected = (window as unknown as { __pdfPasskeySigner?: PdfSigner }).__pdfPasskeySigner;
  if (injected) return injected;
  const key = (window as unknown as { __pdfPasskeyKey?: Hex }).__pdfPasskeyKey;
  if (key) return signerFromPrivateKey(key, "passkey", displayName());
  const host = pdfHost() as (ReturnType<typeof pdfHost> & {
    passkeyAddress?: () => Promise<string> | string;
    passkeyName?: string;
  }) | null;
  if (host?.signPasskeyMessage && host.passkeyAddress) {
    passkeyCalls += 1;
    const address = await host.passkeyAddress();
    return {
      method: "passkey",
      address,
      name: host.passkeyName || displayName(),
      async sign(message: string) {
        passkeyCalls += 1;
        const result = await host.signPasskeyMessage!(message);
        return typeof result === "string" ? result : result.signature;
      },
    };
  }
  const prf = await prfFromPasskey();
  if (!prf) throw new Error("No passkey signer is available.");
  return passkeySignerFromPrf(prf, displayName());
}

async function prfFromPasskey(): Promise<Uint8Array | null> {
  if (!navigator.credentials?.get) return null;
  try {
    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        userVerification: "required",
        extensions: { prf: { eval: { first: new TextEncoder().encode("ProvenSign-sign-v1") } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    const ext = cred?.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } } | undefined;
    const first = ext?.prf?.results?.first;
    return first ? new Uint8Array(first) : null;
  } catch {
    return null;
  }
}

async function finishSign(kind: "wallet" | "passkey"): Promise<void> {
  try {
    if (!canSign()) throw new Error(ownerAway ? AWAY_BANNER : "You cannot sign this PDF");
    if (!baseBytes) throw new Error("Open a PDF first");
    if (needsBaseUpload(session) && !pdfHost()?.ensureBasePieceCid) {
      $("#sign-host-notice").hidden = false;
      setStatus("ProvenStorage upload required");
      announce(NO_HOST_NOTICE);
      return;
    }
    if (needsBaseUpload(session)) {
      await ensureBasePieceCid(session, baseBytes);
    }
    const signer = kind === "wallet" ? await walletSigner() : await passkeySigner();
    walletAddress = signer.address;
    const who = { ...selfIdentity(), wallet: signer.address, name: signer.name || selfName };
    const missing = requiredIncomplete(session, who);
    if (missing.length) {
      setStatus("Complete your required fields first");
      announce("Complete your required fields first");
      jumpToField(missing[0]);
      return;
    }
    const stamp = signatureFieldFor(session, who);
    const stored = await signPdf(session, baseBytes, signer, {
      purpose: purposeText(),
      page: stamp?.page || currentPage,
      rect: stamp?.rect,
      name: signer.name || displayName(),
    });
    if (signed()) await ensureSignedBytes();
    const current = signed() && fileBytes ? fileBytes : await currentPdfBytes();
    const written = await appendSignatureUpdate(current, stored, session.baseLength);
    stored.revisionEnd = written.revisionEnd;
    fileBytes = written.bytes;
    addSignature(session, stored);
    if (stamp && !stamp.completed) {
      completeField(session, stamp.id, who, stored.name || stored.signer);
      if (live) send({ t: "field:complete", id: stamp.id, value: stored.name || stored.signer, wallet: signer.address });
    }
    markRequestSigned(session, who);
    $("#sign-dialog").hidden = true;
    applyLock();
    setStatus("Signed");
    announce("Signed with " + methodLabel(stored.method));
    if (live) send({ t: "sig:append", signature: stored, basePieceCid: session.basePieceCid, file: bytesToBase64(fileBytes), wallet: signer.address });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not sign";
    setStatus(message);
    announce(message);
  }
}

function bindUi(): void {
  annotator = new Annotator({
    session: () => session,
    pageView: (page) => pageViews.get(page),
    widgets: () => widgets,
    canAnnotate: () => canEdit() || (!live && !locked && !signed() && !ownerAway),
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
    if (locked || signed()) {
      ($("#title") as HTMLInputElement).value = session.title;
      return;
    }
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
  $("#fields-btn").addEventListener("click", () => openFields());
  $("#sign-btn").addEventListener("click", () => openSign());
  $("#next-field").addEventListener("click", () => {
    const next = nextIncompleteField(session, selfIdentity());
    if (!next) return;
    jumpToField(next);
    void fillField(next);
  });
  $("#place-save").addEventListener("click", () => savePlacedField());
  $("#place-cancel").addEventListener("click", () => {
    pendingPlace = null;
    $("#place-dialog").hidden = true;
  });
  $("#copy-signer-fields").addEventListener("click", () => {
    void copySignerLink();
  });
  $("#decline-btn").addEventListener("click", () => {
    $("#decline-dialog").hidden = false;
    ($("#decline-reason") as HTMLTextAreaElement).focus();
  });
  $("#decline-cancel").addEventListener("click", () => {
    $("#decline-dialog").hidden = true;
  });
  $("#decline-confirm").addEventListener("click", () => confirmDecline());
  $("#verify-btn").addEventListener("click", () => openVerify());
  $("#sign-close").addEventListener("click", () => {
    $("#sign-dialog").hidden = true;
  });
  $("#sign-purpose-input").addEventListener("input", () => {
    $("#sign-purpose").textContent = purposeText();
  });
  $("#sign-wallet").addEventListener("click", () => void finishSign("wallet"));
  $("#sign-passkey").addEventListener("click", () => void finishSign("passkey"));
  $("#verify-close")?.addEventListener("click", () => closeVerify());
  $("#audit-pdf-drawer")?.addEventListener("click", () => {
    void editorAudit().then((summary) => downloadAuditPdf(summary)).catch((err) => setStatus(err instanceof Error ? err.message : "Could not export audit"));
  });
  $("#audit-json-drawer")?.addEventListener("click", () => {
    void editorAudit().then((summary) => downloadAuditJson(summary)).catch((err) => setStatus(err instanceof Error ? err.message : "Could not export audit"));
  });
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
    const open = $("#sidebar").classList.toggle("open");
    $("#sidebar-toggle").setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.querySelectorAll<HTMLButtonElement>("#toolbar [data-tool]").forEach((btn) => {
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
    if (!file || !(file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) return;
    if (verifyMode()) void verifyLocalFile(file);
    else void openFile(file);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!$("#sign-dialog").hidden) $("#sign-dialog").hidden = true;
    else if (!$("#share-dialog").hidden) $("#share-dialog").hidden = true;
    else if (!$("#place-dialog").hidden) $("#place-dialog").hidden = true;
    else if (!$("#decline-dialog").hidden) $("#decline-dialog").hidden = true;
    else if (!$("#signatures").hidden || !$("#sign-sheet").hidden) closeVerify();
    else if (!$("#fields-pane").hidden || !$("#fields-sheet").hidden) closeFields();
  });
  window.addEventListener("resize", () => {
    document.body.classList.toggle("phone", phone());
    pageIndicator();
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
    downloadBytes: () => savePdf(),
    openBytes: (bytes: Uint8Array, title = "reopen.pdf") => loadBytes(bytes, title),
    redactLabel: REDACT_LABEL,
    role: () => role,
    locked: () => locked || signed() || ownerAway,
    ownerAway: () => ownerAway,
    offline: () => isOffline(),
    copyState: () => ({
      raw: JSON.stringify({
        kind: "provensign-copy",
        title: session.title,
        session: { ...session, threads },
        threads,
        base: baseBytes ? bytesToBase64(baseBytes) : "",
        file: fileBytes ? bytesToBase64(fileBytes) : baseBytes ? bytesToBase64(baseBytes) : "",
      }),
      title: session.title,
      rev: liveRev,
      dirty: ownerAway || (!live && !!baseBytes),
    }),
    rejects: () => rejects.slice(),
    send: (msg: unknown) => send(msg),
    threads: () => threads,
    signatures: () => session.signatures,
    fileBytes: () => fileBytes,
    verify: () => currentVerify(),
    walletCalls: () => walletCalls,
    passkeyCalls: () => passkeyCalls,
    basePieceCid: () => session.basePieceCid || "",
    fields: () => session.fields,
    requests: () => requestsOf(session),
    flipBaseByte: () => {
      if (fileBytes && fileBytes.length > 24) fileBytes[24] ^= 0xff;
      else if (baseBytes && baseBytes.length > 24) baseBytes[24] ^= 0xff;
    },
  };
}

function paintStandalone(result: PdfVerifyResult, fileName: string): void {
  standaloneResult = result;
  standaloneName = fileName;
  standaloneAudit = auditFromVerify(result, fileName, standaloneBytes ? declinesFromPdf(standaloneBytes) : []);
  $("#verify-result").hidden = false;
  const overall = $("#standalone-overall");
  overall.textContent = result.status === "Unsigned" ? "Unsigned" : result.status;
  overall.dataset.status = result.status;
  $("#standalone-filename").textContent = fileName;
  $("#standalone-sha").textContent = result.baseSha256;
  $("#standalone-length").textContent = String(result.baseLength);
  $("#standalone-integrity").textContent = byteIntegrityOf(result);
  $("#standalone-cid").textContent = result.basePieceCid || "";
  const list = $("#standalone-list");
  list.replaceChildren();
  if (!result.signers.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = result.status === "Unsigned" ? "This PDF is not signed." : "No ProvenSign signatures were found.";
    list.append(empty);
  }
  for (const row of result.signers) {
    const card = document.createElement("article");
    card.className = "signer-row";
    card.dataset.signer = row.record.signer;
    card.dataset.method = methodLabel(row.record.method);
    card.dataset.status = result.tampered ? TAMPERED : row.status;
    const who = document.createElement("div");
    who.textContent = (row.record.name || row.record.signer) + " · " + methodLabel(row.record.method);
    const addr = document.createElement("div");
    addr.className = "who";
    addr.textContent = row.record.signer;
    const when = document.createElement("div");
    when.className = "who";
    when.textContent = new Date(row.record.timestamp).toISOString() + " · " + row.record.purpose;
    const status = document.createElement("div");
    status.className = "verify-status";
    status.textContent = result.tampered ? TAMPERED : row.status;
    card.append(who, addr, when, status);
    list.append(card);
  }
  if (standaloneAudit.declines.length) {
    const heading = document.createElement("h2");
    heading.textContent = "Declines";
    list.append(heading);
    for (const decline of standaloneAudit.declines) {
      const card = document.createElement("article");
      card.className = "signer-row";
      card.dataset.status = "declined";
      card.textContent = (decline.name || decline.signer) + " · " + decline.reason;
      list.append(card);
    }
  }
  announce(overall.textContent || "");
}

async function verifyLocalFile(file: File): Promise<void> {
  const buf = new Uint8Array(await file.arrayBuffer());
  standaloneBytes = buf;
  const result = await verifyPdf(buf);
  paintStandalone(result, file.name || "document.pdf");
}

function bindVerifyPage(): void {
  document.body.classList.add("verify-mode");
  $("#app").hidden = true;
  $("#verify-page").hidden = false;
  $("#verify-open").addEventListener("click", () => ($("#verify-file") as HTMLInputElement).click());
  $("#verify-file").addEventListener("change", () => {
    const file = ($("#verify-file") as HTMLInputElement).files?.[0];
    if (file) void verifyLocalFile(file);
  });
  const drop = $("#verify-drop");
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("over");
    const file = event.dataTransfer?.files?.[0];
    if (file && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) void verifyLocalFile(file);
  });
  $("#audit-pdf").addEventListener("click", () => {
    if (!standaloneAudit) return;
    void downloadAuditPdf(standaloneAudit);
  });
  $("#audit-json").addEventListener("click", () => {
    if (!standaloneAudit) return;
    downloadAuditJson(standaloneAudit);
  });
}

async function loadPrivatePdf(): Promise<boolean> {
  const injected = (window as unknown as { __p2pPrivatePdf?: { bytes: Uint8Array; title: string } }).__p2pPrivatePdf;
  if (injected?.bytes?.length) {
    await loadBytes(injected.bytes, injected.title || "Private PDF");
    return true;
  }
  if (!splitPrivateFragment(location.hash).fp) return false;
  if (roomId()) return false;
  try {
    const bytes = await readPrivateVersion();
    if (!bytes || bytes.length < 5) return false;
    const name = new URLSearchParams(location.search).get("name") || "Private PDF";
    await loadBytes(bytes, name);
    return true;
  } catch {
    setStatus("Could not open this private PDF");
    announce("Could not open this private PDF");
    return false;
  }
}

function bindConnectivity(): void {
  window.addEventListener("offline", () => paintOfflineChip());
  window.addEventListener("online", () => {
    paintOfflineChip();
    if (live && pdfId && (!ws || ws.readyState !== WebSocket.OPEN)) connectLive(pdfId);
    paintOfflineChip();
  });
  paintOfflineChip();
}

async function boot(): Promise<void> {
  document.body.classList.toggle("phone", phone());
  bindUi();
  bindConnectivity();
  setTool("select");
  pageIndicator();
  paintRole();
  paintAvatars();
  (window as unknown as { __pdf: unknown }).__pdf = api();
  window.addEventListener("provensign-private", () => {
    void loadPrivatePdf();
  });
  if (verifyMode()) {
    bindVerifyPage();
    (window as unknown as { __pdfVerify: unknown }).__pdfVerify = {
      ready: true,
      verifyBytes: async (bytes: Uint8Array, name = "document.pdf") => {
        standaloneBytes = bytes;
        const result = await verifyPdf(bytes);
        paintStandalone(result, name);
        return result;
      },
      result: () => standaloneResult,
      audit: () => standaloneAudit,
    };
    return;
  }
  const id = roomId();
  if (p2p() && id) {
    connectLive(id);
    return;
  }
  await loadPrivatePdf();
}

void boot();
