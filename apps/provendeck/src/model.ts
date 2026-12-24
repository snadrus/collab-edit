import { type Snapshot, restoreDoc, snapshotDoc } from "../../../src/shared/doc.ts";
import { type Thread, sanitizeThread } from "../../../packages/core/src/threads.ts";

/** ProvenPen snapshot used as the text document inside boxes, shapes, cells, and notes. */
export type TextDoc = Snapshot;

export const DECK_W = 1280;
export const DECK_H = 720;
/** Standard 4:3 canvas. Height matches 16:9 so type sizes stay comparable. */
export const DECK_W_43 = 960;
export const DECK_H_43 = 720;

export function isDeckSize(w: unknown, h: unknown): boolean {
  return (w === DECK_W && h === DECK_H) || (w === DECK_W_43 && h === DECK_H_43);
}

export type Layout = "title" | "title-body" | "two-col" | "section" | "blank";
export type ShapeKind = "rect" | "ellipse" | "arrow" | "line";
export type PlaceholderRole = "title" | "subtitle" | "body" | "left" | "right";

export interface DeckSize {
  w: number;
  h: number;
}

export interface DeckTheme {
  name: string;
  bg: string;
  color: string;
  accent: string;
  font: string;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ObjBase extends Box {
  id: string;
  z: number;
  placeholder?: PlaceholderRole;
}

export interface TextObject extends ObjBase {
  type: "text";
  text: TextDoc;
  font?: string;
  size?: number;
  color?: string;
  fill?: string;
}

export interface ShapeObject extends ObjBase {
  type: "shape";
  shape: ShapeKind;
  fill?: string;
  stroke?: string;
  strokeW?: number;
  text?: TextDoc;
}

export interface ImageObject extends ObjBase {
  type: "image";
  src: string;
  alt: string;
}

export interface TableObject extends ObjBase {
  type: "table";
  rows: number;
  cols: number;
  cells: Record<string, TextDoc>;
}

/** Phase 5: a live ProvenGrid range embedded on a slide. */
export interface GridSource {
  cid?: string;
  path?: string;
  bookId?: string;
  sheet: string;
  range: string;
}

export interface GridSnapshot {
  headers: string[];
  rows: string[][];
  updatedAt: number;
}

export interface GridEmbedObject extends ObjBase {
  type: "grid-embed";
  source: GridSource;
  snapshot: GridSnapshot;
  mode: "live" | "snapshot";
}

/** Legacy Phase 5 stub kept so older .psdeck files still open. */
export interface GridEmbed {
  bookId?: string;
  sheet?: string;
  r1?: number;
  c1?: number;
  r2?: number;
  c2?: number;
}

export interface GridObject extends ObjBase {
  type: "grid";
  embed: GridEmbed;
}

/** Phase 5: a stored wallet signature placed on a slide. */
export interface StoredSignature {
  signer?: string;
  name?: string;
  cid?: string;
  purpose?: string;
  timestamp?: number;
}

export interface SigObject extends ObjBase {
  type: "sig";
  signature: StoredSignature;
}

export type DeckObject = TextObject | ShapeObject | ImageObject | TableObject | GridEmbedObject | GridObject | SigObject;

export interface Slide {
  id: string;
  layout: Layout;
  bg?: string;
  hidden?: boolean;
  notes?: TextDoc;
  objects: DeckObject[];
}

export interface DeckComment {
  id: string;
  slideId: string;
  text: string;
  author?: string;
}

/** Comment anchored to a slide, optionally to one object on that slide. */
export interface CommentAnchor {
  slide: string;
  obj?: string;
}

export interface DeckThread extends Thread {
  slide: string;
  obj?: string;
}

export function sanitizeDeckThread(input: unknown): DeckThread | null {
  const thread = sanitizeThread(input);
  if (!thread || !input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const slide = typeof raw.slide === "string" ? raw.slide.slice(0, 80) : typeof raw.slideId === "string" ? raw.slideId.slice(0, 80) : "";
  if (!slide) return null;
  const obj = typeof raw.obj === "string" && raw.obj ? raw.obj.slice(0, 80) : undefined;
  return { ...thread, slide, ...(obj ? { obj } : {}) };
}

export interface DeckVersion {
  id: string;
  name?: string;
  at: number;
  author?: string;
  deckHash?: string;
  snapshot?: Deck;
}

export type SignMethod = "wallet" | "passkey";

export interface DeckSignature {
  id: string;
  signer: string;
  name?: string;
  method: SignMethod;
  timestamp: number;
  contentHash: string;
  signature: string;
  purpose: string;
}

export interface DeckShare {
  role?: "view" | "edit";
  link?: string;
}

export interface Deck {
  v: 1;
  type: "deck";
  title: string;
  size: DeckSize;
  theme: DeckTheme;
  slides: Slide[];
  comments?: DeckComment[];
  threads?: DeckThread[];
  versions?: DeckVersion[];
  signatures?: DeckSignature[];
  contentCid?: string;
  share?: DeckShare;
}

export const LAYOUTS: Layout[] = ["title", "title-body", "two-col", "section", "blank"];
export const SHAPES: ShapeKind[] = ["rect", "ellipse", "arrow", "line"];

export const DEFAULT_THEME: DeckTheme = {
  name: "plain",
  bg: "#ffffff",
  color: "#202124",
  accent: "#c5221f",
  font: "Roboto",
};

const LAYOUT_SET = new Set<string>(LAYOUTS);
const SHAPE_SET = new Set<string>(SHAPES);
const PLACEHOLDER_SET = new Set<string>(["title", "subtitle", "body", "left", "right"]);

export function emptyText(plain = ""): TextDoc {
  const text = plain.endsWith("\n") ? plain : plain + "\n";
  return snapshotDoc({
    text,
    styles: Array.from({ length: text.length }, () => ({ h: "normal" as const, align: "left" as const })),
  });
}

export function textPlain(doc: TextDoc | undefined): string {
  if (!doc) return "";
  return restoreDoc(doc).text.replace(/\n$/, "");
}

export function cellKey(r: number, c: number): string {
  return r + "," + c;
}

export function newId(prefix = "id"): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return prefix + "-" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function cloneDeck(deck: Deck): Deck {
  return structuredClone(deck);
}

export function deckEqual(a: Deck, b: Deck): boolean {
  return JSON.stringify(normalizeDeck(a)) === JSON.stringify(normalizeDeck(b));
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  const rec = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec).sort()) out[key] = stable(rec[key]);
  return out;
}

