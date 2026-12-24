import { restoreDoc, snapshotDoc, type CharStyle } from "../../../src/shared/doc.ts";
import { unzip, zipFiles } from "../../../src/shared/zip.ts";
import {
  type Deck,
  type DeckObject,
  type DeckTheme,
  type ImageObject,
  type Layout,
  type PlaceholderRole,
  type ShapeKind,
  type ShapeObject,
  type Slide,
  type GridEmbedObject,
  type TableObject,
  type TextDoc,
  type TextObject,
  DECK_H,
  DECK_H_43,
  DECK_W,
  DECK_W_43,
  DEFAULT_THEME,
  blankDeck,
  cellKey,
  emptyText,
  newId,
  textPlain,
} from "./model.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();
const EMU = 9525;

export interface FidelityItem {
  slide: number;
  kind: "skipped" | "approximated";
  reason: string;
}

export interface FidelityReport {
  items: FidelityItem[];
}

export interface PptxImport {
  deck: Deck;
  report: FidelityReport;
}

interface XmlEl {
  name: string;
  attrs: Record<string, string>;
  kids: XmlEl[];
  text: string;
}

interface Rel {
  id: string;
  type: string;
  target: string;
}

interface MediaPart {
  name: string;
  data: Uint8Array;
  mime: string;
}

function xmlEsc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function local(name: string): string {
  const i = name.indexOf(":");
  return i >= 0 ? name.slice(i + 1) : name;
}

