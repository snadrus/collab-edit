/** ProvenSign PDF session types. Coordinates are PDF points in page space. */

import { type Thread, sanitizeThread } from "../../../packages/core/src/threads.ts";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type AnnotationKind =
  | "highlight"
  | "underline"
  | "strikeout"
  | "ink"
  | "note"
  | "textbox"
  | "rect"
  | "redact-mark"
  | "form-value";

export interface Annotation {
  id: string;
  kind: AnnotationKind;
  page: number;
  rect: Rect;
  color?: string;
  text?: string;
  /** Freehand ink strokes in PDF points. */
  ink?: { x: number; y: number }[][];
  /** AcroForm field name for form-value annotations. */
  field?: string;
  value?: string;
}

export type SignFieldKind = "signature" | "initials" | "date" | "text" | "checkbox";

export interface SignField {
  id: string;
  kind: SignFieldKind;
  page: number;
  rect: Rect;
  required?: boolean;
  assignee?: string;
  label?: string;
  completed?: boolean;
  value?: string;
}

/** Comment anchored to a PDF page, optionally a rect and/or annotation. */
export interface PdfThread extends Thread {
  page: number;
  rect?: Rect;
  annotation?: string;
}

export function sanitizePdfThread(input: unknown): PdfThread | null {
  const thread = sanitizeThread(input);
  if (!thread || !input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const page = typeof raw.page === "number" && Number.isInteger(raw.page) && raw.page >= 1 ? raw.page : 0;
  if (!page) return null;
  const rect = sanitizeRect(raw.rect) || undefined;
  const annotation = typeof raw.annotation === "string" && raw.annotation ? clip(raw.annotation, 80) : undefined;
  return { ...thread, page, ...(rect ? { rect } : {}), ...(annotation ? { annotation } : {}) };
}

export interface SignRequest {
  id: string;
  /** Wallet address or display name of the requested signer. */
  signer: string;
  email?: string;
  name?: string;
  status: "pending" | "signed" | "declined";
  fields: string[];
  reason?: string;
}

export interface PdfSignature {
  id: string;
  signer: string;
  name?: string;
  method: "wallet" | "passkey";
  timestamp: number;
  contentHash: string;
  signature: string;
  purpose: string;
  /** Upload-first CID of the unsigned base PDF. */
  basePieceCid?: string;
  baseSha256?: string;
  baseLength?: number;
  prevSignaturesSha256?: string;
  /** Byte offset at the end of this signer's incremental update. */
  revisionEnd?: number;
  page?: number;
  rect?: Rect;
}

export interface PdfSession {
  v: 1;
  type: "pdf";
  title: string;
  baseSha256: string;
  baseLength: number;
  basePieceCid?: string;
  annotations: Annotation[];
  fields: SignField[];
  threads: PdfThread[];
  signatures: PdfSignature[];
  requests?: SignRequest[];
}

export const REDACT_LABEL = "Marked, not yet removed";

const ANNOT_KINDS = new Set<string>([
  "highlight",
  "underline",
  "strikeout",
  "ink",
  "note",
  "textbox",
  "rect",
  "redact-mark",
  "form-value",
]);

export function newId(prefix = "id"): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return prefix + "-" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function emptyRect(): Rect {
  return { x: 0, y: 0, w: 0, h: 0 };
}

export function cloneRect(rect: Rect): Rect {
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}

export function isRect(value: unknown): value is Rect {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return [rec.x, rec.y, rec.w, rec.h].every((n) => typeof n === "number" && Number.isFinite(n));
}

export function blankSession(title = "Untitled PDF"): PdfSession {
  return {
    v: 1,
    type: "pdf",
    title,
    baseSha256: "",
    baseLength: 0,
    annotations: [],
    fields: [],
    threads: [],
    signatures: [],
  };
}

export function cloneSession(session: PdfSession): PdfSession {
  return structuredClone(session);
}

function clip(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").slice(0, max);
}

function sanitizeRect(value: unknown): Rect | null {
  if (!isRect(value)) return null;
  return { x: value.x, y: value.y, w: value.w, h: value.h };
}

export function sanitizeAnnotation(input: unknown): Annotation | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const kind = typeof raw.kind === "string" ? raw.kind : "";
  if (!ANNOT_KINDS.has(kind)) return null;
  const rect = sanitizeRect(raw.rect);
  if (!rect) return null;
  const page = typeof raw.page === "number" && Number.isInteger(raw.page) && raw.page >= 1 ? raw.page : 0;
  if (!page) return null;
  const id = clip(raw.id, 80) || newId("ann");
  const annot: Annotation = { id, kind: kind as AnnotationKind, page, rect };
  if (typeof raw.color === "string") annot.color = clip(raw.color, 32);
  if (typeof raw.text === "string") annot.text = clip(raw.text, 4000);
  if (typeof raw.field === "string") annot.field = clip(raw.field, 200);
  if (typeof raw.value === "string") annot.value = clip(raw.value, 4000);
  if (Array.isArray(raw.ink)) {
    annot.ink = raw.ink
      .filter((stroke) => Array.isArray(stroke))
      .map((stroke) =>
        (stroke as unknown[])
          .filter((pt) => pt && typeof pt === "object")
          .map((pt) => {
            const p = pt as Record<string, unknown>;
            return { x: Number(p.x) || 0, y: Number(p.y) || 0 };
          }),
      );
  }
  return annot;
}