function normalizeDeck(deck: Deck): unknown {
  const copy = cloneDeck(deck);
  copy.slides = copy.slides.map((slide) => ({
    ...slide,
    objects: [...slide.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id)),
  }));
  return stable(copy);
}

function textObj(id: string, placeholder: PlaceholderRole, box: Box, z: number, size: number, plain = ""): TextObject {
  return { type: "text", id, placeholder, ...box, z, text: emptyText(plain), size, font: DEFAULT_THEME.font, color: DEFAULT_THEME.color };
}

export function layoutObjects(layout: Layout, ids?: Partial<Record<PlaceholderRole, string>>): DeckObject[] {
  const id = (role: PlaceholderRole) => ids?.[role] || newId(role);
  if (layout === "title") {
    return [
      textObj(id("title"), "title", { x: 80, y: 220, w: 1120, h: 120 }, 1, 48),
      textObj(id("subtitle"), "subtitle", { x: 80, y: 360, w: 1120, h: 72 }, 2, 24),
    ];
  }
  if (layout === "title-body") {
    return [
      textObj(id("title"), "title", { x: 64, y: 40, w: 1152, h: 88 }, 1, 36),
      textObj(id("body"), "body", { x: 64, y: 148, w: 1152, h: 500 }, 2, 22),
    ];
  }
  if (layout === "two-col") {
    return [
      textObj(id("title"), "title", { x: 64, y: 40, w: 1152, h: 88 }, 1, 36),
      textObj(id("left"), "left", { x: 64, y: 148, w: 552, h: 500 }, 2, 20),
      textObj(id("right"), "right", { x: 664, y: 148, w: 552, h: 500 }, 3, 20),
    ];
  }
  if (layout === "section") {
    return [textObj(id("title"), "title", { x: 80, y: 280, w: 1120, h: 120 }, 1, 44)];
  }
  return [];
}

export function makeSlide(layout: Layout, id = newId("slide")): Slide {
  return { id, layout, objects: layoutObjects(layout), notes: emptyText() };
}

export function blankDeck(title = "Untitled presentation"): Deck {
  return {
    v: 1,
    type: "deck",
    title,
    size: { w: DECK_W, h: DECK_H },
    theme: { ...DEFAULT_THEME },
    slides: [makeSlide("title-body")],
  };
}

export type TemplateName = "Blank" | "Title and body" | "Pitch";

export const TEMPLATES: TemplateName[] = ["Blank", "Title and body", "Pitch"];

