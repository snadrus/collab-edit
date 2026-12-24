import { PDFArray, PDFDict, PDFDocument, PDFName, PDFObject, PDFRef } from "pdf-lib";
import { type PdfSignature, type Rect, bytesEqual } from "./model.ts";
import { findStartXref } from "./pdf-write.ts";
import { canonicalSignature } from "./sign.ts";

const LATIN1 = {
  decode(bytes: Uint8Array): string {
    let out = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return out;
  },
  encode(text: string): Uint8Array {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  },
};

function pdfLiteral(text: string): string {
  return "(" + text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)") + ")";
}

function serializePdfObject(obj: PDFObject | undefined): string {
  if (!obj) return "null";
  if (obj instanceof PDFRef) return `${obj.objectNumber} ${obj.generationNumber} R`;
  if (obj instanceof PDFName) return obj.toString();
  if (obj instanceof PDFArray) {
    const parts: string[] = [];
    for (let i = 0; i < obj.size(); i++) parts.push(serializePdfObject(obj.get(i)));
    return "[ " + parts.join(" ") + " ]";
  }
  if (obj instanceof PDFDict) {
    const parts: string[] = [];
    for (const [key, value] of obj.entries()) {
      if (key === PDFName.Annots) continue;
      parts.push(`${key.toString()} ${serializePdfObject(value)}`);
    }
    return "<< " + parts.join(" ") + " >>";
  }
  return obj.toString();
}

function existingAnnots(pageDict: PDFDict, lookup: (ref: PDFObject) => PDFObject | undefined): PDFRef[] {
  const raw = pageDict.get(PDFName.Annots);
  const arr = raw instanceof PDFArray ? raw : raw instanceof PDFRef ? lookup(raw) : undefined;
  if (!(arr instanceof PDFArray)) return [];
  const refs: PDFRef[] = [];
  for (let i = 0; i < arr.size(); i++) {
    const item = arr.get(i);
    if (item instanceof PDFRef) refs.push(item);
  }
  return refs;
}

function serializePageDict(pageDict: PDFDict, annots: string[]): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const [key, value] of pageDict.entries()) {
    if (key === PDFName.Annots) continue;
    parts.push(`${key.toString()} ${serializePdfObject(value)}`);
    seen.add(key.decodeText());
  }
  const leaf = pageDict as PDFDict & {
    MediaBox?: () => PDFArray;
    Resources?: () => PDFDict | undefined;
    getInheritableAttribute?: (name: PDFName) => PDFObject | undefined;
  };
  if (!seen.has("MediaBox") && leaf.MediaBox) parts.push(`/MediaBox ${serializePdfObject(leaf.MediaBox())}`);
  if (!seen.has("Resources")) {
    const resources = leaf.Resources?.() || leaf.getInheritableAttribute?.(PDFName.Resources);
    if (resources) parts.push(`/Resources ${serializePdfObject(resources)}`);
  }
  parts.push(`/Annots [ ${annots.join(" ")} ]`);
  return "<< " + parts.join(" ") + " >>";
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const part of parts) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

function pad10(n: number): string {
  return String(n).padStart(10, "0");
}

