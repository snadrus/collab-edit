import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFObject,
} from "pdf-lib";
import {
  type Annotation,
  type PdfSession,
  type Rect,
  bytesEqual,
  parseSession,
  sanitizeSession,
  serializeSession,
  sha256Hex,
} from "./model.ts";
import { parseProvenSignRecords } from "./verify.ts";

const SESSION_MARK = "ProvenSignSession\n";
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

export interface LoadedPdf {
  bytes: Uint8Array;
  base: Uint8Array;
  session: PdfSession;
}

export function findStartXref(bytes: Uint8Array): number {
  const text = LATIN1.decode(bytes);
  const idx = text.lastIndexOf("startxref");
  if (idx < 0) throw new Error("PDF is missing startxref");
  const match = text.slice(idx).match(/startxref\s+(\d+)/);
  if (!match) throw new Error("PDF startxref is invalid");
  return Number(match[1]);
}

function pdfLiteral(text: string): string {
  return "(" + text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)") + ")";
}

function serializePdfObject(obj: PDFObject | undefined): string {
  if (!obj || obj === PDFNull || obj.toString() === "null") return "null";
  if (obj instanceof PDFRef) return `${obj.objectNumber} ${obj.generationNumber} R`;
  if (obj instanceof PDFName) return obj.toString();
  if (obj instanceof PDFNumber) return String(obj.asNumber());
  if (obj instanceof PDFBool) return obj.asBoolean() ? "true" : "false";
  if (obj instanceof PDFString) return pdfLiteral(obj.decodeText());
  if (obj instanceof PDFHexString) return obj.toString();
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
  if (obj instanceof PDFRawStream || obj instanceof PDFStream) return obj.toString();
  return obj.toString();
}