export function templateDeck(name: TemplateName): Deck {
  if (name === "Blank") {
    const deck = blankDeck("Untitled presentation");
    deck.slides = [makeSlide("blank")];
    return deck;
  }
  if (name === "Title and body") return blankDeck("Untitled presentation");
  const deck = blankDeck("Pitch");
  const title = makeSlide("title");
  setPlaceholder(title, "title", "Company name");
  setPlaceholder(title, "subtitle", "One-line pitch");
  const problem = makeSlide("title-body");
  setPlaceholder(problem, "title", "Problem");
  setPlaceholder(problem, "body", "What is broken today");
  const solution = makeSlide("title-body");
  setPlaceholder(solution, "title", "Solution");
  setPlaceholder(solution, "body", "How this product fixes it");
  const market = makeSlide("two-col");
  setPlaceholder(market, "title", "Market");
  setPlaceholder(market, "left", "Who buys");
  setPlaceholder(market, "right", "Why now");
  const ask = makeSlide("section");
  setPlaceholder(ask, "title", "The ask");
  deck.slides = [title, problem, solution, market, ask];
  return deck;
}

function setPlaceholder(slide: Slide, role: PlaceholderRole, plain: string): void {
  const obj = slide.objects.find((item) => item.type === "text" && item.placeholder === role);
  if (obj && obj.type === "text") obj.text = emptyText(plain);
}

/** Keep text from matching placeholder roles when the layout changes. Extra objects stay. */
export function applyLayout(slide: Slide, layout: Layout): Slide {
  const kept = slide.objects.filter((obj) => !obj.placeholder);
  const previous = new Map<PlaceholderRole, TextObject>();
  for (const obj of slide.objects) {
    if (obj.type === "text" && obj.placeholder) previous.set(obj.placeholder, obj);
  }
  const ids: Partial<Record<PlaceholderRole, string>> = {};
  for (const [role, obj] of previous) ids[role] = obj.id;
  const nextPlaceholders = layoutObjects(layout, ids).map((obj) => {
    if (obj.type !== "text" || !obj.placeholder) return obj;
    const old = previous.get(obj.placeholder);
    if (!old) return obj;
    return { ...obj, text: old.text, font: old.font, size: old.size ?? obj.size, color: old.color, fill: old.fill };
  });
  const nextRoles = new Set(nextPlaceholders.map((obj) => obj.placeholder).filter(Boolean));
  const orphans: DeckObject[] = [];
  for (const [role, obj] of previous) {
    if (nextRoles.has(role)) continue;
    if (!textPlain(obj.text)) continue;
    const { placeholder: _drop, ...rest } = obj;
    orphans.push(rest);
  }
  const extras = [...kept, ...orphans];
  const maxZ = extras.reduce((n, obj) => Math.max(n, obj.z), 0);
  const lifted = nextPlaceholders.map((obj, i) => ({ ...obj, z: maxZ + i + 1 }));
  return { ...slide, layout, objects: [...extras, ...lifted] };
}

export function objectText(obj: DeckObject): TextDoc | undefined {
  if (obj.type === "text") return obj.text;
  if (obj.type === "shape") return obj.text;
  return undefined;
}

export function isGridEmbed(obj: DeckObject): obj is GridEmbedObject {
  return obj.type === "grid-embed";
}

/** Snapshot table used by the editor, present mode, and pptx/pdf export. */
export function gridEmbedTable(obj: DeckObject): { headers: string[]; rows: string[][] } | null {
  if (obj.type === "grid-embed") return { headers: obj.snapshot.headers, rows: obj.snapshot.rows };
  return null;
}

export function findSlide(deck: Deck, id: string): Slide | undefined {
  return deck.slides.find((slide) => slide.id === id);
}