export function sanitizeSession(input: unknown): PdfSession {
  if (!input || typeof input !== "object") throw new Error("Not a ProvenSign session");
  const raw = input as Record<string, unknown>;
  if (raw.v !== 1 || raw.type !== "pdf") throw new Error("Not a ProvenSign session");
  const session = blankSession(clip(raw.title, 200) || "Untitled PDF");
  session.baseSha256 = clip(raw.baseSha256, 64).toLowerCase();
  session.baseLength = typeof raw.baseLength === "number" && raw.baseLength >= 0 ? Math.floor(raw.baseLength) : 0;
  if (typeof raw.basePieceCid === "string" && raw.basePieceCid) session.basePieceCid = clip(raw.basePieceCid, 200);
  session.annotations = Array.isArray(raw.annotations)
    ? raw.annotations.map(sanitizeAnnotation).filter((item): item is Annotation => !!item)
    : [];
  session.fields = Array.isArray(raw.fields) ? raw.fields.map(sanitizeField).filter((item): item is SignField => !!item) : [];
  session.threads = Array.isArray(raw.threads)
    ? raw.threads.map((item) => sanitizePdfThread(item) || legacyThread(item)).filter((item): item is PdfThread => !!item)
    : [];
  session.signatures = Array.isArray(raw.signatures) ? raw.signatures.map(sanitizeSignature).filter((item): item is PdfSignature => !!item) : [];
  if (Array.isArray(raw.requests)) session.requests = raw.requests.map(sanitizeRequest).filter((item): item is SignRequest => !!item);
  return session;
}

const FIELD_KINDS = new Set<string>(["signature", "initials", "date", "text", "checkbox"]);

export function sanitizeField(input: unknown): SignField | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const kind = typeof raw.kind === "string" ? raw.kind : "";
  if (!FIELD_KINDS.has(kind)) return null;
  const rect = sanitizeRect(raw.rect);
  if (!rect) return null;
  const page = typeof raw.page === "number" && Number.isInteger(raw.page) && raw.page >= 1 ? raw.page : 0;
  if (!page) return null;
  const field: SignField = {
    id: clip(raw.id, 80) || newId("fld"),
    kind: kind as SignFieldKind,
    page,
    rect,
  };
  if (raw.required === true) field.required = true;
  if (typeof raw.assignee === "string" && raw.assignee.trim()) field.assignee = clip(raw.assignee, 80);
  if (typeof raw.label === "string") field.label = clip(raw.label, 200);
  if (raw.completed === true) field.completed = true;
  if (typeof raw.value === "string") field.value = clip(raw.value, 4000);
  return field;
}

