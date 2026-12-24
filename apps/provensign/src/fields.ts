/** Signature field placement, assignment, and guided completion. */

import {
  type PdfSession,
  type Rect,
  type SignField,
  type SignFieldKind,
  newId,
  sanitizeField,
} from "./model.ts";

export const PLACEABLE_KINDS: SignFieldKind[] = ["signature", "initials", "date", "text"];

export const FIELD_LOCKED = "locked after signing";

export interface FieldIdentity {
  sid?: string;
  name?: string;
  wallet?: string;
}

export interface PlaceFieldInput {
  kind: SignFieldKind;
  page: number;
  rect: Rect;
  assignee?: string;
  required?: boolean;
  label?: string;
  id?: string;
}

const DEFAULT_SIZE: Record<string, { w: number; h: number }> = {
  signature: { w: 196, h: 52 },
  initials: { w: 64, h: 32 },
  date: { w: 108, h: 24 },
  text: { w: 160, h: 24 },
  checkbox: { w: 18, h: 18 },
};

export function canPlaceFields(session: PdfSession): boolean {
  return session.signatures.length === 0;
}

export function defaultFieldRect(kind: SignFieldKind, at: { x: number; y: number }): Rect {
  const size = DEFAULT_SIZE[kind] || DEFAULT_SIZE.text;
  return { x: at.x, y: at.y - size.h, w: size.w, h: size.h };
}

export function normalizeRect(rect: Rect, kind: SignFieldKind): Rect {
  const size = DEFAULT_SIZE[kind] || DEFAULT_SIZE.text;
  const w = rect.w >= 8 ? rect.w : size.w;
  const h = rect.h >= 8 ? rect.h : size.h;
  return { x: rect.x, y: rect.y, w, h };
}

export function identitiesOf(who: FieldIdentity): string[] {
  return [who.sid, who.name, who.wallet]
    .map((item) => (item || "").trim().toLowerCase())
    .filter(Boolean);
}

export function assigneeMatches(assignee: string | undefined, who: FieldIdentity): boolean {
  const target = (assignee || "").trim().toLowerCase();
  if (!target) return true;
  return identitiesOf(who).includes(target);
}

export function isAssignedTo(field: SignField, who: FieldIdentity): boolean {
  return assigneeMatches(field.assignee, who);
}

export function assignedFields(session: PdfSession, who: FieldIdentity): SignField[] {
  return session.fields.filter((field) => isAssignedTo(field, who) && !!(field.assignee || "").trim());
}

export function incompleteAssigned(session: PdfSession, who: FieldIdentity): SignField[] {
  return assignedFields(session, who)
    .filter((field) => !field.completed)
    .sort((a, b) => {
      const aSig = a.kind === "signature" ? 1 : 0;
      const bSig = b.kind === "signature" ? 1 : 0;
      return a.page - b.page || aSig - bSig || b.rect.y - a.rect.y || a.rect.x - b.rect.x;
    });
}

export function nextIncompleteField(session: PdfSession, who: FieldIdentity): SignField | null {
  return incompleteAssigned(session, who)[0] || null;
}

export function signatureFieldFor(session: PdfSession, who: FieldIdentity): SignField | undefined {
  const mine = assignedFields(session, who).filter((field) => field.kind === "signature");
  return mine.find((field) => !field.completed) || mine[0];
}

export function todayStamp(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function placeField(session: PdfSession, input: PlaceFieldInput): SignField {
  if (!canPlaceFields(session)) throw new Error(FIELD_LOCKED);
  if (!PLACEABLE_KINDS.includes(input.kind) && input.kind !== "checkbox") {
    throw new Error("Unknown field kind");
  }
  const field = sanitizeField({
    id: input.id || newId("fld"),
    kind: input.kind,
    page: input.page,
    rect: normalizeRect(input.rect, input.kind),
    required: input.required === true,
    assignee: input.assignee,
    label: input.label,
  });
  if (!field) throw new Error("Invalid field");
  if (session.fields.some((item) => item.id === field.id)) throw new Error("Field already exists");
  session.fields.push(field);
  return field;
}

export function updateField(
  session: PdfSession,
  id: string,
  patch: Partial<Pick<SignField, "assignee" | "required" | "label" | "rect" | "page" | "kind">>,
): SignField {
  if (!canPlaceFields(session)) throw new Error(FIELD_LOCKED);
  const current = session.fields.find((item) => item.id === id);
  if (!current) throw new Error("Unknown field");
  const next = sanitizeField({ ...current, ...patch, id: current.id });
  if (!next) throw new Error("Invalid field");
  session.fields = session.fields.map((item) => (item.id === id ? next : item));
  return next;
}

export function deleteField(session: PdfSession, id: string): void {
  if (!canPlaceFields(session)) throw new Error(FIELD_LOCKED);
  session.fields = session.fields.filter((item) => item.id !== id);
}

export function completeField(session: PdfSession, id: string, who: FieldIdentity, value?: string): SignField {
  const field = session.fields.find((item) => item.id === id);
  if (!field) throw new Error("Unknown field");
  if ((field.assignee || "").trim() && !assigneeMatches(field.assignee, who)) {
    throw new Error("Not assigned to this signer");
  }
  field.completed = true;
  if (typeof value === "string") field.value = value.slice(0, 4000);
  else if (field.kind === "date" && !field.value) field.value = todayStamp();
  return field;
}

export function requiredIncomplete(session: PdfSession, who: FieldIdentity): SignField[] {
  return assignedFields(session, who).filter((field) => field.required && !field.completed && field.kind !== "signature");
}

export function fieldCaption(field: SignField): string {
  if (field.completed && field.value) return field.value;
  if (field.kind === "signature") return field.completed ? "Signed" : "Signature";
  if (field.kind === "initials") return "Initials";
  if (field.kind === "date") return "Date";
  if (field.kind === "text") return field.label || "Text";
  return field.label || field.kind;
}