export function findObject(slide: Slide, id: string): DeckObject | undefined {
  return slide.objects.find((obj) => obj.id === id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isTextDoc(value: unknown): value is TextDoc {
  if (!isRecord(value) || typeof value.text !== "string" || !Array.isArray(value.runs)) return false;
  try {
    restoreDoc(value as unknown as TextDoc);
    return true;
  } catch {
    return false;
  }
}

function isBox(value: Record<string, unknown>): boolean {
  return ["x", "y", "w", "h", "z"].every((k) => typeof value[k] === "number" && Number.isFinite(value[k] as number));
}

function validObject(value: unknown): value is DeckObject {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id || !isBox(value)) return false;
  if (value.placeholder != null && (typeof value.placeholder !== "string" || !PLACEHOLDER_SET.has(value.placeholder))) return false;
  if (value.type === "text") return isTextDoc(value.text);
  if (value.type === "shape") {
    if (typeof value.shape !== "string" || !SHAPE_SET.has(value.shape)) return false;
    if (value.text != null && !isTextDoc(value.text)) return false;
    return true;
  }
  if (value.type === "image") return typeof value.src === "string" && typeof value.alt === "string";
  if (value.type === "table") {
    if (typeof value.rows !== "number" || typeof value.cols !== "number" || value.rows < 1 || value.cols < 1) return false;
    if (!isRecord(value.cells)) return false;
    return Object.values(value.cells).every(isTextDoc);
  }
  if (value.type === "grid") return isRecord(value.embed);
  if (value.type === "grid-embed") {
    if (!isRecord(value.source) || typeof value.source.sheet !== "string" || typeof value.source.range !== "string") return false;
    if (!isRecord(value.snapshot) || !Array.isArray(value.snapshot.headers) || !Array.isArray(value.snapshot.rows)) return false;
    if (typeof value.snapshot.updatedAt !== "number") return false;
    if (value.mode !== "live" && value.mode !== "snapshot") return false;
    return true;
  }
  if (value.type === "sig") return isRecord(value.signature);
  return false;
}

function validSlide(value: unknown): value is Slide {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id) return false;
  if (typeof value.layout !== "string" || !LAYOUT_SET.has(value.layout)) return false;
  if (!Array.isArray(value.objects) || !value.objects.every(validObject)) return false;
  if (value.notes != null && !isTextDoc(value.notes)) return false;
  if (value.bg != null && typeof value.bg !== "string") return false;
  if (value.hidden != null && typeof value.hidden !== "boolean") return false;
  const ids = new Set(value.objects.map((obj) => obj.id));
  return ids.size === value.objects.length;
}

export function validateDeck(value: unknown): { ok: true; deck: Deck } | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: "Deck must be an object" };
  if (value.v !== 1) return { ok: false, error: "Unsupported deck version" };
  if (value.type !== "deck") return { ok: false, error: "Not a deck" };
  if (typeof value.title !== "string") return { ok: false, error: "Missing title" };
  if (!isRecord(value.size) || !isDeckSize(value.size.w, value.size.h)) return { ok: false, error: "Deck size must be 1280×720 or 960×720" };
  if (!isRecord(value.theme)) return { ok: false, error: "Missing theme" };
  for (const key of ["name", "bg", "color", "accent", "font"] as const) {
    if (typeof value.theme[key] !== "string") return { ok: false, error: "Invalid theme" };
  }
  if (!Array.isArray(value.slides) || value.slides.length < 1 || !value.slides.every(validSlide)) {
    return { ok: false, error: "Invalid slides" };
  }
  const slideIds = new Set(value.slides.map((slide) => slide.id));
  if (slideIds.size !== value.slides.length) return { ok: false, error: "Duplicate slide ids" };
  if (value.comments != null && !Array.isArray(value.comments)) return { ok: false, error: "Invalid comments" };
  if (value.threads != null && !Array.isArray(value.threads)) return { ok: false, error: "Invalid threads" };
  if (value.versions != null && !Array.isArray(value.versions)) return { ok: false, error: "Invalid versions" };
  if (value.signatures != null && !Array.isArray(value.signatures)) return { ok: false, error: "Invalid signatures" };
  if (value.contentCid != null && typeof value.contentCid !== "string") return { ok: false, error: "Invalid contentCid" };
  if (value.share != null && !isRecord(value.share)) return { ok: false, error: "Invalid share" };
  return { ok: true, deck: value as unknown as Deck };
}

export function parseDeck(raw: string): Deck {
  const parsed: unknown = JSON.parse(raw);
  const result = validateDeck(parsed);
  if (!result.ok) throw new Error(result.error);
  return result.deck;
}

/** Native `.psdeck` JSON, or a p2p/private-link wrapper `{ deck, title }`. */
export function parseDeckFile(raw: string): Deck {
  const parsed: unknown = JSON.parse(raw);
  if (parsed && typeof parsed === "object" && "deck" in parsed && (parsed as { deck?: unknown }).deck) {
    const wrap = parsed as { deck: Deck; title?: string };
    const deck = parseDeck(serializeDeck(wrap.deck));
    if (typeof wrap.title === "string" && wrap.title.trim()) deck.title = wrap.title.trim().slice(0, 200);
    return deck;
  }
  return parseDeck(raw);
}

export function serializeDeck(deck: Deck): string {
  return JSON.stringify(deck);
}
