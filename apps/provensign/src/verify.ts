import { recoverMessageAddress, type Hex } from "viem";
import { type PdfSignature, bytesEqual, sanitizeSignature } from "./model.ts";
import {
  pdfSignMessage,
  prevSignaturesSha256,
  sha256HexBytes,
} from "./sign.ts";

function latin1Decode(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}

export const TAMPERED = "This PDF changed after it was signed";
export type VerifyStatus = "Valid" | "Invalid" | typeof TAMPERED;
export type SignerStatus = "Valid" | "Invalid";

export interface ParsedSignature {
  record: PdfSignature;
  revisionEnd: number;
  objectStart: number;
}

export interface SignerRow {
  record: PdfSignature;
  status: SignerStatus;
  reason?: string;
}

export interface PdfVerifyResult {
  status: VerifyStatus | "Unsigned";
  tampered: boolean;
  baseSha256: string;
  baseLength: number;
  basePieceCid: string;
  signers: SignerRow[];
}

interface PdfObjectSpan {
  start: number;
  end: number;
  body: string;
}

function hexToUtf8(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length % 2) throw new Error("Invalid ProvenSign payload");
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder().decode(bytes);
}

function skipWs(text: string, i: number): number {
  while (i < text.length && (text[i] === " " || text[i] === "\n" || text[i] === "\r" || text[i] === "\t" || text[i] === "\f" || text[i] === "\0")) i++;
  return i;
}

function scanObjects(text: string, from: number): PdfObjectSpan[] {
  const out: PdfObjectSpan[] = [];
  const re = /(\d+)\s+(\d+)\s+obj/g;
  re.lastIndex = from;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const start = match.index;
    let i = match.index + match[0].length;
    const streamAt = text.indexOf("stream", i);
    const endobjAt = text.indexOf("endobj", i);
    if (endobjAt < 0) break;
    if (streamAt >= 0 && streamAt < endobjAt) {
      let streamStart = streamAt + 6;
      if (text[streamStart] === "\r") streamStart++;
      if (text[streamStart] === "\n") streamStart++;
      const endstream = text.indexOf("endstream", streamStart);
      if (endstream < 0) break;
      const close = text.indexOf("endobj", endstream);
      if (close < 0) break;
      out.push({ start, end: close + 6, body: text.slice(start, close + 6) });
      re.lastIndex = close + 6;
    } else {
      out.push({ start, end: endobjAt + 6, body: text.slice(start, endobjAt + 6) });
      re.lastIndex = endobjAt + 6;
    }
  }
  return out;
}

function revisionEndAfter(text: string, from: number): number {
  const idx = text.indexOf("%%EOF", from);
  if (idx < 0) return text.length;
  let end = idx + 5;
  if (text[end] === "\r") end++;
  if (text[end] === "\n") end++;
  return end;
}

function payloadFromBody(body: string): PdfSignature | null {
  if (!/\/Type\s*\/ProvenSign\b/.test(body) || /\/Type\s*\/ProvenSignAnnot\b/.test(body)) return null;
  const hex = body.match(/\/ProvenPayload\s*\(([0-9a-fA-F\s]+)\)/);
  if (!hex) return null;
  try {
    const parsed = JSON.parse(hexToUtf8(hex[1])) as unknown;
    return sanitizeSignature(parsed);
  } catch {
    return null;
  }
}

export function parseProvenSignRecords(bytes: Uint8Array): ParsedSignature[] {
  const text = latin1Decode(bytes);
  const objects = scanObjects(text, 0);
  const out: ParsedSignature[] = [];
  for (const obj of objects) {
    const record = payloadFromBody(obj.body);
    if (!record) continue;
    const revisionEnd = revisionEndAfter(text, obj.end);
    record.revisionEnd = revisionEnd;
    out.push({ record, revisionEnd, objectStart: obj.start });
  }
  return out;
}

function isAllowedAnnotationObject(body: string): boolean {
  return (
    /\/Type\s*\/ProvenSignAnnot\b/.test(body) ||
    /\/ProvenSignId\b/.test(body) ||
    /\/T\s*\(ProvenSign\)/.test(body) ||
    /\/Subtype\s*\/(Highlight|Underline|StrikeOut|Ink|Text|FreeText|Square|Stamp)\b/.test(body) ||
    /\/Subtype\s*\/Form\b/.test(body) ||
    /\/Type\s*\/Font\b/.test(body) ||
    /\/Type\s*\/Page\b/.test(body) ||
    /\/Type\s*\/XObject\b/.test(body)
  );
}

function isAllowedSignatureObject(body: string): boolean {
  return (
    (/\/Type\s*\/ProvenSign\b/.test(body) && !/\/Type\s*\/ProvenSignAnnot\b/.test(body)) ||
    /\/Subtype\s*\/Stamp\b/.test(body) ||
    /\/Subtype\s*\/Form\b/.test(body) ||
    /\/Type\s*\/Font\b/.test(body) ||
    /\/Type\s*\/Page\b/.test(body) ||
    /\/Type\s*\/XObject\b/.test(body) ||
    /\/T\s*\(ProvenSign\)/.test(body)
  );
}

function leftoverIsStructural(text: string): boolean {
  const stripped = text
    .replace(/\d+\s+\d+\s+obj[\s\S]*?endobj/g, " ")
    .replace(/stream[\s\S]*?endstream/g, " ")
    .replace(/(^|\n)xref\b[\s\S]*?(?=\ntrailer\b|\nstartxref\b|\n%%EOF|$)/g, " ")
    .replace(/trailer\s*<<[\s\S]*?>>/g, " ")
    .replace(/startxref\s+\d+/g, " ")
    .replace(/%%EOF/g, " ");
  return skipWs(stripped, 0) >= stripped.length;
}

