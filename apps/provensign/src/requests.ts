/** Multi-party signature requests and decline tracking. */

import { type PdfSession, type SignField, type SignRequest, newId, sanitizeRequest } from "./model.ts";
import { type FieldIdentity, assigneeMatches, identitiesOf } from "./fields.ts";

export const ALL_SIGNED_BANNER = "All requested signers signed";

export interface RequestInput {
  id?: string;
  signer: string;
  name?: string;
  fields?: string[];
}

export function requestsOf(session: PdfSession): SignRequest[] {
  return session.requests ? session.requests : [];
}

export function requestForSigner(session: PdfSession, signer: string): SignRequest | undefined {
  const who = signer.trim().toLowerCase();
  if (!who) return undefined;
  return requestsOf(session).find((item) => {
    const keys = [item.signer, item.name].map((value) => (value || "").trim().toLowerCase()).filter(Boolean);
    return keys.includes(who);
  });
}

export function requestMatches(req: SignRequest, who: FieldIdentity): boolean {
  const keys = [req.signer, req.name].map((value) => (value || "").trim()).filter(Boolean);
  if (!keys.length) return true;
  return keys.some((key) => assigneeMatches(key, who));
}

export function upsertRequest(session: PdfSession, input: RequestInput): SignRequest {
  const signer = input.signer.trim();
  if (!signer) throw new Error("Signer is required");
  const existing = requestForSigner(session, signer) || (input.name ? requestForSigner(session, input.name) : undefined);
  const fields = [...new Set([...(existing?.fields || []), ...(input.fields || [])])];
  if (existing) {
    existing.fields = fields;
    if (input.name) existing.name = input.name.slice(0, 40);
    if (!existing.signer) existing.signer = signer.slice(0, 80);
    session.requests = requestsOf(session);
    return existing;
  }
  const req = sanitizeRequest({
    id: input.id || newId("req"),
    signer,
    name: input.name,
    status: "pending",
    fields,
  });
  if (!req) throw new Error("Invalid request");
  session.requests = requestsOf(session).concat(req);
  return req;
}

export function addFieldToRequest(session: PdfSession, field: SignField): SignRequest | null {
  const signer = (field.assignee || "").trim();
  if (!signer) return null;
  return upsertRequest(session, { signer, name: signer.startsWith("0x") ? undefined : signer, fields: [field.id] });
}

export function declineRequest(session: PdfSession, id: string, who: FieldIdentity, reason: string): SignRequest {
  const req = requestsOf(session).find((item) => item.id === id);
  if (!req) throw new Error("Unknown request");
  if (req.status !== "pending") throw new Error("Request is no longer pending");
  if (!requestMatches(req, who) && identitiesOf(who).length) {
    const assigned = [req.signer, req.name].some((value) => (value || "").trim());
    if (assigned) throw new Error("Not assigned to this signer");
  }
  req.status = "declined";
  req.reason = reason.trim().slice(0, 400) || "Declined";
  return req;
}

export function markRequestSigned(session: PdfSession, who: FieldIdentity): SignRequest | undefined {
  const req = requestsOf(session).find((item) => item.status === "pending" && requestMatches(item, who));
  if (!req) return undefined;
  req.status = "signed";
  delete req.reason;
  return req;
}

export function markSignerRequests(session: PdfSession, signer: string, name?: string): void {
  const who: FieldIdentity = { wallet: signer, name };
  for (const req of requestsOf(session)) {
    if (req.status === "pending" && requestMatches(req, who)) {
      req.status = "signed";
      delete req.reason;
    }
  }
}

export function allRequestedSigned(session: PdfSession): boolean {
  const list = requestsOf(session);
  return list.length > 0 && list.every((item) => item.status === "signed");
}

export function pendingRequests(session: PdfSession): SignRequest[] {
  return requestsOf(session).filter((item) => item.status === "pending");
}

export function declinedRequests(session: PdfSession): SignRequest[] {
  return requestsOf(session).filter((item) => item.status === "declined");
}

export function requestStatusLabel(req: SignRequest): string {
  if (req.status === "declined") return req.reason ? `Declined: ${req.reason}` : "Declined";
  if (req.status === "signed") return "Signed";
  return "Pending";
}
