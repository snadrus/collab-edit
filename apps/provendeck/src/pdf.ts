import {
  type Deck,
  type DeckObject,
  type Slide,
  cellKey,
  textPlain,
} from "./model.ts";

const PX = 72 / 96;

function pdfEscape(s: string): string {
  return [...s].map((ch) => {
    const c = ch.charCodeAt(0);
    if (ch === "\\" || ch === "(" || ch === ")") return "\\" + ch;
    if (c < 32 || c > 126) return "?";
    return ch;
  }).join("");
}

function hexRgb(color: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const m = (color || "").trim().match(/^#?([0-9a-fA-F]{6})$/);
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgb(c: [number, number, number]): string {
  return `${c[0].toFixed(3)} ${c[1].toFixed(3)} ${c[2].toFixed(3)}`;
}

function dataUrlParts(src: string): { mime: string; data: Uint8Array } | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(src);
  if (!m) return null;
  const mime = m[1] || "application/octet-stream";
  if (m[2]) {
    const bin = atob(m[3]);
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    return { mime, data };
  }
  return { mime, data: new TextEncoder().encode(decodeURIComponent(m[3])) };
}

function jpegSize(data: Uint8Array): { w: number; h: number } | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let i = 2;
  while (i < data.length - 8) {
    if (data[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = data[i + 1];
    const len = (data[i + 2] << 8) | data[i + 3];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { h: (data[i + 5] << 8) | data[i + 6], w: (data[i + 7] << 8) | data[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function decodePng(data: Uint8Array): Promise<{ w: number; h: number; rgb: Uint8Array } | null> {
  if (data.length < 24 || data[0] !== 137 || data[1] !== 80) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let off = 8;
  let w = 0;
  let h = 0;
  let depth = 0;
  let ctype = 0;
  const idat: Uint8Array[] = [];
  while (off + 8 <= data.length) {
    const len = view.getUint32(off);
    const type = String.fromCharCode(data[off + 4], data[off + 5], data[off + 6], data[off + 7]);
    const chunk = data.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      w = view.getUint32(off + 8);
      h = view.getUint32(off + 12);
      depth = data[off + 16];
      ctype = data[off + 17];
      if (data[off + 18] !== 0 || data[off + 19] !== 0 || data[off + 20] !== 0) return null;
    } else if (type === "IDAT") idat.push(chunk);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (!w || !h || depth !== 8 || (ctype !== 2 && ctype !== 6 && ctype !== 0)) return null;
  const packed = new Uint8Array(idat.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of idat) {
    packed.set(p, o);
    o += p.length;
  }
  let raw: Uint8Array;
  try {
    raw = await inflate(packed);
  } catch {
    return null;
  }
  const bpp = ctype === 6 ? 4 : ctype === 2 ? 3 : 1;
  const stride = w * bpp;
  const rgb = new Uint8Array(w * h * 3);
  let src = 0;
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[src++];
    const row = raw.subarray(src, src + stride);
    src += stride;
    const out = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const x = row[i];
      const a = i >= bpp ? out[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      if (filter === 0) out[i] = x;
      else if (filter === 1) out[i] = (x + a) & 255;
      else if (filter === 2) out[i] = (x + b) & 255;
      else if (filter === 3) out[i] = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) out[i] = (x + paeth(a, b, c)) & 255;
      else return null;
    }
    for (let x = 0; x < w; x++) {
      const di = (y * w + x) * 3;
      if (ctype === 0) {
        rgb[di] = rgb[di + 1] = rgb[di + 2] = out[x];
      } else {
        const si = x * bpp;
        rgb[di] = out[si];
        rgb[di + 1] = out[si + 1];
        rgb[di + 2] = out[si + 2];
      }
    }
    prev = out;
  }
  return { w, h, rgb };
}

interface PdfImage {
  name: string;
  w: number;
  h: number;
  dict: string;
  stream: Uint8Array;
}

async function imageFromSrc(src: string, name: string): Promise<PdfImage | null> {
  const parts = dataUrlParts(src);
  if (!parts) return null;
  if (parts.mime.includes("jpeg") || parts.mime.includes("jpg") || (parts.data[0] === 0xff && parts.data[1] === 0xd8)) {
    const size = jpegSize(parts.data);
    if (!size) return null;
    return {
      name,
      w: size.w,
      h: size.h,
      dict: `<< /Type /XObject /Subtype /Image /Width ${size.w} /Height ${size.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${parts.data.length} >>`,
      stream: parts.data,
    };
  }
  const png = await decodePng(parts.data);
  if (!png) return null;
  return {
    name,
    w: png.w,
    h: png.h,
    dict: `<< /Type /XObject /Subtype /Image /Width ${png.w} /Height ${png.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${png.rgb.length} >>`,
    stream: png.rgb,
  };
}

function wrapText(text: string, size: number, width: number): string[] {
  const max = Math.max(1, Math.floor(width / Math.max(4, size * 0.5)));
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    if (!para) {
      lines.push("");
      continue;
    }
    let rest = para;
    while (rest.length > max) {
      let cut = rest.lastIndexOf(" ", max);
      if (cut < max * 0.4) cut = max;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    lines.push(rest);
  }
  return lines;
}

function drawText(cmds: string[], text: string, x: number, yTop: number, w: number, h: number, size: number, color: string, pageH: number): void {
  const lines = wrapText(text, size, Math.max(8, w - 8));
  const fill = hexRgb(color, [0.125, 0.129, 0.141]);
  cmds.push("BT", `${rgb(fill)} rg`, `/F1 ${size.toFixed(2)} Tf`);
  let y = pageH - yTop - size - 4;
  const minY = pageH - yTop - h + 2;
  for (const line of lines) {
    if (y < minY) break;
    cmds.push(`1 0 0 1 ${(x + 4).toFixed(2)} ${y.toFixed(2)} Tm (${pdfEscape(line)}) Tj`);
    y -= size * 1.2;
  }
  cmds.push("ET");
}

function ellipsePath(x: number, y: number, w: number, h: number, pageH: number): string {
  const cx = x + w / 2;
  const cy = pageH - (y + h / 2);
  const rx = w / 2;
  const ry = h / 2;
  const k = 0.5522847498;
  return [
    `${(cx + rx).toFixed(2)} ${cy.toFixed(2)} m`,
    `${(cx + rx).toFixed(2)} ${(cy + ry * k).toFixed(2)} ${(cx + rx * k).toFixed(2)} ${(cy + ry).toFixed(2)} ${cx.toFixed(2)} ${(cy + ry).toFixed(2)} c`,
    `${(cx - rx * k).toFixed(2)} ${(cy + ry).toFixed(2)} ${(cx - rx).toFixed(2)} ${(cy + ry * k).toFixed(2)} ${(cx - rx).toFixed(2)} ${cy.toFixed(2)} c`,
    `${(cx - rx).toFixed(2)} ${(cy - ry * k).toFixed(2)} ${(cx - rx * k).toFixed(2)} ${(cy - ry).toFixed(2)} ${cx.toFixed(2)} ${(cy - ry).toFixed(2)} c`,
    `${(cx + rx * k).toFixed(2)} ${(cy - ry).toFixed(2)} ${(cx + rx).toFixed(2)} ${(cy - ry * k).toFixed(2)} ${(cx + rx).toFixed(2)} ${cy.toFixed(2)} c`,
  ].join("\n");
}

async function slideCommands(
  deck: Deck,
  slide: Slide,
  pageW: number,
  pageH: number,
  images: PdfImage[],
): Promise<string> {
  const cmds: string[] = [];
  const bg = slide.bg && !slide.bg.startsWith("data:") ? slide.bg : deck.theme.bg;
  cmds.push(`${rgb(hexRgb(bg, [1, 1, 1]))} rg`, `0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)} re f`);
  if (slide.bg?.startsWith("data:")) {
    const img = await imageFromSrc(slide.bg, "Im" + (images.length + 1));
    if (img) {
      images.push(img);
      cmds.push("q", `${pageW.toFixed(2)} 0 0 ${pageH.toFixed(2)} 0 0 cm`, `/${img.name} Do`, "Q");
    }
  }
  const objects = [...slide.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  for (const obj of objects) {
    await drawObject(deck, obj, cmds, pageH, images);
  }
  return cmds.join("\n");
}

async function drawObject(deck: Deck, obj: DeckObject, cmds: string[], pageH: number, images: PdfImage[]): Promise<void> {
  const x = obj.x * PX;
  const y = obj.y * PX;
  const w = obj.w * PX;
  const h = obj.h * PX;
  const pdfY = pageH - y - h;
  if (obj.type === "shape") {
    const fill = hexRgb(obj.fill, [0.984, 0.737, 0.016]);
    const stroke = hexRgb(obj.stroke, [0.125, 0.129, 0.141]);
    const sw = Math.max(0.5, (obj.strokeW || 2) * PX);
    if (obj.shape === "ellipse") {
      cmds.push(`${rgb(fill)} rg`, `${rgb(stroke)} RG`, `${sw.toFixed(2)} w`, ellipsePath(x, y, w, h, pageH), "B");
    } else if (obj.shape === "line" || obj.shape === "arrow") {
      cmds.push(`${rgb(stroke)} RG`, `${sw.toFixed(2)} w`, `${x.toFixed(2)} ${(pageH - y - h / 2).toFixed(2)} m`, `${(x + w).toFixed(2)} ${(pageH - y - h / 2).toFixed(2)} l S`);
      if (obj.shape === "arrow") {
        cmds.push(`${(x + w).toFixed(2)} ${(pageH - y - h / 2).toFixed(2)} m`, `${(x + w - 10).toFixed(2)} ${(pageH - y - h / 2 + 6).toFixed(2)} l`, `${(x + w - 10).toFixed(2)} ${(pageH - y - h / 2 - 6).toFixed(2)} l h f`);
        cmds.push(`${rgb(stroke)} rg`);
      }
    } else {
      cmds.push(`${rgb(fill)} rg`, `${rgb(stroke)} RG`, `${sw.toFixed(2)} w`, `${x.toFixed(2)} ${pdfY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B`);
    }
    if (obj.text) drawText(cmds, textPlain(obj.text), x, y, w, h, 14, deck.theme.color, pageH);
    return;
  }
  if (obj.type === "text") {
    if (obj.fill) cmds.push(`${rgb(hexRgb(obj.fill, [1, 1, 1]))} rg`, `${x.toFixed(2)} ${pdfY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    const plain = textPlain(obj.text);
    if (plain) drawText(cmds, plain, x, y, w, h, (obj.size || 22) * PX, obj.color || deck.theme.color, pageH);
    return;
  }
  if (obj.type === "grid-embed") {
    const headers = obj.snapshot.headers;
    const body = obj.snapshot.rows;
    const rows = Math.max(1, (headers.length ? 1 : 0) + body.length);
    const cols = Math.max(1, headers.length || body[0]?.length || 1);
    const cw = w / cols;
    const rh = h / rows;
    cmds.push("0.85 0.86 0.88 RG", "0.8 w");
    const grid = [headers, ...body];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = x + c * cw;
        const cy = pageH - y - (r + 1) * rh;
        cmds.push(`${cx.toFixed(2)} ${cy.toFixed(2)} ${cw.toFixed(2)} ${rh.toFixed(2)} re S`);
        const cell = grid[r]?.[c] || "";
        if (cell) drawText(cmds, cell, cx, y + r * rh, cw, rh, 11, deck.theme.color, pageH);
      }
    }
    return;
  }
  if (obj.type === "table") {
    const rows = obj.rows;
    const cols = obj.cols;
    const cw = w / cols;
    const rh = h / rows;
    cmds.push("0.85 0.86 0.88 RG", "0.8 w");
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = x + c * cw;
        const cy = pageH - y - (r + 1) * rh;
        cmds.push(`${cx.toFixed(2)} ${cy.toFixed(2)} ${cw.toFixed(2)} ${rh.toFixed(2)} re S`);
        const cell = textPlain(obj.cells[cellKey(r, c)]);
        if (cell) drawText(cmds, cell, cx, y + r * rh, cw, rh, 11, deck.theme.color, pageH);
      }
    }
    return;
  }
  if (obj.type === "image") {
    const img = await imageFromSrc(obj.src, "Im" + (images.length + 1));
    if (img) {
      images.push(img);
      cmds.push("q", `${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${pdfY.toFixed(2)} cm`, `/${img.name} Do`, "Q");
    } else {
      cmds.push("0.9 0.9 0.9 rg", `${x.toFixed(2)} ${pdfY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    }
    return;
  }
  cmds.push("0.95 0.95 0.95 rg", `${x.toFixed(2)} ${pdfY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  const label = obj.type === "grid" ? "Grid" : obj.signature.purpose || "Signature";
  drawText(cmds, label, x, y, w, h, 12, deck.theme.color, pageH);
}

function notesPage(deck: Deck, slide: Slide, index: number, pageW: number, pageH: number): string {
  const cmds = [
    "1 1 1 rg",
    `0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)} re f`,
  ];
  drawText(cmds, `Slide ${index + 1} notes`, 36, 28, pageW - 72, 32, 16, deck.theme.color, pageH);
  drawText(cmds, textPlain(slide.notes) || "(No speaker notes)", 36, 68, pageW - 72, pageH - 100, 14, deck.theme.color, pageH);
  return cmds.join("\n");
}

function encodeLatin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export async function exportPdf(deck: Deck, opts?: { notes?: boolean }): Promise<Uint8Array> {
  const pageW = deck.size.w * PX;
  const pageH = deck.size.h * PX;
  const includeNotes = !!opts?.notes;
  type Page = { content: string; images: PdfImage[] };
  const pages: Page[] = [];
  for (let i = 0; i < deck.slides.length; i++) {
    const images: PdfImage[] = [];
    const content = await slideCommands(deck, deck.slides[i], pageW, pageH, images);
    pages.push({ content, images });
    if (includeNotes) pages.push({ content: notesPage(deck, deck.slides[i], i, pageW, pageH), images: [] });
  }
  const objects: { body: Uint8Array }[] = [];
  const add = (body: string | Uint8Array) => {
    objects.push({ body: typeof body === "string" ? encodeLatin1(body) : body });
    return objects.length;
  };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PLACEHOLDER_PAGES");
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds: number[] = [];
  for (const page of pages) {
    const imageIds: { name: string; id: number }[] = [];
    for (const img of page.images) {
      const header = encodeLatin1(img.dict + "\nstream\n");
      const footer = encodeLatin1("\nendstream");
      const id = add(concat([header, img.stream, footer]));
      imageIds.push({ name: img.name, id });
    }
    const stream = encodeLatin1(page.content);
    const contentId = add(concat([encodeLatin1(`<< /Length ${stream.length} >>\nstream\n`), stream, encodeLatin1("\nendstream")]));
    const xobjs = imageIds.map((img) => `/${img.name} ${img.id} 0 R`).join(" ");
    const pageId = add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> /XObject << ${xobjs} >> >> >>`,
    );
    pageIds.push(pageId);
  }
  objects[1] = { body: encodeLatin1(`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => id + " 0 R").join(" ")}] >>`) };
  const chunks: Uint8Array[] = [encodeLatin1("%PDF-1.4\n")];
  const offsets: number[] = [0];
  let pos = chunks[0].length;
  objects.forEach((obj, i) => {
    offsets.push(pos);
    const head = encodeLatin1(`${i + 1} 0 obj\n`);
    const tail = encodeLatin1("\nendobj\n");
    chunks.push(head, obj.body, tail);
    pos += head.length + obj.body.length + tail.length;
  });
  const xref = pos;
  let xrefStr = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) xrefStr += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  xrefStr += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  chunks.push(encodeLatin1(xrefStr));
  return concat(chunks);
}

export function pdfPageCount(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes);
  const m = text.match(/\/Type \/Pages \/Count (\d+)/);
  return m ? Number(m[1]) : 0;
}
