/** ProvenSign PDF session types. Coordinates are PDF points in page space. */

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
}

export interface PdfThread {
  id: string;
  page: number;
  rect?: Rect;
  text: string;
  author?: string;
  resolved?: boolean;
}

export interface SignRequest {
  id: string;
  email?: string;
  name?: string;
  status: "pending" | "signed" | "declined";
  fields: string[];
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
  /** Upload-first CID of the unsigned base PDF, filled in Phase 3. */
  basePieceCid?: string;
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
  session.fields = Array.isArray(raw.fields) ? (raw.fields as SignField[]) : [];
  session.threads = Array.isArray(raw.threads) ? (raw.threads as PdfThread[]) : [];
  session.signatures = Array.isArray(raw.signatures) ? (raw.signatures as PdfSignature[]) : [];
  if (Array.isArray(raw.requests)) session.requests = raw.requests as SignRequest[];
  return session;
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