export function sanitizeSignature(input: unknown): PdfSignature | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const id = clip(raw.id, 80);
  const signer = clip(raw.signer, 80);
  const method = raw.method === "passkey" ? "passkey" : raw.method === "wallet" ? "wallet" : "";
  const signature = clip(raw.signature, 400);
  const contentHash = clip(raw.contentHash, 80);
  const purpose = clip(raw.purpose, 200);
  if (!id || !signer || !method || !signature || !contentHash) return null;
  const stored: PdfSignature = {
    id,
    signer,
    method,
    timestamp: typeof raw.timestamp === "number" ? raw.timestamp : Date.now(),
    contentHash,
    signature,
    purpose: purpose || "Sign",
  };
  if (typeof raw.name === "string" && raw.name.trim()) stored.name = clip(raw.name, 40);
  if (typeof raw.basePieceCid === "string" && raw.basePieceCid) stored.basePieceCid = clip(raw.basePieceCid, 200);
  if (typeof raw.baseSha256 === "string" && raw.baseSha256) stored.baseSha256 = clip(raw.baseSha256, 64).toLowerCase();
  if (typeof raw.baseLength === "number" && raw.baseLength >= 0) stored.baseLength = Math.floor(raw.baseLength);
  if (typeof raw.prevSignaturesSha256 === "string" && raw.prevSignaturesSha256) stored.prevSignaturesSha256 = clip(raw.prevSignaturesSha256, 64).toLowerCase();
  if (typeof raw.revisionEnd === "number" && raw.revisionEnd >= 0) stored.revisionEnd = Math.floor(raw.revisionEnd);
  if (typeof raw.page === "number" && Number.isInteger(raw.page) && raw.page >= 1) stored.page = raw.page;
  const rect = sanitizeRect(raw.rect);
  if (rect) stored.rect = rect;
  return stored;
}

export function sanitizeRequest(input: unknown): SignRequest | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const id = clip(raw.id, 80);
  if (!id) return null;
  const status = raw.status === "signed" || raw.status === "declined" ? raw.status : "pending";
  const fields = Array.isArray(raw.fields) ? raw.fields.filter((item): item is string => typeof item === "string").map((item) => clip(item, 80)).filter(Boolean) : [];
  const name = typeof raw.name === "string" ? clip(raw.name, 40) : "";
  const signer = clip(raw.signer, 80) || name;
  const req: SignRequest = { id, signer, status, fields };
  if (typeof raw.email === "string") req.email = clip(raw.email, 120);
  if (name) req.name = name;
  if (typeof raw.reason === "string" && raw.reason.trim()) req.reason = clip(raw.reason, 400);
  return req;
}

/** Phase 1 threads stored `{ id, page, text }` without the collaborative Thread fields. */
function legacyThread(input: unknown): PdfThread | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const page = typeof raw.page === "number" && Number.isInteger(raw.page) && raw.page >= 1 ? raw.page : 0;
  const text = clip(raw.text, 2000);
  const id = clip(raw.id, 80);
  if (!page || !text || !id) return null;
  const rect = sanitizeRect(raw.rect) || undefined;
  return {
    id,
    sid: clip(raw.sid, 80) || "legacy",
    name: clip(raw.name, 40) || clip(raw.author, 40) || "Guest",
    color: "#2196f3",
    text,
    ts: typeof raw.ts === "number" ? raw.ts : Date.now(),
    quote: clip(raw.quote, 240),
    resolved: raw.resolved === true,
    replies: [],
    page,
    ...(rect ? { rect } : {}),
    ...(typeof raw.annotation === "string" && raw.annotation ? { annotation: clip(raw.annotation, 80) } : {}),
  };
}

export function parseSession(text: string): PdfSession {
  return sanitizeSession(JSON.parse(text) as unknown);
}

export function serializeSession(session: PdfSession): string {
  return JSON.stringify(session);
}

export function validateSession(input: unknown): { ok: true; session: PdfSession } | { ok: false; error: string } {
  try {
    return { ok: true, session: sanitizeSession(input) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid session" };
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = bytes.slice();
  const hash = await crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