function hexRgb(color: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const m = (color || "").trim().match(/^#?([0-9a-fA-F]{6})$/);
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function annotSubtype(kind: Annotation["kind"]): string {
  if (kind === "highlight") return "Highlight";
  if (kind === "underline") return "Underline";
  if (kind === "strikeout") return "StrikeOut";
  if (kind === "ink") return "Ink";
  if (kind === "note") return "Text";
  if (kind === "textbox") return "FreeText";
  if (kind === "rect") return "Square";
  if (kind === "redact-mark") return "Square";
  return "FreeText";
}

function annotColor(annot: Annotation): [number, number, number] {
  if (annot.kind === "highlight") return hexRgb(annot.color, [1, 0.92, 0.23]);
  if (annot.kind === "underline") return hexRgb(annot.color, [0.1, 0.45, 0.9]);
  if (annot.kind === "strikeout") return hexRgb(annot.color, [0.8, 0.1, 0.1]);
  if (annot.kind === "redact-mark") return hexRgb(annot.color, [0.15, 0.15, 0.15]);
  if (annot.kind === "ink") return hexRgb(annot.color, [0.1, 0.1, 0.1]);
  if (annot.kind === "rect") return hexRgb(annot.color, [0.77, 0.13, 0.12]);
  return hexRgb(annot.color, [0.1, 0.1, 0.1]);
}

function rectBox(rect: Rect): string {
  const x1 = rect.x;
  const y1 = rect.y;
  const x2 = rect.x + rect.w;
  const y2 = rect.y + rect.h;
  return `[${x1.toFixed(2)} ${y1.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)}]`;
}

function appearanceStream(annot: Annotation): string {
  const { w, h } = annot.rect;
  const [r, g, b] = annotColor(annot);
  const ops: string[] = ["q"];
  if (annot.kind === "highlight") {
    ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`, `0 0 ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  } else if (annot.kind === "underline") {
    ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`, "1.2 w", `0 1 m ${w.toFixed(2)} 1 l S`);
  } else if (annot.kind === "strikeout") {
    ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`, "1.2 w", `0 ${(h / 2).toFixed(2)} m ${w.toFixed(2)} ${(h / 2).toFixed(2)} l S`);
  } else if (annot.kind === "rect" || annot.kind === "redact-mark") {
    if (annot.kind === "redact-mark") {
      ops.push("0.1 0.1 0.1 rg", `0 0 ${w.toFixed(2)} ${h.toFixed(2)} re f`);
      ops.push("1 1 1 rg", "BT /Helv 8 Tf 4 4 Td (Marked, not yet removed) Tj ET");
    } else {
      ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`, "1.5 w", `0.75 0.75 ${(w - 1.5).toFixed(2)} ${(h - 1.5).toFixed(2)} re S`);
    }
  } else if (annot.kind === "ink" && annot.ink) {
    ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`, "1.6 w", "1 J 1 j");
    for (const stroke of annot.ink) {
      if (!stroke.length) continue;
      const first = stroke[0];
      ops.push(`${(first.x - annot.rect.x).toFixed(2)} ${(first.y - annot.rect.y).toFixed(2)} m`);
      for (const pt of stroke.slice(1)) ops.push(`${(pt.x - annot.rect.x).toFixed(2)} ${(pt.y - annot.rect.y).toFixed(2)} l`);
      ops.push("S");
    }
  } else if (annot.kind === "note") {
    ops.push("1 0.85 0.2 rg", `0 0 ${Math.max(w, 16).toFixed(2)} ${Math.max(h, 16).toFixed(2)} re f`);
  } else {
    const label = (annot.kind === "form-value" ? annot.value : annot.text) || "";
    ops.push("0 0 0 rg", "BT /Helv 11 Tf 2 4 Td", `${pdfLiteral(label)} Tj`, "ET");
  }
  ops.push("Q");
  return ops.join("\n");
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
  if (!seen.has("CropBox")) {
    const crop = leaf.getInheritableAttribute?.(PDFName.CropBox);
    if (crop) parts.push(`/CropBox ${serializePdfObject(crop)}`);
  }
  if (!seen.has("Rotate")) {
    const rotate = leaf.getInheritableAttribute?.(PDFName.of("Rotate"));
    if (rotate) parts.push(`/Rotate ${serializePdfObject(rotate)}`);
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

/** Append an incremental update. Bytes `[0, base.length)` stay identical. */
export async function writeIncremental(base: Uint8Array, session: PdfSession): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(base, { ignoreEncryption: true, updateMetadata: false });
  const startxref = findStartXref(base);
  const pages = pdf.getPages();
  let next = pdf.context.largestObjectNumber + 1;
  const objects: { num: number; gen: number; body: Uint8Array }[] = [];
  const offsets = new Map<number, number>();

  const fontNum = next++;
  objects.push({
    num: fontNum,
    gen: 0,
    body: LATIN1.encode(`${fontNum} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`),
  });

  const annotsByPage = new Map<number, number[]>();
  for (const annot of session.annotations) {
    const pageIndex = annot.page - 1;
    if (pageIndex < 0 || pageIndex >= pages.length) continue;
    const ap = appearanceStream(annot);
    const apBytes = LATIN1.encode(ap);
    const apNum = next++;
    const apHead = `${apNum} 0 obj\n<< /Type /XObject /Subtype /Form /BBox ${rectBox({ x: 0, y: 0, w: annot.rect.w, h: annot.rect.h })} /Resources << /Font << /Helv ${fontNum} 0 R >> >> /Length ${apBytes.length} >>\nstream\n`;
    objects.push({
      num: apNum,
      gen: 0,
      body: concat([LATIN1.encode(apHead), apBytes, LATIN1.encode("\nendstream\nendobj\n")]),
    });
    const annotNum = next++;
    const [r, g, b] = annotColor(annot);
    const contents = annot.kind === "redact-mark" ? "Marked, not yet removed" : annot.text || annot.value || "";
    const subtype = annotSubtype(annot.kind);
    let extra = "";
    if (annot.kind === "highlight" || annot.kind === "underline" || annot.kind === "strikeout") {
      const { x, y, w, h } = annot.rect;
      extra = ` /QuadPoints [${x.toFixed(2)} ${(y + h).toFixed(2)} ${(x + w).toFixed(2)} ${(y + h).toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} ${(x + w).toFixed(2)} ${y.toFixed(2)}]`;
    }
    if (annot.kind === "ink" && annot.ink) {
      const ink = annot.ink.map((stroke) => "[ " + stroke.map((pt) => `${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`).join(" ") + " ]").join(" ");
      extra += ` /InkList [${ink}]`;
    }
    const body =
      `${annotNum} 0 obj\n<< /Type /Annot /Subtype /${subtype} /Rect ${rectBox(annot.rect)} /P ${pages[pageIndex].ref.objectNumber} 0 R` +
      ` /F 4 /C [${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}] /Contents ${pdfLiteral(contents)} /T (ProvenSign)` +
      ` /AP << /N ${apNum} 0 R >> /ProvenSignId ${pdfLiteral(annot.id)}${extra} >>\nendobj\n`;
    objects.push({ num: annotNum, gen: 0, body: LATIN1.encode(body) });
    const list = annotsByPage.get(pageIndex) || [];
    list.push(annotNum);
    annotsByPage.set(pageIndex, list);
  }

  const lookup = (obj: PDFObject) => (obj instanceof PDFRef ? pdf.context.lookup(obj) : obj);
  for (let i = 0; i < pages.length; i++) {
    const added = annotsByPage.get(i);
    if (!added?.length) continue;
    const page = pages[i];
    const kept = existingAnnots(page.node, lookup);
    const annots = [...kept.map((ref) => `${ref.objectNumber} ${ref.generationNumber} R`), ...added.map((n) => `${n} 0 R`)];
    const dict = serializePageDict(page.node, annots);
    const num = page.ref.objectNumber;
    const gen = page.ref.generationNumber;
    objects.push({
      num,
      gen,
      body: LATIN1.encode(`${num} ${gen} obj\n${dict}\nendobj\n`),
    });
  }

  const sessionJson = serializeSession(session);
  const sessionPayload = LATIN1.encode(SESSION_MARK + sessionJson);
  const metaNum = next++;
  objects.push({
    num: metaNum,
    gen: 0,
    body: concat([
      LATIN1.encode(`${metaNum} 0 obj\n<< /Type /ProvenSignAnnot /Length ${sessionPayload.length} >>\nstream\n`),
      sessionPayload,
      LATIN1.encode("\nendstream\nendobj\n"),
    ]),
  });

  const chunks: Uint8Array[] = [base.slice()];
  let cursor = base.length;
  if (base.length && base[base.length - 1] !== 0x0a) {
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
  let trailer = `trailer\n<< /Size ${size} /Root ${serializePdfObject(root)} /Prev ${startxref} /ProvenSignAnnot ${metaNum} 0 R /ProvenSignBaseLength ${base.length}`;
  if (info) trailer += ` /Info ${serializePdfObject(info)}`;
  trailer += ` >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(LATIN1.encode(xref + trailer));
  const out = concat(chunks);
  if (!bytesEqual(out.subarray(0, base.length), base)) throw new Error("Incremental write mutated the base PDF");
  return out;
}

function extractSessionJson(bytes: Uint8Array): string | null {
  const text = LATIN1.decode(bytes);
  const idx = text.lastIndexOf(SESSION_MARK);
  if (idx < 0) return null;
  const start = idx + SESSION_MARK.length;
  const end = text.indexOf("\nendstream", start);
  if (end < 0) return null;
  return text.slice(start, end).trim();
}

function trailerBaseLength(bytes: Uint8Array): number {
  const text = LATIN1.decode(bytes);
  const match = text.match(/\/ProvenSignBaseLength\s+(\d+)/);
  return match ? Number(match[1]) : 0;
}

export async function readProvenSign(bytes: Uint8Array): Promise<LoadedPdf> {
  const json = extractSessionJson(bytes);
  const parsed = parseProvenSignRecords(bytes);
  if (!json) {
    const marked = parsed[0]?.record.baseLength || trailerBaseLength(bytes);
    const baseLength = marked > 0 && marked <= bytes.length ? marked : bytes.length;
    const base = bytes.slice(0, baseLength);
    const session = sanitizeSession({
      v: 1,
      type: "pdf",
      title: "Untitled PDF",
      baseSha256: await sha256Hex(base),
      baseLength: base.length,
      annotations: [],
      fields: [],
      threads: [],
      signatures: parsed.map((item) => item.record),
      ...(parsed[0]?.record.basePieceCid ? { basePieceCid: parsed[0].record.basePieceCid } : {}),
    });
    return { bytes, base, session };
  }
  const session = parseSession(json);
  if (session.baseLength <= 0 || session.baseLength > bytes.length) throw new Error("Saved PDF is missing its unsigned base");
  const base = bytes.slice(0, session.baseLength);
  const hash = await sha256Hex(base);
  if (session.baseSha256 && session.baseSha256 !== hash) throw new Error("Unsigned base PDF hash does not match");
  session.baseSha256 = hash;
  session.baseLength = base.length;
  if (parsed.length) {
    session.signatures = parsed.map((item) => item.record);
    if (parsed[0].record.basePieceCid) session.basePieceCid = parsed[0].record.basePieceCid;
  }
  return { bytes, base, session };
}

export async function openPdfBytes(bytes: Uint8Array, title = "Untitled PDF"): Promise<LoadedPdf> {
  const loaded = await readProvenSign(bytes);
  if (!extractSessionJson(bytes)) loaded.session.title = title;
  return loaded;
}

export interface FormWidget {
  name: string;
  page: number;
  rect: Rect;
  value: string;
  kind: "text" | "checkbox" | "dropdown" | "other";
}

export async function readFormWidgets(base: Uint8Array): Promise<FormWidget[]> {
  const pdf = await PDFDocument.load(base, { ignoreEncryption: true, updateMetadata: false });
  const pages = pdf.getPages();
  const widgets: FormWidget[] = [];
  let fields;
  try {
    fields = pdf.getForm().getFields();
  } catch {
    return widgets;
  }
  for (const field of fields) {
    const name = field.getName();
    const ctor = field.constructor.name;
    let value = "";
    let kind: FormWidget["kind"] = "other";
    if (ctor === "PDFTextField") {
      kind = "text";
      value = (field as unknown as { getText(): string | undefined }).getText() || "";
    } else if (ctor === "PDFCheckBox") {
      kind = "checkbox";
      value = (field as unknown as { isChecked(): boolean }).isChecked() ? "Yes" : "";
    } else if (ctor === "PDFDropdown") {
      kind = "dropdown";
      value = ((field as unknown as { getSelected(): string[] }).getSelected() || [])[0] || "";
    }
    const acro = field.acroField;
    const pageRefs = pages.map((page) => page.ref.tag);
    for (const widget of acro.getWidgets()) {
      const rectObj = widget.getRectangle();
      const pRef = widget.P();
      let page = 1;
      if (pRef) {
        const idx = pages.findIndex((item) => item.ref === pRef || item.ref.tag === pRef.tag);
        if (idx >= 0) page = idx + 1;
      } else {
        const annotsMatch = pageRefs.findIndex((_, i) => {
          const annots = pages[i].node.lookup(PDFName.Annots);
          if (!(annots instanceof PDFArray)) return false;
          for (let a = 0; a < annots.size(); a++) {
            const item = annots.get(a);
            if (item instanceof PDFRef && widget.dict === pdf.context.lookup(item)) return true;
          }
          return false;
        });
        if (annotsMatch >= 0) page = annotsMatch + 1;
      }
      widgets.push({
        name,
        page,
        rect: { x: rectObj.x, y: rectObj.y, w: rectObj.width, h: rectObj.height },
        value,
        kind,
      });
    }
  }
  return widgets;
}