function appendedRegionTampered(bytes: Uint8Array, baseLength: number, firstSigStart: number | null): boolean {
  if (bytes.length < baseLength) return true;
  const text = latin1Decode(bytes);
  const tail = text.slice(baseLength);
  if (!tail.trim()) return false;
  const lastEof = text.lastIndexOf("%%EOF");
  if (lastEof < baseLength) return true;
  let after = lastEof + 5;
  if (text[after] === "\r") after++;
  if (text[after] === "\n") after++;
  if (skipWs(text, after) < text.length) return true;

  const objects = scanObjects(text, baseLength);
  if (!objects.length && tail.trim()) return true;
  for (const obj of objects) {
    const afterFirst = firstSigStart != null && obj.start >= firstSigStart;
    const allowed = afterFirst ? isAllowedSignatureObject(obj.body) : isAllowedAnnotationObject(obj.body) || isAllowedSignatureObject(obj.body);
    if (!allowed) return true;
  }
  if (!leftoverIsStructural(text.slice(baseLength))) return true;
  return false;
}

async function verifyRecordCrypto(record: PdfSignature, expectedPrev: string, baseSha256: string, baseLength: number, basePieceCid: string): Promise<SignerStatus> {
  if ((record.baseSha256 || record.contentHash).toLowerCase() !== baseSha256.toLowerCase()) return "Invalid";
  if (typeof record.baseLength === "number" && record.baseLength !== baseLength) return "Invalid";
  if ((record.basePieceCid || "") !== basePieceCid) return "Invalid";
  if ((record.prevSignaturesSha256 || "").toLowerCase() !== expectedPrev.toLowerCase()) return "Invalid";
  const message = pdfSignMessage({
    baseSha256,
    baseLength,
    basePieceCid,
    prevSignaturesSha256: expectedPrev,
    purpose: record.purpose,
    signer: record.signer,
    timestamp: record.timestamp,
  });
  try {
    const recovered = await recoverMessageAddress({ message, signature: record.signature as Hex });
    if (recovered.toLowerCase() !== record.signer.toLowerCase()) return "Invalid";
  } catch {
    return "Invalid";
  }
  return "Valid";
}

export async function verifyPdf(bytes: Uint8Array): Promise<PdfVerifyResult> {
  const parsed = parseProvenSignRecords(bytes);
  const records = parsed.map((item) => item.record);
  const trailerLen = latin1Decode(bytes).match(/\/ProvenSignBaseLength\s+(\d+)/);
  const sessionLen = records[0]?.baseLength;
  const baseLength = sessionLen || (trailerLen ? Number(trailerLen[1]) : 0);
  const empty: PdfVerifyResult = {
    status: records.length ? "Invalid" : "Unsigned",
    tampered: false,
    baseSha256: "",
    baseLength: baseLength || bytes.length,
    basePieceCid: records[0]?.basePieceCid || "",
    signers: [],
  };
  if (!records.length) {
    empty.baseSha256 = sha256HexBytes(bytes);
    empty.baseLength = bytes.length;
    empty.status = "Unsigned";
    return empty;
  }
  if (!baseLength || baseLength > bytes.length) {
    return { ...empty, status: TAMPERED, tampered: true };
  }

  const base = bytes.subarray(0, baseLength);
  const baseSha256 = sha256HexBytes(base);
  const cid = records[0].basePieceCid || "";
  const agree = records.every(
    (record) =>
      (record.baseLength ?? baseLength) === baseLength &&
      (record.basePieceCid || "") === cid &&
      (record.baseSha256 || record.contentHash).toLowerCase() === baseSha256.toLowerCase(),
  );

  const firstSigStart = parsed[0]?.objectStart ?? null;
  const tampered =
    !agree ||
    records.some((record) => (record.baseSha256 || record.contentHash).toLowerCase() !== baseSha256) ||
    appendedRegionTampered(bytes, baseLength, firstSigStart);

  const signers: SignerRow[] = [];
  const earlier: PdfSignature[] = [];
  for (const record of records) {
    const expectedPrev = prevSignaturesSha256(earlier);
    const crypto = await verifyRecordCrypto(record, expectedPrev, baseSha256, baseLength, cid);
    signers.push({ record, status: crypto });
    earlier.push(record);
  }

  let status: VerifyStatus = "Valid";
  if (tampered) status = TAMPERED;
  else if (signers.some((row) => row.status !== "Valid")) status = "Invalid";
  return { status, tampered, baseSha256, baseLength, basePieceCid: cid, signers };
}

export async function verifySessionSignatures(
  baseBytes: Uint8Array,
  records: PdfSignature[],
  basePieceCid = "",
): Promise<PdfVerifyResult> {
  const baseSha256 = sha256HexBytes(baseBytes);
  const cid = basePieceCid || records[0]?.basePieceCid || "";
  if (!records.length) {
    return { status: "Unsigned", tampered: false, baseSha256, baseLength: baseBytes.length, basePieceCid: cid, signers: [] };
  }
  const signers: SignerRow[] = [];
  const earlier: PdfSignature[] = [];
  for (const record of records) {
    const expectedPrev = prevSignaturesSha256(earlier);
    const crypto = await verifyRecordCrypto(record, expectedPrev, baseSha256, baseBytes.length, cid);
    signers.push({ record, status: crypto });
    earlier.push(record);
  }
  const status: VerifyStatus = signers.every((row) => row.status === "Valid") ? "Valid" : "Invalid";
  return { status, tampered: false, baseSha256, baseLength: baseBytes.length, basePieceCid: cid, signers };
}

export function mergeParsedSignatures(existing: PdfSignature[], parsed: ParsedSignature[]): PdfSignature[] {
  if (!parsed.length) return existing;
  return parsed.map((item) => item.record);
}

export { bytesEqual };
