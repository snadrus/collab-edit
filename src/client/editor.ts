import { commandsToDelta, deltaToCommands, type Command } from "../shared/commands.ts";
import { type Role } from "../shared/access.ts";
import { type CaseMode, caseDelta } from "../shared/case.ts";
import { type Attrs, type Delta, CELL, EMBED, compose, isBreak, isNoop, transformPosition } from "../shared/delta.ts";
import { applyReplacement, findRanges, regexOk } from "../shared/find.ts";
import { columnGap, insertSectionDelta, setColumnOptionsDelta, setColumnsDelta, type SectionKind } from "../shared/section.ts";
import {
  type CharStyle,
  type Doc,
  type Heading,
  type Align,
  type ListKind,
  BULLET_GLYPHS,
  chipLabel,
  docIsSigned,
  insertedLength,
  paraBounds,
  paragraphStyle,
  applyDoc,
  plainText,
  restoreDoc,
  splice,
  voteMap,
  type Snapshot,
} from "../shared/doc.ts";
import { ClientSync } from "../shared/engine.ts";
import { hexAlpha } from "../shared/palette.ts";
import { caretColor, selectionColor } from "../shared/presence.ts";
import { moveParagraphDelta, moveSliceDelta } from "../shared/edit.ts";
import { replaceDelta, styleToAttrs } from "../shared/replace.ts";
import { DEFAULT_SUBS, autocorrectSpan } from "../shared/spell.ts";
import { type Thread } from "../shared/threads.ts";
import { acceptDelta, deletionDelta, deltaSets, rejectDelta, suggestionSpans, type SuggestionMeta, withSuggestion } from "../shared/suggest.ts";
import { assignBookmarks, bookmarkAt, bookmarkId, headingsOf, insertTocDelta, updateTocDelta } from "../shared/toc.ts";
import { bibliographyLines, citeLabel } from "../shared/tools.ts";
import { addColumnDelta, addRowDelta, insertTableDelta, mergeCellsDelta, parseMerges, removeColumnDelta, removeRowDelta, tableAt, tableRowAt, unmergeCellsDelta } from "../shared/table.ts";
import { spellHits, spellSuggestions, dictReady } from "./dict.ts";
import { headingAnnouncement, markAnnouncement, renderScreenReader, screenReaderPref, speak, storeScreenReader } from "./screen-reader.ts";
import { caretBox, contentWidth, drawPage, hitTest, imageBox, layoutDoc, markerHit, onNeedPaint, pageSize, viewFit, PAGE_H, PAGE_W, setImageDraft, setLayoutRange, signatureChipRect, stackOffset, type Layout } from "./layout.ts";
import { type Tab, FIRST_TAB_ID, tabAt, addTabDelta, deleteTabDelta, moveTabDelta, newTabId, renameTabDelta, tabRange, tabsOf, tocOf } from "../shared/tabs.ts";
import { clipboardToDelta } from "./paste.ts";
import { type ImageData, imageSources, loadImages } from "./images.ts";

export interface RemoteCaret {
  sid: string;
  name: string;
  color: string;
  anchor: number;
  head: number;
  /** Peer's wallet, when it shares one (ProvenPerson @-mention suggestions). */
  addr?: string;
}

export interface EditorHooks {
  onOutbound: () => void;
  onChange: () => void;
  onSelection: () => void;
  onCommand?: (name: string) => void;
  onAt?: (query: string | null) => void;
  atKey?: (e: KeyboardEvent) => boolean;
  onEmbed?: (index: number) => void;
  onPaint?: () => void;
  onContext?: (clientX: number, clientY: number, index: number) => void;
  onSuggestion?: (meta: SuggestionMeta) => void;
  onMargin?: (which: "header" | "footer") => void;
}

export type EditMode = "edit" | "suggest" | "view";

const TYPE_KEYS = ["b", "i", "u", "strike", "sup", "sub", "sc", "font", "size", "color", "hl"] as const;
type MarkKey = "b" | "i" | "u" | "strike" | "sup" | "sub" | "sc";
const SIZES = [8, 9, 10, 11, 12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

const SENTINEL = ",";
const stripSentinel = (text: string): string => text.replaceAll(SENTINEL, "");

/** Lowest on-screen y of a scroller not covered by a phone keyboard or the toolbar pinned above it. */
function hexColor(value: string): string | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec((value || "").trim());
  return match ? "#" + match[1].toLowerCase() : null;
}

function visibleBottom(s: DOMRect): number {
  let bottom = s.bottom;
  const vv = window.visualViewport;
  if (vv) bottom = Math.min(bottom, vv.offsetTop + vv.height);
  const pinned = document.body.classList.contains("phone-editing") ? document.querySelector(".toolbar") : null;
  if (pinned) bottom = Math.min(bottom, pinned.getBoundingClientRect().top);
  return bottom;
}

export class Editor {
  sync: ClientSync;
  anchor = 0;
  head = 0;
  private navChord: "next" | "prev" | null = null;
  private tableChord = false;
  private selectNoneArmed = false;
  remotes = new Map<string, RemoteCaret>();
  typing: CharStyle = {};
  color: string;
  ready = false;
  hooks: EditorHooks;
  pagesEl: HTMLElement;
  overlay: HTMLElement;
  input: HTMLElement;
  localCaret: HTMLElement;
  layout: Layout = { lines: [], pages: 1, notes: [], gutters: [] };
  measure: CanvasRenderingContext2D;
  zoom = 1;
  name = "Guest";
  threads: Thread[] = [];
  suggestions: SuggestionMeta[] = [];
  mode: EditMode = "edit";
  formatPaint: Attrs | null = null;
  atMark: number | null = null;
  findQuery = "";
  findIndex = 0;
  findRegex = false;
  findCase = false;
  findError = false;
  findMatches: { start: number; end: number }[] = [];
  role: Role = "edit";
  contentCid = "";
  anchorLock = false;
  hoverSid: string | null = null;
  flashSid: string | null = null;
  preview: Doc | null = null;
  previewMarks: { start: number; end: number; color: string }[] = [];
  /** Set while a suggestion preview is showing, so version history can use preview on its own. */
  previewSuggest: "accept" | "reject" | null = null;
  invisibles = false;
  /** Tools > Line numbers. A view preference; it is not stored in the document. */
  lineNumbers = false;
  /** Offscreen document mirror for screen readers. On until the reader turns it off. */
  screenReader = screenReaderPref();
  autocorrect = true;
  subs: Record<string, string> = { ...DEFAULT_SUBS };
  personal = new Set<string>();
  ignored = new Set<string>();
  dropAt: number | null = null;
  /** Document tab in view (Docs-style tabs: one body per tab, shown one at a time). */
  tabId = FIRST_TAB_ID;
  /** Where the current tab began last time, to pick a neighbour if a peer deletes it. */
  private tabFrom = 0;
  private composing = false;
  private compStart = 0;
  private compEnd = 0;
  private compLive = false;
  private ignoreInput = false;
  private dragging = false;
  private moving = false;
  private dragOrigin: { x: number; y: number; anchor: number; head: number; index: number } | null = null;
  private raf = 0;
  private dropCaret!: HTMLElement;
  private handleStart!: HTMLElement;
  private handleEnd!: HTMLElement;
  /** Ignore leftover mouse events after a touch gesture (Chrome synthesizes them ~300ms later). */
  private ignoreMouseUntil = 0;
  private touchDownAt = -1e9;
  private pendingLong: (() => void) | null = null;
  private lastTap: { t: number; x: number; y: number; index: number } | null = null;
  private longPress: number | null = null;
  private handleEdge: "anchor" | "head" | null = null;
  private spellKey = "";
  private spellCache: { start: number; end: number; word: string }[] = [];
  private openSug: string | null = null;
  private resize: { index: number; x: number; y: number; w: number; h: number; rot: number; corner: string; ar?: number } | null = null;

  constructor(sid: string, pagesEl: HTMLElement, overlay: HTMLElement, input: HTMLElement, color: string, hooks: EditorHooks) {
    this.sync = new ClientSync(sid);
    try {
      this.lineNumbers = localStorage.getItem("fipen:line-numbers") === "1";
    } catch { /* private mode */ }
    this.pagesEl = pagesEl;
    this.overlay = overlay;
    this.input = input;
    this.color = color;
    this.hooks = hooks;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    this.measure = ctx;
    this.localCaret = document.createElement("div");
    this.localCaret.className = "local-caret";
    this.overlay.appendChild(this.localCaret);
    this.dropCaret = document.createElement("div");
    this.dropCaret.className = "local-caret drop-caret";
    this.dropCaret.hidden = true;
    this.overlay.appendChild(this.dropCaret);
    this.handleStart = this.makeHandle("start");
    this.handleEnd = this.makeHandle("end");
    onNeedPaint(() => this.render());
    this.bindInput();
    this.bindPointer();
    this.bindTouch();
    this.render();
  }

  get doc(): Doc {
    return this.sync.doc;
  }

  getText(): string {
    return plainText(this.doc);
  }

  dirty(): boolean {
    return !!(this.sync.inflight || this.sync.pending || this.sync.outbound);
  }

  load(snapshot: Snapshot, rev: number): void {
    this.preview = null;
    this.previewMarks = [];
    this.sync.reset(restoreDoc(snapshot), rev);
    this.anchor = 0;
    this.head = 0;
    this.remotes.clear();
    this.sampleTyping();
    this.ready = true;
    this.paint();
  }

  showPreview(doc: Doc, marks: { start: number; end: number; color: string }[]): void {
    this.previewSuggest = null;
    this.preview = doc;
    this.previewMarks = marks;
    this.paint();
  }

  exitPreview(): void {
    if (!this.preview) return;
    this.preview = null;
    this.previewMarks = [];
    this.previewSuggest = null;
    this.paint();
  }

  /** Show the document as it would look after accepting or rejecting every suggestion. Nothing is saved. */
  previewResolved(accept: boolean): boolean {
    if (this.role !== "edit") return false;
    const ids = [...new Set(this.suggestionCards().map((card) => card.id))];
    if (!ids.length) return false;
    let doc = this.doc;
    for (const id of ids) {
      const delta = accept ? acceptDelta(doc, id) : rejectDelta(doc, id);
      if (delta) doc = applyDoc(doc, delta);
    }
    this.showPreview(doc, []);
    this.previewSuggest = accept ? "accept" : "reject";
    if (this.screenReader) speak(accept ? "Preview of accepting every suggestion" : "Preview of rejecting every suggestion");
    return true;
  }

  /** Replace the live document with `target` as one undoable forward revision. */
  replaceDocument(target: Doc): void {
    const live = this.doc;
    this.exitPreview();
    const delta = replaceDelta(live, target);
    this.localDelta(delta, 0);
  }

  reveal(sid: string): void {
    const remote = this.remotes.get(sid);
    const index = this.clamp(remote ? remote.head : this.head);
    this.flashSid = sid;
    window.setTimeout(() => {
      if (this.flashSid === sid) {
        this.flashSid = null;
        this.syncFlags();
      }
    }, 2200);
    const box = caretBox(this.layout, index);
    const top = stackOffset(box.page, box.y);
    const scroller = this.pagesEl.closest("#scroll") as HTMLElement | null;
    if (scroller) scroller.scrollTop = Math.max(0, top - 120);
    this.syncFlags();
  }

  syncFlags(): void {
    for (const el of this.overlay.querySelectorAll<HTMLElement>(".remote-caret")) {
      const on = el.dataset.sid === this.hoverSid || el.dataset.sid === this.flashSid;
      el.classList.toggle("show-flag", on);
    }
  }

  leftIndent(): number {
    return paragraphStyle(this.doc, this.head).ind || 0;
  }

  styleAt(index: number): CharStyle {
    return this.doc.styles[Math.max(0, Math.min(index, this.doc.styles.length - 1))] || {};
  }

  setRemote(c: RemoteCaret): void {
    if (c.sid === this.sync.sid) return;
    this.remotes.set(c.sid, c);
    this.render();
  }

  removeRemote(sid: string): void {
    this.remotes.delete(sid);
    this.render();
  }

  applyRemote(delta: Delta, sid: string, rev: number, reqId?: number): void {
    const wasVisible = this.caretVisible();
    const applied = this.sync.ingestRemote(delta, sid, rev, reqId);
    if (wasVisible && applied) this.revealPending = true;
    if (applied) {
      this.shiftOwn(applied);
      this.shiftRemotes(applied);
    }
    this.clampCarets();
    this.hooks.onOutbound();
    this.hooks.onChange();
    this.render();
    this.queueCaretCheck("remote op");
  }

  ack(reqId: number, assigned: number | null, serverRev: number): void {
    this.sync.ack(reqId, assigned, serverRev);
    this.hooks.onOutbound();
    this.hooks.onChange();
  }

  focus(): void {
    this.input.focus({ preventScroll: true });
  }

  setSelection(anchor: number, head: number): void {
    this.anchor = this.clamp(anchor);
    this.head = this.clamp(head);
    this.sampleTyping();
    this.syncMirror();
    this.focus();
    this.render();
    this.hooks.onSelection();
  }

  toggleScreenReader(force?: boolean): boolean {
    this.screenReader = force == null ? !this.screenReader : force;
    storeScreenReader(this.screenReader);
    this.syncMirror();
    const box = document.querySelector("#sr-support") as HTMLInputElement | null;
    if (box) box.checked = this.screenReader;
    speak(this.screenReader ? "Screen reader support on" : "Screen reader support off");
    this.hooks.onChange();
    return this.screenReader;
  }

  private syncMirror(): void {
    const root = document.querySelector("#sr-mirror") as HTMLElement | null;
    if (!root) return;
    renderScreenReader(root, this.preview ?? this.doc, this.anchor, this.head, this.screenReader);
  }

  undo(): void {
    if (!this.canEdit()) return;
    if (!this.sync.undo()) return;
    if (this.sync.lastDelta) this.caretToChange(this.sync.lastDelta);
    this.clampCarets();
    this.sampleTyping();
    this.afterEdit();
  }

  redo(): void {
    if (!this.canEdit()) return;
    if (!this.sync.redo()) return;
    if (this.sync.lastDelta) this.caretToChange(this.sync.lastDelta);
    this.clampCarets();
    this.sampleTyping();
    this.afterEdit();
  }

  /** Replace the live composing word (from compositionstart) with `text`. */
  private composeTo(text: string): void {
    if (!this.canEdit()) return;
    const lo = this.clamp(this.compStart);
    const hi = Math.max(lo, this.clamp(this.compEnd));
    if (this.compLive && hi > lo && this.doc.text.slice(lo, hi) === text) return;
    if (!text && hi === lo) return;
    const ops = text ? this.opsForString(text) : [];
    this.sync.local(splice(lo, hi, ops, this.doc.text.length));
    this.compLive = true;
    this.compEnd = this.clamp(lo + insertedLength(ops));
    this.anchor = this.compEnd;
    this.head = this.compEnd;
    this.sampleTyping();
    this.afterEdit();
  }

  insertText(text: string): void {
    if (!this.canEdit()) return;
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    if (!text) {
      if (lo !== hi) this.deleteRange(lo, hi);
      return;
    }
    const ops = this.opsForString(text);
    const delta = splice(lo, hi, ops, this.doc.text.length);
    // A new "@" always starts a new query (an earlier one with no matches used to keep the menu shut for the rest of the doc).
    const opening = text === "@";
    this.sync.local(delta);
    const at = this.clamp(lo + insertedLength(ops));
    this.anchor = at;
    this.head = at;
    if (opening) this.atMark = lo;
    this.maybeAutocorrect();
    if (text === " ") this.maybeAutolist();
    this.sampleTyping();
    this.afterEdit();
  }

  pastePlain(text: string): void {
    this.queueCaretCheck("paste");
    this.paste("", text);
  }

  paste(html: string, plain: string): void {
    this.queueCaretCheck("paste");
    if (!this.canEdit()) return;
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    let delta = clipboardToDelta(html, plain, lo, hi, this.doc.text.length, lo > 0 ? this.doc.text[lo - 1] : "\n");
    if (this.mode === "suggest") delta = withSuggestion(delta, this.ensureOpenSug());
    this.sync.local(delta);
    const at = this.clamp(lo + insertedLength(delta.ops));
    this.anchor = at;
    this.head = at;
    this.sampleTyping();
    this.afterEdit();
  }

  toggleMark(key: MarkKey): void {
    const other = key === "sup" ? "sub" : key === "sub" ? "sup" : null;
    if (this.anchor === this.head) {
      if (this.typing[key]) delete this.typing[key];
      else {
        this.typing[key] = true;
        if (other) delete this.typing[other];
      }
      if (this.screenReader) speak(markAnnouncement(key, !!this.typing[key]));
      this.hooks.onChange();
      return;
    }
    const on = this.rangeAll(key);
    const patch: Attrs = { [key]: on ? null : true };
    if (other && !on) patch[other] = null;
    this.applyText(patch);
    if (this.screenReader) speak(markAnnouncement(key, !on));
  }