function parseXml(src: string): XmlEl {
  const root: XmlEl = { name: "#doc", attrs: {}, kids: [], text: "" };
  const stack: XmlEl[] = [root];
  let i = 0;
  const n = src.length;
  while (i < n) {
    if (src[i] !== "<") {
      const j = src.indexOf("<", i);
      const chunk = src.slice(i, j < 0 ? n : j);
      stack[stack.length - 1].text += decodeXml(chunk);
      i = j < 0 ? n : j;
      continue;
    }
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", i)) {
      const end = src.indexOf("]]>", i + 9);
      stack[stack.length - 1].text += src.slice(i + 9, end < 0 ? n : end);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith("<?", i) || src.startsWith("<!", i)) {
      const end = src.indexOf(">", i + 2);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (src.startsWith("</", i)) {
      const end = src.indexOf(">", i + 2);
      if (stack.length > 1) stack.pop();
      i = end < 0 ? n : end + 1;
      continue;
    }
    const end = src.indexOf(">", i + 1);
    if (end < 0) break;
    const raw = src.slice(i + 1, end);
    const self = raw.endsWith("/");
    const body = self ? raw.slice(0, -1).trim() : raw.trim();
    const sp = body.search(/\s/);
    const full = sp < 0 ? body : body.slice(0, sp);
    const el: XmlEl = { name: local(full), attrs: {}, kids: [], text: "" };
    if (sp >= 0) {
      const attrSrc = body.slice(sp);
      const re = /([:\w.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      for (const m of attrSrc.matchAll(re)) {
        el.attrs[m[1]] = decodeXml(m[3] ?? m[4] ?? "");
        const short = local(m[1]);
        if (el.attrs[short] == null) el.attrs[short] = el.attrs[m[1]];
      }
    }
    stack[stack.length - 1].kids.push(el);
    if (!self) stack.push(el);
    i = end + 1;
  }
  return root.kids[0] || root;
}

function kid(el: XmlEl | undefined, name: string): XmlEl | undefined {
  return el?.kids.find((k) => k.name === name);
}

function kids(el: XmlEl | undefined, name: string): XmlEl[] {
  return el ? el.kids.filter((k) => k.name === name) : [];
}

function walk(el: XmlEl, visit: (node: XmlEl) => void): void {
  visit(el);
  for (const child of el.kids) walk(child, visit);
}

function attr(el: XmlEl | undefined, name: string): string {
  if (!el) return "";
  return el.attrs[name] || el.attrs[local(name)] || "";
}

function num(el: XmlEl | undefined, name: string, fallback = 0): number {
  const v = Number(attr(el, name));
  return Number.isFinite(v) ? v : fallback;
}

function emuPx(v: number): number {
  return Math.round(v / EMU);
}

function pxEmu(v: number): number {
  return Math.round(v * EMU);
}

function hexOf(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  const m = color.trim().match(/^#?([0-9a-fA-F]{6})$/);
  return m ? "#" + m[1].toLowerCase() : fallback;
}

function srgb(el: XmlEl | undefined): string | undefined {
  if (!el) return undefined;
  const srgbClr = kid(el, "srgbClr") || (el.name === "srgbClr" ? el : undefined);
  if (srgbClr) {
    const val = attr(srgbClr, "val");
    if (/^[0-9a-fA-F]{6}$/.test(val)) return "#" + val.toLowerCase();
  }
  const scheme = kid(el, "schemeClr") || (el.name === "schemeClr" ? el : undefined);
  if (scheme) return undefined;
  const sys = kid(el, "sysClr");
  if (sys) {
    const last = attr(sys, "lastClr");
    if (/^[0-9a-fA-F]{6}$/.test(last)) return "#" + last.toLowerCase();
  }
  return undefined;
}

function schemeColor(el: XmlEl | undefined, theme: DeckTheme): string | undefined {
  const direct = srgb(el);
  if (direct) return direct;
  const scheme = el ? kid(el, "schemeClr") || (el.name === "schemeClr" ? el : undefined) : undefined;
  if (!scheme) return undefined;
  const val = attr(scheme, "val");
  if (val === "accent1" || val === "accent2") return theme.accent;
  if (val === "dk1" || val === "dk2" || val === "tx1" || val === "tx2") return theme.color;
  if (val === "lt1" || val === "lt2" || val === "bg1" || val === "bg2") return theme.bg;
  return theme.color;
}

function mimeOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function extOf(mime: string, fallback = "png"): string {
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpeg";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("svg")) return "svg";
  if (mime.includes("png")) return "png";
  return fallback;
}

function bytesToB64(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < data.length; i++) s += String.fromCharCode(data[i]);
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function dataUrlParts(src: string): { mime: string; data: Uint8Array } | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(src);
  if (!m) return null;
  const mime = m[1] || "application/octet-stream";
  if (m[2]) return { mime, data: b64ToBytes(m[3]) };
  return { mime, data: enc.encode(decodeURIComponent(m[3])) };
}

function dataUrl(mime: string, data: Uint8Array): string {
  return `data:${mime};base64,${bytesToB64(data)}`;
}

function posixJoin(base: string, rel: string): string {
  if (rel.startsWith("/")) return rel.replace(/^\/+/, "");
  const parts = base.split("/").slice(0, -1);
  for (const bit of rel.split("/")) {
    if (!bit || bit === ".") continue;
    if (bit === "..") parts.pop();
    else parts.push(bit);
  }
  return parts.join("/");
}

function parseRels(xml: string | undefined): Rel[] {
  if (!xml) return [];
  const root = parseXml(xml);
  return kids(root, "Relationship").map((rel) => ({
    id: attr(rel, "Id"),
    type: attr(rel, "Type"),
    target: attr(rel, "Target"),
  }));
}

function fileText(files: Map<string, Uint8Array>, name: string): string | undefined {
  const hit = files.get(name) || files.get(name.replace(/^\//, ""));
  return hit ? dec.decode(hit) : undefined;
}

function fileBytes(files: Map<string, Uint8Array>, name: string): Uint8Array | undefined {
  return files.get(name) || files.get(name.replace(/^\//, ""));
}

function relsName(part: string): string {
  const slash = part.lastIndexOf("/");
  const dir = slash >= 0 ? part.slice(0, slash) : "";
  const file = slash >= 0 ? part.slice(slash + 1) : part;
  return (dir ? dir + "/" : "") + "_rels/" + file + ".rels";
}

function note(report: FidelityReport, slide: number, kind: FidelityItem["kind"], reason: string): void {
  report.items.push({ slide, kind, reason });
}

function sizeFromEmu(cx: number, cy: number): { w: number; h: number } {
  if (cx > 0 && cy > 0 && Math.abs(cx / cy - 4 / 3) < 0.08) return { w: DECK_W_43, h: DECK_H_43 };
  return { w: DECK_W, h: DECK_H };
}

function parseTheme(xml: string | undefined): DeckTheme {
  const theme = { ...DEFAULT_THEME };
  if (!xml) return theme;
  const root = parseXml(xml);
  const name = attr(root, "name");
  if (name) theme.name = name;
  let scheme: XmlEl | undefined;
  walk(root, (node) => {
    if (node.name === "clrScheme") scheme = node;
  });
  if (scheme) {
    const bg = srgb(kid(scheme, "lt1")) || srgb(kid(kid(scheme, "lt1"), "srgbClr"));
    const color = srgb(kid(scheme, "dk1"));
    const accent = srgb(kid(scheme, "accent1"));
    if (bg) theme.bg = bg;
    if (color) theme.color = color;
    if (accent) theme.accent = accent;
  }
  let latin: XmlEl | undefined;
  walk(root, (node) => {
    if (!latin && node.name === "latin" && attr(node, "typeface")) latin = node;
  });
  const font = latin ? attr(latin, "typeface") : "";
  if (font && font !== "+mn-lt" && font !== "+mj-lt") theme.font = font;
  return theme;
}

function boxOf(el: XmlEl, scaleX: number, scaleY: number): { x: number; y: number; w: number; h: number } {
  let xfrm: XmlEl | undefined;
  walk(el, (node) => {
    if (!xfrm && node.name === "xfrm") xfrm = node;
  });
  const off = kid(xfrm, "off");
  const ext = kid(xfrm, "ext");
  return {
    x: Math.round(emuPx(num(off, "x")) * scaleX),
    y: Math.round(emuPx(num(off, "y")) * scaleY),
    w: Math.max(8, Math.round(emuPx(num(ext, "cx", EMU * 80)) * scaleX)),
    h: Math.max(8, Math.round(emuPx(num(ext, "cy", EMU * 40)) * scaleY)),
  };
}

function runStyle(rPr: XmlEl | undefined, theme: DeckTheme, fallbackSize: number): CharStyle {
  const style: CharStyle = {};
  if (!rPr) {
    style.size = fallbackSize;
    return style;
  }
  if (attr(rPr, "b") === "1" || attr(rPr, "b") === "true") style.b = true;
  if (attr(rPr, "i") === "1" || attr(rPr, "i") === "true") style.i = true;
  const u = attr(rPr, "u");
  if (u && u !== "none") style.u = true;
  if (attr(rPr, "strike") && attr(rPr, "strike") !== "noStrike") style.strike = true;
  const sz = num(rPr, "sz");
  if (sz) style.size = Math.max(8, Math.round(sz / 75));
  else style.size = fallbackSize;
  const latin = kid(rPr, "latin");
  const face = attr(latin, "typeface");
  if (face && !face.startsWith("+")) style.font = face;
  const fill = schemeColor(kid(rPr, "solidFill"), theme);
  if (fill) style.color = fill;
  return style;
}

function paraStyle(pPr: XmlEl | undefined): CharStyle {
  const style: CharStyle = { h: "normal", align: "left" };
  if (!pPr) return style;
  const algn = attr(pPr, "algn");
  if (algn === "ctr") style.align = "center";
  else if (algn === "r") style.align = "right";
  else if (algn === "just") style.align = "justify";
  const lvl = num(pPr, "lvl");
  if (kid(pPr, "buFont") || kid(pPr, "buChar") || kid(pPr, "buAutoNum") || kid(pPr, "buBlip")) {
    style.list = kid(pPr, "buAutoNum") ? "numbered" : "bullet";
    if (lvl) style.lv = lvl;
  }
  return style;
}

function textFromBody(txBody: XmlEl | undefined, theme: DeckTheme, fallbackSize: number): { doc: TextDoc; size: number; font?: string; color?: string } {
  if (!txBody) return { doc: emptyText(), size: fallbackSize };
  let text = "";
  const styles: CharStyle[] = [];
  let size = fallbackSize;
  let font: string | undefined;
  let color: string | undefined;
  const paras = kids(txBody, "p");
  if (!paras.length) return { doc: emptyText(), size: fallbackSize };
  for (const p of paras) {
    const pStyle = paraStyle(kid(p, "pPr"));
    let wrote = false;
    for (const child of p.kids) {
      if (child.name === "br") {
        text += "\n";
        styles.push({ ...pStyle });
        wrote = true;
        continue;
      }
      if (child.name !== "r" && child.name !== "fld") continue;
      const rPr = kid(child, "rPr");
      const run = runStyle(rPr, theme, fallbackSize);
      if (run.size) size = run.size;
      if (run.font) font = run.font;
      if (run.color) color = run.color;
      const t = kid(child, "t");
      const value = t ? t.text : child.text;
      for (const ch of value) {
        text += ch;
        styles.push({ ...run });
        wrote = true;
      }
    }
    if (!wrote) {
      // empty paragraph still occupies a line
    }
    text += "\n";
    styles.push({ ...pStyle });
  }
  if (!text.endsWith("\n")) {
    text += "\n";
    styles.push({ h: "normal", align: "left" });
  }
  return { doc: snapshotDoc({ text, styles }), size, font, color };
}

function placeholderOf(sp: XmlEl): PlaceholderRole | undefined {
  let ph: XmlEl | undefined;
  walk(sp, (node) => {
    if (!ph && node.name === "ph") ph = node;
  });
  const type = attr(ph, "type") || "body";
  if (!ph) return undefined;
  if (type === "title" || type === "ctrTitle") return "title";
  if (type === "subTitle") return "subtitle";
  if (type === "body" || type === "obj") return "body";
  return "body";
}

function shapeKind(prst: string): { shape: ShapeKind; approximated: boolean } {
  if (prst === "ellipse" || prst === "oval") return { shape: "ellipse", approximated: false };
  if (prst === "line" || prst === "straightConnector1") return { shape: "line", approximated: false };
  if (prst.includes("Arrow") || prst === "chevron" || prst === "rightArrow") return { shape: "arrow", approximated: prst !== "rightArrow" && prst !== "leftArrow" };
  if (!prst || prst === "rect" || prst === "roundRect" || prst === "snip1Rect") return { shape: "rect", approximated: !!prst && prst !== "rect" };
  return { shape: "rect", approximated: true };
}

function fillOf(spPr: XmlEl | undefined, theme: DeckTheme): string | undefined {
  if (!spPr) return undefined;
  if (kid(spPr, "noFill")) return undefined;
  return schemeColor(kid(spPr, "solidFill"), theme);
}

function strokeOf(spPr: XmlEl | undefined, theme: DeckTheme): { stroke?: string; strokeW?: number } {
  const ln = kid(spPr, "ln");
  if (!ln) return {};
  if (kid(ln, "noFill")) return { strokeW: 0 };
  const stroke = schemeColor(kid(ln, "solidFill"), theme);
  const w = num(ln, "w");
  return { stroke, strokeW: w ? Math.max(1, Math.round(w / EMU)) : 2 };
}

function collectUnsupported(root: XmlEl, slideNo: number, report: FidelityReport): void {
  walk(root, (node) => {
    if (node.name === "timing") note(report, slideNo, "skipped", "animations");
    if (node.name === "transition") note(report, slideNo, "skipped", "slide transition");
    if (node.name === "video" || node.name === "audio" || node.name === "audioFile" || node.name === "videoFile") {
      note(report, slideNo, "skipped", "audio/video");
    }
    if (node.name === "graphicData") {
      const uri = attr(node, "uri");
      if (uri.includes("chart")) note(report, slideNo, "skipped", "chart");
      else if (uri.includes("diagram")) note(report, slideNo, "skipped", "SmartArt");
      else if (uri.includes("ole")) note(report, slideNo, "skipped", "OLE object");
    }
  });
}

function parseBackground(
  cSld: XmlEl | undefined,
  rels: Rel[],
  files: Map<string, Uint8Array>,
  slidePath: string,
  theme: DeckTheme,
  slideNo: number,
  report: FidelityReport,
): string | undefined {
  const bg = kid(cSld, "bg");
  if (!bg) return undefined;
  const bgPr = kid(bg, "bgPr") || bg;
  const solid = schemeColor(kid(bgPr, "solidFill") || kid(kid(bg, "bgRef"), "schemeClr") ? kid(bgPr, "solidFill") : kid(bgPr, "solidFill"), theme);
  const solidFill = kid(bgPr, "solidFill");
  if (solidFill) return schemeColor(solidFill, theme) || theme.bg;
  const blipFill = kid(bgPr, "blipFill");
  const blip = kid(blipFill, "blip");
  const embed = attr(blip, "embed");
  if (embed) {
    const rel = rels.find((item) => item.id === embed);
    if (rel) {
      const path = posixJoin(slidePath, rel.target);
      const bytes = fileBytes(files, path);
      if (bytes) return dataUrl(mimeOf(path), bytes);
    }
    note(report, slideNo, "skipped", "background image missing");
  }
  if (kid(bgPr, "gradFill")) {
    note(report, slideNo, "approximated", "gradient background");
    return theme.bg;
  }
  return solid;
}

function parseTable(frame: XmlEl, theme: DeckTheme, scaleX: number, scaleY: number, z: number): TableObject | null {
  let tbl: XmlEl | undefined;
  walk(frame, (node) => {
    if (!tbl && node.name === "tbl") tbl = node;
  });
  if (!tbl) return null;
  const rowsEl = kids(tbl, "tr");
  const rows = Math.max(1, rowsEl.length);
  const cols = Math.max(1, rowsEl[0] ? kids(rowsEl[0], "tc").length : 1);
  const cells: Record<string, TextDoc> = {};
  rowsEl.forEach((tr, r) => {
    kids(tr, "tc").forEach((tc, c) => {
      cells[cellKey(r, c)] = textFromBody(kid(tc, "txBody"), theme, 16).doc;
    });
  });
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!cells[cellKey(r, c)]) cells[cellKey(r, c)] = emptyText();
  return { type: "table", id: newId("table"), rows, cols, cells, z, ...boxOf(frame, scaleX, scaleY) };
}

function parsePic(
  pic: XmlEl,
  rels: Rel[],
  files: Map<string, Uint8Array>,
  slidePath: string,
  scaleX: number,
  scaleY: number,
  z: number,
  slideNo: number,
  report: FidelityReport,
): ImageObject | null {
  let blip: XmlEl | undefined;
  walk(pic, (node) => {
    if (!blip && node.name === "blip") blip = node;
  });
  const embed = attr(blip, "embed") || attr(blip, "link");
  const rel = rels.find((item) => item.id === embed);
  if (!rel) {
    note(report, slideNo, "skipped", "image without relationship");
    return null;
  }
  const path = posixJoin(slidePath, rel.target);
  const bytes = fileBytes(files, path);
  if (!bytes) {
    note(report, slideNo, "skipped", "missing image " + path);
    return null;
  }
  const nv = kid(pic, "nvPicPr");
  const cNvPr = kid(nv, "cNvPr");
  return {
    type: "image",
    id: newId("img"),
    src: dataUrl(mimeOf(path), bytes),
    alt: attr(cNvPr, "descr") || attr(cNvPr, "name") || "Image",
    z,
    ...boxOf(pic, scaleX, scaleY),
  };
}

function parseSp(
  sp: XmlEl,
  theme: DeckTheme,
  scaleX: number,
  scaleY: number,
  z: number,
  slideNo: number,
  report: FidelityReport,
): DeckObject | null {
  const nvSpPr = kid(sp, "nvSpPr");
  const nvPr = kid(nvSpPr, "nvPr");
  const ph = kid(nvPr, "ph");
  const spPr = kid(sp, "spPr");
  const prst = attr(kid(spPr, "prstGeom"), "prst");
  const txBody = kid(sp, "txBody");
  const box = boxOf(sp, scaleX, scaleY);
  const placeholder = ph ? placeholderOf(sp) : undefined;
  const parsed = textFromBody(txBody, theme, placeholder === "title" ? 36 : 22);
  const fill = fillOf(spPr, theme);
  const { stroke, strokeW } = strokeOf(spPr, theme);
  const looksLikeShape = !!prst && prst !== "rect" ? true : !!(fill || stroke) && !placeholder;
  if (placeholder || (!looksLikeShape && txBody)) {
    const obj: TextObject = {
      type: "text",
      id: newId("text"),
      ...box,
      z,
      text: parsed.doc,
      size: parsed.size,
      font: parsed.font || theme.font,
      color: parsed.color || theme.color,
    };
    if (placeholder) obj.placeholder = placeholder;
    if (fill) obj.fill = fill;
    return obj;
  }
  const kind = shapeKind(prst || "rect");
  if (kind.approximated) note(report, slideNo, "approximated", "unsupported shape " + (prst || "custom"));
  if (kid(spPr, "custGeom")) note(report, slideNo, "approximated", "custom geometry");
  const obj: ShapeObject = {
    type: "shape",
    id: newId(kind.shape),
    shape: kind.shape,
    ...box,
    z,
    fill: fill || (kind.shape === "line" || kind.shape === "arrow" ? undefined : "#fbbc04"),
    stroke: stroke || "#202124",
    strokeW: strokeW ?? 2,
  };
  if (textPlain(parsed.doc)) obj.text = parsed.doc;
  return obj;
}

function inferLayout(objects: DeckObject[]): Layout {
  const roles = new Set(objects.filter((obj) => obj.type === "text" && obj.placeholder).map((obj) => (obj as TextObject).placeholder));
  if (roles.has("left") || roles.has("right")) return "two-col";
  if (roles.has("subtitle")) return "title";
  if (roles.has("title") && roles.has("body")) return "title-body";
  if (roles.has("title") && objects.length === 1) return "section";
  if (!objects.length) return "blank";
  if (roles.has("title")) return "title-body";
  return "blank";
}

function parseNotes(xml: string | undefined, theme: DeckTheme): TextDoc {
  if (!xml) return emptyText();
  const root = parseXml(xml);
  let body: XmlEl | undefined;
  walk(root, (node) => {
    if (node.name !== "sp") return;
    const ph = (() => {
      let found: XmlEl | undefined;
      walk(node, (n) => {
        if (!found && n.name === "ph") found = n;
      });
      return found;
    })();
    if (attr(ph, "type") === "body" || (!body && kid(node, "txBody"))) body = kid(node, "txBody") || body;
  });
  return textFromBody(body, theme, 14).doc;
}

function parseSlide(
  xml: string,
  rels: Rel[],
  files: Map<string, Uint8Array>,
  slidePath: string,
  theme: DeckTheme,
  scaleX: number,
  scaleY: number,
  slideNo: number,
  report: FidelityReport,
): Slide {
  const root = parseXml(xml);
  collectUnsupported(root, slideNo, report);
  const cSld = kid(root, "cSld");
  const spTree = kid(cSld, "spTree");
  const objects: DeckObject[] = [];
  let z = 1;
  const visit = (node: XmlEl) => {
    if (node.name === "grpSp") {
      note(report, slideNo, "approximated", "grouped shapes");
      for (const child of node.kids) visit(child);
      return;
    }
    if (node.name === "sp") {
      const obj = parseSp(node, theme, scaleX, scaleY, z++, slideNo, report);
      if (obj) objects.push(obj);
      return;
    }
    if (node.name === "pic") {
      const obj = parsePic(node, rels, files, slidePath, scaleX, scaleY, z++, slideNo, report);
      if (obj) objects.push(obj);
      return;
    }
    if (node.name === "cxnSp") {
      const box = boxOf(node, scaleX, scaleY);
      objects.push({ type: "shape", id: newId("line"), shape: "line", ...box, z: z++, stroke: "#202124", strokeW: 2 });
      return;
    }
    if (node.name === "graphicFrame") {
      const table = parseTable(node, theme, scaleX, scaleY, z);
      if (table) {
        objects.push(table);
        z++;
      }
      return;
    }
  };
  for (const child of spTree?.kids || []) visit(child);
  const bg = parseBackground(cSld, rels, files, slidePath, theme, slideNo, report);
  const hidden = attr(root, "show") === "0";
  const slide: Slide = { id: newId("slide"), layout: inferLayout(objects), objects, notes: emptyText() };
  if (bg) slide.bg = bg;
  if (hidden) slide.hidden = true;
  return slide;
}

function notesPathFor(slidePath: string, rels: Rel[]): string | undefined {
  const rel = rels.find((item) => item.type.includes("notesSlide"));
  return rel ? posixJoin(slidePath, rel.target) : undefined;
}

export async function importPptx(data: Uint8Array): Promise<PptxImport> {
  const files = await unzip(data);
  const report: FidelityReport = { items: [] };
  const presXml = fileText(files, "ppt/presentation.xml");
  if (!presXml) throw new Error("pptx is missing ppt/presentation.xml");
  const pres = parseXml(presXml);
  const sldSz = kid(pres, "sldSz");
  const cx = num(sldSz, "cx", 12192000);
  const cy = num(sldSz, "cy", 6858000);
  const size = sizeFromEmu(cx, cy);
  const scaleX = size.w / Math.max(1, emuPx(cx));
  const scaleY = size.h / Math.max(1, emuPx(cy));
  const presRels = parseRels(fileText(files, "ppt/_rels/presentation.xml.rels"));
  const themeRel = presRels.find((rel) => rel.type.includes("/theme"));
  let themeXml = themeRel ? fileText(files, posixJoin("ppt/presentation.xml", themeRel.target)) : undefined;
  if (!themeXml) {
    const themeName = [...files.keys()].find((name) => /ppt\/theme\/theme\d+\.xml$/.test(name));
    themeXml = themeName ? fileText(files, themeName) : undefined;
  }
  const theme = parseTheme(themeXml);
  const idLst = kids(kid(pres, "sldIdLst"), "sldId");
  const slidePaths: string[] = [];
  for (const sldId of idLst) {
    const rid = sldId.attrs["r:id"] || attr(sldId, "rid");
    const rel = presRels.find((item) => item.id === rid);
    if (rel) slidePaths.push(posixJoin("ppt/presentation.xml", rel.target));
  }
  if (!slidePaths.length) {
    for (const name of [...files.keys()].sort()) if (/^ppt\/slides\/slide\d+\.xml$/.test(name)) slidePaths.push(name);
  }
  const core = fileText(files, "docProps/core.xml");
  let title = "Untitled presentation";
  if (core) {
    const root = parseXml(core);
    let found = "";
    walk(root, (node) => {
      if (!found && (node.name === "title") && node.text.trim()) found = node.text.trim();
    });
    if (found) title = found;
  }
  const slides: Slide[] = [];
  slidePaths.forEach((path, i) => {
    const xml = fileText(files, path);
    if (!xml) {
      note(report, i + 1, "skipped", "missing slide part");
      return;
    }
    const rels = parseRels(fileText(files, relsName(path)));
    const slide = parseSlide(xml, rels, files, path, theme, scaleX, scaleY, i + 1, report);
    const notesPath = notesPathFor(path, rels);
    if (notesPath) slide.notes = parseNotes(fileText(files, notesPath), theme);
    slides.push(slide);
  });
  if (!slides.length) slides.push(blankDeck().slides[0]);
  if (title === "Untitled presentation") {
    const first = slides[0].objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    if (first && first.type === "text" && textPlain(first.text)) title = textPlain(first.text);
  }
  const deck: Deck = { v: 1, type: "deck", title, size, theme, slides };
  return { deck, report };
}

function parasOf(doc: TextDoc): { para: CharStyle; runs: { text: string; s: CharStyle }[] }[] {
  const restored = restoreDoc(doc);
  const paras: { para: CharStyle; runs: { text: string; s: CharStyle }[] }[] = [];
  let runs: { text: string; s: CharStyle }[] = [];
  let buf = "";
  let cur: CharStyle | null = null;
  const flushRun = () => {
    if (!buf) return;
    runs.push({ text: buf, s: cur || {} });
    buf = "";
  };
  for (let i = 0; i < restored.text.length; i++) {
    const ch = restored.text[i];
    const style = restored.styles[i] || {};
    if (ch === "\n") {
      flushRun();
      paras.push({ para: style, runs });
      runs = [];
      cur = null;
      continue;
    }
    if (!cur || JSON.stringify(cur) !== JSON.stringify(style)) {
      flushRun();
      cur = style;
    }
    buf += ch;
  }
  flushRun();
  if (runs.length) paras.push({ para: { h: "normal", align: "left" }, runs });
  return paras;
}

function txBodyXml(doc: TextDoc, fallback: { size?: number; font?: string; color?: string }, tag = "p:txBody"): string {
  const paras = parasOf(doc);
  const body = (paras.length ? paras : [{ para: { h: "normal" as const, align: "left" as const }, runs: [] }])
    .map((para) => {
      const algn = para.para.align === "center" ? "ctr" : para.para.align === "right" ? "r" : para.para.align === "justify" ? "just" : "l";
      const bits = [`algn="${algn}"`];
      if (para.para.lv) bits.push(`lvl="${para.para.lv}"`);
      let bu = "";
      if (para.para.list === "numbered") bu = `<a:buFont typeface="Arial"/><a:buAutoNum type="arabicPeriod"/>`;
      else if (para.para.list === "bullet" || para.para.list === "check") bu = `<a:buFont typeface="Arial"/><a:buChar char="•"/>`;
      const pPr = `<a:pPr ${bits.join(" ")}>${bu}</a:pPr>`;
      const runs = para.runs
        .map((run) => {
          const sz = Math.round((run.s.size || fallback.size || 22) * 75);
          const face = xmlEsc(run.s.font || fallback.font || "Roboto");
          const color = hexOf(run.s.color || fallback.color, "#202124").slice(1);
          const rPr = [
            `lang="en-US" sz="${sz}"`,
            run.s.b ? ' b="1"' : "",
            run.s.i ? ' i="1"' : "",
            run.s.u ? ' u="sng"' : "",
            run.s.strike ? ' strike="sngStrike"' : "",
          ].join("");
          return `<a:r><a:rPr ${rPr}><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${face}"/></a:rPr><a:t>${xmlEsc(run.text)}</a:t></a:r>`;
        })
        .join("");
      return `<a:p>${pPr}${runs}<a:endParaRPr lang="en-US"/></a:p>`;
    })
    .join("");
  return `<${tag}><a:bodyPr wrap="square" lIns="68580" tIns="45720" rIns="68580" bIns="45720"/><a:lstStyle/>${body}</${tag}>`;
}

function xfrmXml(obj: { x: number; y: number; w: number; h: number }): string {
  return `<a:xfrm><a:off x="${pxEmu(obj.x)}" y="${pxEmu(obj.y)}"/><a:ext cx="${pxEmu(obj.w)}" cy="${pxEmu(obj.h)}"/></a:xfrm>`;
}

function solidXml(color: string | undefined): string {
  if (!color) return "<a:noFill/>";
  return `<a:solidFill><a:srgbClr val="${hexOf(color, "#ffffff").slice(1)}"/></a:solidFill>`;
}

function phXml(role: PlaceholderRole | undefined): string {
  if (!role) return "";
  const type = role === "title" ? "title" : role === "subtitle" ? "subTitle" : "body";
  const idx = role === "title" || role === "subtitle" ? "" : role === "right" ? ' idx="2"' : ' idx="1"';
  return `<p:ph type="${type}"${role === "title" || role === "subtitle" ? "" : idx}/>`;
}

function spXml(obj: TextObject | ShapeObject, id: number, theme: DeckTheme): string {
  const nv = `<p:nvSpPr><p:cNvPr id="${id}" name="${xmlEsc(obj.id)}"/><p:cNvSpPr txBox="${obj.type === "text" && !obj.placeholder ? "1" : "0"}"/><p:nvPr>${obj.type === "text" ? phXml(obj.placeholder) : ""}</p:nvPr></p:nvSpPr>`;
  if (obj.type === "text") {
    const fill = obj.fill ? solidXml(obj.fill) : "<a:noFill/>";
    return `<p:sp>${nv}<p:spPr>${xfrmXml(obj)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}<a:ln><a:noFill/></a:ln></p:spPr>${txBodyXml(obj.text, { size: obj.size, font: obj.font || theme.font, color: obj.color || theme.color })}</p:sp>`;
  }
  const prst = obj.shape === "ellipse" ? "ellipse" : obj.shape === "line" ? "line" : obj.shape === "arrow" ? "rightArrow" : "rect";
  const fill = obj.shape === "line" || obj.shape === "arrow" ? "<a:noFill/>" : solidXml(obj.fill || "#fbbc04");
  const stroke = hexOf(obj.stroke, "#202124").slice(1);
  const ln = `<a:ln w="${pxEmu(obj.strokeW || 2)}"><a:solidFill><a:srgbClr val="${stroke}"/></a:solidFill></a:ln>`;
  const text = obj.text ? txBodyXml(obj.text, { size: 18, font: theme.font, color: theme.color }) : `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>`;
  return `<p:sp>${nv}<p:spPr>${xfrmXml(obj)}<a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>${fill}${ln}</p:spPr>${text}</p:sp>`;
}

function picXml(obj: ImageObject, id: number, embed: string): string {
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${xmlEsc(obj.id)}" descr="${xmlEsc(obj.alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${embed}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrmXml(obj)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

function embedTable(obj: GridEmbedObject): TableObject {
  const headers = obj.snapshot.headers;
  const body = obj.snapshot.rows;
  const cols = Math.max(1, headers.length || body[0]?.length || 1);
  const rows = Math.max(1, (headers.length ? 1 : 0) + body.length);
  const cells: Record<string, ReturnType<typeof emptyText>> = {};
  headers.forEach((header, c) => {
    cells[cellKey(0, c)] = emptyText(header);
  });
  body.forEach((row, r) => {
    row.forEach((cell, c) => {
      cells[cellKey(headers.length ? r + 1 : r, c)] = emptyText(cell);
    });
  });
  return { type: "table", id: obj.id, x: obj.x, y: obj.y, w: obj.w, h: obj.h, z: obj.z, rows, cols, cells };
}

function tableXml(obj: TableObject, id: number, theme: DeckTheme): string {
  const colW = Math.max(1, Math.round(pxEmu(obj.w) / obj.cols));
  const rowH = Math.max(1, Math.round(pxEmu(obj.h) / obj.rows));
  const grid = Array.from({ length: obj.cols }, () => `<a:gridCol w="${colW}"/>`).join("");
  const rows = Array.from({ length: obj.rows }, (_, r) => {
    const cells = Array.from({ length: obj.cols }, (_, c) => {
      const doc = obj.cells[cellKey(r, c)] || emptyText();
      return `<a:tc>${txBodyXml(doc, { size: 16, font: theme.font, color: theme.color }, "a:txBody")}<a:tcPr/></a:tc>`;
    }).join("");
    return `<a:tr h="${rowH}">${cells}</a:tr>`;
  }).join("");
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${xmlEsc(obj.id)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${xfrmXml(obj).replace(/^<a:xfrm>|<\/a:xfrm>$/g, "")}</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid>${grid}</a:tblGrid>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

function bgXml(bg: string | undefined, embed: string | undefined, theme: DeckTheme): string {
  if (embed) return `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="${embed}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
  const color = hexOf(bg || theme.bg, "#ffffff").slice(1);
  return `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
}

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

function slideXml(slide: Slide, theme: DeckTheme, embeds: Map<string, string>, bgEmbed?: string): string {
  const objects = [...slide.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  let nid = 2;
  const parts: string[] = [];
  for (const obj of objects) {
    if (obj.type === "text" || obj.type === "shape") parts.push(spXml(obj, nid++, theme));
    else if (obj.type === "image") parts.push(picXml(obj, nid++, embeds.get(obj.id) || "rIdImg"));
    else if (obj.type === "table") parts.push(tableXml(obj, nid++, theme));
    else if (obj.type === "grid-embed") parts.push(tableXml(embedTable(obj), nid++, theme));
  }
  const show = slide.hidden ? ' show="0"' : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld ${NS}${show}><p:cSld>${bgXml(slide.bg?.startsWith("data:") ? undefined : slide.bg, bgEmbed, theme)}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${parts.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

function notesXml(notes: TextDoc | undefined, theme: DeckTheme): string {
  const body = txBodyXml(notes || emptyText(), { size: 14, font: theme.font, color: theme.color });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr txBox="1"/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5715000" cy="3810000"/></a:xfrm></p:spPr>${body}</p:sp></p:spTree></p:cSld></p:notes>`;
}

function relsXml(rels: { id: string; type: string; target: string }[]): string {
  const body = rels.map((rel) => `<Relationship Id="${rel.id}" Type="${rel.type}" Target="${rel.target}"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
}

function themeXml(theme: DeckTheme): string {
  const bg = hexOf(theme.bg, "#ffffff").slice(1);
  const color = hexOf(theme.color, "#202124").slice(1);
  const accent = hexOf(theme.accent, "#c5221f").slice(1);
  const font = xmlEsc(theme.font || "Roboto");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${xmlEsc(theme.name || "plain")}"><a:themeElements><a:clrScheme name="${xmlEsc(theme.name || "plain")}"><a:dk1><a:srgbClr val="${color}"/></a:dk1><a:lt1><a:srgbClr val="${bg}"/></a:lt1><a:dk2><a:srgbClr val="${color}"/></a:dk2><a:lt2><a:srgbClr val="${bg}"/></a:lt2><a:accent1><a:srgbClr val="${accent}"/></a:accent1><a:accent2><a:srgbClr val="${accent}"/></a:accent2><a:accent3><a:srgbClr val="${accent}"/></a:accent3><a:accent4><a:srgbClr val="${accent}"/></a:accent4><a:accent5><a:srgbClr val="${accent}"/></a:accent5><a:accent6><a:srgbClr val="${accent}"/></a:accent6><a:hlink><a:srgbClr val="0563c1"/></a:hlink><a:folHlink><a:srgbClr val="954f72"/></a:folHlink></a:clrScheme><a:fontScheme name="${xmlEsc(theme.name || "plain")}"><a:majorFont><a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="plain"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

function addMedia(media: MediaPart[], src: string, prefix: string): string | null {
  const parts = dataUrlParts(src);
  if (!parts) return null;
  const ext = extOf(parts.mime);
  const name = `ppt/media/${prefix}.${ext}`;
  media.push({ name, data: parts.data, mime: parts.mime });
  return name;
}

export async function exportPptx(deck: Deck): Promise<Uint8Array> {
  const files: { name: string; data: Uint8Array; store?: boolean }[] = [];
  const u = (s: string) => enc.encode(s);
  const media: MediaPart[] = [];
  const slideCount = deck.slides.length;
  const cx = pxEmu(deck.size.w);
  const cy = pxEmu(deck.size.h);
  const overrides: string[] = [
    `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>`,
    `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>`,
    `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`,
    `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`,
    `<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>`,
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
    `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>`,
  ];
  const presRels: { id: string; type: string; target: string }[] = [
    { id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster", target: "slideMasters/slideMaster1.xml" },
    { id: "rId2", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme", target: "theme/theme1.xml" },
    { id: "rId3", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster", target: "notesMasters/notesMaster1.xml" },
  ];
  const sldIds: string[] = [];
  deck.slides.forEach((slide, i) => {
    const n = i + 1;
    const embeds = new Map<string, string>();
    const slideRels: { id: string; type: string; target: string }[] = [
      { id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout", target: "../slideLayouts/slideLayout1.xml" },
    ];
    let rid = 2;
    let bgEmbed: string | undefined;
    if (slide.bg?.startsWith("data:")) {
      const path = addMedia(media, slide.bg, `bg${n}`);
      if (path) {
        bgEmbed = "rId" + rid;
        slideRels.push({
          id: bgEmbed,
          type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
          target: "../media/" + path.split("/").pop(),
        });
        rid++;
      }
    }
    for (const obj of slide.objects) {
      if (obj.type !== "image") continue;
      const path = addMedia(media, obj.src, `image${n}_${obj.id.replace(/[^A-Za-z0-9_-]/g, "")}`);
      if (!path) continue;
      const id = "rId" + rid++;
      embeds.set(obj.id, id);
      slideRels.push({
        id,
        type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
        target: "../media/" + path.split("/").pop(),
      });
    }
    const notesId = "rId" + rid++;
    slideRels.push({
      id: notesId,
      type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide",
      target: `../notesSlides/notesSlide${n}.xml`,
    });
    files.push({ name: `ppt/slides/slide${n}.xml`, data: u(slideXml(slide, deck.theme, embeds, bgEmbed)) });
    files.push({ name: `ppt/slides/_rels/slide${n}.xml.rels`, data: u(relsXml(slideRels)) });
    files.push({ name: `ppt/notesSlides/notesSlide${n}.xml`, data: u(notesXml(slide.notes, deck.theme)) });
    files.push({
      name: `ppt/notesSlides/_rels/notesSlide${n}.xml.rels`,
      data: u(
        relsXml([
          { id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide", target: `../slides/slide${n}.xml` },
          { id: "rId2", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster", target: "../notesMasters/notesMaster1.xml" },
        ]),
      ),
    });
    overrides.push(`<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
    overrides.push(`<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
    const sldRid = "rId" + (10 + n);
    presRels.push({ id: sldRid, type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide", target: `slides/slide${n}.xml` });
    sldIds.push(`<p:sldId id="${255 + n}" r:id="${sldRid}"/>`);
  });
  const seenMedia = new Set<string>();
  for (const part of media) {
    if (seenMedia.has(part.name)) continue;
    seenMedia.add(part.name);
    files.push({ name: part.name, data: part.data, store: true });
    const ext = part.name.split(".").pop() || "png";
    overrides.push(`<Default Extension="${ext}" ContentType="${part.mime}"/>`);
  }
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>${overrides.join("")}</Types>`;
  files.unshift(
    { name: "[Content_Types].xml", data: u(types) },
    {
      name: "_rels/.rels",
      data: u(
        relsXml([
          { id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument", target: "ppt/presentation.xml" },
          { id: "rId2", type: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", target: "docProps/core.xml" },
          { id: "rId3", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties", target: "docProps/app.xml" },
        ]),
      ),
    },
    {
      name: "ppt/presentation.xml",
      data: u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst><p:sldIdLst>${sldIds.join("")}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="${cy}" cy="${cx}"/></p:presentation>`),
    },
    { name: "ppt/_rels/presentation.xml.rels", data: u(relsXml(presRels)) },
    {
      name: "ppt/slideMasters/slideMaster1.xml",
      data: u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hexOf(deck.theme.bg, "#ffffff").slice(1)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`),
    },
    {
      name: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      data: u(
        relsXml([
          { id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout", target: "../slideLayouts/slideLayout1.xml" },
          { id: "rId2", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme", target: "../theme/theme1.xml" },
        ]),
      ),
    },
    {
      name: "ppt/slideLayouts/slideLayout1.xml",
      data: u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`),
    },
    {
      name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      data: u(relsXml([{ id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster", target: "../slideMasters/slideMaster1.xml" }])),
    },
    {
      name: "ppt/notesMasters/notesMaster1.xml",
      data: u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notesMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`),
    },
    {
      name: "ppt/notesMasters/_rels/notesMaster1.xml.rels",
      data: u(relsXml([{ id: "rId1", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme", target: "../theme/theme1.xml" }])),
    },
    { name: "ppt/theme/theme1.xml", data: u(themeXml(deck.theme)) },
    {
      name: "docProps/core.xml",
      data: u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEsc(deck.title)}</dc:title></cp:coreProperties>`),
    },
    {
      name: "docProps/app.xml",
      data: u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>ProvenDeck</Application><Slides>${slideCount}</Slides></Properties>`),
    },
  );
  return zipFiles(files);
}