function hexUtf8(text: string): string {
  return [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function rectBox(rect: Rect): string {
  return `[${rect.x.toFixed(2)} ${rect.y.toFixed(2)} ${(rect.x + rect.w).toFixed(2)} ${(rect.y + rect.h).toFixed(2)}]`;
}

function stampAppearance(record: PdfSignature, rect: Rect): string {
  const who = (record.name || record.signer).slice(0, 28);
  const method = record.method === "passkey" ? "Passkey" : "Wallet";
  const ops = [
    "q",
    "0.79 0.64 0.15 rg",
    `0 0 ${rect.w.toFixed(2)} ${rect.h.toFixed(2)} re f`,
    "0.35 0.25 0.05 RG",
    "1.5 w",
    `0.75 0.75 ${(rect.w - 1.5).toFixed(2)} ${(rect.h - 1.5).toFixed(2)} re S`,
    "0.15 0.1 0.02 rg",
    "BT /Helv 9 Tf 6 32 Td (ProvenSign) Tj ET",
    `BT /Helv 8 Tf 6 18 Td ${pdfLiteral(who)} Tj ET`,
    `BT /Helv 7 Tf 6 6 Td ${pdfLiteral(method + " · " + record.purpose.slice(0, 24))} Tj ET`,
    "Q",
  ];
  return ops.join("\n");
}

export interface SignedPdf {
  bytes: Uint8Array;
  revisionEnd: number;
}

/**
 * Append a signature incremental update onto `current`.
 * Bytes `[0, baseLength)` stay identical. pdf-lib is used only to read structure.
 */
export async function appendSignatureUpdate(
  current: Uint8Array,
  record: PdfSignature,
  baseLength: number,
): Promise<SignedPdf> {
  if (baseLength <= 0 || baseLength > current.length) throw new Error("Signed PDF is missing its unsigned base");
  const pdf = await PDFDocument.load(current, { ignoreEncryption: true, updateMetadata: false });
  const startxref = findStartXref(current);
  const pages = pdf.getPages();
  const pageIndex = Math.min(pages.length, Math.max(1, record.page || 1)) - 1;
  const rect = record.rect || { x: 340, y: 700, w: 196, h: 52 };
  let next = pdf.context.largestObjectNumber + 1;
  const objects: { num: number; gen: number; body: Uint8Array }[] = [];
  const offsets = new Map<number, number>();

  const fontNum = next++;
  objects.push({
    num: fontNum,
    gen: 0,
    body: LATIN1.encode(`${fontNum} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`),
  });

  const ap = stampAppearance(record, rect);
  const apBytes = LATIN1.encode(ap);
  const apNum = next++;
  const apHead =
    `${apNum} 0 obj\n<< /Type /XObject /Subtype /Form /BBox ${rectBox({ x: 0, y: 0, w: rect.w, h: rect.h })}` +
    ` /Resources << /Font << /Helv ${fontNum} 0 R >> >> /Length ${apBytes.length} >>\nstream\n`;
  objects.push({
    num: apNum,
    gen: 0,
    body: concat([LATIN1.encode(apHead), apBytes, LATIN1.encode("\nendstream\nendobj\n")]),
  });

  const stampNum = next++;
  const stampBody =
    `${stampNum} 0 obj\n<< /Type /Annot /Subtype /Stamp /Rect ${rectBox(rect)} /P ${pages[pageIndex].ref.objectNumber} 0 R` +
    ` /F 4 /C [0.79 0.64 0.15] /Contents ${pdfLiteral(record.purpose)} /T (ProvenSign) /Name /ProvenSign` +
    ` /AP << /N ${apNum} 0 R >> /ProvenSignId ${pdfLiteral(record.id)} >>\nendobj\n`;
  objects.push({ num: stampNum, gen: 0, body: LATIN1.encode(stampBody) });

  const lookup = (obj: PDFObject) => (obj instanceof PDFRef ? pdf.context.lookup(obj) : obj);
  const page = pages[pageIndex];
  const kept = existingAnnots(page.node, lookup);
  const annots = [...kept.map((ref) => `${ref.objectNumber} ${ref.generationNumber} R`), `${stampNum} 0 R`];
  objects.push({
    num: page.ref.objectNumber,
    gen: page.ref.generationNumber,
    body: LATIN1.encode(`${page.ref.objectNumber} ${page.ref.generationNumber} obj\n${serializePageDict(page.node, annots)}\nendobj\n`),
  });

  const payload = hexUtf8(canonicalSignature(record));
  const sigNum = next++;
  const sigBody =
    `${sigNum} 0 obj\n<< /Type /ProvenSign /V 1 /Filter /ProvenSign /SubFilter /proven.personal_sign` +
    ` /ByteRange [0 ${baseLength} ${baseLength} 0] /ProvenPayload (${payload}) /ProvenSignId ${pdfLiteral(record.id)} >>\nendobj\n`;
  objects.push({ num: sigNum, gen: 0, body: LATIN1.encode(sigBody) });

  const chunks: Uint8Array[] = [current.slice()];
  let cursor = current.length;
  if (current.length && current[current.length - 1] !== 0x0a) {
    chunks.push(LATIN1.encode("\n"));
    cursor += 1;
  }
  const sorted = [...objects].sort((a, b) => a.num - b.num);
  for (const obj of sorted) {
    offsets.set(obj.num, cursor);
    chunks.push(obj.body);
    cursor += obj.body.length;
  }

  const xrefOffset = cursor;
  const nums = [...offsets.keys()].sort((a, b) => a - b);
  let xref = "xref\n";
  let i = 0;
  while (i < nums.length) {
    const start = nums[i];
    let end = start;
    while (i + 1 < nums.length && nums[i + 1] === end + 1) {
      i++;
      end = nums[i];
    }
    xref += `${start} ${end - start + 1}\n`;
    for (let n = start; n <= end; n++) xref += `${pad10(offsets.get(n) || 0)} 00000 n \n`;
    i++;
  }
  const root = pdf.context.trailerInfo.Root;
  const info = pdf.context.trailerInfo.Info;
  const size = Math.max(next, pdf.context.largestObjectNumber + 1);
  let trailer = `trailer\n<< /Size ${size} /Root ${serializePdfObject(root)} /Prev ${startxref} /ProvenSign ${sigNum} 0 R /ProvenSignBaseLength ${baseLength}`;
  if (info) trailer += ` /Info ${serializePdfObject(info)}`;
  trailer += ` >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(LATIN1.encode(xref + trailer));
  const out = concat(chunks);
  if (!bytesEqual(out.subarray(0, baseLength), current.subarray(0, baseLength))) {
    throw new Error("Signature write mutated the base PDF");
  }
  if (!bytesEqual(out.subarray(0, current.length), current) && current[current.length - 1] === 0x0a) {
    throw new Error("Signature write mutated existing PDF bytes");
  }
  return { bytes: out, revisionEnd: out.length };
}

export function latin1Decode(bytes: Uint8Array): string {
  return LATIN1.decode(bytes);
}