  setTextAttr(attrs: Attrs): void {
    if (this.anchor === this.head) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) delete (this.typing as Record<string, unknown>)[k];
        else (this.typing as Record<string, unknown>)[k] = v;
      }
      this.hooks.onChange();
      return;
    }
    this.applyText(attrs);
  }

  setParagraph(patch: Attrs): void {
    if (!this.canEdit()) return;
    const indices = this.paragraphBreaks();
    if (!indices.length) return;
    const delta = this.patchIndices(indices, patch);
    this.sync.local(delta);
    this.sampleTyping();
    this.afterEdit();
  }

  setHeading(h: Heading): void {
    this.setParagraph({ h, size: null });
    if (this.screenReader) speak(headingAnnouncement(h));
  }

  setAlign(align: Align): void {
    this.setParagraph({ align });
  }

  /** Paragraph attributes at a position (test API). */
  paraAt(index: number): ReturnType<typeof paragraphStyle> {
    return paragraphStyle(this.doc, index);
  }

  toggleList(kind: ListKind): void {
    const para = paragraphStyle(this.doc, this.head);
    const patch: { list: ListKind | null; lv: number | null; ls: null; bu?: null } =
      para.list === kind ? { list: null, lv: null, ls: null } : { list: kind, lv: para.lv || 0, ls: null };
    if (para.bu) patch.bu = null;
    this.setParagraph(patch);
  }

  /** Use a custom bullet, or the default disc when glyph is "•". */
  setBulletGlyph(glyph: string): void {
    if (!this.canEdit()) return;
    if (!(BULLET_GLYPHS as readonly string[]).includes(glyph)) return;
    const para = paragraphStyle(this.doc, this.head);
    this.setParagraph({ list: "bullet", lv: para.lv || 0, ls: null, bu: glyph === "•" ? null : glyph });
    if (this.screenReader) speak("Bullet " + glyph);
  }

  /** Start this numbered item at `start`, or continue from the item above when start is null. */
  setListStart(start: number | null): void {
    if (!this.canEdit()) return;
    const end = paraBounds(this.doc, this.head).end;
    const para = paragraphStyle(this.doc, this.head);
    if (start == null) {
      this.localDelta(this.patchIndices([end], { ls: null }), this.head);
      return;
    }
    const n = Math.max(1, Math.min(999, Math.round(start)));
    const patch: Attrs = para.list === "numbered" ? { ls: n } : { list: "numbered", lv: para.lv || 0, ls: n };
    this.localDelta(this.patchIndices([end], patch), this.head);
  }

  listMarkers(): string[] {
    return this.layout.lines.filter((line) => line.hard && line.marker).map((line) => line.marker as string);
  }

  setRole(role: Role): void {
    this.role = role;
    if (role === "view") this.mode = "view";
    else if (role === "comment" && this.mode === "edit") this.mode = "suggest";
    this.hooks.onChange();
  }

  clearFormatting(): void {
    const wipe: Attrs = { b: null, i: null, u: null, strike: null, sup: null, sub: null, sc: null, font: null, size: null, color: null, hl: null, link: null };
    if (this.anchor !== this.head) this.applyText(wipe);
    this.setParagraph({ h: "normal", align: "left", list: null, lv: null, ls: null, bu: null, lh: null, sb: null, sa: null, ind: null, ir: null, fi: null, hr: null, check: null });
    this.typing = {};
  }

  /** Cursor integrity: how often the drawn caret was checked against the model, and how often they disagreed. */
  caretStats = { checks: 0, mismatches: 0, last: "" };
  #caretQueued = "";

  /** Check after the current handler finishes (and its paint), so the drawn caret is final. */
  queueCaretCheck(reason: string): void {
    if (this.#caretQueued) return;
    this.#caretQueued = reason;
    queueMicrotask(() => {
      const why = this.#caretQueued;
      this.#caretQueued = "";
      this.checkCaret(why);
    });
  }

  /**
   * The model offset (chars before the caret) must be where the caret is drawn: the caret must sit in the
   * tab on screen, the drawn caret must match the current layout, and hit-testing the drawn spot must give
   * the same offset back. On a mismatch, resync the drawn caret from the model and warn.
   */
  checkCaret(reason: string): string {
    if (this.preview || !this.layout) return "";
    this.freshLayout();
    this.caretStats.checks++;
    let problem = "";
    const tab = tabRange(this.currentTab());
    if (this.head < tab.from || this.head > tab.last) problem = `caret ${this.head} is outside the tab on screen (${tab.from}–${tab.last})`;
    else {
      const box = caretBox(this.layout, this.head);
      const left = parseFloat(this.localCaret.style.left || "NaN");
      const top = parseFloat(this.localCaret.style.top || "NaN");
      if (!(Math.abs(left - box.x) < 0.5 && Math.abs(top - stackOffset(box.page, box.y)) < 0.5)) problem = `drawn caret (${left},${top}) is stale for offset ${this.head}`;
      else {
        const back = this.clamp(hitTest(this.doc, this.layout, box.page, box.x + 0.01, box.y + box.h / 2));
        const same = back === this.head || this.doc.text.slice(Math.min(back, this.head), Math.max(back, this.head)).replace(/[\u200b\ufffc]/g, "") === "";
        if (!same) problem = `caret at offset ${this.head} is drawn where offset ${back} is`;
      }
    }
    if (!problem) return "";
    this.caretStats.mismatches++;
    this.caretStats.last = `${reason}: ${problem}`;
    console.warn("ProvenPen caret desync", { reason, problem, head: this.head, anchor: this.anchor, tab: this.tabId, mismatches: this.caretStats.mismatches });
    const w = window as unknown as { __caretStrict?: boolean; __caretErrors?: string[] };
    if (w.__caretStrict) (w.__caretErrors ??= []).push(this.caretStats.last);
    // Resync the screen from the model: show the tab that holds the caret, then redraw.
    if (this.head < tab.from || this.head > tab.last) {
      const home = tabAt(this.doc, this.head);
      this.tabId = home.id;
      this.tabFrom = home.from;
    }
    this.paint();
    return problem;
  }

  selectNone(): void {
    this.setSelection(this.head, this.head);
  }

  selectAll(): void {
    const { from, last } = tabRange(this.currentTab());
    this.setSelection(from, last);
  }

  selectedPlain(): string {
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    return this.doc.text.slice(lo, hi);
  }

  selectedHtml(): string {
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    let html = "";
    for (let i = lo; i < hi; i++) {
      const ch = this.doc.text[i];
      if (ch === "\n" || ch === "\f") {
        html += "<br>";
        continue;
      }
      const st = this.doc.styles[i] || {};
      let piece = escapeHtml(ch);
      if (st.b) piece = `<b>${piece}</b>`;
      if (st.i) piece = `<i>${piece}</i>`;
      if (st.u) piece = `<u>${piece}</u>`;
      html += piece;
    }
    return html;
  }

  markState(): {
    b: boolean;
    i: boolean;
    u: boolean;
    strike: boolean;
    sup: boolean;
    sub: boolean;
    font: string;
    size: number;
    heading: Heading;
    align: Align;
    list: ListKind | "";
    lh: number;
    hl: string;
  } {
    const para = paragraphStyle(this.doc, this.head);
    const collapsed = this.anchor === this.head;
    const probe = collapsed ? this.typing : this.doc.styles[Math.min(this.anchor, this.doc.text.length - 1)] || {};
    const heading = (para.h || "normal") as Heading;
    const size = (collapsed ? this.typing.size : probe.size) || headPt(heading);
    return {
      b: collapsed ? !!this.typing.b : this.rangeAll("b"),
      i: collapsed ? !!this.typing.i : this.rangeAll("i"),
      u: collapsed ? !!this.typing.u : this.rangeAll("u"),
      strike: collapsed ? !!this.typing.strike : this.rangeAll("strike"),
      sup: collapsed ? !!this.typing.sup : this.rangeAll("sup"),
      sub: collapsed ? !!this.typing.sub : this.rangeAll("sub"),
      font: (collapsed ? this.typing.font : probe.font) || "Open Sans",
      size,
      heading,
      align: para.align || "left",
      list: para.list || "",
      lh: para.lh || 1.15,
      hl: (typeof probe.hl === "string" ? probe.hl : "") || "",
    };
  }

  render(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.paint();
    });
  }

  /** Phones only: Gboard reads the hidden input as the text before the caret (see resetInput). */
  private readonly sentinel = typeof matchMedia === "function" && navigator.maxTouchPoints > 0 && matchMedia("(hover: none)").matches;

  private startsSentence(): boolean {
    const tab = this.currentTab();
    const at = Math.min(this.anchor, this.head);
    if (at <= tab.from) return true;
    const before = this.doc.text.slice(Math.max(tab.from, at - 4), at);
    return /\n$/.test(before) || /[.!?]["')\]]?\s+$/.test(before);
  }

  /**
   * Empty the hidden input after text is taken from it. On phones it is left holding one zero-width
   * character mid-sentence: an empty field makes the keyboard capitalize Every Word.
   */
  private resetInput(): void {
    const want = this.sentinel && !this.startsSentence() ? SENTINEL : "";
    const input = this.input;
    if (input.textContent !== want || (want && input.childNodes.length !== 1)) {
      this.ignoreInput = true;
      input.textContent = want;
      this.ignoreInput = false;
    }
    const sel = window.getSelection();
    if (want && document.activeElement === input && sel && (sel.anchorNode !== input.firstChild || sel.anchorOffset !== want.length || !sel.isCollapsed)) {
      sel.collapse(input.firstChild, want.length);
    }
  }

  private syncAutocap(): void {
    if (this.composing || !this.sentinel) return;
    this.resetInput();
  }

  /** Lay out now if a paint is queued, so caret math never reads lines from before the last edit. */
  private freshLayout(): void {
    if (!this.raf) return;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.paint();
  }

  paint(): void {
    this.syncAutocap();
    this.syncMirror();
    const doc = this.preview ?? this.doc;
    if (this.preview) setLayoutRange(null);
    else {
      const tab = this.currentTab();
      setLayoutRange({ from: tab.from, to: tab.end });
    }
    this.layout = layoutDoc(doc, this.measure);
    const pages = this.layout.pages;
    while (this.pagesEl.childElementCount < pages) {
      const page = document.createElement("div");
      page.className = "page";
      const canvas = document.createElement("canvas");
      page.appendChild(canvas);
      this.pagesEl.appendChild(page);
    }
    while (this.pagesEl.childElementCount > pages) this.pagesEl.lastElementChild?.remove();
    const dpr = window.devicePixelRatio || 1;
    const ranges = this.selectionRanges();
    for (let p = 0; p < pages; p++) {
      const page = this.pagesEl.children[p] as HTMLElement;
      page.dataset.page = String(p);
      const box = pageSize();
      page.style.width = box.w + "px";
      page.style.height = box.h + "px";
      const canvas = page.querySelector("canvas") as HTMLCanvasElement;
      canvas.width = Math.floor(box.w * dpr);
      canvas.height = Math.floor(box.h * dpr);
      canvas.style.width = box.w + "px";
      canvas.style.height = box.h + "px";
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawPage(ctx, doc, this.layout, p, ranges, this.colorMap(), {
        spell: this.preview ? [] : this.spellSpans(doc),
        invisibles: this.invisibles && !this.preview,
        suggest: this.suggestColors(),
        lineNumbers: this.lineNumbers && !this.preview,
      });
    }
    this.placeCarets();
    if (this.revealPending) {
      this.revealPending = false;
      this.doReveal();
    }
    this.hooks.onPaint?.();
  }

  private colorMap(): Record<string, string> {
    const colors: Record<string, string> = { [this.sync.sid]: this.color };
    for (const remote of this.remotes.values()) colors[remote.sid] = remote.color;
    for (const thread of this.threads) colors[thread.sid] = thread.color;
    return colors;
  }

  private selectionRanges(): { start: number; end: number; color: string }[] {
    const ranges: { start: number; end: number; color: string }[] = [];
    if (this.preview) {
      for (const mark of this.previewMarks) ranges.push({ start: mark.start, end: mark.end, color: hexAlpha(mark.color, 0.38) });
      return ranges;
    }
    this.findMatches.forEach((m, n) => {
      ranges.push({ start: m.start, end: m.end, color: n === this.findIndex ? "rgba(255,167,38,0.55)" : "rgba(255,235,59,0.45)" });
    });
    for (const thread of this.threads) {
      if (thread.resolved) continue;
      for (const span of this.commentSpans(thread.id)) {
        ranges.push({ start: span.start, end: span.end, color: hexAlpha(thread.color, 0.28) });
      }
    }
    for (const remote of this.remotes.values()) {
      if (remote.anchor === remote.head) continue;
      ranges.push({
        start: Math.min(remote.anchor, remote.head),
        end: Math.max(remote.anchor, remote.head),
        color: selectionColor(false, remote.color),
      });
    }
    if (this.anchor !== this.head) {
      ranges.push({ start: Math.min(this.anchor, this.head), end: Math.max(this.anchor, this.head), color: selectionColor(true, this.color) });
    }
    return ranges;
  }

  private placeCarets(): void {
    const local = caretBox(this.layout, this.head);
    this.localCaret.style.left = local.x + "px";
    this.localCaret.style.top = stackOffset(local.page, local.y) + "px";
    this.localCaret.style.height = local.h + "px";
    this.localCaret.style.background = caretColor(true, this.color);
    this.localCaret.style.opacity = this.preview ? "0" : "";
    this.placeSelHandles();
    if (this.dropAt == null || this.preview) this.dropCaret.hidden = true;
    else {
      const drop = caretBox(this.layout, this.dropAt);
      this.dropCaret.hidden = false;
      this.dropCaret.style.left = drop.x + "px";
      this.dropCaret.style.top = stackOffset(drop.page, drop.y) + "px";
      this.dropCaret.style.height = drop.h + "px";
      this.dropCaret.style.background = caretColor(true, this.color);
    }
    for (const el of [...this.overlay.querySelectorAll(".remote-caret")]) el.remove();
    if (this.preview) return;
    const inView = tabRange(this.currentTab());
    for (const remote of this.remotes.values()) {
      // A peer in another tab has no caret on this page.
      if (remote.head < inView.from || remote.head > inView.last) continue;
      const box = caretBox(this.layout, this.clamp(remote.head));
      const flag = document.createElement("div");
      flag.className = "remote-caret";
      flag.dataset.sid = remote.sid;
      if (remote.sid === this.hoverSid || remote.sid === this.flashSid) flag.classList.add("show-flag");
      flag.style.left = box.x + "px";
      flag.style.top = stackOffset(box.page, box.y) + "px";
      flag.style.height = box.h + "px";
      flag.style.background = caretColor(false, remote.color);
      const name = document.createElement("div");
      name.className = "remote-flag";
      name.textContent = remote.name || "Guest";
      name.style.background = remote.color;
      flag.appendChild(name);
      if (remote.anchor !== remote.head) flag.dataset.selection = "1";
      flag.addEventListener("mouseenter", () => {
        this.hoverSid = remote.sid;
        this.syncFlags();
      });
      flag.addEventListener("mouseleave", () => {
        if (this.hoverSid === remote.sid) this.hoverSid = null;
        this.syncFlags();
      });
        this.overlay.appendChild(flag);
    }
    this.placeImageFrame();
  }

  private bindInput(): void {
    const input = this.input;
    input.addEventListener("keydown", (ev) => {
      this.onKey(ev as KeyboardEvent);
      this.queueCaretCheck("key " + (ev as KeyboardEvent).key);
    });
    input.addEventListener("input", (ev) => {
      if (this.preview) {
        input.textContent = "";
        return;
      }
      if (this.composing && !this.ignoreInput && this.canEdit()) {
        // Android keyboards (Gboard) compose every word: the field must keep the composing text or the
        // IME restarts the word on each key and nothing reaches the doc. Show the word live instead.
        this.composeTo(stripSentinel(input.textContent || ""));
        return;
      }
      if (this.ignoreInput || this.composing || !this.canEdit()) {
        this.resetInput();
        return;
      }
      const text = stripSentinel(input.textContent || "");
      const kind = (ev as InputEvent).inputType || "";
      if (!text) {
        // A phone keyboard deleted the context character instead of sending a Backspace key.
        if (this.sentinel && kind.startsWith("deleteContent")) {
          if (kind === "deleteContentForward") this.delKey();
          else this.backspace();
          this.resetInput();
        }
        return;
      }
      this.resetInput();
      this.insertText(text);
      this.queueCaretCheck("input");
    });
    input.addEventListener("focus", () => {
      if (this.sentinel && !this.composing) this.resetInput();
    });
    input.addEventListener("compositionstart", () => {
      this.composing = true;
      this.compStart = Math.min(this.anchor, this.head);
      this.compEnd = Math.max(this.anchor, this.head);
      this.compLive = false;
    });
    input.addEventListener("compositionend", (ev) => {
      this.composing = false;
      const text = stripSentinel((ev as CompositionEvent).data ?? input.textContent ?? "");
      if (this.compLive) {
        // The word is already in the doc; swap in the final text (the keyboard may have corrected it).
        this.composeTo(text);
        this.compLive = false;
        if (text) this.maybeAutocorrect();
      } else if (text) this.insertText(text);
      this.resetInput();
    });
    input.addEventListener("paste", (ev) => {
      if (this.preview || !this.canEdit()) {
        ev.preventDefault();
        return;
      }
      const e = ev as ClipboardEvent;
      e.preventDefault();
      if (e.clipboardData && this.takeImages(e.clipboardData, null)) return;
      const html = e.clipboardData?.getData("text/html") || "";
      const plain = e.clipboardData?.getData("text/plain") || "";
      this.paste(html, plain);
    });
    input.addEventListener("copy", (ev) => this.onCopy(ev as ClipboardEvent, false));
    input.addEventListener("cut", (ev) => this.onCopy(ev as ClipboardEvent, true));
  }

  private makeHandle(which: "start" | "end"): HTMLElement {
    const el = document.createElement("div");
    el.className = "sel-handle " + which;
    el.dataset.testid = "sel-handle-" + which;
    el.hidden = true;
    this.overlay.appendChild(el);
    return el;
  }

  private phoneTouch(): boolean {
    return typeof matchMedia === "function" && navigator.maxTouchPoints > 0 && (matchMedia("(hover: none)").matches || window.innerWidth <= 640);
  }

  private placeSelHandles(): void {
    const show = this.phoneTouch() && !this.preview && this.anchor !== this.head;
    this.handleStart.hidden = !show;
    this.handleEnd.hidden = !show;
    if (show) this.localCaret.style.opacity = "0";
    if (!show) return;
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    const a = caretBox(this.layout, lo);
    const b = caretBox(this.layout, hi);
    const place = (el: HTMLElement, box: { page: number; x: number; y: number; h: number }, edge: "anchor" | "head") => {
      el.dataset.edge = edge;
      el.style.left = box.x + "px";
      el.style.top = stackOffset(box.page, box.y + box.h) + "px";
    };
    const loEdge: "anchor" | "head" = this.anchor <= this.head ? "anchor" : "head";
    place(this.handleStart, a, loEdge);
    place(this.handleEnd, b, loEdge === "anchor" ? "head" : "anchor");
  }

  private indexAtClient(clientX: number, clientY: number): number | null {
    const pageEl = this.pageFromPoint(clientX, clientY);
    if (!pageEl) return null;
    return this.indexFromEvent({ clientX, clientY } as MouseEvent, pageEl, Number(pageEl.dataset.page || 0));
  }

  private clearLongPress(): void {
    this.pendingLong = null;
    if (this.longPress != null) {
      clearTimeout(this.longPress);
      this.longPress = null;
    }
  }

  /**
   * Phone/touch selection. Chrome Android does not fire a useful dblclick or give drag-selection
   * via mouse events, and it has no native selection handles on a canvas document, so this path
   * owns tap, double-tap, long-press, and the handles. Mouse handling is unchanged.
   */
  private bindTouch(): void {
    const touch = (ev: PointerEvent) => ev.pointerType === "touch" || ev.pointerType === "pen";
    this.pagesEl.addEventListener("pointerdown", (ev) => {
      if (!touch(ev) || this.preview || ev.button) return;
      this.clearLongPress();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const startIndex = this.indexAtClient(startX, startY);
      this.touchDownAt = performance.now();
      const selectWord = () => {
        this.clearLongPress();
        const idx = this.indexAtClient(startX, startY) ?? startIndex;
        if (idx == null) return;
        const [a, b] = wordBounds(this.doc, idx);
        this.anchor = a;
        this.head = b;
        this.ignoreMouseUntil = performance.now() + 1500;
        this.sampleTyping();
        this.render();
        this.hooks.onSelection();
      };
      this.pendingLong = selectWord;
      this.longPress = window.setTimeout(selectWord, 500);
      const move = (e: PointerEvent) => {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 12) this.clearLongPress();
      };
      const up = (e: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        const held = this.longPress != null;
        this.clearLongPress();
        if (!held) return; // long-press already selected the word
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 12) return;
        const idx = this.indexAtClient(e.clientX, e.clientY) ?? startIndex;
        if (idx == null) return;
        const now = performance.now();
        const prev = this.lastTap;
        const dbl = prev && now - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 28;
        this.lastTap = { t: now, x: e.clientX, y: e.clientY, index: idx };
        if (dbl) {
          const [a, b] = wordBounds(this.doc, idx);
          this.anchor = a;
          this.head = b;
          this.lastTap = null; // a third tap must not chain into another double-tap
          this.ignoreMouseUntil = now + 1500;
          this.sampleTyping();
          this.render();
          this.hooks.onSelection();
          return;
        }
        const lo = Math.min(this.anchor, this.head);
        const hi = Math.max(this.anchor, this.head);
        if (hi > lo && idx >= lo && idx <= hi) {
          this.anchor = idx;
          this.head = idx;
          this.ignoreMouseUntil = now + 1500;
          this.render();
          this.hooks.onSelection();
        }
        // Otherwise leave the synthesized mouse event to place the caret (and to hit images, checkboxes, chips).
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });
    const onHandle = (ev: PointerEvent) => {
      const h = (ev.target as HTMLElement | null)?.closest(".sel-handle") as HTMLElement | null;
      if (!h || !touch(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.clearLongPress();
      this.handleEdge = (h.dataset.edge === "anchor" ? "anchor" : "head");
      this.ignoreMouseUntil = performance.now() + 1500;
      h.setPointerCapture(ev.pointerId);
    };
    this.overlay.addEventListener("pointerdown", onHandle);
    this.overlay.addEventListener("pointermove", (ev) => {
      if (!this.handleEdge) return;
      const idx = this.indexAtClient(ev.clientX, ev.clientY);
      if (idx == null) return;
      if (this.handleEdge === "anchor") this.anchor = idx;
      else this.head = idx;
      this.render();
    });
    const endHandle = () => {
      if (!this.handleEdge) return;
      this.handleEdge = null;
      this.ignoreMouseUntil = performance.now() + 1500;
      this.hooks.onSelection();
    };
    this.overlay.addEventListener("pointerup", endHandle);
    this.overlay.addEventListener("pointercancel", endHandle);
  }

  private bindPointer(): void {
    // Never let a drop navigate the tab to the dropped file or link.
    window.addEventListener("dragover", (ev) => ev.preventDefault());
    window.addEventListener("drop", (ev) => ev.preventDefault());
    this.pagesEl.addEventListener("dragover", (ev) => {
      ev.preventDefault();
      if (this.preview || !this.canEdit()) {
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = "none";
        return;
      }
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
      const pageEl = this.pageFromPoint(ev.clientX, ev.clientY);
      if (!pageEl) return;
      const at = this.indexFromEvent(ev, pageEl, Number(pageEl.dataset.page || 0));
      if (at !== this.dropAt) {
        this.dropAt = at;
        this.render();
      }
    });
    this.pagesEl.addEventListener("dragleave", (ev) => {
      if (ev.relatedTarget && this.pagesEl.contains(ev.relatedTarget as Node)) return;
      this.dropAt = null;
      this.render();
    });
    this.pagesEl.addEventListener("drop", (ev) => {
      ev.preventDefault();
      const pageEl = this.pageFromPoint(ev.clientX, ev.clientY);
      const at = pageEl ? this.indexFromEvent(ev, pageEl, Number(pageEl.dataset.page || 0)) : this.dropAt;
      this.dropAt = null;
      this.render();
      const dt = ev.dataTransfer;
      if (!dt || this.preview || !this.canEdit()) return;
      if (this.takeImages(dt, at)) return;
      const html = dt.getData("text/html");
      const plain = dt.getData("text/plain");
      if (!html && !plain) return;
      const index = at == null ? this.head : at;
      this.anchor = index;
      this.head = index;
      this.paste(html, plain);
      this.focus();
    });
    this.pagesEl.addEventListener("mousemove", (ev) => {
      if (this.preview) return;
      const pageEl = (ev.target as HTMLElement).closest(".page") as HTMLElement | null;
      if (!pageEl) return;
      const page = Number(pageEl.dataset.page || 0);
      const point = this.pointFromEvent(ev as MouseEvent, pageEl);
      let sid: string | null = null;
      for (const remote of this.remotes.values()) {
        if (remote.anchor === remote.head) continue;
        const lo = Math.min(remote.anchor, remote.head);
        const hi = Math.max(remote.anchor, remote.head);
        const idx = hitTest(this.doc, this.layout, page, point.x, point.y);
        if (idx >= lo && idx < hi) sid = remote.sid;
      }
      if (sid !== this.hoverSid) {
        this.hoverSid = sid;
        this.syncFlags();
      }
    });
    this.pagesEl.addEventListener("mousedown", (ev) => {
      if (performance.now() < this.ignoreMouseUntil) {
        ev.preventDefault();
        return;
      }
      if (this.preview) return;
      if ((ev as MouseEvent).button !== 0) return;
      const pageEl = (ev.target as HTMLElement).closest(".page") as HTMLElement | null;
      if (!pageEl) return;
      ev.preventDefault();
      this.focus();
      const page = Number(pageEl.dataset.page || 0);
      const point = this.pointFromEvent(ev as MouseEvent, pageEl);
      const box = pageSize();
      // Phone reflow has no header/footer bands (the margin is 16px), so the first line must stay tappable.
      const bands = viewFit() == null;
      if (bands && point.y < 52) {
        this.hooks.onMargin?.("header");
        return;
      }
      if (bands && point.y > box.h - 40) {
        this.hooks.onMargin?.("footer");
        return;
      }
      const marker = markerHit(this.layout, page, point.x, point.y);
      if (marker != null && paragraphStyle(this.doc, marker).list === "check") {
        this.toggleCheck(marker);
        return;
      }
      const img = this.imageAt(page, point.x, point.y);
      if (img != null && !(ev as MouseEvent).shiftKey) {
        // Like Docs: clicking an image selects it as a one-object range, so Delete/Backspace/cut/typing act on it.
        this.anchor = img;
        this.head = img + 1;
        this.dragging = false;
        this.render();
        this.hooks.onSelection();
        if ((ev as MouseEvent).detail >= 2) this.hooks.onEmbed?.(img);
        return;
      }
      this.freshLayout();
      const idx = this.clamp(hitTest(this.doc, this.layout, page, point.x, point.y));
      const st = this.doc.styles[idx];
      if (this.doc.text[idx] === EMBED && (st?.embed === "fn" || st?.embed === "eq")) {
        this.anchor = idx;
        this.head = idx;
        this.render();
        this.hooks.onSelection();
        this.hooks.onEmbed?.(idx);
        return;
      }
      const chip = (ev as MouseEvent).shiftKey ? null : this.personChipAt(page, point.x, point.y);
      if (chip != null) {
        this.anchor = chip + 1;
        this.head = chip + 1;
        this.render();
        this.hooks.onSelection();
        this.hooks.onEmbed?.(chip);
        return;
      }
      if (this.doc.text[idx] === EMBED && st?.embed === "vote") {
        this.toggleVote(idx);
        return;
      }
      if (this.doc.text[idx] === EMBED && st?.embed === "drop") {
        this.anchor = idx;
        this.head = idx;
        this.render();
        this.hooks.onEmbed?.(idx);
        return;
      }
      if (this.doc.text[idx] === EMBED && st?.embed === "sig") {
        this.anchor = idx;
        this.head = idx;
        this.render();
        this.hooks.onSelection();
        this.hooks.onEmbed?.(idx);
        return;
      }
      if (((ev as MouseEvent).metaKey || (ev as MouseEvent).ctrlKey) && st?.link) {
        this.followLink(st.link);
        return;
      }
      if (this.atMark != null) this.closeAt();
      const lo = Math.min(this.anchor, this.head);
      const hi = Math.max(this.anchor, this.head);
      const inside = (ev as MouseEvent).detail === 1 && !(ev as MouseEvent).shiftKey && hi - lo > 0 && idx > lo && idx < hi;
      if (inside) {
        this.dragOrigin = { x: (ev as MouseEvent).clientX, y: (ev as MouseEvent).clientY, anchor: this.anchor, head: this.head, index: idx };
        this.dragging = false;
        this.moving = false;
        return;
      }
      this.dragOrigin = null;
      this.moving = false;
      this.dropAt = null;
      if ((ev as MouseEvent).detail >= 3) {
        const b = paraBounds(this.doc, idx);
        this.anchor = b.start;
        this.head = b.end;
      } else if ((ev as MouseEvent).detail === 2) {
        const [a, b] = wordBounds(this.doc, idx);
        this.anchor = a;
        this.head = b;
      } else if ((ev as MouseEvent).shiftKey) {
        this.head = idx;
      } else {
        this.anchor = idx;
        this.head = idx;
      }
      this.dragging = (ev as MouseEvent).detail === 1;
      this.sampleTyping();
      this.render();
      this.hooks.onSelection();
    });
    this.pagesEl.addEventListener("contextmenu", (ev) => {
      // Chrome Android fires contextmenu for a long-press right around our own 500ms timer: the press selects the
      // word (handles + action bar) and never also opens the desktop right-click menu.
      if (performance.now() - this.touchDownAt < 1500) {
        ev.preventDefault();
        const pending = this.pendingLong;
        if (pending) pending();
        return;
      }
      if (performance.now() < this.ignoreMouseUntil) {
        ev.preventDefault();
        return;
      }
      if (this.preview) return;
      const pageEl = (ev.target as HTMLElement).closest(".page") as HTMLElement | null;
      if (!pageEl) return;
      ev.preventDefault();
      const page = Number(pageEl.dataset.page || 0);
      const idx = this.indexFromEvent(ev as MouseEvent, pageEl, page);
      this.hooks.onContext?.((ev as MouseEvent).clientX, (ev as MouseEvent).clientY, idx);
    });
    window.addEventListener("mousemove", (ev) => {
      if (performance.now() < this.ignoreMouseUntil) return;
      if (this.resize) {
        const pageEl = this.pagesEl.querySelector(".page") as HTMLElement | null;
        const rect = pageEl?.querySelector("canvas")?.getBoundingClientRect();
        const scale = rect && rect.width ? rect.width / PAGE_W : 1;
        const dx = (ev.clientX - this.resize.x) / scale;
        const dy = (ev.clientY - this.resize.y) / scale;
        if (this.resize.corner === "rot") {
          const box = imageBox(this.layout, this.resize.index);
          if (box && rect) {
            const px = (ev.clientX - rect.left) / scale;
            const py = (ev.clientY - rect.top) / scale;
            let deg = (Math.atan2(py - (box.y + box.h / 2), px - (box.x + box.w / 2)) * 180) / Math.PI + 90;
            deg = Math.round(deg / 15) * 15;
            deg = ((deg % 360) + 360) % 360;
            this.resize = { ...this.resize, rot: deg };
            setImageDraft({ index: this.resize.index, w: this.resize.w, h: this.resize.h, rot: deg });
            this.render();
          }
          return;
        }
        const sx = this.resize.corner.includes("w") ? -1 : 1;
        const sy = this.resize.corner.includes("n") ? -1 : 1;
        const w = Math.max(24, Math.min(contentWidth(), Math.round(this.resize.w + dx * sx)));
        // Corner handles keep the aspect ratio, as in Google Docs; Shift resizes freely.
        const ar = this.resize.ar || this.resize.w / Math.max(1, this.resize.h);
        const h = ev.shiftKey ? Math.max(24, Math.min(800, Math.round(this.resize.h + dy * sy))) : Math.max(1, Math.round(w / ar));
        this.resize = { ...this.resize, x: ev.clientX, y: ev.clientY, w, h, ar: ev.shiftKey ? w / Math.max(1, h) : ar };
        setImageDraft({ index: this.resize.index, w, h, rot: this.resize.rot });
        this.render();
        return;
      }
      if (this.dragOrigin) {
        const dx = ev.clientX - this.dragOrigin.x;
        const dy = ev.clientY - this.dragOrigin.y;
        if (!this.moving && dx * dx + dy * dy > 16) this.moving = true;
        if (this.moving) {
          const pageEl = this.pageFromPoint(ev.clientX, ev.clientY);
          this.dropAt = pageEl ? this.indexFromEvent(ev, pageEl, Number(pageEl.dataset.page || 0)) : this.dropAt;
          this.render();
        }
        return;
      }
      if (!this.dragging) return;
      const pageEl = this.pageFromPoint(ev.clientX, ev.clientY);
      if (!pageEl) return;
      const page = Number(pageEl.dataset.page || 0);
      this.head = this.indexFromEvent(ev, pageEl, page);
      this.render();
    });
    window.addEventListener("mouseup", () => {
      if (performance.now() < this.ignoreMouseUntil) return;
      this.queueCaretCheck("click");
      if (this.resize) {
        const held = this.resize;
        this.resize = null;
        setImageDraft(null);
        if (held.corner === "rot") this.setImageRotation(held.index, held.rot);
        else this.setImageSize(held.index, held.w, held.h);
        return;
      }
      if (this.dragOrigin) {
        const origin = this.dragOrigin;
        const dest = this.dropAt;
        const moved = this.moving;
        this.dragOrigin = null;
        this.moving = false;
        this.dropAt = null;
        if (moved && dest != null) {
          const lo = Math.min(origin.anchor, origin.head);
          const hi = Math.max(origin.anchor, origin.head);
          const delta = moveSliceDelta(this.doc, lo, hi, dest);
          if (delta) {
            const caret = dest <= lo ? dest + (hi - lo) : dest;
            this.localDelta(delta, caret);
            return;
          }
        } else {
          this.anchor = origin.index;
          this.head = origin.index;
          this.render();
          this.hooks.onSelection();
        }
        return;
      }
      if (!this.dragging) return;
      this.dragging = false;
      if (this.formatPaint && this.anchor !== this.head) {
        this.applyText(this.formatPaint);
        this.formatPaint = null;
        this.hooks.onChange();
      }
      this.hooks.onSelection();
    });
  }

  private onKey(e: KeyboardEvent): void {
    if (this.preview) {
      e.preventDefault();
      return;
    }
    if (e.isComposing || this.composing) return;
    if (this.takeSelectNone(e)) return;
    if (this.takeNavChord(e)) return;
    if (this.takeTableChord(e)) return;
    if (this.atMark != null && this.hooks.atKey?.(e)) {
      e.preventDefault();
      return;
    }
    if (this.emacsKey(e)) return;
    if (this.handleShortcut(e)) return;
    const meta = e.metaKey || e.ctrlKey;
    const key = e.key;
    if (meta && key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (meta && key.toLowerCase() === "y") {
      e.preventDefault();
      this.redo();
      return;
    }
    if (meta && key.toLowerCase() === "a") {
      e.preventDefault();
      this.selectAll();
      return;
    }
    if (meta && key.toLowerCase() === "b") {
      e.preventDefault();
      this.toggleMark("b");
      return;
    }
    if (meta && key.toLowerCase() === "i") {
      e.preventDefault();
      this.toggleMark("i");
      return;
    }
    if (meta && key.toLowerCase() === "u") {
      e.preventDefault();
      this.toggleMark("u");
      return;
    }
    if (key === "Backspace") {
      e.preventDefault();
      this.backspace();
      return;
    }
    if (key === "Delete") {
      e.preventDefault();
      this.delKey();
      return;
    }
    if (key === "Enter") {
      e.preventDefault();
      this.insertParagraphBreak();
      return;
    }
    if (key === "Tab") {
      e.preventDefault();
      const para = paragraphStyle(this.doc, this.head);
      if (tableRowAt(this.doc, this.head)) this.moveCell(e.shiftKey ? -1 : 1);
      else if (para.list) this.indent(e.shiftKey ? -1 : 1);
      else this.insertText("\t");
      return;
    }
    if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown" || key === "Home" || key === "End" || key === "PageUp" || key === "PageDown") {
      e.preventDefault();
      this.move(key, e.shiftKey, meta);
    }
  }

  /**
   * Emacs / macOS Cocoa text bindings (Ctrl, never Cmd): A/E line start/end, B/F char, P/N line, D/H delete, K kill, Y yank.
   * On by default on Mac, where Docs and every native text field honour them; elsewhere Ctrl is the command key, so opt-in.
   */
  emacsKeys = defaultEmacsKeys();
  private killRing = "";

  private emacsKey(e: KeyboardEvent): boolean {
    if (!this.emacsKeys || !e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key.toLowerCase();
    const shift = e.shiftKey;
    const nav: Record<string, string> = { a: "Home", e: "End", b: "ArrowLeft", f: "ArrowRight", p: "ArrowUp", n: "ArrowDown" };
    if (nav[k]) this.move(nav[k], shift, false);
    else if (shift) return false;
    else if (k === "d") this.delKey();
    else if (k === "h") this.backspace();
    else if (k === "k") {
      const from = this.head;
      const lineEnd = this.doc.text.indexOf("\n", from);
      let end = lineEnd < 0 ? this.doc.text.length - 1 : lineEnd;
      if (end === from) end = from + 1;
      end = Math.min(end, tabRange(this.currentTab()).last);
      if (end <= from) return (e.preventDefault(), true);
      this.killRing = this.doc.text.slice(from, end);
      this.anchor = from;
      this.head = from;
      this.deleteRange(from, end);
    } else if (k === "y") {
      if (this.killRing) this.insertText(this.killRing);
    } else return false;
    e.preventDefault();
    return true;
  }

  /** Scroll the caret into view after this paint: "near" scrolls the minimum (with margin), centering when the jump lands far off-screen. */
  private revealPending = false;

  revealCaret(): void {
    this.revealPending = true;
    this.render();
  }

  private caretVisible(): boolean {
    const scroller = this.pagesEl.closest("#scroll") as HTMLElement | null;
    if (!scroller || !this.localCaret.isConnected) return false;
    const c = this.localCaret.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    return c.bottom > s.top && c.top < visibleBottom(s);
  }

  private doReveal(): void {
    const scroller = this.pagesEl.closest("#scroll") as HTMLElement | null;
    if (!scroller || this.preview) return;
    const c = this.localCaret.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    // On phones the keyboard (and the toolbar riding on it) cover the bottom of the scroller.
    const viewH = Math.max(80, Math.min(scroller.clientHeight, visibleBottom(s) - s.top));
    const viewW = scroller.clientWidth;
    const top = c.top - s.top;
    const bottom = c.bottom - s.top;
    const margin = Math.min(60, Math.max(8, viewH / 6));
    if (top < margin || bottom > viewH - margin) {
      // Far jump (more than a screen away): center it, as Google Docs does for Ctrl+End, find, or a far undo.
      const far = top < -viewH / 2 || bottom > viewH * 1.5;
      let delta: number;
      if (far) delta = top - (viewH - (c.bottom - c.top)) / 2;
      else if (top < margin) delta = top - margin;
      else delta = bottom - (viewH - margin);
      scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
    }
    const left = c.left - s.left;
    const hMargin = Math.min(40, viewW / 8);
    if (left < hMargin) scroller.scrollLeft = Math.max(0, scroller.scrollLeft + left - hMargin);
    else if (left > viewW - hMargin) scroller.scrollLeft += left - (viewW - hMargin);
  }

  /** Index about one screen up or down, keeping the column; also scrolls the view by that screen. */
  private pageTarget(from: number, dir: -1 | 1): number {
    const scroller = this.pagesEl.closest("#scroll") as HTMLElement | null;
    const step = Math.max(100, (scroller?.clientHeight || 600) - 40);
    const box = caretBox(this.layout, from);
    const x = this.goalFor === from && this.goalX !== null ? this.goalX : box.x;
    const want = stackOffset(box.page, box.y) + dir * step;
    const lines = this.layout.lines;
    if (!lines.length) return from;
    let line = lines[0];
    for (const ln of lines) if (stackOffset(ln.page, ln.y) <= want) line = ln;
    if (dir > 0 && want > stackOffset(lines[lines.length - 1].page, lines[lines.length - 1].y)) return this.doc.text.length - 1;
    if (dir < 0 && want < stackOffset(lines[0].page, lines[0].y)) return 0;
    if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollTop + (stackOffset(line.page, line.y) - stackOffset(box.page, box.y)));
    const next = this.clamp(hitTest(this.doc, this.layout, line.page, x, line.y + line.h / 2));
    this.goalX = x;
    this.goalFor = next;
    return next;
  }

  private goalX: number | null = null;
  private goalFor = -1;

  /** Index one visual line up or down, in layout coordinates, keeping the column across repeated moves. */
  private verticalTarget(from: number, dir: -1 | 1): number {
    const box = caretBox(this.layout, from);
    const x = this.goalFor === from && this.goalX !== null ? this.goalX : box.x;
    const lines = this.layout.lines;
    const at = lines.findIndex((ln) => ln.page === box.page && ln.y === box.y);
    const target = at < 0 ? undefined : lines[at + dir];
    if (!target) return dir < 0 ? 0 : this.doc.text.length - 1;
    const next = this.clamp(hitTest(this.doc, this.layout, target.page, x, target.y + target.h / 2));
    this.goalX = x;
    this.goalFor = next;
    return next;
  }

  /**
   * Home/End like Docs: the start or end of the visual (wrapped) line the caret is on, not the paragraph.
   * A soft-wrapped line ends before its trailing space so the caret stays on that line.
   */
  private visualLineEdge(from: number, dir: -1 | 1): number {
    const para = paraBounds(this.doc, from);
    const box = caretBox(this.layout, from);
    const line = this.layout.lines.find((ln) => !ln.table && ln.page === box.page && ln.y === box.y && ln.glyphs.length > 0);
    if (!line) return dir < 0 ? para.start : para.end;
    let first = Infinity;
    let last = -1;
    for (const g of line.glyphs) {
      if (g.i < first) first = g.i;
      if (g.i > last) last = g.i;
    }
    if (dir < 0) return Math.max(para.start, first);
    if (line.hard || last + 1 >= para.end) return para.end;
    return this.doc.text[last] === " " ? last : last + 1;
  }

  private move(key: string, shift: boolean, meta: boolean): void {
    this.freshLayout();
    const doc = this.doc;
    let next = this.head;
    if (key === "ArrowLeft") next = meta ? wordBounds(doc, Math.max(0, this.head - 1))[0] : Math.max(0, this.head - 1);
    else if (key === "ArrowRight") next = meta ? wordBounds(doc, this.head)[1] : Math.min(doc.text.length - 1, this.head + 1);
    else if (key === "Home") next = meta ? 0 : this.visualLineEdge(this.head, -1);
    else if (key === "End") next = meta ? doc.text.length - 1 : this.visualLineEdge(this.head, 1);
    else if (key === "PageUp" || key === "PageDown") next = this.pageTarget(this.head, key === "PageUp" ? -1 : 1);
    else if (meta && (key === "ArrowUp" || key === "ArrowDown") && navigator.platform.startsWith("Mac")) next = key === "ArrowUp" ? 0 : doc.text.length - 1;
    else if (key === "ArrowUp" || key === "ArrowDown") {
      next = this.verticalTarget(this.head, key === "ArrowUp" ? -1 : 1);
    }
    next = this.clamp(next);
    if (shift) this.head = next;
    else {
      this.anchor = next;
      this.head = next;
    }
    this.sampleTyping();
    this.revealCaret();
    this.hooks.onSelection();
  }

  private backspace(): void {
    if (this.anchor !== this.head) {
      this.deleteRange(Math.min(this.anchor, this.head), Math.max(this.anchor, this.head));
      return;
    }
    if (this.head <= this.currentTab().from) {
      const para = paragraphStyle(this.doc, this.head);
      if (para.list) this.setParagraph({ list: null, lv: null });
      return;
    }
    const bounds = paraBounds(this.doc, this.head);
    if (this.head === bounds.start && paragraphStyle(this.doc, this.head).list && bounds.start === bounds.end) {
      this.setParagraph({ list: null, lv: null });
      return;
    }
    this.deleteRange(this.head - 1, this.head);
  }

  /** Forward delete: the selection, or one character, same as the Delete key. */
  deleteForward(): void {
    this.delKey();
  }

  private delKey(): void {
    if (this.anchor !== this.head) {
      this.deleteRange(Math.min(this.anchor, this.head), Math.max(this.anchor, this.head));
      return;
    }
    if (this.head >= tabRange(this.currentTab()).last) return;
    this.deleteRange(this.head, this.head + 1);
  }

  /** Ctrl+Backspace / Ctrl+Delete (Alt on Mac). A trailing space stays when the caret is at the end of a word. */
  private deleteWord(direction: -1 | 1): void {
    if (!this.canEdit()) return;
    const text = this.doc.text;
    const limit = Math.max(0, text.length - 1);
    if (this.anchor !== this.head) {
      this.deleteRange(Math.min(this.anchor, this.head), Math.max(this.anchor, this.head));
      return;
    }
    const space = (ch: string | undefined) => ch === " " || ch === "\t";
    const word = (ch: string | undefined) => !!ch && !isBreak(ch) && !space(ch);
    if (direction < 0) {
      const end = Math.min(this.head, limit);
      if (end <= 0) return;
      let start = end;
      if (space(text[start - 1])) {
        while (start > 0 && space(text[start - 1])) start--;
      }
      while (start > 0 && word(text[start - 1])) start--;
      if (start === end && start > 0) start--;
      if (start < end) this.deleteRange(start, end);
      return;
    }
    const start = Math.min(this.head, limit);
    if (start >= limit) return;
    let end = start;
    if (space(text[end])) {
      while (end < limit && space(text[end])) end++;
    }
    while (end < limit && word(text[end])) end++;
    while (end < limit && space(text[end])) end++;
    if (start === end && end < limit) end++;
    if (start < end) this.deleteRange(start, end);
  }

  private deleteRange(start: number, end: number): void {
    if (!this.canEdit()) return;
    if (this.mode === "suggest") {
      const id = ("s" + Math.random().toString(36).slice(2, 10)).slice(0, 40);
      const delta = deletionDelta(this.doc, start, end, id, this.ownSuggestionIds());
      if (!delta) return;
      this.sync.local(delta);
      const at = this.clamp(start);
      this.anchor = at;
      this.head = at;
      this.openSug = null;
      if (deltaSets(delta, "del", id)) this.noteSuggestion(id);
      this.sampleTyping();
      this.afterEdit();
      return;
    }
    const delta = splice(start, end, [], this.doc.text.length);
    this.sync.local(delta);
    const at = this.clamp(start);
    this.anchor = at;
    this.head = at;
    this.sampleTyping();
    this.afterEdit();
  }

  private onCopy(e: ClipboardEvent, cut: boolean): void {
    if (this.anchor === this.head) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", this.selectedPlain());
    e.clipboardData?.setData("text/html", this.selectedHtml());
    if (cut) this.deleteRange(Math.min(this.anchor, this.head), Math.max(this.anchor, this.head));
  }

  /** Undo/redo put the caret where the change happened, as Google Docs does, so the view follows it. */
  private caretToChange(delta: Delta): void {
    let at = 0;
    let end = -1;
    for (const op of delta.ops) {
      if (op.t === "r") {
        at += op.n;
        if (op.a) end = at;
      } else if (op.t === "i") {
        at += op.s.length;
        end = at;
      } else end = at;
    }
    if (end < 0) {
      this.shiftOwn(delta);
      return;
    }
    this.anchor = end;
    this.head = end;
  }

  private afterEdit(): void {
    if (this.sync.lastDelta) this.shiftRemotes(this.sync.lastDelta);
    this.clampCarets();
    this.syncAt();
    this.hooks.onOutbound();
    this.hooks.onChange();
    this.hooks.onSelection();
    this.revealCaret();
  }

  /** Enter keeps the heading on the first half and starts the next paragraph in normal text. */
  insertParagraphBreak(): void {
    if (!this.canEdit()) return;
    if (tableRowAt(this.doc, this.head)) {
      this.addRow();
      return;
    }
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    const para = paragraphStyle(this.doc, lo);
    const bounds = paraBounds(this.doc, lo);
    const end = bounds.end;
    // Docs: Enter on an empty list item ends the list instead of adding another empty bullet.
    if (para.list && lo === hi && bounds.start === end) {
      this.setParagraph({ list: null, lv: null, check: null });
      return;
    }
    const breakAttrs = this.paraAttrs();
    if (this.mode === "suggest") breakAttrs.sug = this.ensureOpenSug();
    let delta = splice(lo, hi, [{ t: "i", s: "\n", a: breakAttrs }], this.doc.text.length);
    if (para.h && para.h !== "normal" && end >= hi) {
      const newBreak = end - (hi - lo) + 1;
      const patch: Delta = { ops: [] };
      if (newBreak > 0) patch.ops.push({ t: "r", n: newBreak });
      patch.ops.push({ t: "r", n: 1, a: { h: "normal" } });
      delta = compose(delta, patch);
    }
    this.sync.local(delta);
    const at = this.clamp(lo + 1);
    this.anchor = at;
    this.head = at;
    this.sampleTyping();
    this.afterEdit();
  }

  private opsForString(text: string): { t: "i"; s: string; a?: Attrs }[] {
    const para = this.paraAttrs();
    const textAttrs = this.textAttrs();
    const parts = text.split(/(\n|\f)/);
    const ops: { t: "i"; s: string; a?: Attrs }[] = [];
    for (const part of parts) {
      if (!part) continue;
      if (part === "\n" || part === "\f") {
        const attrs = this.mode === "suggest" ? { ...para, sug: this.ensureOpenSug() } : para;
        ops.push({ t: "i", s: part, a: attrs });
      }
      else ops.push(Object.keys(textAttrs).length ? { t: "i", s: part, a: textAttrs } : { t: "i", s: part });
    }
    return ops;
  }

  private textAttrs(): Attrs {
    const attrs: Attrs = {};
    for (const k of TYPE_KEYS) {
      const v = (this.typing as Record<string, unknown>)[k];
      if (v != null) attrs[k] = v as string | number | boolean;
    }
    if (this.head > 0) {
      const prev = this.doc.styles[this.head - 1]?.cmt;
      const here = this.doc.styles[this.head]?.cmt;
      if (prev && prev === here) attrs.cmt = prev;
    }
    if (this.mode === "suggest") attrs.sug = this.ensureOpenSug();
    return attrs;
  }

  private paraAttrs(): Attrs {
    const para = paragraphStyle(this.doc, this.head);
    const attrs: Attrs = { h: para.h || "normal", align: para.align || "left" };
    if (para.list) attrs.list = para.list;
    if (para.lv) attrs.lv = para.lv;
    if (para.list === "bullet" && para.bu) attrs.bu = para.bu;
    if (para.ind) attrs.ind = para.ind;
    if (para.ir) attrs.ir = para.ir;
    if (para.fi) attrs.fi = para.fi;
    if (para.lh) attrs.lh = para.lh;
    if (para.sb != null) attrs.sb = para.sb;
    if (para.sa != null) attrs.sa = para.sa;
    if (para.cols === 2 || para.cols === 3) attrs.cols = para.cols;
    if (para.cg != null) attrs.cg = para.cg;
    if (para.nl) attrs.nl = true;
    return attrs;
  }

  private applyText(attrs: Attrs): void {
    if (!this.canEdit()) return;
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    if (hi <= lo) return;
    const ops = [];
    if (lo > 0) ops.push({ t: "r" as const, n: lo });
    ops.push({ t: "r" as const, n: hi - lo, a: attrs });
    this.sync.local({ ops });
    this.afterEdit();
  }

  private paragraphBreaks(): number[] {
    const doc = this.doc;
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    const out: number[] = [];
    let p = lo;
    const last = hi === lo ? lo : hi - 1;
    while (p <= last && p < doc.text.length) {
      const b = paraBounds(doc, p);
      out.push(b.end);
      if (b.end >= doc.text.length - 1) break;
      p = b.end + 1;
    }
    return out;
  }

  private patchIndices(indices: number[], attrs: Attrs): Delta {
    const sorted = [...new Set(indices)].sort((a, b) => a - b);
    const ops = [];
    let cursor = 0;
    for (const i of sorted) {
      if (i < cursor || i >= this.doc.text.length) continue;
      if (i > cursor) ops.push({ t: "r" as const, n: i - cursor });
      ops.push({ t: "r" as const, n: 1, a: attrs });
      cursor = i + 1;
    }
    return { ops };
  }

  private rangeAll(key: MarkKey): boolean {
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    let any = false;
    for (let i = lo; i < hi; i++) {
      if (isBreak(this.doc.text[i])) continue;
      any = true;
      if (!this.doc.styles[i]?.[key]) return false;
    }
    return any;
  }

  private sampleTyping(): void {
    if (this.anchor !== this.head) return;
    const doc = this.doc;
    let i = Math.max(0, this.head - 1);
    if (isBreak(doc.text[i]) && this.head < doc.text.length - 1 && !isBreak(doc.text[this.head])) i = this.head;
    const st = doc.styles[i] || {};
    const para = paragraphStyle(doc, this.head);
    const next: CharStyle = {};
    if (!isBreak(doc.text[i]) && doc.text[i] !== EMBED) {
      if (st.b) next.b = true;
      if (st.i) next.i = true;
      if (st.u) next.u = true;
      if (st.strike) next.strike = true;
      if (st.sup) next.sup = true;
      if (st.sub) next.sub = true;
      if (st.sc) next.sc = true;
      if (st.font) next.font = st.font;
      if (st.size) next.size = st.size;
      if (st.color) next.color = st.color;
      if (st.hl) next.hl = st.hl;
    }
    next.h = para.h;
    next.align = para.align;
    next.list = para.list;
    next.lv = para.lv;
    next.ind = para.ind;
    next.lh = para.lh;
    this.typing = next;
  }

  private shiftOwn(delta: Delta): void {
    if (this.anchor === this.head) {
      const next = transformPosition(delta, this.head, true);
      this.anchor = next;
      this.head = next;
      return;
    }
    this.anchor = transformPosition(delta, this.anchor, this.anchor > this.head);
    this.head = transformPosition(delta, this.head, this.head >= this.anchor);
  }

  private shiftRemotes(delta: Delta): void {
    for (const remote of this.remotes.values()) {
      remote.anchor = transformPosition(delta, remote.anchor, false);
      remote.head = transformPosition(delta, remote.head, false);
    }
  }

  /** Clamp to the tab in view: [tab start, tab's last paragraph break]. */
  private clamp(i: number): number {
    if (this.preview) return this.clampAll(i);
    const { from, last } = tabRange(this.currentTab());
    return Math.max(from, Math.min(i, last));
  }

  private clampAll(i: number): number {
    return Math.max(0, Math.min(i, Math.max(0, this.doc.text.length - 1)));
  }

  private clampCarets(): void {
    this.anchor = this.clamp(this.anchor);
    this.head = this.clamp(this.head);
    for (const remote of this.remotes.values()) {
      remote.anchor = this.clampAll(remote.anchor);
      remote.head = this.clampAll(remote.head);
    }
  }

  private pointFromEvent(ev: MouseEvent, pageEl: HTMLElement): { x: number; y: number } {
    const canvas = pageEl.querySelector("canvas") as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const box = pageSize();
    return { x: ((ev.clientX - rect.left) / rect.width) * box.w, y: ((ev.clientY - rect.top) / rect.height) * box.h };
  }

  private indexFromEvent(ev: MouseEvent, pageEl: HTMLElement, page: number): number {
    this.freshLayout();
    const point = this.pointFromEvent(ev, pageEl);
    return this.clamp(hitTest(this.doc, this.layout, page, point.x, point.y));
  }

  private pageFromPoint(x: number, y: number): HTMLElement | null {
    // Skip the selection handles / action bar — they sit over the page and would
    // otherwise hide the canvas from hit-testing (notably while dragging a handle).
    for (const el of document.elementsFromPoint(x, y)) {
      if ((el as Element).closest?.("#sel-bar, .sel-handle, #context")) continue;
      const page = (el as Element).closest?.(".page") as HTMLElement | null;
      if (page) return page;
    }
    return null;
  }

  selectionPoint(): { x: number; y: number; h: number; collapsed: boolean } {
    const box = caretBox(this.layout, this.head);
    return { x: box.x, y: stackOffset(box.page, box.y), h: box.h, collapsed: this.anchor === this.head };
  }

  anchorPoint(index: number): { y: number } {
    const box = caretBox(this.layout, this.clamp(index));
    return { y: stackOffset(box.page, box.y) };
  }

  commentSpans(id?: string): { id: string; start: number; end: number }[] {
    const spans: { id: string; start: number; end: number }[] = [];
    let i = 0;
    const doc = this.doc;
    while (i < doc.text.length) {
      const mark = doc.styles[i]?.cmt;
      if (!mark || (id && mark !== id) || isBreak(doc.text[i])) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < doc.text.length && doc.styles[j]?.cmt === mark) j++;
      spans.push({ id: mark, start: i, end: j });
      i = j;
    }
    return spans;
  }

  setThreads(list: Thread[]): void {
    this.threads = list;
    this.render();
  }

  upsertThread(thread: Thread): void {
    const i = this.threads.findIndex((t) => t.id === thread.id);
    if (i >= 0) this.threads[i] = thread;
    else this.threads.push(thread);
    this.render();
  }

  /** Drop a comment card. clearMarks also removes its highlight from the document. */
  removeThread(id: string, clearMarks = false): void {
    this.threads = this.threads.filter((t) => t.id !== id);
    if (!clearMarks) {
      this.render();
      return;
    }
    const indices: number[] = [];
    for (let i = 0; i < this.doc.text.length; i++) {
      if (this.doc.styles[i]?.cmt === id) indices.push(i);
    }
    if (indices.length && this.canEdit()) this.localDelta(this.patchIndices(indices, { cmt: null }), this.head);
    else this.render();
  }

  addCommentMark(id: string): string | null {
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    if (hi <= lo) return null;
    const quote = this.doc.text.slice(lo, hi).replace(/\s+/g, " ").trim().slice(0, 240);
    this.applyText({ cmt: id });
    return quote;
  }

  inTable(): boolean {
    return !!tableRowAt(this.doc, this.head);
  }

  /** Border, padding, alignment, and fill for every row of the table at the caret. */
  tableLooks(): { bw: number; bc: string; pad: number; bg: string; va: string }[] {
    const rows = tableAt(this.doc, this.head);
    if (!rows) return [];
    return rows.map((row) => this.lookOf(row.end));
  }

  /** First laid-out table cell, for tests. */
  tableFrame(): { x: number; y: number; w: number; h: number; bw: number; bc: string; pad: number; bg: string; va: string; textX: number; baseline: number } | null {
    const line = this.layout.lines.find((item) => item.table);
    const table = line?.table;
    const cell = table?.cells[0];
    if (!line || !table || !cell) return null;
    return {
      x: cell.x,
      y: line.y,
      w: cell.w,
      h: line.h,
      bw: table.bw,
      bc: table.bc,
      pad: table.pad,
      bg: table.bg || "",
      va: table.va || "top",
      textX: line.glyphs[0]?.x ?? cell.x,
      baseline: line.baseline,
    };
  }

  setTableProps(input: { bw: number; bc: string; pad: number; bg: string; va: string }): void {
    if (!this.canEdit()) return;
    const rows = tableAt(this.doc, this.head);
    if (!rows) return;
    const bw = Math.max(0, Math.min(8, Math.round(Number.isFinite(input.bw) ? input.bw : 1)));
    const pad = Math.max(0, Math.min(40, Math.round(Number.isFinite(input.pad) ? input.pad : 8)));
    const bc = hexColor(input.bc) || "#bdbdbd";
    const bg = hexColor(input.bg);
    const va = input.va === "middle" || input.va === "bottom" ? input.va : "top";
    this.localDelta(this.patchIndices(rows.map((row) => row.end), {
      bw,
      bc,
      pad,
      bg: bg || null,
      va: va === "top" ? null : va,
    }), this.head);
    if (this.screenReader) speak("Table properties");
  }

  private lookOf(index: number): { bw: number; bc: string; pad: number; bg: string; va: string } {
    const style = this.doc.styles[index];
    return {
      bw: style?.bw ?? 1,
      bc: style?.bc || "#bdbdbd",
      pad: style?.pad ?? 8,
      bg: style?.bg || "",
      va: style?.va || "top",
    };
  }

  tableRowCount(): number {
    let n = 0;
    for (const ch of this.doc.text) if (ch === "\u001e") n++;
    return n;
  }

  insertTable(rows: number, cols: number): void {
    this.closeAt();
    const at = Math.min(this.anchor, this.head);
    const needBreak = at > 0 && !isBreak(this.doc.text[Math.min(at, this.doc.text.length - 1) - 1]);
    this.localDelta(insertTableDelta(this.doc, at, rows, cols), at + (needBreak ? 1 : 0));
  }

  addRow(): void {
    const delta = addRowDelta(this.doc, this.head);
    if (!delta) return;
    const row = tableRowAt(this.doc, this.head);
    this.localDelta(delta, row ? row.end + 1 : this.head);
  }

  removeRow(): void {
    const row = tableRowAt(this.doc, this.head);
    const delta = removeRowDelta(this.doc, this.head);
    if (!delta || !row) return;
    this.localDelta(delta, row.start);
  }

  addColumn(): void {
    const delta = addColumnDelta(this.doc, this.head);
    if (delta) this.localDelta(delta, this.head);
  }

  removeColumn(): void {
    const delta = removeColumnDelta(this.doc, this.head);
    if (delta) this.localDelta(delta, this.head);
  }

  mergeCells(): boolean {
    if (!this.canEdit()) return false;
    const delta = mergeCellsDelta(this.doc, this.anchor, this.head);
    if (!delta) return false;
    this.localDelta(delta, Math.min(this.anchor, this.head));
    return true;
  }

  mergeDown(): boolean {
    if (!this.canEdit()) return false;
    const delta = mergeCellsDelta(this.doc, this.anchor, this.head, "down");
    if (!delta) return false;
    this.localDelta(delta, Math.min(this.anchor, this.head));
    return true;
  }

  unmergeCells(): boolean {
    if (!this.canEdit()) return false;
    const delta = unmergeCellsDelta(this.doc, this.head);
    if (!delta) return false;
    this.localDelta(delta, this.head);
    return true;
  }

  tableMerges(): { row: number; col: number; cs: number; rs: number }[] {
    const rows = tableAt(this.doc, this.head);
    if (!rows) return [];
    const out: { row: number; col: number; cs: number; rs: number }[] = [];
    rows.forEach((row, r) => {
      for (const merge of parseMerges(this.doc.styles[row.end]?.mg)) out.push({ row: r, col: merge.col, cs: merge.cs, rs: merge.rs });
    });
    return out;
  }

  tableCells(): { row: number; x: number; y: number; w: number; h: number; cover: boolean; rs: number }[] {
    const out: { row: number; x: number; y: number; w: number; h: number; cover: boolean; rs: number }[] = [];
    let row = 0;
    let seen = false;
    for (const line of this.layout.lines) {
      if (!line.table) {
        if (seen) break;
        continue;
      }
      seen = true;
      for (const cell of line.table.cells) {
        out.push({ row, x: cell.x, y: line.y, w: cell.w, h: line.h, cover: !!cell.cover, rs: cell.rs || 1 });
      }
      row++;
    }
    return out;
  }

  insertRule(): void {
    this.closeAt();
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    const bounds = paraBounds(this.doc, lo);
    const para = paragraphStyle(this.doc, lo);
    if (bounds.start === bounds.end && !para.hr && !para.cols) {
      this.setParagraph({ hr: true, list: null });
      return;
    }
    const open = this.paraAttrs();
    const delta = splice(lo, hi, [
      { t: "i", s: "\n", a: open },
      { t: "i", s: "\n", a: { h: "normal", align: "left", hr: true } },
    ], this.doc.text.length);
    this.localDelta(delta, lo + 2);
  }

  insertPageBreak(): void {
    this.closeAt();
    this.insertText("\f");
  }

  insertEmbed(attrs: Attrs): void {
    this.queueCaretCheck("chip insert");
    this.commitQuery([{ t: "i", s: EMBED, a: attrs }]);
  }

  /** Insert a verified signature without deleting text. Allowed after the document locks. */
  insertSignature(attrs: Attrs): void {
    if (this.role === "view" || this.preview || attrs.embed !== "sig") return;
    const at = Math.min(this.anchor, this.head);
    const delta = splice(at, at, [{ t: "i", s: EMBED, a: attrs }], this.doc.text.length);
    this.sync.local(delta);
    const caret = this.clamp(at + 1);
    this.anchor = caret;
    this.head = caret;
    this.sampleTyping();
    this.afterEdit();
  }

  /** Apply text even when the document is signed, so a sequencer rejection can be observed. */
  forceText(text: string): void {
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    const delta = splice(lo, hi, text ? [{ t: "i", s: text }] : [], this.doc.text.length);
    this.sync.local(delta);
    const caret = this.clamp(lo + text.length);
    this.anchor = caret;
    this.head = caret;
    this.sampleTyping();
    this.afterEdit();
  }

  /** Index of the @-mention chip under a page point, or null (hit-testing on the glyph box, not the caret boundary). */
  personChipAt(page: number, x: number, y: number): number | null {
    for (const line of this.layout.lines) {
      if (line.page !== page || y < line.y || y > line.y + line.h) continue;
      for (const glyph of line.glyphs) {
        if (this.doc.text[glyph.i] === EMBED && this.doc.styles[glyph.i]?.embed === "person" && x >= glyph.x && x <= glyph.x + glyph.w) return glyph.i;
      }
    }
    return null;
  }

  signatureBoxes(): { index: number; page: number; x: number; y: number; w: number; h: number }[] {
    const out: { index: number; page: number; x: number; y: number; w: number; h: number }[] = [];
    for (const line of this.layout.lines) {
      for (const glyph of line.glyphs) {
        if (this.doc.text[glyph.i] !== EMBED || this.doc.styles[glyph.i]?.embed !== "sig") continue;
        const box = signatureChipRect(glyph, line);
        out.push({ index: glyph.i, page: line.page, ...box });
      }
    }
    return out;
  }

  insertVote(emoji: string): void {
    this.insertEmbed({ embed: "vote", emoji });
  }

  /** Start inserting the images a paste or drop carries at `at` (or the selection); false when it carries none. */
  takeImages(dt: DataTransfer, at: number | null): boolean {
    const found = imageSources(dt);
    if (!found.files.length && !found.urls.length) return false;
    if (!this.canEdit()) return true;
    void loadImages(found, Math.min(contentWidth(), 624)).then((images) => this.placeImages(images, at));
    return true;
  }

  /** Insert loaded images at `at` (or over the selection), caret after them. */
  placeImages(images: ImageData[], at: number | null): void {
    if (!images.length || !this.canEdit()) return;
    if (at != null) {
      const index = this.clamp(at);
      this.anchor = index;
      this.head = index;
    }
    for (const img of images) this.insertImage(img.src, img.alt, img.w, img.h);
    this.focus();
  }

  insertImage(src: string, alt: string, w: number, h: number): void {
    this.queueCaretCheck("image insert");
    const iw = Math.round(w);
    const ih = Math.round(h);
    this.insertEmbed({ embed: "img", src, alt, iw, ih, ow: iw, oh: ih });
  }

  /** Image under the caret, or just before it when the caret sits after the embed. */
  imageIndex(): number | null {
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    for (let i = lo; i <= hi && i < this.doc.text.length; i++) {
      if (this.doc.styles[i]?.embed === "img") return i;
    }
    if (lo > 0 && this.doc.styles[lo - 1]?.embed === "img") return lo - 1;
    return null;
  }

  insertCitation(author: string, year: string, title: string): void {
    this.insertEmbed({ embed: "cite", label: citeLabel(author, year, title) });
  }

  insertChart(label: string): void {
    this.insertEmbed({ embed: "chart", label: label.slice(0, 400), iw: 280, ih: 150 });
  }

  insertDrawing(src: string): void {
    this.insertEmbed({ embed: "draw", src: src.slice(0, 2000), iw: 280, ih: 150 });
  }

  insertBibliography(): void {
    const labels: string[] = [];
    for (const style of this.doc.styles) if (style?.embed === "cite" && style.label) labels.push(style.label);
    const lines = bibliographyLines(labels);
    this.insertText((lines.length ? `Bibliography\n${lines.join("\n")}` : "Bibliography") + "\n");
  }

  toggleVote(index: number): void {
    const st = this.doc.styles[index];
    if (!st || st.embed !== "vote") return;
    const key = "v." + this.sync.sid;
    const cur = (st as Record<string, unknown>)[key];
    this.localDelta(this.patchIndices([index], { [key]: typeof cur === "string" ? null : this.name || "Guest" }), index);
  }

  voteNames(): string[] {
    const names: string[] = [];
    for (let i = 0; i < this.doc.text.length; i++) {
      if (this.doc.styles[i]?.embed !== "vote") continue;
      names.push(...Object.values(voteMap(this.doc.styles[i])));
    }
    return names;
  }

  setDropdown(index: number, val: string): void {
    if (this.doc.styles[index]?.embed !== "drop") return;
    this.localDelta(this.patchIndices([index], { val }), index);
  }

  toggleCheck(index: number): void {
    const end = paraBounds(this.doc, index).end;
    const on = !!this.doc.styles[end]?.check;
    this.localDelta(this.patchIndices([end], { check: on ? null : true }), this.head);
  }

  indent(dir: 1 | -1): void {
    const para = paragraphStyle(this.doc, this.head);
    if (para.list) {
      const lv = para.lv || 0;
      if (dir < 0 && lv === 0) this.setParagraph({ list: null, lv: null });
      else this.setParagraph({ lv: Math.max(0, lv + dir) });
      return;
    }
    this.setParagraph({ ind: Math.max(0, Math.min(8, (para.ind || 0) + dir)) });
  }

  /** Left is half-inch steps (the ruler). Right and the special offset are points. */
  setIndentation(leftIn: number, rightIn: number, special: "none" | "first" | "hanging", byIn: number): void {
    const steps = Math.max(0, Math.min(8, Math.round((Number.isFinite(leftIn) ? leftIn : 0) / 0.5)));
    const rightPt = Math.max(0, Math.min(432, (Number.isFinite(rightIn) ? rightIn : 0) * 72));
    const byPt = Math.max(0, Math.min(432, (Number.isFinite(byIn) ? byIn : 0) * 72));
    const fi = special === "none" || byPt === 0 ? null : Math.round(special === "hanging" ? -byPt : byPt);
    this.setParagraph({
      ind: steps || null,
      ir: rightPt > 0 ? Math.round(rightPt) : null,
      fi,
    });
    if (this.screenReader) speak(special === "hanging" ? "Hanging indent" : special === "first" ? "First line indent" : "Indentation");
  }

  /** Laid-out line positions, for tests. */
  lineBoxes(): { x: number; right: number }[] {
    return this.layout.lines.map((line) => {
      const last = line.glyphs[line.glyphs.length - 1];
      return { x: line.x, right: last ? last.x + last.w : line.x };
    });
  }

  setLineSpacing(lh: number): void {
    this.setParagraph({ lh });
  }

  setLink(url: string | null): void {
    const value = url?.trim() || "";
    if (!value) {
      if (this.anchor !== this.head) this.applyText({ link: null });
      return;
    }
    if (this.anchor === this.head) {
      const attrs = this.textAttrs();
      attrs.link = value;
      const lo = this.head;
      this.localDelta(splice(lo, lo, [{ t: "i", s: value, a: attrs }], this.doc.text.length), lo + value.length);
      return;
    }
    this.applyText({ link: value });
  }

  currentLink(): string | null {
    const i = Math.min(this.anchor, this.head, Math.max(0, this.doc.text.length - 1));
    const link = this.doc.styles[i]?.link;
    return typeof link === "string" ? link : null;
  }

  copyFormatting(): void {
    const i = this.anchor === this.head ? Math.max(0, this.head - 1) : Math.min(this.anchor, this.head);
    const st = this.doc.styles[i] || {};
    const attrs: Attrs = {};
    for (const k of ["b", "i", "u", "strike", "sup", "sub", "sc", "font", "size", "color", "hl", "link"] as const) {
      const v = st[k];
      attrs[k] = v == null ? null : (v as string | number | boolean);
    }
    this.formatPaint = attrs;
    this.hooks.onChange();
  }

  pasteFormatting(): void {
    if (!this.formatPaint) return;
    if (this.anchor === this.head) this.setTextAttr(this.formatPaint);
    else {
      this.applyText(this.formatPaint);
      this.formatPaint = null;
    }
  }

  bumpSize(dir: number): void {
    const cur = this.markState().size;
    let i = SIZES.findIndex((s) => s >= cur);
    if (i < 0) i = SIZES.length - 1;
    if (SIZES[i] !== cur) i = dir < 0 ? Math.max(0, i - 1) : i;
    else i = Math.max(0, Math.min(SIZES.length - 1, i + dir));
    this.setTextAttr({ size: SIZES[Math.max(0, Math.min(SIZES.length - 1, i))] });
  }

  wordCount(): { words: number; characters: number; charactersNoSpaces: number; selection: boolean } {
    const selected = this.anchor !== this.head;
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    let raw = "";
    const from = selected ? lo : 0;
    const to = selected ? hi : this.doc.text.length;
    for (let i = from; i < to; i++) {
      const ch = this.doc.text[i];
      if (ch === EMBED) raw += " " + chipLabel(this.doc.styles[i]) + " ";
      else if (ch === CELL || ch === "\f" || ch === "\u001e") raw += " ";
      else raw += ch;
    }
    const trimmed = raw.trim();
    return {
      words: trimmed ? trimmed.split(/\s+/).length : 0,
      characters: [...raw].length,
      charactersNoSpaces: [...raw.replace(/\s/g, "")].length,
      selection: selected,
    };
  }

  setFind(query: string, index = 0): void {
    this.findQuery = query;
    this.findError = this.findRegex && !!query && !regexOk(query);
    const limit = Math.max(0, this.doc.text.length - 1);
    this.findMatches = findRanges(this.doc.text, query, this.findRegex, this.findCase).filter((hit) => hit.start < limit);
    this.findIndex = this.findMatches.length ? ((index % this.findMatches.length) + this.findMatches.length) % this.findMatches.length : 0;
    const m = this.findMatches[this.findIndex];
    // Select the hit without focusing the editor, so typing keeps going into the find box.
    if (m) {
      this.anchor = this.clamp(m.start);
      this.head = this.clamp(Math.min(m.end, this.doc.text.length - 1));
      this.hooks.onSelection();
    }
    this.scrollHeadIntoView();
  }

  findStep(dir: number): void {
    if (!this.findMatches.length) return;
    this.setFind(this.findQuery, this.findIndex + dir);
  }

  replaceOne(repl: string): void {
    const m = this.findMatches[this.findIndex];
    if (!m) return;
    this.anchor = m.start;
    this.head = Math.min(m.end, this.doc.text.length - 1);
    this.insertText(applyReplacement(this.doc.text.slice(m.start, m.end), this.findQuery, repl, this.findRegex));
    this.setFind(this.findQuery, this.findIndex);
  }

  replaceAll(repl: string): number {
    const matches = this.findMatches.filter((m, n) => n === 0 || m.start >= this.findMatches[n - 1].end);
    if (!matches.length) return 0;
    const ops = [];
    let cursor = 0;
    for (const m of matches) {
      if (m.start < cursor) continue;
      const text = applyReplacement(this.doc.text.slice(m.start, m.end), this.findQuery, repl, this.findRegex);
      if (m.start > cursor) ops.push({ t: "r" as const, n: m.start - cursor });
      if (m.end > m.start) ops.push({ t: "d" as const, n: m.end - m.start });
      if (text) ops.push({ t: "i" as const, s: text });
      cursor = m.end;
    }
    this.sync.local({ ops });
    const count = matches.length;
    this.afterEdit();
    this.setFind(this.findQuery, 0);
    return count;
  }

  atQuery(): string | null {
    if (this.atMark == null) return null;
    if (this.head < this.atMark || this.doc.text[this.atMark] !== "@") {
      this.atMark = null;
      return null;
    }
    const query = this.doc.text.slice(this.atMark + 1, this.head);
    // A line break ends the query, like Docs.
    if (/[\n\f\u001c\u001e]/.test(query)) {
      this.atMark = null;
      return null;
    }
    return query;
  }

  closeAt(): void {
    if (this.atMark == null) return;
    this.atMark = null;
    this.hooks.onAt?.(null);
  }

  commitQuery(ops: { t: "i"; s: string; a?: Attrs }[]): void {
    const start = this.atMark == null ? Math.min(this.anchor, this.head) : this.atMark;
    const end = this.atMark == null ? Math.max(this.anchor, this.head) : this.head;
    this.atMark = null;
    this.hooks.onAt?.(null);
    const delta = splice(start, end, ops, this.doc.text.length);
    this.localDelta(delta, start + insertedLength(ops));
  }

  private localDelta(delta: Delta, caret: number): void {
    if (!this.canEdit()) return;
    this.sync.local(delta);
    const at = this.clamp(caret);
    this.anchor = at;
    this.head = at;
    this.sampleTyping();
    this.afterEdit();
  }

  private moveCell(dir: number): void {
    const rows = tableAt(this.doc, this.head);
    const row = tableRowAt(this.doc, this.head);
    if (!rows || !row) return;
    const spots: number[] = [];
    for (const item of rows) for (const cell of item.cells) spots.push(cell.start);
    let cur = 0;
    for (let i = 0; i < row.cells.length; i++) {
      const cell = row.cells[i];
      if (this.head >= cell.start && this.head <= cell.end) cur = spots.indexOf(cell.start);
    }
    const next = spots[cur + dir];
    if (next == null) return;
    this.setSelection(next, next);
    this.revealCaret();
  }

  private syncAt(): void {
    if (this.atMark == null) return;
    this.hooks.onAt?.(this.atQuery());
  }

  private scrollHeadIntoView(): void {
    this.revealCaret();
  }

  private handleShortcut(e: KeyboardEvent): boolean {
    const meta = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const code = e.code;
    if (meta && e.altKey && e.shiftKey && key === "a") {
      e.preventDefault();
      this.hooks.onCommand?.("discuss");
      return true;
    }
    if (meta && e.altKey && !e.shiftKey && key === "z") {
      e.preventDefault();
      this.toggleScreenReader();
      return true;
    }
    if (meta && e.altKey && !e.shiftKey && (key === "n" || key === "p")) {
      e.preventDefault();
      this.selectNoneArmed = false;
      this.tableChord = false;
      this.navChord = key === "n" ? "next" : "prev";
      return true;
    }
    if (meta && e.altKey && e.shiftKey && key === "t") {
      e.preventDefault();
      this.navChord = null;
      this.selectNoneArmed = false;
      this.tableChord = true;
      return true;
    }
    if (meta && e.altKey && !e.shiftKey && key === "u") {
      e.preventDefault();
      this.navChord = null;
      this.selectNoneArmed = true;
      return true;
    }
    if (meta && !e.altKey && !e.shiftKey && (code === "Quote" || code === "Semicolon")) {
      e.preventDefault();
      this.jumpMisspelling(code === "Quote" ? 1 : -1);
      return true;
    }
    if (meta && e.altKey && e.shiftKey && key === "z") {
      e.preventDefault();
      this.setMode("edit");
      return true;
    }
    if (meta && e.altKey && e.shiftKey && key === "x") {
      e.preventDefault();
      this.setMode("suggest");
      return true;
    }
    if (meta && e.altKey && !e.shiftKey && key === "f") {
      e.preventDefault();
      this.hooks.onCommand?.("footnote");
      return true;
    }
    if (meta && e.altKey && key === "m") {
      e.preventDefault();
      this.hooks.onCommand?.("comment");
      return true;
    }
    if (meta && e.shiftKey && !e.altKey && key === "k") {
      e.preventDefault();
      this.toggleMark("sc");
      return true;
    }
    if (meta && !e.shiftKey && key === "k") {
      e.preventDefault();
      this.hooks.onCommand?.("link");
      return true;
    }
    if (meta && e.shiftKey && !e.altKey && key === "f") {
      e.preventDefault();
      this.hooks.onCommand?.("compact");
      if (this.screenReader) speak(document.body.classList.contains("compact") ? "Compact mode" : "Full menus");
      return true;
    }
    if (meta && key === "f" && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      this.hooks.onCommand?.("find");
      return true;
    }
    if (meta && e.altKey && e.shiftKey && key === "h") {
      e.preventDefault();
      this.hooks.onCommand?.("history");
      return true;
    }
    if (meta && key === "h" && !e.altKey) {
      e.preventDefault();
      this.hooks.onCommand?.("replace");
      return true;
    }
    if (meta && key === "g") {
      e.preventDefault();
      this.findStep(e.shiftKey ? -1 : 1);
      return true;
    }
    if (meta && key === "s") {
      e.preventDefault();
      this.hooks.onCommand?.("saved");
      return true;
    }
    if (meta && (key === "/" || code === "Slash")) {
      e.preventDefault();
      this.hooks.onCommand?.("shortcuts");
      return true;
    }
    if (meta && e.shiftKey && code === "Digit7") {
      e.preventDefault();
      this.toggleList("numbered");
      return true;
    }
    if (meta && e.shiftKey && code === "Digit8") {
      e.preventDefault();
      this.toggleList("bullet");
      return true;
    }
    if (meta && e.shiftKey && code === "Digit9") {
      e.preventDefault();
      this.toggleList("check");
      return true;
    }
    if (meta && e.shiftKey && code === "KeyL") {
      e.preventDefault();
      this.setAlign("left");
      return true;
    }
    if (meta && e.shiftKey && code === "KeyE") {
      e.preventDefault();
      this.setAlign("center");
      return true;
    }
    if (meta && e.shiftKey && code === "KeyR") {
      e.preventDefault();
      this.setAlign("right");
      return true;
    }
    if (meta && e.shiftKey && code === "KeyJ") {
      e.preventDefault();
      this.setAlign("justify");
      return true;
    }
    if (meta && e.altKey && code === "Digit0") {
      e.preventDefault();
      this.setHeading("normal");
      return true;
    }
    if (meta && e.altKey && code === "Digit1") {
      e.preventDefault();
      this.setHeading("h1");
      return true;
    }
    if (meta && e.altKey && code === "Digit2") {
      e.preventDefault();
      this.setHeading("h2");
      return true;
    }
    if (meta && e.altKey && code === "Digit3") {
      e.preventDefault();
      this.setHeading("h3");
      return true;
    }
    if (meta && e.altKey && code === "Digit4") {
      e.preventDefault();
      this.setHeading("h4");
      return true;
    }
    if (meta && e.altKey && code === "Digit5") {
      e.preventDefault();
      this.setHeading("h5");
      return true;
    }
    if (meta && e.altKey && code === "Digit6") {
      e.preventDefault();
      this.setHeading("h6");
      return true;
    }
    if (meta && code === "BracketRight") {
      e.preventDefault();
      this.indent(1);
      return true;
    }
    if (meta && code === "BracketLeft") {
      e.preventDefault();
      this.indent(-1);
      return true;
    }
    if (meta && e.shiftKey && code === "Period") {
      e.preventDefault();
      this.bumpSize(1);
      return true;
    }
    if (meta && e.shiftKey && code === "Comma") {
      e.preventDefault();
      this.bumpSize(-1);
      return true;
    }
    if (meta && !e.shiftKey && code === "Period") {
      e.preventDefault();
      this.toggleMark("sup");
      return true;
    }
    if (meta && !e.shiftKey && code === "Comma") {
      e.preventDefault();
      this.toggleMark("sub");
      return true;
    }
    if (meta && e.altKey && code === "KeyC") {
      e.preventDefault();
      this.copyFormatting();
      return true;
    }
    if (meta && e.altKey && code === "KeyV") {
      e.preventDefault();
      this.pasteFormatting();
      return true;
    }
    if ((meta && code === "Backslash") || (meta && code === "Space")) {
      e.preventDefault();
      this.clearFormatting();
      return true;
    }
    if (e.altKey && e.shiftKey && code === "Digit5") {
      e.preventDefault();
      this.toggleMark("strike");
      return true;
    }
    const wordKey = e.key === "Backspace" || e.key === "Delete";
    const wordMod = (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) || (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey);
    if (wordKey && wordMod) {
      e.preventDefault();
      this.deleteWord(e.key === "Backspace" ? -1 : 1);
      return true;
    }
    if (meta && e.altKey && !e.shiftKey && code === "Enter") {
      e.preventDefault();
      const para = paragraphStyle(this.doc, this.head);
      if (para.list === "check") this.toggleCheck(this.head);
      else this.toggleList("check");
      return true;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && code === "Enter") {
      const link = this.currentLink();
      if (!link) return false;
      e.preventDefault();
      this.followLink(link);
      return true;
    }
    if (meta && e.altKey && !e.shiftKey && key === "y") {
      e.preventDefault();
      this.hooks.onCommand?.("alt");
      return true;
    }
    if (meta && e.shiftKey && !e.altKey && (code === "KeyY" || key === "y")) {
      e.preventDefault();
      this.hooks.onCommand?.("lookup");
      return true;
    }
    if (meta && !e.altKey && code === "Enter") {
      e.preventDefault();
      this.insertPageBreak();
      return true;
    }
    if (meta && e.shiftKey && !e.altKey && code === "KeyC") {
      e.preventDefault();
      this.hooks.onCommand?.("wordcount");
      return true;
    }
    if (meta && e.shiftKey && !e.altKey && key === "v") {
      e.preventDefault();
      this.hooks.onCommand?.("paste-plain");
      return true;
    }
    if (meta && e.altKey && key === "o") {
      e.preventDefault();
      const which = e.shiftKey ? "footer" : "header";
      this.hooks.onCommand?.(which);
      if (this.screenReader) speak(which === "header" ? "Header" : "Footer");
      return true;
    }
    if (meta && !e.shiftKey && !e.altKey && key === "o") {
      e.preventDefault();
      this.hooks.onCommand?.("import");
      return true;
    }
    if (meta && !e.shiftKey && key === "p") {
      e.preventDefault();
      this.hooks.onCommand?.("print");
      return true;
    }
    if (meta && e.shiftKey && (key === "arrowup" || key === "arrowdown")) {
      e.preventDefault();
      this.moveParagraph(key === "arrowup" ? -1 : 1);
      return true;
    }
    if ((e.shiftKey && e.key === "F10") || (meta && e.shiftKey && !e.altKey && code === "KeyX")) {
      e.preventDefault();
      const box = caretBox(this.layout, this.head);
      const pageEl = this.pagesEl.children[box.page] as HTMLElement | undefined;
      const rect = pageEl?.getBoundingClientRect();
      const scale = rect && rect.width ? rect.width / PAGE_W : 1;
      this.hooks.onContext?.(rect ? rect.left + box.x * scale : 40, rect ? rect.top + box.y * scale : 40, this.head);
      return true;
    }
    if (e.altKey && (key === "/" || code === "Slash")) {
      e.preventDefault();
      this.hooks.onCommand?.("menu-search");
      return true;
    }
    return false;
  }

  private takeSelectNone(e: KeyboardEvent): boolean {
    if (!this.selectNoneArmed) return false;
    const plainA = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a";
    this.selectNoneArmed = false;
    if (!plainA) return false;
    e.preventDefault();
    this.selectNone();
    return true;
  }

  private takeTableChord(e: KeyboardEvent): boolean {
    if (!this.tableChord) return false;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    const letter = plain ? e.key.toLowerCase() : "";
    if (letter.length !== 1 || !"sdikbvjlmge".includes(letter)) {
      this.tableChord = false;
      return false;
    }
    this.tableChord = false;
    e.preventDefault();
    this.jumpTable(letter);
    return true;
  }

  /** Ctrl+Alt+Shift+T, then a letter, moves inside the table. Letters match the current Google Docs list. */
  private jumpTable(letter: string): void {
    const rows = tableAt(this.doc, this.head);
    if (!rows) {
      if (this.screenReader) speak("No table");
      return;
    }
    const rowIndex = rows.findIndex((row) => this.head >= row.start && this.head <= row.end);
    const row = rows[rowIndex];
    const found = row.cells.findIndex((cell) => this.head >= cell.start && this.head <= cell.end);
    const col = found < 0 ? 0 : found;
    const cellAt = (r: number, c: number): number => {
      const cells = rows[r].cells;
      return cells[Math.min(c, cells.length - 1)].start;
    };
    let at = cellAt(rowIndex, col);
    let missing = false;
    if (letter === "s") at = rows[0].cells[0].start;
    else if (letter === "d") at = rows[rows.length - 1].cells[rows[rows.length - 1].cells.length - 1].start;
    else if (letter === "i") at = cellAt(0, col);
    else if (letter === "k") at = cellAt(rows.length - 1, col);
    else if (letter === "j") at = row.cells[0].start;
    else if (letter === "l") at = row.cells[row.cells.length - 1].start;
    else if (letter === "b") {
      if (col + 1 < row.cells.length) at = row.cells[col + 1].start;
      else if (rowIndex + 1 < rows.length) at = rows[rowIndex + 1].cells[0].start;
      else missing = true;
    } else if (letter === "v") {
      if (col > 0) at = row.cells[col - 1].start;
      else if (rowIndex > 0) at = rows[rowIndex - 1].cells[rows[rowIndex - 1].cells.length - 1].start;
      else missing = true;
    } else if (letter === "m") {
      if (rowIndex + 1 < rows.length) at = cellAt(rowIndex + 1, col);
      else missing = true;
    } else if (letter === "g") {
      if (rowIndex > 0) at = cellAt(rowIndex - 1, col);
      else missing = true;
    } else if (letter === "e") at = rows[rows.length - 1].end + 1;
    if (missing) {
      if (this.screenReader) speak("No cell");
      return;
    }
    this.setSelection(at, at);
    this.revealCaret();
    if (this.screenReader) speak(letter === "e" ? "Left the table" : "Table");
  }

  private takeNavChord(e: KeyboardEvent): boolean {
    if (!this.navChord) return false;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    const level = plain && e.key.toLowerCase() === "h" ? 0 : plain && /^[1-6]$/.test(e.key) ? Number(e.key) : -1;
    const letter = plain ? e.key.toLowerCase() : "";
    const kind = ({ o: "list", i: "item", l: "link", b: "bookmark", c: "comment", g: "graphic" } as Record<string, "list" | "item" | "link" | "bookmark" | "comment" | "graphic">)[letter];
    if (level < 0 && !kind) {
      this.navChord = null;
      return false;
    }
    const dir = this.navChord;
    this.navChord = null;
    e.preventDefault();
    if (kind) this.jumpNav(dir, kind);
    else this.jumpHeading(dir, level);
    return true;
  }

  private jumpHeading(dir: "next" | "prev", level: number): void {
    const heads = this.headings().filter((item) => level === 0 || item.level === level);
    const origin = paraBounds(this.doc, this.head).start;
    const target = dir === "next" ? heads.find((item) => item.index > origin) : [...heads].reverse().find((item) => item.index < origin);
    if (!target) {
      if (this.screenReader) speak("No heading");
      return;
    }
    this.setSelection(target.index, target.index);
    this.revealCaret();
    if (this.screenReader) speak(target.text);
  }

  /** Ctrl+Alt+N/P then a letter. The letters match the current Google Docs list. */
  private jumpNav(dir: "next" | "prev", kind: "list" | "item" | "link" | "bookmark" | "comment" | "graphic"): void {
    const points = this.navPoints(kind);
    const covers = (index: number): boolean => {
      if (kind === "list" || kind === "item") {
        const bounds = paraBounds(this.doc, index);
        return this.head >= bounds.start && this.head <= bounds.end;
      }
      if (kind === "link") {
        const url = this.doc.styles[index]?.link;
        let end = index;
        while (end < this.doc.text.length && this.doc.styles[end]?.link === url) end++;
        return this.head >= index && this.head < end;
      }
      if (kind === "comment") return this.commentSpans().some((span) => span.start === index && this.head >= span.start && this.head <= span.end);
      return this.head === index;
    };
    const target = dir === "next"
      ? points.find((point) => point.index > this.head && !covers(point.index))
      : [...points].reverse().find((point) => point.index < this.head && !covers(point.index));
    const label = kind === "item" ? "list item" : kind === "graphic" ? "image" : kind;
    if (!target) {
      if (this.screenReader) speak("No " + label);
      return;
    }
    this.setSelection(target.index, target.index);
    this.revealCaret();
    if (this.screenReader) speak(label);
  }

  private navPoints(kind: "list" | "item" | "link" | "bookmark" | "comment" | "graphic"): { index: number }[] {
    const tab = this.currentTab();
    const out: { index: number }[] = [];
    if (kind === "list" || kind === "item") {
      let at = tab.from;
      let inList = false;
      while (at < tab.end && at < this.doc.text.length) {
        const bounds = paraBounds(this.doc, at);
        const listed = !!paragraphStyle(this.doc, at).list;
        if (kind === "item" && listed) out.push({ index: bounds.start });
        if (kind === "list" && listed && !inList) out.push({ index: bounds.start });
        inList = listed;
        at = bounds.end + 1;
      }
      return out;
    }
    if (kind === "comment") {
      for (const span of this.commentSpans()) {
        if (span.start >= tab.from && span.start < tab.end) out.push({ index: span.start });
      }
      return out;
    }
    for (let i = tab.from; i < tab.end && i < this.doc.text.length; i++) {
      const style = this.doc.styles[i];
      if (kind === "link" && style?.link && this.doc.styles[i - 1]?.link !== style.link) out.push({ index: i });
      if (kind === "bookmark" && style?.bm) out.push({ index: i });
      if (kind === "graphic" && (style?.embed === "img" || style?.embed === "draw")) out.push({ index: i });
    }
    return out;
  }

  headings(): { index: number; level: number; text: string; bm: string }[] {
    const tab = this.currentTab();
    return headingsOf(this.doc)
      .filter((h) => h.index >= tab.from && h.index < tab.end)
      .map((h) => ({ index: h.index, level: h.level, text: h.text, bm: h.bm }));
  }

  tabs(): Tab[] {
    return tabsOf(this.doc);
  }

  tabToc(tab: Tab): { index: number; level: number; text: string }[] {
    return tocOf(this.doc, tab);
  }

  currentTab(): Tab {
    const tabs = tabsOf(this.doc);
    let tab = tabs.find((t) => t.id === this.tabId);
    if (!tab && this.tabId === FIRST_TAB_ID) tab = tabs[0];
    if (!tab) {
      tab = tabs.find((t) => this.tabFrom < t.end) ?? tabs[tabs.length - 1];
      this.tabId = tab.id;
    }
    this.tabFrom = tab.from;
    return tab;
  }

  /** Show one tab. The caret goes to its start unless `at` is inside it. */
  setTab(id: string, at?: number): void {
    const tab = tabsOf(this.doc).find((t) => t.id === id);
    if (!tab) return;
    const changed = tab.id !== this.tabId;
    this.tabId = tab.id;
    this.tabFrom = tab.from;
    const pos = at != null && at >= tab.from && at < tab.end ? at : tab.from;
    this.anchor = pos;
    this.head = pos;
    this.sampleTyping();
    this.paint();
    if (changed && at == null) {
      const scroller = this.pagesEl.closest("#scroll") as HTMLElement | null;
      if (scroller) scroller.scrollTop = 0;
    }
    this.hooks.onSelection();
    this.focus();
    this.queueCaretCheck("tab switch");
  }

  addTab(opts: { afterId?: string; child?: boolean; name?: string } = {}): string | null {
    if (!this.canEdit()) return null;
    const id = newTabId();
    const delta = addTabDelta(this.doc, { id, ...opts });
    this.sync.local(delta);
    this.afterEdit();
    this.setTab(id);
    return id;
  }

  renameTab(id: string, name: string): void {
    if (!this.canEdit()) return;
    const wasFirst = id === tabsOf(this.doc)[0].id;
    const viewing = this.currentTab().id === id;
    const delta = renameTabDelta(this.doc, id, name);
    if (!delta) return;
    this.tabTransact(delta);
    // The unmarked first tab gets a real id when it is first renamed.
    if (wasFirst && viewing) this.tabId = tabsOf(this.doc)[0].id;
  }

  deleteTab(id: string): boolean {
    if (!this.canEdit()) return false;
    const tabs = tabsOf(this.doc);
    const k = tabs.findIndex((t) => t.id === id);
    const delta = deleteTabDelta(this.doc, id);
    if (!delta || k < 0) return false;
    const viewing = this.currentTab().id === id;
    this.tabTransact(delta);
    if (viewing) {
      const after = tabsOf(this.doc);
      this.setTab(after[Math.max(0, Math.min(k - 1, after.length - 1))].id);
    }
    return true;
  }

  moveTab(id: string, to: -1 | 1 | { beforeId: string | null }): void {
    if (!this.canEdit()) return;
    const delta = moveTabDelta(this.doc, id, to);
    if (!delta) return;
    const viewing = this.currentTab();
    const offset = this.head - viewing.from;
    this.tabTransact(delta);
    const tab = tabsOf(this.doc).find((t) => t.id === viewing.id) ?? tabsOf(this.doc)[0];
    this.tabId = tab.id;
    this.anchor = this.head = Math.min(tab.from + Math.max(0, offset), tab.end - 1);
    this.render();
  }

  private tabTransact(delta: Delta): void {
    const viewing = this.currentTab();
    const offA = this.anchor - viewing.from;
    const offH = this.head - viewing.from;
    this.sync.local(delta);
    const tab = tabsOf(this.doc).find((t) => t.id === viewing.id);
    if (tab) {
      this.anchor = Math.min(tab.from + Math.max(0, offA), tab.end - 1);
      this.head = Math.min(tab.from + Math.max(0, offH), tab.end - 1);
    }
    this.clampCarets();
    this.afterEdit();
  }

  moveParagraph(dir: -1 | 1): void {
    const cur0 = paraBounds(this.doc, this.head);
    const range = tabRange(this.currentTab());
    if ((dir < 0 && cur0.start <= range.from) || (dir > 0 && cur0.end >= range.last)) return;
    const delta = moveParagraphDelta(this.doc, this.head, dir);
    if (!delta) return;
    const cur = paraBounds(this.doc, this.head);
    const nextHead = dir < 0 ? Math.max(0, cur.start - 1) : cur.end + 1;
    this.localDelta(delta, nextHead);
  }

  wordAt(index: number): { start: number; end: number; word: string } | null {
    const [a, b] = wordBounds(this.doc, this.clamp(index));
    const word = this.doc.text.slice(a, b);
    if (!/[A-Za-z]/.test(word)) return null;
    return { start: a, end: b, word };
  }

  misspelledWords(): string[] {
    return this.spellSpans(this.doc).map((hit) => hit.word);
  }

  spellList(): { start: number; end: number; word: string }[] {
    return this.spellSpans(this.doc).slice();
  }

  /** Ctrl+' moves to the next misspelling and Ctrl+; to the previous one. The search wraps. */
  private jumpMisspelling(dir: 1 | -1): void {
    const hits = this.spellList();
    if (!hits.length) {
      if (this.screenReader) speak("No misspellings");
      return;
    }
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    const target = dir > 0
      ? hits.find((hit) => hit.start >= hi) ?? hits[0]
      : [...hits].reverse().find((hit) => hit.end <= lo) ?? hits[hits.length - 1];
    this.setSelection(target.start, target.end);
    this.revealCaret();
    if (this.screenReader) speak(target.word);
  }

  suggestionsFor(word: string): string[] {
    return spellSuggestions(word);
  }

  replaceRange(start: number, end: number, value: string): void {
    const attrs = styleToAttrs(this.doc.styles[start], this.doc.text[start]);
    const ops = [];
    if (start > 0) ops.push({ t: "r" as const, n: start });
    if (end > start) ops.push({ t: "d" as const, n: end - start });
    ops.push(attrs ? { t: "i" as const, s: value, a: attrs } : { t: "i" as const, s: value });
    this.localDelta({ ops }, start + value.length);
  }

  allowWord(word: string): void {
    const key = word.toLowerCase();
    if (!key) return;
    this.personal.add(key);
    this.spellKey = "";
    this.render();
  }

  ignoreWord(word: string): void {
    this.ignored.add(word.toLowerCase());
    this.spellKey = "";
    this.render();
  }

  jumpTo(index: number): void {
    if (!this.preview) {
      const tab = this.currentTab();
      if (index < tab.from || index >= tab.end) {
        const other = tabsOf(this.doc).find((t) => index >= t.from && index < t.end);
        if (other) {
          this.tabId = other.id;
          this.tabFrom = other.from;
          this.paint();
        }
      }
    }
    const at = this.clamp(index);
    this.anchor = at;
    this.head = at;
    this.render();
    const box = caretBox(this.layout, at);
    const top = stackOffset(box.page, box.y);
    const scroller = this.pagesEl.closest("#scroll") as HTMLElement | null;
    if (scroller) scroller.scrollTop = Math.max(0, top - 80);
    this.hooks.onSelection();
    this.focus();
  }

  private spellSpans(doc: Doc): { start: number; end: number; word: string }[] {
    const allowed = new Set<string>([...this.personal, ...this.ignored]);
    const key = doc.text + "\0" + [...allowed].sort().join(",") + (dictReady() ? "1" : "0");
    if (key === this.spellKey) return this.spellCache;
    this.spellKey = key;
    this.spellCache = spellHits(doc.text, allowed);
    return this.spellCache;
  }

  setMode(mode: EditMode): void {
    if (this.role === "view") mode = "view";
    else if (this.role === "comment" && mode === "edit") mode = "suggest";
    this.mode = mode;
    this.openSug = null;
    this.hooks.onChange();
    this.render();
  }

  /** One click adds 10pt of space before or after the paragraph. Another click removes it. */
  toggleParagraphSpace(which: "sb" | "sa"): void {
    const on = this.paragraphSpacing()[which] > 0;
    this.setParagraph({ [which]: on ? null : 10 });
    if (this.screenReader) {
      const edge = which === "sb" ? "before" : "after";
      speak(on ? `Space ${edge} removed` : `Space ${edge}`);
    }
  }

  setSpacing(lh: number, sb: number, sa: number): void {
    this.setParagraph({
      lh: Math.max(0.5, Math.min(3, lh)),
      sb: Math.max(0, Math.min(72, sb)),
      sa: Math.max(0, Math.min(72, sa)),
    });
  }

  paragraphSpacing(): { lh: number; sb: number; sa: number } {
    const para = paragraphStyle(this.doc, this.head);
    return { lh: para.lh || 1.15, sb: para.sb ?? 0, sa: para.sa ?? 0 };
  }

  setSuggestions(list: SuggestionMeta[]): void {
    this.suggestions = list.slice();
    this.render();
  }

  upsertSuggestion(meta: SuggestionMeta): void {
    const i = this.suggestions.findIndex((s) => s.id === meta.id);
    if (i >= 0) this.suggestions[i] = meta;
    else this.suggestions.push(meta);
    this.render();
  }

  suggestionCards(): { id: string; kind: "ins" | "del"; quote: string; start: number; name: string; color: string }[] {
    const spans = suggestionSpans(this.doc);
    const out: { id: string; kind: "ins" | "del"; quote: string; start: number; name: string; color: string }[] = [];
    for (const span of spans) {
      if (out.some((card) => card.id === span.id && card.kind === span.kind)) continue;
      const meta = this.suggestions.find((s) => s.id === span.id);
      out.push({
        id: span.id,
        kind: span.kind,
        quote: span.quote,
        start: span.start,
        name: meta?.name || "Suggestion",
        color: meta?.color || (span.kind === "del" ? "#c5221f" : "#188038"),
      });
    }
    return out;
  }

  acceptSuggestion(id: string): void {
    if (this.role !== "edit") return;
    const delta = acceptDelta(this.doc, id);
    if (delta) this.localDelta(delta, this.head);
  }

  rejectSuggestion(id: string): void {
    if (this.role !== "edit") return;
    const delta = rejectDelta(this.doc, id);
    if (delta) this.localDelta(delta, this.head);
  }

  acceptAllSuggestions(): void {
    if (this.role !== "edit") return;
    const ids = [...new Set(this.suggestionCards().map((card) => card.id))];
    for (const id of ids) this.acceptSuggestion(id);
  }

  rejectAllSuggestions(): void {
    if (this.role !== "edit") return;
    const ids = [...new Set(this.suggestionCards().map((card) => card.id))];
    for (const id of ids) this.rejectSuggestion(id);
  }

  insertFootnote(text: string): void {
    const attrs: Attrs = { embed: "fn", label: text.trim().slice(0, 500) || "Footnote" };
    if (this.mode === "suggest") attrs.sug = this.ensureOpenSug();
    this.insertEmbed(attrs);
  }

  setFootnote(index: number, text: string): void {
    if (this.doc.styles[index]?.embed !== "fn") return;
    this.localDelta(this.patchIndices([index], { label: text.trim().slice(0, 500) || "Footnote" }), index);
  }

  setColumns(cols: 1 | 2 | 3): void {
    const delta = setColumnsDelta(this.doc, this.head, cols);
    if (!isNoop(delta)) this.localDelta(delta, this.head);
  }

  /** Gap in px and whether to draw the line between columns. */
  setColumnOptions(gap: number, line: boolean): void {
    const delta = setColumnOptionsDelta(this.doc, this.head, gap, line);
    if (!isNoop(delta)) this.localDelta(delta, this.head);
    if (this.screenReader) speak(line ? "Column line" : "No column line");
  }

  columnFrame(): { gap: number; line: boolean; gutters: { x: number; line: boolean }[] } {
    const para = paragraphStyle(this.doc, this.head);
    return {
      gap: columnGap(para.cg),
      line: para.nl !== true,
      gutters: this.layout.gutters.map((gutter) => ({ x: gutter.x, line: gutter.line !== false })),
    };
  }

  insertSection(kind: SectionKind): void {
    const at = Math.min(this.head, Math.max(0, this.doc.text.length - 1));
    this.localDelta(insertSectionDelta(this.doc, at, kind), at + 1);
  }

  applyCase(mode: CaseMode): void {
    const delta = caseDelta(this.doc, Math.min(this.anchor, this.head), Math.max(this.anchor, this.head), mode);
    if (delta) this.localDelta(delta, this.head);
  }

  insertEquation(src: string): void {
    const label = src.trim().slice(0, 400) || "x^2";
    const attrs: Attrs = { embed: "eq", label };
    if (this.mode === "suggest") attrs.sug = this.ensureOpenSug();
    this.insertEmbed(attrs);
  }

  setEquation(index: number, src: string): void {
    if (this.doc.styles[index]?.embed !== "eq") return;
    this.localDelta(this.patchIndices([index], { label: src.trim().slice(0, 400) || "x^2" }), index);
  }

  setImageRotation(index: number, rot: number): void {
    if (this.doc.styles[index]?.embed !== "img") return;
    const deg = ((Math.round(rot) % 360) + 360) % 360;
    this.localDelta(this.patchIndices([index], { rot: deg || null }), index);
  }

  replaceImage(index: number, src: string): void {
    if (this.doc.styles[index]?.embed !== "img") return;
    const next = src.trim().slice(0, 200000);
    if (!next) return;
    this.localDelta(this.patchIndices([index], { src: next }), index);
    if (this.screenReader) speak("Image replaced");
  }

  /** Restore the size from insert, and clear rotation and text wrapping. */
  resetImage(index: number): void {
    const style = this.doc.styles[index];
    if (style?.embed !== "img") return;
    this.localDelta(this.patchIndices([index], {
      iw: style.ow || style.iw || null,
      ih: style.oh || style.ih || null,
      rot: null,
      wp: null,
    }), index);
    if (this.screenReader) speak("Image reset");
  }

  setImageSize(index: number, w: number, h: number): void {
    if (this.doc.styles[index]?.embed !== "img") return;
    const iw = Math.max(24, Math.min(contentWidth(), Math.round(w)));
    const ih = Math.max(24, Math.min(800, Math.round(h)));
    this.localDelta(this.patchIndices([index], { iw, ih }), index);
  }

  setAltText(index: number, alt: string): void {
    if (this.doc.styles[index]?.embed !== "img") return;
    this.localDelta(this.patchIndices([index], { alt: alt.trim().slice(0, 200) || "Image" }), index);
  }

  /** Inline, wrap text beside the image, or break so text starts below it. */
  setImageWrap(index: number, mode: "inline" | "wrap" | "break"): void {
    if (this.doc.styles[index]?.embed !== "img") return;
    this.localDelta(this.patchIndices([index], { wp: mode === "inline" ? null : mode }), index);
    if (this.screenReader) speak(mode === "wrap" ? "Wrap text" : mode === "break" ? "Break text" : "Inline");
  }

  imageFrames(): { wrap: string; x: number; y: number; w: number; h: number; lineH: number; textX: number; belowX: number }[] {
    const lines = this.layout.lines;
    const out: { wrap: string; x: number; y: number; w: number; h: number; lineH: number; textX: number; belowX: number }[] = [];
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n];
      for (const g of line.glyphs) {
        if (this.doc.styles[g.i]?.embed !== "img") continue;
        const drawn = g.h || line.h;
        const text = line.glyphs.find((item) => item.i !== g.i) || lines[n + 1]?.glyphs[0];
        const below = lines.find((item) => item.y >= line.y + drawn - 4 && item.glyphs.some((glyph) => glyph.i !== g.i));
        const belowGlyph = below?.glyphs.find((glyph) => glyph.i !== g.i);
        out.push({
          wrap: this.doc.styles[g.i]?.wp || "inline",
          x: g.x,
          y: line.y,
          w: g.w,
          h: drawn,
          lineH: line.h,
          textX: text?.x ?? line.x,
          belowX: belowGlyph?.x ?? -1,
        });
      }
    }
    return out;
  }

  selectedImage(): number | null {
    const lo = Math.min(this.anchor, this.head);
    const hi = Math.max(this.anchor, this.head);
    if (hi - lo > 1) return null;
    return this.doc.styles[lo]?.embed === "img" ? lo : null;
  }

  addBookmark(): string {
    const end = paraBounds(this.doc, this.head).end;
    const existing = this.doc.styles[end]?.bm;
    if (typeof existing === "string" && existing) return existing;
    const id = bookmarkId();
    this.localDelta(this.patchIndices([end], { bm: id }), this.head);
    return id;
  }

  insertToc(): void {
    const at = Math.min(this.anchor, this.head);
    this.localDelta(insertTocDelta(this.doc, at), at);
  }

  updateToc(): void {
    const delta = updateTocDelta(this.doc);
    if (delta) this.localDelta(delta, this.head);
  }

  linkHeading(bm: string, label: string): void {
    if (!bm) return;
    const href = "#" + bm;
    if (this.anchor === this.head) {
      const attrs = this.textAttrs();
      attrs.link = href;
      const lo = this.head;
      this.localDelta(splice(lo, lo, [{ t: "i", s: label || href, a: attrs }], this.doc.text.length), lo + (label || href).length);
      return;
    }
    this.applyText({ link: href });
  }

  ensureHeadingMarks(): void {
    const delta = assignBookmarks(this.doc);
    if (!delta) return;
    const anchor = this.anchor;
    const head = this.head;
    this.localDelta(delta, head);
    this.anchor = this.clamp(anchor);
    this.head = this.clamp(head);
    this.render();
  }

  followLink(url: string): void {
    if (url.startsWith("#")) {
      const at = bookmarkAt(this.doc, url.slice(1));
      if (at != null) {
        this.setSelection(at, at);
        this.scrollHeadIntoView();
      }
      return;
    }
    window.open(url, "_blank", "noopener");
  }

  private suggestColors(): Record<string, string> {
    const colors: Record<string, string> = {};
    for (const card of this.suggestionCards()) colors[card.id] = card.color;
    return colors;
  }

  setAnchor(contentCid: string, locked: boolean): void {
    this.contentCid = contentCid;
    this.anchorLock = locked;
    this.hooks.onChange();
  }

  private canEdit(): boolean {
    return this.role !== "view" && this.mode !== "view" && !this.preview && !docIsSigned(this.doc) && !this.anchorLock && !this.contentCid;
  }

  private ownSuggestionIds(): Set<string> {
    const own = new Set(this.suggestions.filter((s) => s.sid === this.sync.sid).map((s) => s.id));
    if (this.openSug) own.add(this.openSug);
    return own;
  }

  private noteSuggestion(id: string): void {
    if (this.suggestions.some((s) => s.id === id)) return;
    const meta: SuggestionMeta = { id, sid: this.sync.sid, name: this.name || "Guest", color: this.color, ts: Date.now() };
    this.upsertSuggestion(meta);
    this.hooks.onSuggestion?.(meta);
  }

  private ensureOpenSug(): string {
    const prev = this.head > 0 ? this.doc.styles[this.head - 1]?.sug : undefined;
    if (typeof prev === "string" && this.ownSuggestionIds().has(prev)) {
      this.openSug = prev;
      return prev;
    }
    const id = ("s" + Math.random().toString(36).slice(2, 10)).slice(0, 40);
    this.openSug = id;
    this.noteSuggestion(id);
    return id;
  }

  private imageAt(page: number, x: number, y: number): number | null {
    for (let i = 0; i < this.doc.text.length; i++) {
      if (this.doc.styles[i]?.embed !== "img") continue;
      const box = imageBox(this.layout, i);
      if (!box || box.page !== page) continue;
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return i;
    }
    return null;
  }

  private placeImageFrame(): void {
    for (const el of [...this.overlay.querySelectorAll(".image-frame, .image-handle")]) el.remove();
    if (this.preview || this.mode === "view") return;
    const index = this.selectedImage();
    if (index == null) return;
    const box = imageBox(this.layout, index);
    if (!box) return;
    const frame = document.createElement("div");
    frame.className = "image-frame";
    frame.style.left = box.x + "px";
    frame.style.top = stackOffset(box.page, box.y) + "px";
    frame.style.width = box.w + "px";
    frame.style.height = box.h + "px";
    this.overlay.appendChild(frame);
    for (const corner of ["nw", "ne", "sw", "se"]) {
      const handle = document.createElement("div");
      handle.className = "image-handle";
      handle.dataset.corner = corner;
      const left = corner.includes("w") ? box.x - 4 : box.x + box.w - 4;
      const top = corner.includes("n") ? box.y - 4 : box.y + box.h - 4;
      handle.style.left = left + "px";
      handle.style.top = stackOffset(box.page, top) + "px";
      handle.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const st = this.doc.styles[index];
        this.resize = { index, corner, x: ev.clientX, y: ev.clientY, w: st?.iw || box.w, h: st?.ih || box.h, rot: st?.rot || 0 };
      });
      this.overlay.appendChild(handle);
    }
    const knob = document.createElement("div");
    knob.className = "image-handle rot";
    knob.dataset.corner = "rot";
    knob.title = "Rotate";
    knob.style.left = box.x + box.w / 2 - 5 + "px";
    knob.style.top = stackOffset(box.page, box.y - 18) + "px";
    knob.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const st = this.doc.styles[index];
      this.resize = { index, corner: "rot", x: ev.clientX, y: ev.clientY, w: st?.iw || box.w, h: st?.ih || box.h, rot: st?.rot || 0 };
    });
    this.overlay.appendChild(knob);
  }

  /** Docs: "* " or "- " at the start of a paragraph makes a bulleted list, "1. " or "1) " a numbered one. */
  private maybeAutolist(): void {
    if (this.mode !== "edit" || !this.autocorrect) return;
    let start = this.head;
    while (start > 0 && !isBreak(this.doc.text[start - 1]!) && this.doc.text[start - 1] !== CELL) start--;
    if (start > 0 && this.doc.text[start - 1] === CELL) return;
    const marker = this.doc.text.slice(start, this.head);
    const kind: ListKind | null = /^[*-] $/.test(marker) ? "bullet" : /^1[.)] $/.test(marker) ? "numbered" : null;
    if (!kind || paragraphStyle(this.doc, this.head).list) return;
    const ops = [];
    if (start > 0) ops.push({ t: "r" as const, n: start });
    ops.push({ t: "d" as const, n: marker.length });
    this.sync.local({ ops });
    this.head = this.clamp(start);
    this.anchor = this.head;
    this.toggleList(kind);
  }

  private maybeAutocorrect(): void {
    if (!this.autocorrect) return;
    const hit = autocorrectSpan(this.doc.text, this.head, this.subs);
    if (!hit) return;
    const attrs = styleToAttrs(this.doc.styles[hit.start], this.doc.text[hit.start]);
    const ops = [];
    if (hit.start > 0) ops.push({ t: "r" as const, n: hit.start });
    ops.push({ t: "d" as const, n: hit.end - hit.start });
    ops.push(attrs ? { t: "i" as const, s: hit.value, a: attrs } : { t: "i" as const, s: hit.value });
    this.sync.local({ ops });
    const shift = hit.value.length - (hit.end - hit.start);
    this.head = this.clamp(this.head + shift);
    this.anchor = this.head;
  }
}

