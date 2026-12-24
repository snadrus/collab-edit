/** Browser-side ProvenSign audit summary (JSON + one-page PDF). No pdf-lib. */

import { type PdfSession, type SignRequest } from "./model.ts";
import { methodLabel } from "./sign.ts";
import { TAMPERED, type PdfVerifyResult } from "./verify.ts";

export interface AuditDecline {
  name: string;
  signer: string;
  reason: string;
  status: "declined";
}

export interface AuditSigner {
  name: string;
  address: string;
  method: "Wallet" | "Passkey";
  timestamp: number;
  timestampIso: string;
  purpose: string;
  status: string;
}

export interface AuditSummary {
  fileName: string;
  baseSha256: string;
  baseLength: number;
  basePieceCid: string;
  byteIntegrity: "intact" | "changed" | "unsigned";
  status: string;
  exportedAt: string;
  signers: AuditSigner[];
  declines: AuditDecline[];
}

const SESSION_MARK = "ProvenSignSession\n";

function latin1Decode(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}

function latin1Encode(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

export function declinesFromRequests(requests: SignRequest[] | undefined): AuditDecline[] {
  if (!requests?.length) return [];
  return requests
    .filter((item) => item.status === "declined")
    .map((item) => ({
      name: item.name || item.signer || "Signer",
      signer: item.signer || "",
      reason: item.reason || "Declined",
      status: "declined" as const,
    }));
}

export function declinesFromPdf(bytes: Uint8Array): AuditDecline[] {
  const text = latin1Decode(bytes);
  const idx = text.lastIndexOf(SESSION_MARK);
  if (idx < 0) return [];
  const start = idx + SESSION_MARK.length;
  const end = text.indexOf("\nendstream", start);
  if (end < 0) return [];
  try {
    const session = JSON.parse(text.slice(start, end).trim()) as PdfSession;
    return declinesFromRequests(session.requests);
  } catch {
    return [];
  }
}

export function byteIntegrityOf(result: PdfVerifyResult): AuditSummary["byteIntegrity"] {
  if (result.status === "Unsigned") return "unsigned";
  if (result.tampered || result.status === TAMPERED) return "changed";
  return "intact";
}

export function auditFromVerify(
  result: PdfVerifyResult,
  fileName: string,
  declines: AuditDecline[] = [],
  exportedAt = new Date().toISOString(),
): AuditSummary {
  const integrity = byteIntegrityOf(result);
  return {
    fileName: fileName || "document.pdf",
    baseSha256: result.baseSha256,
    baseLength: result.baseLength,
    basePieceCid: result.basePieceCid || "",
    byteIntegrity: integrity,
    status: result.status,
    exportedAt,
    signers: result.signers.map((row) => ({
      name: row.record.name || "",
      address: row.record.signer,
      method: methodLabel(row.record.method) as AuditSigner["method"],
      timestamp: row.record.timestamp,
      timestampIso: new Date(row.record.timestamp).toISOString(),
      purpose: row.record.purpose,
      status: result.tampered ? TAMPERED : row.status,
    })),
    declines,
  };
}

export function auditSummaryJson(summary: AuditSummary): string {
  return JSON.stringify(summary, null, 2) + "\n";
}

function pdfLiteral(text: string): string {
  return "(" + text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/\r/g, " ").replace(/\n/g, " ") + ")";
}

function wrap(text: string, width: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  const out: string[] = [];
  let rest = clean;
  while (rest.length > width) {
    let cut = rest.lastIndexOf(" ", width);
    if (cut < Math.floor(width / 2)) cut = width;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function pad10(n: number): string {
  return String(n).padStart(10, "0");
}

/** One-page audit PDF whose bytes start with `%PDF`. */
export function auditSummaryPdf(summary: AuditSummary): Uint8Array {
  const lines: string[] = [];
  const push = (text: string, width = 92) => {
    for (const part of wrap(text, width)) lines.push(part);
  };
  push("ProvenSign audit summary");
  push("File: " + summary.fileName);
  push("baseSha256: " + (summary.baseSha256 || "(none)"));
  push("baseLength: " + String(summary.baseLength));
  if (summary.basePieceCid) push("basePieceCid: " + summary.basePieceCid);
  push("Byte integrity: " + summary.byteIntegrity);
  push("Status: " + summary.status);
  push("Exported: " + summary.exportedAt);
  push("Signers:");
  if (!summary.signers.length) push("  (none)");
  for (const signer of summary.signers) {
    const who = signer.name ? signer.name + " · " + signer.address : signer.address;
    push("  " + who);
    push("  " + signer.method + " · " + signer.timestampIso + " · " + signer.purpose + " · " + signer.status);
  }
  if (summary.declines.length) {
    push("Declines:");
    for (const decline of summary.declines) {
      push("  " + (decline.name || decline.signer) + " · " + decline.reason);
    }
  }

  const maxLines = 48;
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) shown[maxLines - 1] = "(continued in JSON export)";

  const ops = ["BT", "/F1 11 Tf", "50 742 Td", "14 TL"];
  for (let i = 0; i < shown.length; i++) {
    if (i === 0) ops.push("/F1 16 Tf", pdfLiteral(shown[i]) + " Tj", "/F1 11 Tf");
    else ops.push("T*", pdfLiteral(shown[i]) + " Tj");
  }
  ops.push("ET");
  const stream = ops.join("\n");
  const streamBytes = latin1Encode(stream);

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${streamBytes.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefAt = body.length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) xref += `${pad10(offsets[i])} 00000 n \n`;
  body += xref + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return latin1Encode(body);
}

export function auditPdfFileName(fileName: string): string {
  return fileName.replace(/\.pdf$/i, "") + "-audit.pdf";
}

export function auditJsonFileName(fileName: string): string {
  return fileName.replace(/\.pdf$/i, "") + "-audit.json";
}