function headPt(h: Heading): number {
  return { title: 26, subtitle: 15, h1: 20, h2: 16, h3: 14, h4: 12, h5: 11, h6: 11, normal: 11 }[h] || 11;
}

function wordBounds(doc: Doc, index: number): [number, number] {
  const isWord = (ch: string) => !!ch && !isBreak(ch) && !/\s/.test(ch);
  let a = Math.max(0, Math.min(index, doc.text.length - 1));
  let b = a;
  if (!isWord(doc.text[a]) && a > 0 && isWord(doc.text[a - 1])) a -= 1;
  while (a > 0 && isWord(doc.text[a - 1])) a--;
  while (b < doc.text.length - 1 && isWord(doc.text[b])) b++;
  return [a, b];
}

function escapeHtml(ch: string): string {
  if (ch === "&") return "&amp;";
  if (ch === "<") return "&lt;";
  if (ch === ">") return "&gt;";
  return ch;
}

export function encodeCommands(delta: Delta): Command[] {
  return deltaToCommands(delta);
}

export function decodeCommands(commands: Command[]): Delta {
  return commandsToDelta(commands);
}

function defaultEmacsKeys(): boolean {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem("fipen:emacs-keys") : null;
  if (saved === "1" || saved === "0") return saved === "1";
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}
