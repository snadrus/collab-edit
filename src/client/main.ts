import { hostBase, routePath, shareLink, withKeptQuery } from "../../p2p/src/host-base.ts";
import { appendRoleShareRows, liveShareLink, roleTokenFromHash } from "../../p2p/src/roles.ts";
import type { Command } from "../shared/commands.ts";
import type { Role } from "../shared/access.ts";
import type { Heading } from "../shared/doc.ts";
import { BULLET_GLYPHS, docIsSigned, plainText, restoreDoc, snapshotDoc } from "../shared/doc.ts";
import {
  canonicalUnsigned,
  chainIdFor,
  chainLabel,
  contentHashOf,
  docFromCanonical,
  hashBytes,
  normalizeAddress,
  readStored,
  signatureAttrs,
  typedDataJson,
  DEFAULT_PURPOSE,
  unsignedBytes,
  verifyStored,
} from "../shared/sign.ts";
import {
  base64ToBytes,
  bytesToBase64,
  fromDocx,
  fromFelarumi,
  fromOdt,
  fromHtml,
  fromMarkdown,
  fromPlain,
  toDocx,
  toFelarumi,
  toEpub,
  toHtml,
  toMarkdown,
  toOdt,
  toPdf,
  toRtf,
  toText,
} from "../shared/io.ts";
import { hexAlpha } from "../shared/palette.ts";
import { type PageSpec } from "../shared/page.ts";
import { DEFAULT_SUBS } from "../shared/spell.ts";
import type { Thread } from "../shared/threads.ts";
import type { SuggestionMeta } from "../shared/suggest.ts";
import { mountChrome, type Chrome } from "./chrome.ts";
import { loadHunspell, wordKnown } from "./dict.ts";
import { diffWords, encodeStrokes, lookupWord } from "../shared/tools.ts";
import { loadQueue, saveQueue } from "./offline.ts";
import { MB, ML, MR, MT, PAGE_H, PAGE_W, RULER_H, applyPage, currentPage, setViewFit } from "./layout.ts";
import { Editor, decodeCommands, encodeCommands, type RemoteCaret } from "./editor.ts";
import { MORE_FONTS, fontFamilyCss, rememberFont, savedFonts } from "./fonts.ts";
import { speak } from "./screen-reader.ts";
import { openNotifyPanel, openPersonCardAt } from "./mentions.ts";
import { avatarInnerHtml, learnWallet, myWallet, refreshIdentity, resolveDisplayName, selfPerson, showSelfIdentity, watchWallet } from "../shared/person.ts";
import { mountOfflineChip } from "../shared/offline.ts";

interface InitMsg {
  t: "init";
  rev: number;
  snapshot: { text: string; runs: { n: number; s: Record<string, unknown> }[] };
  title: string;
  self: { sid: string; name: string; color: string };
  presence: RemoteCaret[];
  threads?: Thread[];
  suggestions?: SuggestionMeta[];
  page?: PageSpec;
  contentCid?: string;
  locked?: boolean;
  role?: Role;
  trashed?: boolean;
  resume?: boolean;
  catchup?: { rev: number; sid: string; reqId: number; commands: Command[] }[];
}

interface VersionRow {
  rev: number;
  ts: number;
  sid: string;
  name: string;
  color: string;
  label: string;
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function sid(): string {
  let id = sessionStorage.getItem("felarumi-sid") || sessionStorage.getItem("folio-sid");
  if (!id) id = crypto.randomUUID();
  sessionStorage.setItem("felarumi-sid", id);
  return id;
}

/** Stable, opaque per-person key for the hub's color choice: wallet, else this browser's id, else the tab. */
function personKey(fallback: string): string {
  let seed = "";
  try {
    seed = myWallet() || localStorage.getItem("fipen:browser-id") || "";
  } catch {
    seed = "";
  }
  seed = (seed || fallback).toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  return "p" + h.toString(36);
}

function displayName(): string {
  return resolveDisplayName();
}

function docIdFromPath(): string | null {
  const m = routePath().match(/^\/d\/([^/]+)\/?$/);
  return m ? decodeURIComponent(m[1]) : null;
}

function toast(text: string): void {
  const el = document.querySelector("#toast") as HTMLElement;
  el.textContent = text;
  el.hidden = false;
  window.setTimeout(() => {
    el.hidden = true;
  }, 1800);
}

function drawRuler(): void {
  const canvas = document.querySelector("#ruler") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = PAGE_W * dpr;
  canvas.height = RULER_H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PAGE_W, RULER_H);
  ctx.strokeStyle = "#c4c7c5";
  ctx.fillStyle = "#444746";
  ctx.font = "11px Roboto, sans-serif";
  ctx.textBaseline = "top";
  ctx.beginPath();
  ctx.moveTo(0, RULER_H - 0.5);
  ctx.lineTo(PAGE_W, RULER_H - 0.5);
  ctx.stroke();
  for (let x = 0; x <= PAGE_W; x += 8) {
    const inch = x % 96 === 0;
    const half = x % 48 === 0;
    const h = inch ? 14 : half ? 9 : 5;
    ctx.strokeStyle = inch ? "#80868b" : "#c4c7c5";
    ctx.beginPath();
    ctx.moveTo(x + 0.5, RULER_H);
    ctx.lineTo(x + 0.5, RULER_H - h);
    ctx.stroke();
    if (inch && x > 0) ctx.fillText(String(x / 96), x + 3, 2);
  }
  ctx.fillStyle = "rgba(11,87,208,0.18)";
  ctx.fillRect(0, 0, ML, RULER_H);
  ctx.fillRect(PAGE_W - MR, 0, MR, RULER_H);
  const mark = ML + rulerIndentPx;
  ctx.fillStyle = "#202124";
  ctx.beginPath();
  ctx.moveTo(mark, RULER_H - 2);
  ctx.lineTo(mark - 5, RULER_H - 12);
  ctx.lineTo(mark + 5, RULER_H - 12);
  ctx.closePath();
  ctx.fill();
  drawVRuler();
}

function drawVRuler(): void {
  const canvas = document.querySelector("#vruler") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = 28 * dpr;
  canvas.height = PAGE_H * dpr;
  canvas.style.height = PAGE_H + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 28, PAGE_H);
  ctx.fillStyle = "rgba(11,87,208,0.18)";
  ctx.fillRect(0, 0, 28, MT);
  ctx.fillRect(0, PAGE_H - MB, 28, MB);
  ctx.font = "10px Roboto, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let y = 0; y <= PAGE_H; y += 8) {
    const inch = y % 96 === 0;
    const half = y % 48 === 0;
    const w = inch ? 14 : half ? 9 : 5;
    ctx.strokeStyle = inch ? "#80868b" : "#c4c7c5";
    ctx.beginPath();
    ctx.moveTo(28, y + 0.5);
    ctx.lineTo(28 - w, y + 0.5);
    ctx.stroke();
    if (inch && y > 0) ctx.fillText(String(y / 96), 12, y);
  }
  const mark = (y: number) => {
    ctx.fillStyle = "#202124";
    ctx.beginPath();
    ctx.moveTo(26, y);
    ctx.lineTo(14, y - 5);
    ctx.lineTo(14, y + 5);
    ctx.closePath();
    ctx.fill();
  };
  mark(MT);
  mark(PAGE_H - MB);
}

let rulerIndentPx = 0;

function p2pSecret(kind: "doc" | "book", id: string): string {
  try {
    return localStorage.getItem("felarumi-secret:" + kind + ":" + id) || "";
  } catch {
    return "";
  }
}

function withWire(path: string, hash: string): string {
  return withKeptQuery(path, hash);
}

function docUrl(id: string): string {
  const path = routePath();
  const here = path === "/d/" + id || path === "/d/" + id + "/";
  const hash = (here ? location.hash.replace(/^#/, "") : "") || p2pSecret("doc", id);
  return withWire(hostBase() + "/d/" + id, hash);
}

/** A private ProvenStorage link (`#…&fp=…`) keeps its private part when the blank document opens. */
function withPrivateTail(url: string): string {
  const fp = location.hash.match(/(?:^#|&)(fp=.*)$/)?.[1];
  if (!fp) return url;
  return url + (url.includes("#") ? (url.endsWith("#") ? "" : "&") : "#") + fp;
}

async function mountHome(): Promise<void> {
  (document.querySelector("#home") as HTMLElement).hidden = false;
  document.title = "ProvenPen";
  const recent = document.querySelector("#recent") as HTMLElement;
  const blank = document.querySelector("#blank") as HTMLButtonElement;
  blank.addEventListener("click", async () => {
    const res = await fetch("/api/docs", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const body = (await res.json()) as { id: string };
    location.href = withPrivateTail(docUrl(body.id));
  });
  const docs = (await fetch("/api/docs").then((r) => r.json())) as { id: string; title: string; updated: number }[];
  const trashed = (await fetch("/api/docs?trash=1").then((r) => r.json())) as { id: string; title: string; updated: number }[];
  recent.innerHTML = "";
  if (!docs.length) recent.innerHTML = "<li class='empty'>No documents yet.</li>";
  for (const doc of docs) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = docUrl(doc.id);
    const name = document.createElement("span");
    name.textContent = doc.title;
    const time = document.createElement("time");
    time.dateTime = new Date(doc.updated).toISOString();
    time.textContent = new Date(doc.updated).toLocaleString();
    a.append(name, time);
    li.appendChild(a);
    recent.appendChild(li);
  }
  const trash = document.querySelector("#trash") as HTMLElement;
  trash.innerHTML = "";
  if (!trashed.length) trash.innerHTML = "<li class='empty'>Trash is empty.</li>";
  for (const doc of trashed) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = docUrl(doc.id);
    a.textContent = doc.title;
    const restore = document.createElement("button");
    restore.type = "button";
    restore.textContent = "Restore";
    restore.addEventListener("click", () => {
      void fetch("/api/docs/" + encodeURIComponent(doc.id) + "/restore", { method: "POST" }).then(() => location.reload());
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => {
      void fetch("/api/docs/" + encodeURIComponent(doc.id), { method: "DELETE" }).then(() => location.reload());
    });
    li.append(a, restore, remove);
    trash.appendChild(li);
  }
}

/** Wallet name + live account switching. Never throws; a broken wallet shows a dismissible notice. */
function attachWallet(renameSelf: () => void): void {
  const safeRename = () => {
    try {
      renameSelf();
    } catch {
      /* editor not ready */
    }
  };
  let broken = false;
  try {
    void learnWallet()
      .then(async (changed) => {
        if (changed) safeRename();
        if (await refreshIdentity(myWallet())) safeRename();
      })
      .catch(() => {});
    const hook = watchWallet(safeRename);
    (window as unknown as { __walletSwitch?: (a: string[]) => Promise<void> }).__walletSwitch = hook;
    broken = !!hook.failed;
  } catch (err) {
    broken = true;
    console.warn("ProvenPen: wallet unavailable", err);
  }
  if (broken) walletNotice();
}

function walletNotice(): void {
  if (document.querySelector("#wallet-notice")) return;
  const note = document.createElement("div");
  note.id = "wallet-notice";
  note.setAttribute("role", "status");
  note.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:80;max-width:360px;padding:8px 12px;border-radius:8px;background:#fff8e1;border:1px solid #f0c36d;font:13px system-ui,sans-serif;box-shadow:0 1px 4px rgba(0,0,0,.2)";
  note.textContent = "Your wallet extension could not be connected. Editing and collaboration still work. ";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Dismiss";
  close.addEventListener("click", () => note.remove());
  note.append(close);
  document.body.append(note);
}

function mountEditor(id: string, shareToken = ""): void {
  (document.querySelector("#editor") as HTMLElement).hidden = false;
  drawRuler();
  const session = sid();
  const pages = document.querySelector("#pages") as HTMLElement;
  const overlay = document.querySelector("#overlay") as HTMLElement;
  const input = document.querySelector("#input") as HTMLElement;
  const stack = document.querySelector("#stack") as HTMLElement;
  const title = document.querySelector("#title") as HTMLInputElement;
  const status = document.querySelector("#status") as HTMLElement;
  const avatars = document.querySelector("#avatars") as HTMLElement;
  const nameBtn = document.querySelector("#name-btn") as HTMLButtonElement;
  let zoom = 1;
  let editor!: Editor;
  let showRuler = true;
  let showOutline = false;
  let spellAt = 0;
  let ws: WebSocket | null = null;
  let chrome: Chrome;
  let anchorWait: (() => void) | null = null;
  const people = () => [{ sid: session, name: displayName(), color: editor.color }, ...editor.remotes.values()];
  const lastPointer = { x: 0, y: 0 };
  document.addEventListener("pointerdown", (e) => Object.assign(lastPointer, { x: e.clientX, y: e.clientY }), true);
  /** After an @-mention (or Notify on a card): offer to notify them. Sending needs the user's click. */
  const notifyPerson = (address: string) => {
    if (address === myWallet()) return;
    openNotifyPanel(address, { docTitle: () => title.value, docUrl: () => location.href, toast });
  };
  const api = {
    ready: false,
    getText: () => editor.getText(),
    setSelection: (a: number, b: number) => editor.setSelection(a, b),
    selection: () => ({ anchor: editor.anchor, head: editor.head }),
    caretStats: () => ({ ...editor.caretStats }),
    checkCaret: (reason = "test") => editor.checkCaret(reason),
    setEmacsKeys: (on: boolean) => { editor.emacsKeys = on; },
    insertText: (text: string) => editor.insertText(text),
    pasteHtml: (html: string, plain = "") => editor.paste(html, plain),
    remoteCount: () => editor.remotes.size,
    color: () => editor.color,
    insertVote: (emoji: string) => editor.insertVote(emoji),
    toggleVote: (index: number) => editor.toggleVote(index),
    voteNames: () => editor.voteNames(),
    addComment: (text: string) => {
      const id = ("c" + Math.random().toString(36).slice(2, 12)).slice(0, 40);
      const quote = editor.addCommentMark(id);
      if (quote == null) return false;
      const thread: Thread = { id, sid: session, name: editor.name, color: editor.color, text, ts: Date.now(), quote, resolved: false, replies: [] };
      chrome.upsert(thread);
      ws?.send(JSON.stringify({ t: "thread", id, text, quote }));
      return true;
    },
    reply: (id: string, text: string) => {
      const replyId = ("r" + Math.random().toString(36).slice(2, 12)).slice(0, 40);
      ws?.send(JSON.stringify({ t: "reply", id, replyId, text }));
    },
    threads: () => editor.threads.map((t) => ({ id: t.id, text: t.text, resolved: t.resolved, replies: t.replies.map((r) => r.text), name: t.name })),
    insertTable: (rows: number, cols: number) => editor.insertTable(rows, cols),
    tableRows: () => editor.tableRowCount(),
    listMarkers: () => editor.listMarkers(),
    lineBoxes: () => editor.lineBoxes(),
    tableLooks: () => editor.tableLooks(),
    tableFrame: () => editor.tableFrame(),
    tableMerges: () => editor.tableMerges(),
    tableCells: () => editor.tableCells(),
    mergeCells: () => editor.mergeCells(),
    mergeDown: () => editor.mergeDown(),
    unmergeCells: () => editor.unmergeCells(),
    nameVersion: (label: string) =>
      new Promise<number>((resolve) => {
        nameWait = resolve;
        send({ t: "namever", label });
      }),
    versions: () => historyRows.slice(),
    previewVersion: (rev: number) =>
      new Promise<void>((resolve) => {
        previewWait = resolve;
        openHistory();
        send({ t: "preview", rev });
      }),
    restorePreview: () => {
      const target = editor.preview;
      if (target) editor.replaceDocument(target);
      closeHistory();
    },
    exportFelarumi: () => toFelarumi(title.value, editor.doc, editor.threads, currentPage()),
    importFelarumi: (raw: string) => importBundle(fromFelarumi(raw)),
    exportDocx: async () => bytesToBase64(await toDocx(editor.doc)),
    importDocx: async (b64: string) => editor.replaceDocument(await fromDocx(base64ToBytes(b64))),
    styleAt: (index: number) => editor.styleAt(index),
    paraAt: (index: number) => editor.paraAt(index),
    previewMarks: () => editor.previewMarks.map((mark) => ({ start: mark.start, end: mark.end })),
    previewText: () => editor.preview ? plainText(editor.preview) : null,
    toggleBold: () => editor.toggleMark("b"),
    dirty: () => editor.dirty(),
    /** The doc as this client sees it (unacked edits included), for a guest's "Save a copy" while the owner is away. */
    copyState: () => ({
      raw: JSON.stringify({ kind: "felarumi-p2p", title: title.value, snapshot: snapshotDoc(editor.doc) }),
      title: title.value,
      rev: editor.sync.rev,
      dirty: editor.dirty(),
    }),
    headings: () => editor.headings(),
    misspelled: () => editor.misspelledWords(),
    showOutline: () => setOutline(true),
    tabs: () => editor.tabs().map((t) => ({ id: t.id, name: t.name, level: t.level, text: editor.doc.text.slice(t.from, t.end).replace(/\n$/, "") })),
    currentTab: () => editor.currentTab().id,
    page: () => currentPage(),
    setHeading: (h: Heading) => editor.setHeading(h),
    setMode: (mode: "edit" | "suggest" | "view") => editor.setMode(mode),
    mode: () => editor.mode,
    suggestions: () => editor.suggestionCards().map((card) => ({ id: card.id, kind: card.kind, quote: card.quote })),
    acceptSuggestion: (id: string) => editor.acceptSuggestion(id),
    setPageless: (on: boolean) => setPageless(on),
    insertFootnote: (text: string) => editor.insertFootnote(text),
    spacing: () => editor.paragraphSpacing(),
    setColumns: (cols: 1 | 2 | 3) => editor.setColumns(cols),
    columnFrame: () => editor.columnFrame(),
    insertSection: (kind: "cont" | "next") => editor.insertSection(kind),
    applyCase: (mode: "lower" | "upper" | "title") => editor.applyCase(mode),
    insertEquation: (src: string) => editor.insertEquation(src),
    insertImage: (src: string, alt: string, w: number, h: number) => editor.insertImage(src, alt, w, h),
    setImageRotation: (index: number, rot: number) => editor.setImageRotation(index, rot),
    imageFrames: () => editor.imageFrames(),
    setImageWrap: (index: number, mode: "inline" | "wrap" | "break") => editor.setImageWrap(index, mode),
    setImageSize: (index: number, w: number, h: number) => editor.setImageSize(index, w, h),
    role: () => editor.role,
    insertCitation: (author: string, year: string, title: string) => editor.insertCitation(author, year, title),
    insertChart: (label: string) => editor.insertChart(label),
    insertDrawing: (src: string) => editor.insertDrawing(src),
    insertBibliography: () => editor.insertBibliography(),
    setWatermark: (text: string) => {
      usePage({ ...currentPage(), watermark: text });
      editor.render();
      sendPage();
    },
    lookup: (word: string) => lookupWord(word),
    diffWords: (before: string, after: string) => diffWords(before, after),
    signed: () => docIsSigned(editor.doc) || editor.anchorLock || !!editor.contentCid,
    contentCid: () => editor.contentCid,
    signatures: () => signatureRows(),
    signatureBoxes: () => editor.signatureBoxes(),
    forceText: (text: string) => editor.forceText(text),
    signWithCid: (name: string, contentCid: string) => signDocument(name, contentCid),
  };
  (window as unknown as { __editor: typeof api }).__editor = api;

  const pump = () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const msg = editor.sync.takeOutbound();
    if (!msg) return;
    ws.send(JSON.stringify({ t: "op", sid: session, reqId: msg.reqId, rev: msg.baseRev, commands: encodeCommands(msg.delta) }));
  };

  const sendSel = () => {
    if (!ws || ws.readyState !== WebSocket.OPEN || !editor.ready) return;
    ws.send(JSON.stringify({ t: "sel", anchor: editor.anchor, head: editor.head }));
  };

  let fontShown = "Open Sans";
  const refreshChrome = () => {
    const live = navigator.onLine && !!ws && ws.readyState === WebSocket.OPEN;
    if (!document.documentElement.dataset.saveOwner) status.textContent = live ? (editor.dirty() ? "Saving…" : "All changes saved") : "Offline, changes will sync";
    const state = editor.markState();
    press("bold", state.b);
    press("italic", state.i);
    press("underline", state.u);
    press("align-left", state.align === "left");
    press("align-center", state.align === "center");
    press("align-right", state.align === "right");
    press("align-justify", state.align === "justify");
    press("list-bullet", state.list === "bullet");
    press("list-numbered", state.list === "numbered");
    press("list-check", state.list === "check");
    press("strike", state.strike);
    setSelect("style", state.heading);
    const spacing = document.querySelector("#spacing") as HTMLSelectElement;
    const lh = String(state.lh);
    spacing.value = [...spacing.options].some((o) => o.value === lh) ? lh : "custom";
    if (MORE_FONTS.some((font) => font.name === state.font) && !savedFonts().includes(state.font)) {
      rememberFont(state.font);
      fillFonts();
    }
    setSelect("font", state.font);
    const shown = (document.querySelector("#font") as HTMLSelectElement).value;
    if (shown && shown !== "__more__") fontShown = shown;
    const size = document.querySelector("#size") as HTMLSelectElement;
    const sizeText = String(state.size);
    if ([...size.options].some((o) => o.value === sizeText)) size.value = sizeText;
    document.title = (title.value || "Untitled document") + " - ProvenPen";
    syncMode();
    syncSigned();
  };

  editor = new Editor(session, pages, overlay, input, "#f44336", {
    onOutbound: pump,
    onChange: () => {
      refreshChrome();
      chrome?.refresh();
      void persistQueue();
    },
    onSelection: () => {
      refreshChrome();
      renderOutline();
      sendSel();
      chrome?.refresh();
      syncCommentBubble();
      placeSelBar();
      syncEquationBar();
    },
    onPaint: () => {
      rulerIndentPx = editor.leftIndent() * 36;
      (document.querySelector("#ruler") as HTMLElement).classList.toggle("off", !showRuler);
      (document.querySelector("#vruler") as HTMLElement).classList.toggle("off", !showRuler);
      if (showRuler) drawRuler();
      renderOutline();
      chrome?.refresh();
    },
    onContext: (x, y, index) => openContext(x, y, index),
    onCommand: (name) => {
      if (name === "find") chrome.openFind(false);
      else if (name === "replace") chrome.openFind(true);
      else if (name === "link") chrome.openLink();
      else if (name === "comment") chrome.openComment();
      else if (name === "wordcount") chrome.openWordCount();
      else if (name === "shortcuts") chrome.openShortcuts();
      else if (name === "help") openHelp();
      else if (name === "history") openHistory();
      else if (name === "lookup") openLookup();
      else if (name === "saved") toast("All changes saved");
      else if (name === "paste-plain") void pastePlain();
      else if (name === "import") (document.querySelector("#import-file") as HTMLInputElement).click();
      else if (name === "print") openPrintPreview();
      else if (name === "menu-search") openMenuSearch();
      else if (name === "footnote") openFootnoteInsert();
      else if (name === "compact") document.body.classList.toggle("compact");
      else if (name === "header") openMargin("header");
      else if (name === "footer") openMargin("footer");
      else if (name === "alt") openAltAtCaret();
      else if (name === "discuss") openDiscussion();
    },
    onAt: (query) => chrome.syncAt(query),
    atKey: (e) => chrome.atKey(e),
    onEmbed: (index) => {
      const st = editor.styleAt(index);
      if (st.embed === "drop") chrome.showDropdown(index);
      else if (st.embed === "fn") openFootnote(index);
      else if (st.embed === "img") openAlt(index);
      else if (st.embed === "eq") openEquation(index);
      else if (st.embed === "sig") openSignatureDetails(index);
      else if (st.embed === "person") openPersonCardAt(lastPointer.x, lastPointer.y, st.addr, st.label || "Person", notifyPerson);
    },
    onSuggestion: (meta) => send({ t: "suggest", suggestion: meta }),
    onMargin: (which) => openMargin(which),
  });
  editor.name = displayName();
  chrome = mountChrome(editor, {
    send: (msg) => {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    },
    toast,
    people,
    participants: () => {
      const out = [...editor.remotes.values()].filter((r) => r.addr).map((r) => ({ address: r.addr!, name: r.name }));
      for (const st of editor.doc.styles) if (st?.embed === "person" && st.addr) out.push({ address: st.addr, name: st.label || "" });
      return out;
    },
    onMention: (address) => notifyPerson(address),
    // Peer-hosted docs: only the owner resolves. The server build keeps its own access rules.
    canResolve: () =>
      !(window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__ || localStorage.getItem("felarumi-owner:doc:" + id) === "1",
  });

  const applyZoom = (z: number) => {
    zoom = Math.min(2, Math.max(0.5, z));
    (stack.style as CSSStyleDeclaration & { zoom: string }).zoom = String(zoom);
    (document.querySelector("#zoom") as HTMLSelectElement).value = String(nearestZoom(zoom));
    editor.render();
  };

  // Phones: reflow text to the screen width (view only; the document keeps its page size) like Docs mobile.
  const PHONE_MAX = 640;
  const fitPhone = () => {
    const scroll = document.querySelector("#scroll") as HTMLElement | null;
    const phone = window.innerWidth <= PHONE_MAX;
    const width = phone ? Math.max(240, Math.min(window.innerWidth, scroll?.clientWidth || window.innerWidth) - 16) : null;
    document.body.classList.toggle("phone-fit", phone);
    if (setViewFit(width)) {
      if (phone && zoom !== 1) applyZoom(1);
      else editor.render();
    }
  };
  fitPhone();
  window.addEventListener("resize", fitPhone);

  // Phones: while typing, the formatting toolbar sits right above the on-screen keyboard (Docs mobile), and the
  // menubar / tab bar step aside. visualViewport gives the keyboard height on iOS; Android resizes the layout instead.
  // Keyboard up = the visual viewport is shorter than the layout (iOS) or the layout shrank at the same width (Android).
  let tallest = { width: window.innerWidth, height: window.innerHeight };
  const phoneEditing = () => {
    if (window.innerWidth !== tallest.width) tallest = { width: window.innerWidth, height: window.innerHeight };
    tallest.height = Math.max(tallest.height, window.innerHeight);
    const vv = window.visualViewport;
    const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    const keyboard = kb > 120 || tallest.height - window.innerHeight > 120;
    const on = window.innerWidth <= PHONE_MAX && document.activeElement === input && keyboard;
    const was = document.body.style.getPropertyValue("--kb");
    document.body.classList.toggle("phone-editing", on);
    document.body.style.setProperty("--kb", (on ? kb : 0) + "px");
    // The keyboard just opened or changed height: keep the caret above it.
    if (on && was !== kb + "px") editor?.revealCaret();
    // The toolbar/menubar just moved with the keyboard: the fixed Cut/Copy/Paste bar must follow its selection.
    requestAnimationFrame(() => requestAnimationFrame(() => placeSelBar()));
  };
  input.addEventListener("focus", phoneEditing);
  // A tap on a toolbar button may blur for a moment; re-check after focus settles.
  input.addEventListener("blur", () => window.setTimeout(phoneEditing, 150));
  window.visualViewport?.addEventListener("resize", phoneEditing);
  window.visualViewport?.addEventListener("scroll", phoneEditing);
  window.addEventListener("resize", phoneEditing);

  nameBtn.textContent = displayName();
  const renameSelf = () => {
    nameBtn.textContent = displayName();
    editor.name = displayName();
    ws?.send(JSON.stringify({ t: "name", name: displayName(), addr: myWallet() || undefined }));
    paintAvatars(editor, session);
  };
  window.addEventListener("storage", (event) => {
    if (event.key === "fifolders:display-name" || event.key?.startsWith("fil-identity:")) renameSelf();
  });
  // The wallet attaches after the editor is mounted and syncing: a broken wallet extension must never blank the page.
  window.setTimeout(() => attachWallet(renameSelf), 0);
  mountOfflineChip();

  // Touch: a floating Comment bubble over a selection (desktop uses the right-click menu).
  const bubble = document.createElement("button");
  bubble.type = "button";
  bubble.id = "comment-bubble";
  bubble.textContent = "💬 Comment";
  bubble.hidden = true;
  bubble.style.cssText = "position:fixed;z-index:70;padding:6px 12px;border-radius:16px;border:1px solid #dadce0;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25);font:500 14px system-ui,sans-serif";
  document.body.append(bubble);
  let lastPoint = { x: 0, y: 0 };
  document.addEventListener("pointerup", (ev) => {
    lastPoint = { x: ev.clientX, y: ev.clientY };
  });
  bubble.addEventListener("pointerdown", (ev) => ev.preventDefault());
  bubble.addEventListener("click", () => {
    bubble.hidden = true;
    chrome.openComment();
  });
  const touchy = () => window.matchMedia?.("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
  function syncCommentBubble(): void {
    const show = touchy() && editor.anchor !== editor.head && editor.role !== "view";
    bubble.hidden = !show;
    if (!show) return;
    bubble.style.left = Math.max(8, Math.min(lastPoint.x - 50, window.innerWidth - 130)) + "px";
    bubble.style.top = Math.max(8, lastPoint.y - 56) + "px";
  }
  const localRename = () => {
    const next = window.prompt("Name shown on your cursor", displayName());
    if (!next) return;
    sessionStorage.setItem("felarumi-name", next.trim().slice(0, 40) || "Guest");
    renameSelf();
  };
  const showIdentity = (anchor: HTMLElement) => showSelfIdentity(anchor, localRename);
  nameBtn.addEventListener("click", () => showIdentity(nameBtn));
  (window as unknown as { __showIdentity?: (el: HTMLElement) => void }).__showIdentity = showIdentity;

  title.addEventListener("change", () => sendTitle());
  title.addEventListener("input", () => {
    document.title = title.value + " - ProvenPen";
  });
  let titleTimer = 0;
  title.addEventListener("input", () => {
    window.clearTimeout(titleTimer);
    titleTimer = window.setTimeout(sendTitle, 400);
  });

  function sendTitle(): void {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ t: "title", title: title.value, ts: Date.now() }));
  }

  document.querySelector("#share")!.addEventListener("click", () => {
    openShare();
  });

  const keepCaret = (ev: Event) => {
    const target = ev.target as HTMLElement;
    if (target.closest("select, input")) return;
    ev.preventDefault();
  };
  document.querySelector("#toolbar")!.addEventListener("mousedown", keepCaret);
  document.querySelector("#toolbar-more-pop")?.addEventListener("mousedown", keepCaret);
  for (const sel of ["#table-tools", "#findbar"]) {
    document.querySelector(sel)!.addEventListener("mousedown", (ev) => {
      const target = ev.target as HTMLElement;
      if (target.closest("input, textarea, select")) return;
      ev.preventDefault();
    });
  }
  document.querySelector("#menubar")!.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
  });

  bindMenus(editor, {
    new: () => {
      fetch("/api/docs", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
        .then((r) => r.json())
        .then((body: { id: string }) => {
          location.href = docUrl(body.id);
        });
    },
    rename: () => title.focus(),
    history: () => openHistory(),
    "name-version": () => {
      const label = window.prompt("Name this version");
      if (label && label.trim()) send({ t: "namever", label: label.trim() });
    },
    makecopy: () => {
      void fetch("/api/docs/" + encodeURIComponent(id) + "/copy", { method: "POST" })
        .then((r) => r.json())
        .then((body: { id: string }) => window.open(docUrl(body.id), "_blank", "noopener"));
    },
    "download-felarumi": () => saveFile(safeName(title.value, ".pspen"), new Blob([toFelarumi(title.value, editor.doc, editor.threads, currentPage())], { type: "application/json" })),
    "download-docx": () => void toDocx(editor.doc).then((buf) => saveFile(safeName(title.value, ".docx"), new Blob([buf as BlobPart]))),
    "download-odt": () => void toOdt(editor.doc).then((buf) => saveFile(safeName(title.value, ".odt"), new Blob([buf as BlobPart]))),
    "download-html": () => saveFile(safeName(title.value, ".html"), new Blob([toHtml(editor.doc, title.value)], { type: "text/html" })),
    "download-txt": () => saveFile(safeName(title.value, ".txt"), new Blob([toText(editor.doc)], { type: "text/plain" })),
    "download-md": () => saveFile(safeName(title.value, ".md"), new Blob([toMarkdown(editor.doc)], { type: "text/markdown" })),
    "download-rtf": () => saveFile(safeName(title.value, ".rtf"), new Blob([toRtf(editor.doc)], { type: "application/rtf" })),
    "download-epub": () => void toEpub(editor.doc, title.value).then((buf) => saveFile(safeName(title.value, ".epub"), new Blob([buf as BlobPart], { type: "application/epub+zip" }))),
    "download-pdf": () => saveFile(safeName(title.value, ".pdf"), new Blob([toPdf(editor.doc, title.value) as BlobPart], { type: "application/pdf" })),
    import: () => (document.querySelector("#import-file") as HTMLInputElement).click(),
    print: () => openPrintPreview(),
    trash: () => void moveToTrash(),
    "page-setup": () => openPageSetup(),
    "paste-plain": () => void pastePlain(),
    delete: () => editor.insertText(""),
    ruler: () => {
      showRuler = !showRuler;
      syncView();
    },
    outline: () => setOutline(!showOutline),
    invisibles: () => {
      editor.invisibles = !editor.invisibles;
      editor.render();
      syncView();
    },
    "line-numbers": () => {
      editor.lineNumbers = !editor.lineNumbers;
      try { localStorage.setItem("fipen:line-numbers", editor.lineNumbers ? "1" : "0"); } catch { /* private mode */ }
      editor.render();
      syncView();
      if (editor.screenReader) speak(editor.lineNumbers ? "Line numbers" : "Line numbers off");
    },
    fullscreen: () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen();
    },
    compact: () => {
      document.body.classList.toggle("compact");
      syncView();
    },
    spelling: () => openSpelling(),
    dictionary: () => openDictionary(),
    lookup: () => openLookup(),
    "accept-all": () => editor.acceptAllSuggestions(),
    "reject-all": () => editor.rejectAllSuggestions(),
    "preview-accept": () => showSuggestPreview(true),
    "preview-reject": () => showSuggestPreview(false),
    compare: () => openCompare(),
    watermark: () => openWatermark(),
    chart: () => openChart(),
    drawing: () => openDrawing(),
    citation: () => openCitation(),
    bibliography: () => editor.insertBibliography(),
    preferences: () => openPreferences(),
    addons: () => openDialog("Add-ons", "ProvenPen does not run third-party add-ons or scripts."),
    "menu-search": () => openMenuSearch(),
    "mode-edit": () => editor.setMode("edit"),
    "mode-suggest": () => editor.setMode("suggest"),
    "mode-view": () => editor.setMode("view"),
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    cut: () => {
      void navigator.clipboard.writeText(editor.selectedPlain()).catch(() => undefined);
      editor.insertText("");
    },
    copy: () => {
      void navigator.clipboard.writeText(editor.selectedPlain()).then(() => toast("Copied")).catch(() => toast("Allow clipboard access to copy"));
    },
    paste: async () => {
      try {
        const text = await navigator.clipboard.readText();
        editor.paste("", text);
        editor.focus();
      } catch {
        toast("Allow clipboard access to paste");
      }
    },
    "select-all": () => editor.selectAll(),
    "select-none": () => editor.selectNone(),
    "zoom-in": () => applyZoom(nextZoom(zoom, 1)),
    "zoom-out": () => applyZoom(nextZoom(zoom, -1)),
    "zoom-100": () => applyZoom(1),
    "zoom-fit": () => {
      const scroll = document.querySelector("#scroll") as HTMLElement;
      applyZoom((scroll.clientWidth - 48) / PAGE_W);
    },
    "page-break": () => editor.insertPageBreak(),
    "section-next": () => editor.insertSection("next"),
    "section-cont": () => editor.insertSection("cont"),
    equation: () => openEquation(),
    chars: () => openCharacters(),
    emoji: () => openEmoji(),
    "cols-1": () => editor.setColumns(1),
    "cols-2": () => editor.setColumns(2),
    "cols-3": () => editor.setColumns(3),
    "column-options": () => openColumnOptions(),
    "case-lower": () => editor.applyCase("lower"),
    "case-upper": () => editor.applyCase("upper"),
    "case-title": () => editor.applyCase("title"),
    "small-caps": () => editor.toggleMark("sc"),
    rule: () => editor.insertRule(),
    table: () => editor.insertTable(3, 3),
    image: () => chrome.openImage(),
    link: () => chrome.openLink(),
    vote: () => editor.insertVote("👍"),
    person: () => editor.insertEmbed({ embed: "person", label: displayName() }),
    date: () => editor.insertEmbed({ embed: "date", iso: new Date().toISOString().slice(0, 10) }),
    dropdown: () => editor.insertEmbed({ embed: "drop", opts: JSON.stringify(["Yes", "No", "Maybe"]), val: "Yes" }),
    signature: () => openSignature(),
    "verify-cid": () => openVerifyCid(),
    comment: () => chrome.openComment(),
    find: () => chrome.openFind(false),
    replace: () => chrome.openFind(true),
    wordcount: () => chrome.openWordCount(),
    shortcuts: () => chrome.openShortcuts(),
    help: () => openHelp(),
    a11y: () => chrome.openAccessibility(),
    strike: () => editor.toggleMark("strike"),
    sup: () => editor.toggleMark("sup"),
    sub: () => editor.toggleMark("sub"),
    check: () => editor.toggleList("check"),
    indent: () => editor.indent(1),
    outdent: () => editor.indent(-1),
    "indent-options": () => openIndentation(),
    "table-props": () => openTableProps(),
    "merge-cells": () => mergeCells(),
    "merge-down": () => mergeDown(),
    "unmerge-cells": () => unmergeCells(),
    bold: () => editor.toggleMark("b"),
    italic: () => editor.toggleMark("i"),
    underline: () => editor.toggleMark("u"),
    h1: () => editor.setHeading("h1"),
    h2: () => editor.setHeading("h2"),
    h3: () => editor.setHeading("h3"),
    h4: () => editor.setHeading("h4"),
    h5: () => editor.setHeading("h5"),
    h6: () => editor.setHeading("h6"),
    spacing: () => openSpacing(),
    "space-before": () => {
      editor.toggleParagraphSpace("sb");
      syncView();
    },
    "space-after": () => {
      editor.toggleParagraphSpace("sa");
      syncView();
    },
    header: () => openMargin("header"),
    footer: () => openMargin("footer"),
    "page-number": () => insertPageNumber(),
    footnote: () => openFootnoteInsert(),
    toc: () => editor.insertToc(),
    "toc-update": () => editor.updateToc(),
    bookmark: () => toast("Bookmark " + editor.addBookmark()),
    "heading-link": () => openHeadingLink(),
    pageless: () => setPageless(!currentPage().pageless),
    "text-narrow": () => setTextWidth("narrow"),
    "text-medium": () => setTextWidth("medium"),
    "text-wide": () => setTextWidth("wide"),
    normal: () => editor.setHeading("normal"),
    "align-left": () => editor.setAlign("left"),
    "align-center": () => editor.setAlign("center"),
    "align-right": () => editor.setAlign("right"),
    bullet: () => editor.toggleList("bullet"),
    "bullet-style": () => openBulletStyle(),
    numbered: () => editor.toggleList("numbered"),
    "restart-numbering": () => openRestartNumbering(),
    "continue-numbering": () => editor.setListStart(null),
    clear: () => editor.clearFormatting(),
  });

  document.querySelector("#undo")!.addEventListener("click", () => editor.undo());
  document.querySelector("#redo")!.addEventListener("click", () => editor.redo());
  document.querySelector("#spell")!.addEventListener("click", () => openSpelling());
  document.querySelector("#mode")!.addEventListener("change", (ev) => {
    const value = (ev.target as HTMLSelectElement).value;
    if (value === "edit" || value === "suggest" || value === "view") editor.setMode(value);
  });
  document.querySelector("#bold")!.addEventListener("click", () => editor.toggleMark("b"));
  document.querySelector("#italic")!.addEventListener("click", () => editor.toggleMark("i"));
  document.querySelector("#underline")!.addEventListener("click", () => editor.toggleMark("u"));
  document.querySelector("#align-left")!.addEventListener("click", () => editor.setAlign("left"));
  document.querySelector("#align-center")!.addEventListener("click", () => editor.setAlign("center"));
  document.querySelector("#align-right")!.addEventListener("click", () => editor.setAlign("right"));
  document.querySelector("#align-justify")!.addEventListener("click", () => editor.setAlign("justify"));
  document.querySelector("#list-bullet")!.addEventListener("click", () => editor.toggleList("bullet"));
  document.querySelector("#list-numbered")!.addEventListener("click", () => editor.toggleList("numbered"));
  document.querySelector("#list-check")!.addEventListener("click", () => editor.toggleList("check"));
  document.querySelector("#strike")!.addEventListener("click", () => editor.toggleMark("strike"));
  document.querySelector("#link")!.addEventListener("click", () => chrome.openLink());
  document.querySelector("#image-btn")!.addEventListener("click", () => chrome.openImage());
  document.querySelector("#comment")!.addEventListener("click", () => chrome.openComment());
  document.querySelector("#signature")!.addEventListener("click", () => openSignature());
  document.querySelector("#paint")!.addEventListener("click", () => editor.copyFormatting());
  document.querySelector("#clear")!.addEventListener("click", () => editor.clearFormatting());
  document.querySelector("#indent")!.addEventListener("click", () => editor.indent(1));
  document.querySelector("#outdent")!.addEventListener("click", () => editor.indent(-1));
  (document.querySelector("#spacing") as HTMLSelectElement).addEventListener("change", (ev) => {
    const value = (ev.target as HTMLSelectElement).value;
    if (value === "custom") openSpacing();
    else editor.setLineSpacing(Number(value));
    editor.focus();
  });
  (document.querySelector("#highlight") as HTMLInputElement).addEventListener("input", (ev) => {
    const value = (ev.target as HTMLInputElement).value;
    (document.querySelector("#highlight-bar") as HTMLElement).style.background = value;
    editor.setTextAttr({ hl: value });
  });
  (document.querySelector("#style") as HTMLSelectElement).addEventListener("change", (ev) => {
    editor.setHeading((ev.target as HTMLSelectElement).value as Heading);
    editor.focus();
  });
  fillFonts();
  (document.querySelector("#font") as HTMLSelectElement).addEventListener("change", (ev) => {
    const select = ev.target as HTMLSelectElement;
    if (select.value === "__more__") {
      select.value = fontShown;
      openMoreFonts();
      return;
    }
    fontShown = select.value;
    editor.setTextAttr({ font: select.value });
    editor.focus();
  });
  (document.querySelector("#size") as HTMLSelectElement).addEventListener("change", (ev) => {
    editor.setTextAttr({ size: Number((ev.target as HTMLSelectElement).value) });
    editor.focus();
  });
  (document.querySelector("#zoom") as HTMLSelectElement).addEventListener("change", (ev) => {
    applyZoom(Number((ev.target as HTMLSelectElement).value));
    editor.focus();
  });
  (document.querySelector("#color") as HTMLInputElement).addEventListener("input", (ev) => {
    const value = (ev.target as HTMLInputElement).value;
    (document.querySelector("#color-bar") as HTMLElement).style.background = value;
    editor.setTextAttr({ color: value });
  });

  let historyRows: VersionRow[] = [];
  let namedOnly = false;
  let nameWait: ((rev: number) => void) | null = null;
  let compareWait: ((body: { left: string; right: string }) => void) | null = null;
  let previewWait: (() => void) | null = null;

  function send(msg: unknown): void {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  function persistQueue(): Promise<void> {
    const queued = editor.sync.exportQueue();
    if (!queued) return saveQueue(id, null);
    return saveQueue(id, { docId: id, ...queued });
  }

  function safeName(value: string, ext: string): string {
    return (value || "document").replace(/[^\w.-]+/g, "_") + ext;
  }

  function saveFile(filename: string, blob: Blob): void {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function importBundle(parsed: { doc: import("../shared/doc.ts").Doc; threads: Thread[]; page?: import("../shared/page.ts").PageSpec }): void {
    editor.replaceDocument(parsed.doc);
    if (parsed.page) {
      usePage(parsed.page);
      editor.render();
      sendPage();
    }
    for (const thread of parsed.threads) {
      chrome.upsert(thread);
      send({ t: "thread", id: thread.id, text: thread.text, quote: thread.quote });
      for (const reply of thread.replies) send({ t: "reply", id: thread.id, replyId: reply.id, text: reply.text });
    }
  }

  function openHistory(): void {
    (document.querySelector("#history") as HTMLElement).hidden = false;
    send({ t: "history" });
  }

  function closeHistory(): void {
    (document.querySelector("#history") as HTMLElement).hidden = true;
    editor.exitPreview();
    (document.querySelector("#history-banner") as HTMLElement).hidden = true;
    (document.querySelector("#history-restore") as HTMLButtonElement).hidden = true;
    (document.querySelector("#history-copy") as HTMLButtonElement).hidden = true;
  }

  function renderHistory(rows: VersionRow[]): void {
    historyRows = rows;
    const shown = namedOnly ? rows.filter((row) => row.label) : rows;
    fillCompare(rows);
    const list = document.querySelector("#history-list") as HTMLElement;
    list.innerHTML = "";
    if (!shown.length) {
      list.innerHTML = namedOnly ? "<li class='empty'>No named versions.</li>" : "<li class='empty'>Versions appear as you edit.</li>";
      return;
    }
    let day = "";
    for (const row of shown) {
      const label = dayLabel(row.ts);
      if (label !== day) {
        day = label;
        const head = document.createElement("li");
        head.className = "history-day";
        head.textContent = label;
        list.appendChild(head);
      }
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "history-item";
      const title = document.createElement("strong");
      title.textContent = row.label || row.name;
      const meta = document.createElement("span");
      meta.textContent = (row.label ? row.name + " · " : "") + new Date(row.ts).toLocaleTimeString();
      const swatch = document.createElement("i");
      swatch.style.background = row.color;
      btn.append(swatch, title, meta);
      btn.addEventListener("click", () => send({ t: "preview", rev: row.rev }));
      li.appendChild(btn);
      list.appendChild(li);
    }
  }

  function dayLabel(ts: number): string {
    const d = new Date(ts);
    const today = new Date();
    const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((start(today) - start(d)) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return d.toLocaleDateString();
  }

  const connect = () => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws?doc=${encodeURIComponent(id)}`);
    ws.onopen = () => {
      const queued = editor.sync.exportQueue();
      const resume = !!(queued && !queued.transformed);
      ws?.send(JSON.stringify({ t: "hello", sid: session, pk: personKey(session), name: displayName(), addr: myWallet() || undefined, resume, since: resume ? queued!.baseRev : undefined, share: shareToken || undefined, token: roleTokenFromHash() || shareToken || undefined }));
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as Record<string, unknown>;
      if (msg.t === "init") onInit(msg as unknown as InitMsg);
      else if (msg.t === "op") {
        try {
          editor.applyRemote(decodeCommands(msg.commands as Command[]), String(msg.sid), Number(msg.rev), Number(msg.reqId));
        } catch (err) {
          console.error(err);
          ws?.send(JSON.stringify({ t: "hello", sid: session, pk: personKey(session), name: displayName(), addr: myWallet() || undefined, share: shareToken || undefined, token: roleTokenFromHash() || shareToken || undefined }));
        }
      } else if (msg.t === "ack") editor.ack(Number(msg.reqId), (msg.assignedRev as number | null) ?? null, Number(msg.serverRev));
      else if (msg.t === "sel") {
        editor.setRemote({
          sid: String(msg.sid),
          name: String(msg.name || "Guest"),
          color: String(msg.color || "#188038"),
          addr: typeof msg.addr === "string" ? msg.addr : undefined,
          anchor: Number(msg.anchor),
          head: Number(msg.head),
        });
        paintAvatars(editor, session);
      } else if (msg.t === "join") {
        const existing = editor.remotes.get(String(msg.sid));
        editor.setRemote({
          sid: String(msg.sid),
          name: String(msg.name || "Guest"),
          color: String(msg.color || "#188038"),
          addr: typeof msg.addr === "string" ? msg.addr : existing?.addr,
          anchor: existing?.anchor ?? 0,
          head: existing?.head ?? 0,
        });
        paintAvatars(editor, session);
      } else if (msg.t === "bye") {
        editor.removeRemote(String(msg.sid));
        paintAvatars(editor, session);
      } else if (msg.t === "title") {
        if (document.activeElement !== title) title.value = String(msg.title);
        refreshChrome();
      } else if (msg.t === "thread") {
        chrome.upsert(msg.thread as Thread);
      } else if (msg.t === "threadgone") {
        chrome.remove(String(msg.id || ""));
      } else if (msg.t === "history") {
        renderHistory((msg.versions as VersionRow[]) || []);
      } else if (msg.t === "preview") {
        const snap = msg.snapshot as InitMsg["snapshot"];
        editor.showPreview(restoreDoc(snap as never), (msg.marks as { start: number; end: number; color: string }[]) || []);
        const banner = document.querySelector("#history-banner") as HTMLElement;
        banner.hidden = false;
        banner.textContent = "Previewing " + (msg.label || msg.name || "this version") + ". Edits are highlighted.";
        (document.querySelector("#history-restore") as HTMLButtonElement).hidden = false;
        (document.querySelector("#history-copy") as HTMLButtonElement).hidden = false;
        if (previewWait) {
          previewWait();
          previewWait = null;
        }
      } else if (msg.t === "compare") {
        const body = { left: String(msg.left || ""), right: String(msg.right || "") };
        if (compareWait) {
          compareWait(body);
          compareWait = null;
        }
      } else if (msg.t === "page") {
        usePage(msg.page);
        editor.render();
      } else if (msg.t === "suggest") {
        editor.upsertSuggestion(msg.suggestion as SuggestionMeta);
      } else if (msg.t === "named") {
        if (nameWait) {
          nameWait(Number(msg.rev));
          nameWait = null;
        }
        toast("Named this version");
        if (!(document.querySelector("#history") as HTMLElement).hidden) send({ t: "history" });
      } else if (msg.t === "reject") {
        console.warn("op rejected", msg.error);
      } else if (msg.t === "anchor") {
        const cid = typeof msg.contentCid === "string" ? msg.contentCid : "";
        editor.setAnchor(cid, msg.locked !== false || !!cid);
        syncSigned();
        if (anchorWait) {
          const resume = anchorWait;
          anchorWait = null;
          resume();
        }
      } else if (msg.t === "access") {
        const next = msg.role === "view" || msg.role === "comment" ? msg.role : "edit";
        applyAccess(next, false);
        if (next === "edit") editor.setMode("edit");
        const wait = document.querySelector("#p2p-wait") as HTMLElement | null;
        if (wait) {
          wait.hidden = next === "edit";
          if (typeof msg.banner === "string" && next !== "edit") wait.textContent = msg.banner;
        }
      }
      refreshChrome();
    };
    ws.onclose = () => {
      status.textContent = "Offline, changes will sync";
      window.setTimeout(connect, 800);
    };
  };

  function applyPresence(msg: InitMsg): void {
    editor.color = msg.self.color;
    editor.name = msg.self.name || displayName();
    chrome.setThreads(msg.threads || []);
    editor.setSuggestions(msg.suggestions || []);
    title.value = msg.title;
    editor.remotes.clear();
    for (const person of msg.presence) {
      if (person.sid !== session) editor.setRemote(person);
    }
    api.ready = true;
    paintAvatars(editor, session);
    refreshChrome();
    editor.focus();
  }

  function onInit(msg: InitMsg): void {
    if (msg.page) usePage(msg.page);
    const resume = msg.resume === true && editor.dirty() && !editor.sync.transformed;
    if (resume) {
      try {
        for (const op of msg.catchup || []) editor.applyRemote(decodeCommands(op.commands), op.sid, op.rev, op.reqId);
      } catch (err) {
        console.error(err);
        editor.load(msg.snapshot as InitMsg["snapshot"] & { runs: { n: number; s: never }[] }, msg.rev);
        void saveQueue(id, null);
        applyPresence(msg);
        applyAccess(msg.role || "edit", msg.trashed === true);
        applyAnchorMsg(msg);
        pump();
        void maybeVerifyLocation();
        return;
      }
      applyPresence(msg);
      applyAccess(msg.role || "edit", msg.trashed === true);
      applyAnchorMsg(msg);
      editor.sync.resend();
      pump();
      void persistQueue();
      void maybeVerifyLocation();
      return;
    }
    editor.load(msg.snapshot as InitMsg["snapshot"] & { runs: { n: number; s: never }[] }, msg.rev);
    void saveQueue(id, null);
    applyPresence(msg);
    applyAccess(msg.role || "edit", msg.trashed === true);
    applyAnchorMsg(msg);
    pump();
    void maybeVerifyLocation();
  }

  window.setInterval(() => {
    if (editor.sync.inflight) {
      editor.sync.resend();
      pump();
    }
  }, 1500);

  document.querySelector("#history-close")!.addEventListener("click", () => closeHistory());
  document.querySelector("#history-named")!.addEventListener("change", (ev) => {
    namedOnly = (ev.target as HTMLInputElement).checked;
    renderHistory(historyRows);
    if (editor.screenReader) speak(namedOnly ? "Named versions" : "All versions");
  });
  document.querySelector("#history-restore")!.addEventListener("click", () => {
    const target = editor.preview;
    if (target) editor.replaceDocument(target);
    closeHistory();
  });
  document.querySelector("#history-copy")!.addEventListener("click", () => {
    const preview = editor.preview;
    if (!preview) return;
    void fetch("/api/docs/" + encodeURIComponent(id) + "/copy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ snapshot: snapshotDoc(preview) }),
    })
      .then((r) => r.json())
      .then((body: { id: string }) => {
        if (editor.screenReader) speak("Copy created");
        window.open(docUrl(body.id), "_blank", "noopener");
      });
  });
  (document.querySelector("#import-file") as HTMLInputElement).addEventListener("change", () => {
    const input = document.querySelector("#import-file") as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    void importFile(file);
  });

  async function importFile(file: File): Promise<void> {
    const name = file.name.toLowerCase();
    if (name.endsWith(".pspen") || name.endsWith(".trepen") || name.endsWith(".fipen") || name.endsWith(".felarumi") || name.endsWith(".json")) importBundle(fromFelarumi(await file.text()));
    else if (name.endsWith(".docx")) editor.replaceDocument(await fromDocx(new Uint8Array(await file.arrayBuffer())));
    else if (name.endsWith(".odt")) editor.replaceDocument(await fromOdt(new Uint8Array(await file.arrayBuffer())));
    else if (name.endsWith(".md") || name.endsWith(".markdown")) editor.replaceDocument(fromMarkdown(await file.text()));
    else if (name.endsWith(".html") || name.endsWith(".htm")) editor.replaceDocument(fromHtml(await file.text()));
    else editor.replaceDocument(fromPlain(await file.text()));
    editor.focus();
  }

  function escapeHtml(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function applyAccess(role: Role, trashed: boolean): void {
    editor.setRole(trashed ? "view" : role);
    (document.querySelector("#trash-banner") as HTMLElement).hidden = !trashed;
    syncMode();
    void loadTabs();
  }

  async function loadTabs(): Promise<void> {
    const rows = (await fetch("/api/docs/" + encodeURIComponent(id) + "/tabs").then((r) => r.json())) as { id: string; title: string }[];
    const bar = document.querySelector("#tabs") as HTMLElement;
    bar.hidden = false;
    bar.replaceChildren();
    for (const tab of rows) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tab";
      btn.textContent = tab.title || "Tab";
      if (tab.id === id) btn.setAttribute("aria-current", "true");
      btn.addEventListener("click", () => {
        if (tab.id !== id) location.href = docUrl(tab.id);
      });
      btn.addEventListener("dblclick", () => {
        const next = window.prompt("Rename tab", tab.title);
        if (!next?.trim() || editor.role !== "edit") return;
        void fetch("/api/docs/" + encodeURIComponent(tab.id) + "/tab", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: next.trim() }),
        }).then(() => loadTabs());
      });
      bar.append(btn);
    }
    if (editor.role === "edit") {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "icon";
      add.title = "Add tab";
      add.innerHTML = '<span class="material-symbols-outlined">add</span>';
      add.addEventListener("click", () => {
        void fetch("/api/docs/" + encodeURIComponent(id) + "/tabs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
          .then((r) => r.json())
          .then((body: { id: string }) => {
            location.href = docUrl(body.id);
          });
      });
      bar.append(add);
    }
  }

  function openPrintPreview(): void {
    document.body.classList.add("print-preview");
    const bar = document.querySelector("#print-preview") as HTMLElement;
    bar.hidden = false;
    (document.querySelector("#print-pages") as HTMLElement).textContent = document.querySelectorAll(".page").length + " pages";
  }

  async function moveToTrash(): Promise<void> {
    await fetch("/api/docs/" + encodeURIComponent(id) + "/trash", { method: "POST" });
    location.href = "/";
  }

  function openShare(): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "copy-link";
    btn.textContent = "🔗 Copy Link";
    btn.addEventListener("click", () => {
      const url = liveShareLink(shareLink(location.origin + docUrl(id)));
      void navigator.clipboard
        .writeText(url)
        .then(() => {
          btn.textContent = "Copied";
          toast("Copied");
          window.setTimeout(() => (btn.textContent = "🔗 Copy Link"), 1500);
        })
        .catch(() => toast(url));
    });
    wrap.append(btn);
    if ((window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__) {
      appendRoleShareRows(wrap, shareLink(location.origin + docUrl(id)));
    }
    openDialog("Share", wrap);
  }

  function equationIndex(): number | null {
    for (const i of [editor.head, editor.head - 1]) {
      if (i >= 0 && editor.styleAt(i).embed === "eq") return i;
    }
    return null;
  }

  function syncEquationBar(): void {
    const bar = document.querySelector("#eq-tools") as HTMLElement;
    const index = equationIndex();
    bar.hidden = index == null;
    if (index != null) bar.dataset.index = String(index);
  }

  document.querySelectorAll("#eq-tools [data-snip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const index = equationIndex();
      if (index == null) return;
      const snip = (btn as HTMLElement).dataset.snip || "";
      editor.setEquation(index, (editor.styleAt(index).label || "") + snip);
      if (editor.screenReader) speak("Equation");
      editor.focus();
    });
  });

  function openEquation(index?: number): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = "Use ^ and _ for scripts, \\frac{a}{b}, \\sqrt{x}, and names like \\pi.";
    const input = document.createElement("textarea");
    input.rows = 3;
    input.value = index == null ? "E=mc^2" : editor.styleAt(index).label || "";
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = index == null ? "Insert" : "Update";
    save.addEventListener("click", () => {
      if (index == null) editor.insertEquation(input.value);
      else editor.setEquation(index, input.value);
      closeDialog();
      editor.focus();
    });
    wrap.append(hint, input, save);
    openDialog(index == null ? "Insert equation" : "Edit equation", wrap);
  }

  function openEmoji(): void {
    const emoji = [
      "😀", "😁", "😂", "🤣", "😊", "😍", "😘", "😎", "🤔", "😢", "😡", "😴",
      "👍", "👎", "👏", "🙏", "💪", "👋", "👀", "💯",
      "❤️", "✨", "🔥", "⭐", "🎉", "✅", "❌", "💡", "📌", "📎",
      "📅", "⏰", "🚀", "🏠", "📁", "📝", "📞", "✉️",
    ];
    const grid = document.createElement("div");
    grid.className = "char-grid";
    for (const ch of emoji) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = ch;
      btn.addEventListener("click", () => {
        editor.insertText(ch);
        if (editor.screenReader) speak(ch);
        closeDialog();
        editor.focus();
      });
      grid.append(btn);
    }
    openDialog("Emoji", grid);
  }

  function openCharacters(): void {
    const groups = [
      ["Punctuation", "—–…·•“”‘’«»¿¡§¶†‡"],
      ["Symbols", "©®™°‰★☆♠♣♥♦♪♫✓✗"],
      ["Arrows", "←→↑↓↔⇒⇐⇔▲▼▶◀"],
      ["Math", "±×÷≠≤≥≈∞√∑∫∂πµ"],
      ["Currency", "$€£¥¢₹₩₽"],
      ["Latin", "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝßàáâãäåæçèéêëìíîïñòóôõöøùúûüýÿ"],
    ];
    const wrap = document.createElement("div");
    const search = document.createElement("input");
    search.placeholder = "Search";
    search.setAttribute("aria-label", "Search characters");
    const grid = document.createElement("div");
    grid.className = "char-grid";
    const paint = () => {
      const q = search.value.trim().toLowerCase();
      grid.replaceChildren();
      for (const [name, chars] of groups) {
        if (q && !name.toLowerCase().includes(q) && ![...chars].some((ch) => ch.toLowerCase() === q)) continue;
        for (const ch of chars) {
          if (q && q.length === 1 && ch.toLowerCase() !== q && !name.toLowerCase().includes(q)) continue;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = ch;
          btn.title = name;
          btn.addEventListener("click", () => {
            editor.insertText(ch);
            closeDialog();
            editor.focus();
          });
          grid.append(btn);
        }
      }
    };
    search.addEventListener("input", paint);
    wrap.append(search, grid);
    paint();
    openDialog("Special characters", wrap);
    window.setTimeout(() => search.focus(), 0);
  }

  function showSuggestPreview(accept: boolean): void {
    if (!editor.previewResolved(accept)) {
      toast("No suggestions");
      return;
    }
    const bar = document.querySelector("#suggest-preview") as HTMLElement;
    (document.querySelector("#suggest-preview-title") as HTMLElement).textContent = accept
      ? "Preview of accepting every suggestion"
      : "Preview of rejecting every suggestion";
    bar.hidden = false;
  }

  function hideSuggestPreview(): void {
    editor.exitPreview();
    (document.querySelector("#suggest-preview") as HTMLElement).hidden = true;
  }

  document.querySelector("#suggest-back")!.addEventListener("click", () => {
    hideSuggestPreview();
    editor.focus();
  });
  document.querySelector("#suggest-apply")!.addEventListener("click", () => {
    const accept = editor.previewSuggest !== "reject";
    hideSuggestPreview();
    if (accept) editor.acceptAllSuggestions();
    else editor.rejectAllSuggestions();
    editor.focus();
  });

  function openHelp(): void {
    const wrap = document.createElement("div");
    const lines = [
      "Ctrl+Alt+N moves to the next item, and Ctrl+Alt+P moves to the previous one. After either chord, press H or 1 through 6 for a heading, O for a list, I for a list item, L for a link, B for a bookmark, C for a comment, or G for an image or drawing.",
      "Ctrl+Alt+Shift+T, then S or D, jumps to the start or end of a table. I and K are the top and bottom of the column, J and L the start and end of the row, B and V the next and previous column, M and G the next and previous row, and E leaves the table.",
      "Ctrl+' moves to the next misspelling and Ctrl+; moves to the previous one. Ctrl+/ lists every shortcut.",
      "Training, product updates, and reporting a problem are not separate pages.",
    ];
    for (const line of lines) {
      const p = document.createElement("p");
      p.textContent = line;
      wrap.append(p);
    }
    openDialog("Help", wrap);
  }

  function openDialog(title: string, node: string | HTMLElement): void {
    (document.querySelector("#dialog-title") as HTMLElement).textContent = title;
    const body = document.querySelector("#dialog-body") as HTMLElement;
    body.replaceChildren();
    if (typeof node === "string") {
      const p = document.createElement("p");
      p.textContent = node;
      body.appendChild(p);
    } else body.appendChild(node);
    (document.querySelector("#dialog") as HTMLElement).hidden = false;
  }

  // Escape closes a dialog, like Docs.
  document.addEventListener("keydown", (event) => {
    const dialog = document.querySelector("#dialog") as HTMLElement | null;
    if (event.key === "Escape" && dialog && !dialog.hidden) {
      event.preventDefault();
      closeDialog();
      editor.focus();
    }
  });

  function closeDialog(): void {
    (document.querySelector("#dialog") as HTMLElement).hidden = true;
  }

  async function pastePlain(): Promise<void> {
    try {
      editor.pastePlain(await navigator.clipboard.readText());
    } catch {
      toast("Allow clipboard access to paste");
    }
  }

  function syncView(): void {
    const set = (act: string, on: boolean) => document.querySelector(`[data-act="${act}"]`)?.setAttribute("aria-pressed", on ? "true" : "false");
    set("ruler", showRuler);
    set("outline", showOutline);
    set("invisibles", editor.invisibles);
    set("line-numbers", editor.lineNumbers);
    const space = editor.paragraphSpacing();
    const before = document.querySelector("[data-act=space-before]");
    const after = document.querySelector("[data-act=space-after]");
    if (before) before.textContent = space.sb > 0 ? "Remove space before paragraph" : "Add space before paragraph";
    if (after) after.textContent = space.sa > 0 ? "Remove space after paragraph" : "Add space after paragraph";
    set("compact", document.body.classList.contains("compact"));
    set("pageless", currentPage().pageless);
    (document.querySelector("#ruler") as HTMLElement).classList.toggle("off", !showRuler);
    (document.querySelector("#vruler") as HTMLElement).classList.toggle("off", !showRuler);
  }

  function usePage(input: unknown) {
    const page = applyPage(input);
    document.body.classList.toggle("pageless", page.pageless);
    return page;
  }

  function setPageless(on: boolean): void {
    usePage({ ...currentPage(), pageless: on });
    editor.render();
    sendPage();
    syncView();
  }

  function setTextWidth(width: "narrow" | "medium" | "wide"): void {
    usePage({ ...currentPage(), pageless: true, textWidth: width });
    editor.render();
    sendPage();
    syncView();
    if (editor.screenReader) speak(width === "narrow" ? "Narrow" : width === "wide" ? "Wide" : "Medium");
  }

  function p2pApi(): {
    putUnsigned?: (bytes: Uint8Array) => Promise<string>;
    fetchCid?: (cid: string) => Promise<Uint8Array>;
    pieceCidOf?: (bytes: Uint8Array) => Promise<string>;
    network?: () => string;
  } | undefined {
    return (window as unknown as { __p2p?: ReturnType<typeof p2pApi> }).__p2p;
  }

  function applyAnchorMsg(msg: { contentCid?: unknown; locked?: unknown }): void {
    const cid = typeof msg.contentCid === "string" ? msg.contentCid : "";
    editor.setAnchor(cid, msg.locked === true || !!cid || docIsSigned(editor.doc));
  }

  function waitForAnchor(sendNow: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (anchorWait) anchorWait = null;
        reject(new Error("The owner did not anchor the document"));
      }, 10000);
      anchorWait = () => {
        window.clearTimeout(timer);
        resolve();
      };
      sendNow();
    });
  }

  function syncSigned(): void {
    const banner = document.querySelector("#sign-banner") as HTMLElement | null;
    if (!banner) return;
    const locked = docIsSigned(editor.doc) || editor.anchorLock || !!editor.contentCid;
    banner.hidden = !locked;
    if (locked) banner.textContent = "Signed, locked for edits";
  }

  function signatureRows(): { index: number; name: string; address: string; hash: string; signature: string; chainId: string; contentCid: string; verified: boolean }[] {
    const hash = contentHashOf(editor.doc);
    const out: { index: number; name: string; address: string; hash: string; signature: string; chainId: string; contentCid: string; verified: boolean }[] = [];
    for (let i = 0; i < editor.doc.text.length; i++) {
      const style = editor.doc.styles[i];
      if (editor.doc.text[i] !== "\uFFFC" || style?.embed !== "sig") continue;
      const stored = readStored(style, id);
      out.push({
        index: i,
        name: style.label || "",
        address: style.alt || "",
        hash: style.val || "",
        signature: style.src || "",
        chainId: style.opts || "",
        contentCid: style.cid || "",
        verified: verifyStored(style, id, hash, editor.contentCid) == null && !!stored,
      });
    }
    return out;
  }

  function signingChainId(): number {
    const api = (window as unknown as { __p2p?: { network?: () => string } }).__p2p;
    let network = "mainnet";
    try {
      network = api?.network?.() || sessionStorage.getItem("felarumi-filecoin-net") || "mainnet";
    } catch {
      network = "mainnet";
    }
    return chainIdFor(network);
  }

  function openSignature(): void {
    const wrap = document.createElement("div");
    wrap.id = "sig-form";
    const input = document.createElement("input");
    input.id = "sig-name";
    input.placeholder = "Written name";
    input.value = displayName() === "Guest" ? "" : displayName();
    const purpose = document.createElement("input");
    purpose.id = "sig-purpose";
    purpose.maxLength = 200;
    purpose.placeholder = "What are you signing for? e.g. I approve this contract";
    purpose.value = DEFAULT_PURPOSE;
    purpose.setAttribute("aria-label", "Purpose (shown in your wallet)");
    const go = document.createElement("button");
    go.type = "button";
    go.id = "sig-sign";
    go.textContent = "Sign with wallet";
    go.addEventListener("click", () => {
      go.disabled = true;
      void signDocument(input.value, undefined, purpose.value).then(
        () => undefined,
        (err: unknown) => {
          go.disabled = false;
          toast(err instanceof Error ? err.message : "Wallet signature failed");
        },
      );
    });
    wrap.append(input, purpose, go);
    openDialog("Signature", wrap);
    window.setTimeout(() => input.focus(), 0);
  }

  async function signDocument(name: string, overrideCid?: string, purposeText = DEFAULT_PURPOSE): Promise<void> {
    const written = name.trim().slice(0, 80);
    const purpose = purposeText.replace(/[\n\uFFFC]/g, " ").trim().slice(0, 200) || DEFAULT_PURPOSE;
    if (!written) throw new Error("Type your name");
    const eth = (window as unknown as { ethereum?: { request?: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
    if (!eth?.request) throw new Error("Connect a wallet such as MetaMask");
    let contentCid = overrideCid || editor.contentCid;
    if (!overrideCid && !contentCid) {
      const put = p2pApi()?.putUnsigned;
      if (!put) throw new Error("Signing needs the peer host storage adapter");
      editor.setAnchor("", true);
      try {
        await waitForAnchor(() => send({ t: "anchor", phase: "freeze" }));
      } catch (err) {
        editor.setAnchor("", false);
        send({ t: "anchor", phase: "abort" });
        throw err;
      }
      if (!editor.contentCid) {
        try {
          contentCid = await put(unsignedBytes(editor.doc));
        } catch (err) {
          editor.setAnchor("", false);
          send({ t: "anchor", phase: "abort" });
          throw err;
        }
        await waitForAnchor(() => send({ t: "anchor", phase: "cid", contentCid }));
        if (editor.contentCid !== contentCid) throw new Error("content cid mismatch");
      } else {
        contentCid = editor.contentCid;
      }
    }
    const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
    const signer = normalizeAddress(accounts?.[0] || "");
    const fields = {
      purpose,
      docId: id,
      contentHash: contentHashOf(editor.doc),
      contentCid,
      signerName: written,
      signer,
      timestamp: BigInt(Date.now()),
      chainId: signingChainId(),
    };
    const signature = String(await eth.request({ method: "eth_signTypedData_v4", params: [signer, typedDataJson(fields)] }));
    editor.insertSignature(signatureAttrs({ ...fields, signature }));
    closeDialog();
  }

  function copyButton(value: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy";
    button.addEventListener("click", () => {
      void navigator.clipboard.writeText(value).then(() => toast("Copied")).catch(() => toast("Allow clipboard access to copy"));
    });
    return button;
  }

  function openSignatureDetails(index: number): void {
    const stored = readStored(editor.styleAt(index), id);
    if (!stored) return;
    const hash = contentHashOf(editor.doc);
    const verified = verifyStored(editor.styleAt(index), id, hash, editor.contentCid || stored.contentCid) == null;
    const wrap = document.createElement("div");
    wrap.id = "sig-details";
    const rows: [string, string][] = [
      ...(stored.purpose !== undefined ? [["Purpose", stored.purpose] as [string, string]] : []),
      ["Name", stored.signerName],
      ["Address", stored.signer],
      ["Chain", chainLabel(stored.chainId)],
      ["Timestamp", new Date(Number(stored.timestamp)).toISOString()],
      ["Content hash", stored.contentHash],
      ["Content CID", stored.contentCid],
      ["Signature", stored.signature],
    ];
    for (const [label, value] of rows) {
      const row = document.createElement("p");
      const strong = document.createElement("strong");
      strong.textContent = label;
      const span = document.createElement("span");
      span.textContent = value;
      row.append(strong, span, copyButton(value));
      wrap.append(row);
    }
    const verifiedLine = document.createElement("p");
    verifiedLine.id = "sig-verified";
    verifiedLine.textContent = verified ? "Verified" : "Not verified";
    const pre = document.createElement("pre");
    pre.id = "sig-typed";
    pre.textContent = typedDataJson(stored);
    wrap.append(verifiedLine, pre, copyButton(pre.textContent));
    openDialog("Signature", wrap);
  }

  function openVerifyCid(): void {
    const wrap = document.createElement("div");
    wrap.id = "verify-form";
    const input = document.createElement("input");
    input.id = "verify-cid";
    input.value = editor.contentCid;
    const go = document.createElement("button");
    go.type = "button";
    go.id = "verify-go";
    go.textContent = "Verify";
    const out = document.createElement("div");
    out.id = "verify-signers";
    go.addEventListener("click", () => {
      void renderVerify(input.value.trim(), out).catch((err: unknown) => {
        out.textContent = err instanceof Error ? err.message : "Verification failed";
      });
    });
    wrap.append(input, go, out);
    openDialog("Verify from CID", wrap);
  }

  async function renderVerify(cid: string, host: HTMLElement): Promise<void> {
    if (!cid) throw new Error("Enter a content CID");
    const api = p2pApi();
    if (!api?.fetchCid || !api.pieceCidOf) throw new Error("Storage is not available");
    let bytes = await api.fetchCid(cid);
    let text = new TextDecoder().decode(bytes);
    let requested = cid;
    let source = editor.doc;
    if (text.includes('"felarumi-p2p"')) {
      const parsed = JSON.parse(text) as { contentCid?: string; snapshot?: Parameters<typeof restoreDoc>[0] };
      if (!parsed.contentCid || !parsed.snapshot) throw new Error("This file has no content CID");
      requested = parsed.contentCid;
      source = restoreDoc(parsed.snapshot);
      bytes = await api.fetchCid(requested);
      text = new TextDecoder().decode(bytes);
    }
    const unsigned = docFromCanonical(text);
    if (!unsigned) throw new Error("The CID is not a canonical unsigned snapshot");
    const hash = hashBytes(bytes);
    const recomputed = await api.pieceCidOf(bytes);
    const cidOk = recomputed === requested && canonicalUnsigned(unsigned) === text && hash === contentHashOf(unsigned);
    const docForSigs = editor.contentCid === requested ? editor.doc : source;
    host.id = "verify-signers";
    host.replaceChildren();
    const match = document.createElement("p");
    match.id = "verify-cid-match";
    match.textContent = cidOk ? "CID matches" : "CID does not match";
    host.append(match);
    const cidLine = document.createElement("p");
    cidLine.textContent = requested;
    host.append(cidLine);
    let any = false;
    for (let i = 0; i < docForSigs.text.length; i++) {
      const style = docForSigs.styles[i];
      if (docForSigs.text[i] !== "\uFFFC" || style?.embed !== "sig") continue;
      any = true;
      const err = verifyStored(style, id, hash, requested);
      const row = document.createElement("p");
      row.textContent = `${style.label || "Signed"} ${style.alt || ""} ${err ? err : "Verified"}`;
      host.append(row);
    }
    if (!any) {
      const empty = document.createElement("p");
      empty.textContent = "No signatures";
      host.append(empty);
    }
  }

  async function maybeVerifyLocation(): Promise<void> {
    const cid = new URLSearchParams(location.search).get("cid");
    if (!cid || !p2pApi()?.fetchCid) return;
    try {
      const bytes = await p2pApi()!.fetchCid!(cid);
      const text = new TextDecoder().decode(bytes);
      if (text.includes('"felarumi-p2p"')) {
        const parsed = JSON.parse(text) as { contentCid?: string };
        if (!parsed.contentCid) return;
      } else if (!text.includes('"runs"')) return;
      const host = document.createElement("div");
      openDialog("Verify from CID", host);
      await renderVerify(cid, host);
    } catch {
      /* a file-export cid is not a content commitment */
    }
  }

  function syncMode(): void {
    const mode = editor.mode;
    const select = document.querySelector("#mode") as HTMLSelectElement | null;
    const label = mode === "suggest" ? "Suggesting" : mode === "view" ? "Viewing" : "Editing";
    if (select) {
      if (select.value !== mode) select.value = mode;
      select.setAttribute("aria-label", label);
    }
    for (const [act, on] of [
      ["mode-edit", mode === "edit"],
      ["mode-suggest", mode === "suggest"],
      ["mode-view", mode === "view"],
    ] as const) {
      document.querySelector(`[data-act="${act}"]`)?.setAttribute("aria-pressed", on ? "true" : "false");
    }
    const banner = document.querySelector("#mode-banner") as HTMLElement | null;
    if (!banner) return;
    banner.hidden = mode === "edit";
    banner.classList.toggle("viewing", mode === "view");
    banner.textContent =
      editor.role === "comment"
        ? "Commenting. Suggestions stay marked until an editor accepts them."
        : editor.role === "view"
          ? "Viewing. This document is read-only."
          : mode === "suggest"
            ? "Suggesting. Insertions and deletions stay marked until someone accepts them."
            : "Viewing. This document is read-only until you switch back to Editing.";
  }

  // Document tabs & outlines (left sidebar, like Google Docs). Open by default on wide screens.
  const tabsPref = () => {
    try {
      return localStorage.getItem("fipen:tabs-panel");
    } catch {
      return null;
    }
  };
  const phone = () => window.innerWidth <= 640;
  function setOutline(on: boolean, remember = true): void {
    showOutline = on;
    if (remember && !phone()) {
      try {
        localStorage.setItem("fipen:tabs-panel", on ? "open" : "closed");
      } catch {
        /* private mode */
      }
    }
    document.body.classList.toggle("outline-open", on);
    syncView();
    renderOutline();
  }

  let renamingTab: string | null = null;
  const collapsedToc = new Set<string>();
  let dragTab: string | null = null;

  function renderOutline(): void {
    const aside = document.querySelector("#outline") as HTMLElement;
    const toggle = document.querySelector("#tabs-toggle") as HTMLElement;
    aside.hidden = !showOutline;
    toggle.hidden = showOutline || document.body.classList.contains("print-preview");
    if (!showOutline || !editor) return;
    const list = document.querySelector("#tabs-list") as HTMLElement;
    const tabs = editor.tabs();
    const current = editor.currentTab();
    const canEdit = editor.role !== "view" && editor.mode !== "view";
    const tocs = tabs.map((tab) => editor.tabToc(tab));
    const curToc = tocs[tabs.indexOf(current)] ?? [];
    let active = -1;
    for (const entry of curToc) if (entry.index <= editor.head) active = entry.index;
    const sig = JSON.stringify([tabs.map((t) => [t.id, t.name, t.level]), tocs.map((l) => l.map((e) => e.level + e.text + e.index)), current.id, active, [...collapsedToc], renamingTab, canEdit]);
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    list.replaceChildren();
    (document.querySelector("#tab-add") as HTMLButtonElement).hidden = !canEdit;
    tabs.forEach((tab, k) => {
      const li = document.createElement("li");
      li.setAttribute("role", "treeitem");
      li.setAttribute("aria-selected", tab === current ? "true" : "false");
      li.dataset.tab = tab.id;
      const row = document.createElement("div");
      row.className = "tab-row" + (tab === current ? " current" : "");
      row.dataset.testid = "tab-row";
      row.style.marginLeft = tab.level * 16 + "px";
      const chev = document.createElement("button");
      chev.type = "button";
      chev.className = "tab-chev";
      const open = !collapsedToc.has(tab.id);
      li.setAttribute("aria-expanded", open ? "true" : "false");
      chev.title = open ? "Hide outline" : "Show outline";
      chev.innerHTML = `<span class="material-symbols-outlined">${open ? "expand_more" : "chevron_right"}</span>`;
      chev.addEventListener("click", (e) => {
        e.stopPropagation();
        if (open) collapsedToc.add(tab.id);
        else collapsedToc.delete(tab.id);
        renderOutline();
      });
      const icon = document.createElement("span");
      icon.className = "material-symbols-outlined tab-icon";
      icon.textContent = tab.level ? "subdirectory_arrow_right" : "tab";
      row.append(chev, icon);
      if (renamingTab === tab.id) {
        const input = document.createElement("input");
        input.className = "tab-name-input";
        input.value = tab.name;
        input.setAttribute("aria-label", "Tab name");
        let done = false;
        const finish = (save: boolean) => {
          if (done) return;
          done = true;
          renamingTab = null;
          if (save && input.value.trim() && input.value.trim() !== tab.name) editor.renameTab(tab.id, input.value);
          renderOutline();
          editor.focus();
        };
        input.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.key === "Enter") finish(true);
          else if (e.key === "Escape") finish(false);
        });
        input.addEventListener("blur", () => finish(true));
        row.appendChild(input);
        queueMicrotask(() => {
          input.focus();
          input.select();
        });
      } else {
        const name = document.createElement("span");
        name.className = "tab-name";
        name.textContent = tab.name;
        name.title = tab.name;
        row.appendChild(name);
        if (canEdit) name.addEventListener("dblclick", () => {
          renamingTab = tab.id;
          renderOutline();
        });
      }
      if (canEdit) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "tab-more";
        more.title = "Tab options";
        more.setAttribute("aria-label", `Options for ${tab.name}`);
        more.innerHTML = '<span class="material-symbols-outlined">more_vert</span>';
        more.addEventListener("click", (e) => {
          e.stopPropagation();
          openTabMenu(tab.id, k, more);
        });
        row.appendChild(more);
        row.draggable = renamingTab !== tab.id;
        row.addEventListener("dragstart", (e) => {
          dragTab = tab.id;
          row.classList.add("dragging");
          e.dataTransfer?.setData("text/plain", tab.name);
        });
        row.addEventListener("dragend", () => {
          dragTab = null;
          row.classList.remove("dragging");
        });
        row.addEventListener("dragover", (e) => {
          if (!dragTab || dragTab === tab.id) return;
          e.preventDefault();
          row.classList.add("drop-before");
        });
        row.addEventListener("dragleave", () => row.classList.remove("drop-before"));
        row.addEventListener("drop", (e) => {
          e.preventDefault();
          row.classList.remove("drop-before");
          if (dragTab && dragTab !== tab.id) editor.moveTab(dragTab, { beforeId: tab.id });
          dragTab = null;
        });
      }
      row.addEventListener("click", () => {
        if (renamingTab === tab.id) return;
        editor.setTab(tab.id);
        if (phone()) setOutline(false, false);
      });
      li.appendChild(row);
      if (open) {
        const toc = document.createElement("ul");
        toc.className = "toc-list";
        toc.setAttribute("role", "group");
        if (tab === current) toc.id = "outline-list";
        const entries = tocs[k];
        if (!entries.length && tab === current) {
          const empty = document.createElement("li");
          empty.setAttribute("role", "treeitem");
          empty.className = "empty";
          empty.style.paddingLeft = 28 + tab.level * 16 + "px";
          empty.textContent = "Headings you add to the document will appear here.";
          toc.appendChild(empty);
        }
        for (const entry of entries) {
          const item = document.createElement("li");
          item.setAttribute("role", "treeitem");
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = entry.text;
          btn.title = entry.text;
          btn.dataset.testid = "toc-entry";
          btn.style.paddingLeft = 28 + tab.level * 16 + (entry.level - 1) * 12 + "px";
          if (tab === current && entry.index === active) {
            btn.classList.add("active");
            btn.setAttribute("aria-current", "location");
          }
          btn.addEventListener("click", () => {
            if (tab !== editor.currentTab()) editor.setTab(tab.id, entry.index);
            editor.jumpTo(entry.index);
            if (phone()) setOutline(false, false);
          });
          item.appendChild(btn);
          toc.appendChild(item);
        }
        li.appendChild(toc);
      }
      list.appendChild(li);
    });
    if (canEdit) {
      const tail = document.createElement("li");
      tail.className = "tab-drop-end";
      tail.setAttribute("role", "none");
      tail.setAttribute("aria-hidden", "true");
      tail.style.minHeight = "12px";
      tail.addEventListener("dragover", (e) => dragTab && e.preventDefault());
      tail.addEventListener("drop", (e) => {
        e.preventDefault();
        if (dragTab) editor.moveTab(dragTab, { beforeId: null });
        dragTab = null;
      });
      list.appendChild(tail);
    }
  }

  function closeTabMenu(): void {
    (document.querySelector("#tab-menu") as HTMLElement).hidden = true;
  }

  function openTabMenu(id: string, k: number, at: HTMLElement): void {
    const menu = document.querySelector("#tab-menu") as HTMLElement;
    const tabs = editor.tabs();
    const tab = tabs[k];
    const items: [string, string, string, boolean, () => void][] = [
      ["add_circle", "Add subtab", "tab-add-sub", tab.level < 2, () => editor.addTab({ afterId: id, child: true })],
      ["edit", "Rename", "tab-rename", true, () => {
        renamingTab = id;
        renderOutline();
      }],
      ["arrow_upward", "Move up", "tab-move-up", true, () => editor.moveTab(id, -1)],
      ["arrow_downward", "Move down", "tab-move-down", true, () => editor.moveTab(id, 1)],
      ["delete", "Delete", "tab-delete", tabs.length > 1, () => deleteTabWithUndo(id, tab.name)],
    ];
    menu.replaceChildren();
    for (const [icon, label, testid, enabled, run] of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.dataset.testid = testid;
      b.disabled = !enabled;
      b.innerHTML = `<span class="material-symbols-outlined">${icon}</span>`;
      b.append(label);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        closeTabMenu();
        run();
      });
      menu.appendChild(b);
    }
    menu.hidden = false;
    const r = at.getBoundingClientRect();
    menu.style.left = Math.min(window.innerWidth - 196, r.left) + "px";
    menu.style.top = Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4) + "px";
  }

  let undoTimer = 0;
  function deleteTabWithUndo(id: string, name: string): void {
    if (!editor.deleteTab(id)) return;
    const bar = document.querySelector("#tab-undo") as HTMLElement;
    bar.querySelector("span")!.textContent = `"${name}" deleted`;
    bar.hidden = false;
    const btn = bar.querySelector("button") as HTMLButtonElement;
    btn.onclick = () => {
      bar.hidden = true;
      editor.undo();
      if (editor.tabs().some((t) => t.id === id)) editor.setTab(id);
    };
    window.clearTimeout(undoTimer);
    undoTimer = window.setTimeout(() => (bar.hidden = true), 10_000);
  }

  function sendPage(): void {
    send({ t: "page", page: currentPage(), ts: Date.now() });
  }

  function fillFonts(): void {
    const font = document.querySelector("#font") as HTMLSelectElement;
    const current = font.value === "__more__" ? "" : font.value;
    font.replaceChildren();
    for (const name of ["Open Sans", "Roboto", "Lora", "Roboto Mono", ...savedFonts()]) {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      font.append(option);
    }
    const more = document.createElement("option");
    more.value = "__more__";
    more.textContent = "More fonts…";
    font.append(more);
    if (current && [...font.options].some((option) => option.value === current)) font.value = current;
  }

  function openMoreFonts(): void {
    const wrap = document.createElement("div");
    wrap.className = "font-more";
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Search fonts";
    search.setAttribute("aria-label", "Search fonts");
    const list = document.createElement("div");
    list.className = "font-more-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Fonts");
    const paint = () => {
      const query = search.value.trim().toLowerCase();
      list.replaceChildren();
      for (const font of MORE_FONTS) {
        if (query && !font.name.toLowerCase().includes(query)) continue;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("role", "option");
        btn.textContent = font.name;
        btn.style.fontFamily = fontFamilyCss(font.name);
        btn.addEventListener("click", () => {
          rememberFont(font.name);
          fillFonts();
          const select = document.querySelector("#font") as HTMLSelectElement;
          select.value = font.name;
          editor.setTextAttr({ font: font.name });
          if (editor.screenReader) speak(font.name);
          closeDialog();
          editor.focus();
        });
        list.append(btn);
      }
    };
    search.addEventListener("input", paint);
    wrap.append(search, list);
    paint();
    openDialog("Fonts", wrap);
    window.setTimeout(() => search.focus(), 0);
  }

  function openIndentation(): void {
    const para = editor.paraAt(editor.head);
    const left = ((para.ind || 0) * 0.5).toFixed(1);
    const right = ((para.ir || 0) / 72).toFixed(2);
    const special = para.fi != null && para.fi > 0 ? "first" : para.fi != null && para.fi < 0 ? "hanging" : "none";
    const by = (Math.abs(para.fi || 0) / 72).toFixed(2);
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Left <input id="indent-left" type="number" min="0" max="4" step="0.5" value="${left}"> in</label>
      <label>Right <input id="indent-right" type="number" min="0" max="6" step="0.1" value="${right}"> in</label>
      <label>Special <select id="indent-special" aria-label="Special indent">
        <option value="none">None</option>
        <option value="first">First line</option>
        <option value="hanging">Hanging</option>
      </select></label>
      <label>By <input id="indent-by" type="number" min="0" max="6" step="0.1" value="${by}"> in</label>
      <button type="button" id="indent-apply">Apply</button>`;
    openDialog("Indentation options", wrap);
    (wrap.querySelector("#indent-special") as HTMLSelectElement).value = special;
    wrap.querySelector("#indent-apply")!.addEventListener("click", () => {
      const num = (id: string) => Number((wrap.querySelector(id) as HTMLInputElement).value);
      const kind = (wrap.querySelector("#indent-special") as HTMLSelectElement).value;
      const specialKind = kind === "first" || kind === "hanging" ? kind : "none";
      editor.setIndentation(num("#indent-left"), num("#indent-right"), specialKind, num("#indent-by"));
      closeDialog();
      editor.focus();
    });
    window.setTimeout(() => (wrap.querySelector("#indent-left") as HTMLInputElement).focus(), 0);
  }

  function mergeCells(): void {
    if (editor.mergeCells()) speak("Cells merged");
    else { toast("Select cells to merge"); speak("Select cells to merge"); }
  }

  function mergeDown(): void {
    if (editor.mergeDown()) speak("Cells merged");
    else { toast("No cell below"); speak("No cell below"); }
  }

  function unmergeCells(): void {
    if (editor.unmergeCells()) speak("Cells unmerged");
    else { toast("No merged cells"); speak("No merged cells"); }
  }

  function openTableProps(): void {
    if (!editor.inTable()) {
      toast("Click inside a table first");
      return;
    }
    const cur = editor.tableLooks()[0] || { bw: 1, bc: "#bdbdbd", pad: 8, bg: "", va: "top" };
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Border width <input id="table-bw" type="number" min="0" max="8" step="1" value="${cur.bw}"> px</label>
      <label>Border color <input id="table-bc" type="color" value="${cur.bc}" aria-label="Border color"></label>
      <label>Cell padding <input id="table-pad" type="number" min="0" max="40" step="1" value="${cur.pad}"> px</label>
      <label>Cell color <input id="table-bg" type="color" value="${cur.bg || "#fff3cd"}" aria-label="Cell color"></label>
      <label><span>Fill cells</span> <input id="table-bg-on" type="checkbox"${cur.bg ? " checked" : ""}></label>
      <label>Vertical alignment <select id="table-va" aria-label="Vertical alignment">
        <option value="top">Top</option>
        <option value="middle">Middle</option>
        <option value="bottom">Bottom</option>
      </select></label>
      <button type="button" id="table-props-apply">Apply</button>`;
    openDialog("Table properties", wrap);
    (wrap.querySelector("#table-va") as HTMLSelectElement).value = cur.va;
    wrap.querySelector("#table-props-apply")!.addEventListener("click", () => {
      const num = (id: string) => Number((wrap.querySelector(id) as HTMLInputElement).value);
      const filled = (wrap.querySelector("#table-bg-on") as HTMLInputElement).checked;
      editor.setTableProps({
        bw: num("#table-bw"),
        bc: (wrap.querySelector("#table-bc") as HTMLInputElement).value,
        pad: num("#table-pad"),
        bg: filled ? (wrap.querySelector("#table-bg") as HTMLInputElement).value : "",
        va: (wrap.querySelector("#table-va") as HTMLSelectElement).value,
      });
      closeDialog();
      editor.focus();
    });
    window.setTimeout(() => (wrap.querySelector("#table-bw") as HTMLInputElement).focus(), 0);
  }

  document.querySelector("#table-props")?.addEventListener("click", () => openTableProps());
  document.querySelector("#cell-merge")?.addEventListener("click", () => mergeCells());
  document.querySelector("#cell-merge-down")?.addEventListener("click", () => mergeDown());
  document.querySelector("#cell-unmerge")?.addEventListener("click", () => unmergeCells());

  function openColumnOptions(): void {
    const cur = editor.columnFrame();
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Spacing <input id="col-gap" type="number" min="0" max="96" step="1" value="${cur.gap}"> px</label>
      <label><input id="col-line" type="checkbox"${cur.line ? " checked" : ""}> Line between columns</label>
      <button type="button" id="col-apply">Apply</button>`;
    openDialog("Column options", wrap);
    wrap.querySelector("#col-apply")!.addEventListener("click", () => {
      const gap = Number((wrap.querySelector("#col-gap") as HTMLInputElement).value);
      const line = (wrap.querySelector("#col-line") as HTMLInputElement).checked;
      editor.setColumnOptions(gap, line);
      closeDialog();
      editor.focus();
    });
  }

  function openBulletStyle(): void {
    const grid = document.createElement("div");
    grid.className = "char-grid";
    for (const glyph of BULLET_GLYPHS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = glyph;
      btn.addEventListener("click", () => {
        editor.setBulletGlyph(glyph);
        closeDialog();
        editor.focus();
      });
      grid.append(btn);
    }
    openDialog("Bullet style", grid);
  }

  function openRestartNumbering(): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Start numbering at <input id="list-start" type="number" min="1" max="999" step="1" value="1"></label>
      <button type="button" id="list-start-apply">Apply</button>`;
    openDialog("Restart numbering", wrap);
    const input = wrap.querySelector("#list-start") as HTMLInputElement;
    wrap.querySelector("#list-start-apply")!.addEventListener("click", () => {
      editor.setListStart(Number(input.value));
      closeDialog();
      editor.focus();
    });
    window.setTimeout(() => input.focus(), 0);
  }

  function openSpacing(): void {
    const cur = editor.paragraphSpacing();
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Line spacing <input id="sp-lh" type="number" min="0.5" max="3" step="0.05" value="${cur.lh}"></label>
      <label>Before <input id="sp-sb" type="number" min="0" max="72" step="1" value="${cur.sb}"> pt</label>
      <label>After <input id="sp-sa" type="number" min="0" max="72" step="1" value="${cur.sa}"> pt</label>
      <button type="button" id="sp-apply">Apply</button>`;
    openDialog("Line and paragraph spacing", wrap);
    wrap.querySelector("#sp-apply")!.addEventListener("click", () => {
      const num = (id: string) => Number((wrap.querySelector(id) as HTMLInputElement).value);
      editor.setSpacing(num("#sp-lh"), num("#sp-sb"), num("#sp-sa"));
      closeDialog();
      editor.focus();
    });
  }

  function openMargin(which: "header" | "footer"): void {
    const page = currentPage();
    const wrap = document.createElement("div");
    wrap.className = "setup";
    const main = which === "header" ? page.header : page.footer;
    const first = which === "header" ? page.headerFirst : page.footerFirst;
    const even = which === "header" ? page.headerEven : page.footerEven;
    wrap.innerHTML = `<label>${which === "header" ? "Header" : "Footer"} <input id="hf-main" value="${escapeAttr(main)}"></label>
      <label><input id="hf-diff" type="checkbox"> Different first page</label>
      <label>First page <input id="hf-first" value="${escapeAttr(first)}"></label>
      <label><input id="hf-odd" type="checkbox"> Different odd and even</label>
      <label>Even pages <input id="hf-even" value="${escapeAttr(even)}"></label>
      <p class="hint">Use {page} and {pages} for page numbers. Page 1 is an odd page.</p>
      <button type="button" id="hf-apply">Apply</button>`;
    openDialog(which === "header" ? "Header" : "Footer", wrap);
    (wrap.querySelector("#hf-diff") as HTMLInputElement).checked = page.differentFirst;
    (wrap.querySelector("#hf-odd") as HTMLInputElement).checked = page.differentOddEven;
    wrap.querySelector("#hf-apply")!.addEventListener("click", () => {
      const text = (wrap.querySelector("#hf-main") as HTMLInputElement).value;
      const firstText = (wrap.querySelector("#hf-first") as HTMLInputElement).value;
      const evenText = (wrap.querySelector("#hf-even") as HTMLInputElement).value;
      const differentFirst = (wrap.querySelector("#hf-diff") as HTMLInputElement).checked;
      const differentOddEven = (wrap.querySelector("#hf-odd") as HTMLInputElement).checked;
      const next = { ...currentPage(), differentFirst, differentOddEven };
      if (which === "header") {
        next.header = text;
        next.headerFirst = firstText;
        next.headerEven = evenText;
      } else {
        next.footer = text;
        next.footerFirst = firstText;
        next.footerEven = evenText;
      }
      usePage(next);
      editor.render();
      sendPage();
      speak(which === "header" ? "Header" : "Footer");
      closeDialog();
    });
  }

  function insertPageNumber(): void {
    const page = currentPage();
    const footer = page.footer.includes("{page}") ? page.footer : (page.footer ? page.footer + " " : "") + "{page}";
    usePage({ ...page, footer });
    editor.render();
    sendPage();
    toast("Page number added to the footer");
  }

  function openFootnoteInsert(): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Footnote <textarea id="fn-text" rows="3"></textarea></label><button type="button" id="fn-apply">Insert</button>`;
    openDialog("Footnote", wrap);
    const area = wrap.querySelector("#fn-text") as HTMLTextAreaElement;
    wrap.querySelector("#fn-apply")!.addEventListener("click", () => {
      editor.insertFootnote(area.value);
      closeDialog();
      editor.focus();
    });
    window.setTimeout(() => area.focus(), 0);
  }

  function openFootnote(index: number): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    const label = editor.styleAt(index).label || "";
    wrap.innerHTML = `<label>Footnote <textarea id="fn-text" rows="3"></textarea></label><button type="button" id="fn-apply">Apply</button>`;
    openDialog("Footnote", wrap);
    const area = wrap.querySelector("#fn-text") as HTMLTextAreaElement;
    area.value = label;
    wrap.querySelector("#fn-apply")!.addEventListener("click", () => {
      editor.setFootnote(index, area.value);
      closeDialog();
    });
  }

  function openDiscussion(): void {
    const at = Math.min(editor.anchor, editor.head);
    let found = "";
    for (const thread of editor.threads) {
      if (editor.commentSpans(thread.id).some((span) => at >= span.start && at <= span.end)) {
        found = thread.id;
        break;
      }
    }
    const card = found ? document.querySelector(`#notes .note[data-thread="${CSS.escape(found)}"]`) as HTMLElement | null : null;
    if (!card) {
      toast("No comment here");
      if (editor.screenReader) speak("No comment here");
      return;
    }
    card.scrollIntoView({ block: "nearest", inline: "nearest" });
    const focus = card.querySelector<HTMLElement>("textarea, button, input");
    if (focus) focus.focus();
    else {
      card.tabIndex = -1;
      card.focus();
    }
    if (editor.screenReader) speak("Comment");
  }

  function openAltAtCaret(): void {
    const index = editor.imageIndex();
    if (index == null) {
      toast("Select an image");
      return;
    }
    openAlt(index);
  }

  function openReplaceImage(index: number): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Image address <input id="img-replace" value=""></label><button type="button" id="img-replace-apply">Replace</button>`;
    openDialog("Replace image", wrap);
    if (editor.screenReader) speak("Replace image");
    const field = wrap.querySelector("#img-replace") as HTMLInputElement;
    window.setTimeout(() => field.focus(), 0);
    wrap.querySelector("#img-replace-apply")!.addEventListener("click", () => {
      editor.replaceImage(index, field.value);
      closeDialog();
    });
  }

  function openAlt(index: number): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Description <input id="alt-text" value="${escapeAttr(editor.styleAt(index).alt || "")}"></label><button type="button" id="alt-apply">Apply</button>`;
    openDialog("Alt text", wrap);
    if (editor.screenReader) speak("Alt text");
    wrap.querySelector("#alt-apply")!.addEventListener("click", () => {
      editor.setAltText(index, (wrap.querySelector("#alt-text") as HTMLInputElement).value);
      closeDialog();
    });
  }

  function openHeadingLink(): void {
    editor.ensureHeadingMarks();
    const heads = editor.headings().filter((h) => h.bm);
    const wrap = document.createElement("div");
    if (!heads.length) {
      wrap.textContent = "Apply a heading, then link to it.";
      openDialog("Link to heading", wrap);
      return;
    }
    const list = document.createElement("div");
    list.className = "mention-list";
    for (const head of heads) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = head.text;
      btn.addEventListener("click", () => {
        editor.linkHeading(head.bm, head.text);
        closeDialog();
        editor.focus();
      });
      list.appendChild(btn);
    }
    wrap.appendChild(list);
    openDialog("Link to heading", wrap);
  }

  function openPageSetup(): void {
    const page = currentPage();
    const wrap = document.createElement("div");
    wrap.className = "setup";
    const inch = (px: number) => (px / 96).toFixed(2);
    wrap.innerHTML = `<label>Paper <select id="pg-paper"><option value="letter">Letter</option><option value="a4">A4</option><option value="legal">Legal</option></select></label>
      <label>Orientation <select id="pg-orient"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
      <label>Top <input id="pg-mt" type="number" min="0.4" max="3" step="0.1" value="${inch(page.mt)}"> in</label>
      <label>Bottom <input id="pg-mb" type="number" min="0.4" max="3" step="0.1" value="${inch(page.mb)}"> in</label>
      <label>Left <input id="pg-ml" type="number" min="0.4" max="3" step="0.1" value="${inch(page.ml)}"> in</label>
      <label>Right <input id="pg-mr" type="number" min="0.4" max="3" step="0.1" value="${inch(page.mr)}"> in</label>
      <label>Watermark <input id="pg-wm" maxlength="80"></label>
      <button type="button" id="pg-apply">Apply</button>`;
    openDialog("Page setup", wrap);
    (wrap.querySelector("#pg-paper") as HTMLSelectElement).value = page.paper;
    (wrap.querySelector("#pg-orient") as HTMLSelectElement).value = page.orient;
    (wrap.querySelector("#pg-wm") as HTMLInputElement).value = page.watermark;
    wrap.querySelector("#pg-apply")!.addEventListener("click", () => {
      const num = (id: string) => Math.round(Number((wrap.querySelector(id) as HTMLInputElement).value) * 96);
      usePage({
        ...currentPage(),
        paper: (wrap.querySelector("#pg-paper") as HTMLSelectElement).value,
        orient: (wrap.querySelector("#pg-orient") as HTMLSelectElement).value,
        mt: num("#pg-mt"),
        mb: num("#pg-mb"),
        ml: num("#pg-ml"),
        mr: num("#pg-mr"),
        watermark: (wrap.querySelector("#pg-wm") as HTMLInputElement).value,
      });
      editor.render();
      sendPage();
      closeDialog();
    });
  }

  function fillCompare(rows: VersionRow[]): void {
    for (const id of ["cmp-a", "cmp-b"]) {
      const sel = document.querySelector("#" + id) as HTMLSelectElement | null;
      if (!sel) continue;
      const cur = sel.value;
      sel.replaceChildren();
      for (const row of rows) {
        const opt = document.createElement("option");
        opt.value = String(row.rev);
        opt.textContent = (row.label || row.name || "Version") + " · " + row.rev;
        sel.appendChild(opt);
      }
      if (cur && [...sel.options].some((opt) => opt.value === cur)) sel.value = cur;
      else if (id === "cmp-b" && rows.length > 1) sel.selectedIndex = 0;
      else if (id === "cmp-a" && rows.length > 1) sel.selectedIndex = Math.min(1, rows.length - 1);
    }
  }

  function openLookup(): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Word <input id="lk-word" maxlength="40"></label><p id="lk-out" class="hint"></p><button type="button" id="lk-go">Look up</button>`;
    const selected = editor.selectedPlain().trim().split(/\s+/)[0] || "";
    openDialog("Dictionary", wrap);
    const input = wrap.querySelector("#lk-word") as HTMLInputElement;
    const out = wrap.querySelector("#lk-out") as HTMLElement;
    input.value = selected.replace(/[^A-Za-z'-]/g, "");
    const run = () => {
      const word = input.value.trim();
      const local = lookupWord(word);
      out.textContent = local ? local.definition : wordKnown(word) ? "In the dictionary." : "No local definition.";
      const key = word.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, "");
      if (!key) return;
      void fetch("https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(key))
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { meanings?: { definitions?: { definition?: string }[] }[] }[] | null) => {
          const definition = data?.[0]?.meanings?.[0]?.definitions?.[0]?.definition;
          if (typeof definition === "string" && definition) out.textContent = definition;
        })
        .catch(() => undefined);
    };
    wrap.querySelector("#lk-go")!.addEventListener("click", run);
    if (input.value) run();
    input.focus();
  }

  function openCompare(): void {
    send({ t: "history" });
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>From <select id="cmp-a"></select></label><label>To <select id="cmp-b"></select></label><button type="button" id="cmp-go">Compare</button><div id="cmp-out" class="hint"></div>`;
    openDialog("Compare versions", wrap);
    fillCompare(historyRows);
    wrap.querySelector("#cmp-go")!.addEventListener("click", () => {
      const a = Number((wrap.querySelector("#cmp-a") as HTMLSelectElement).value);
      const b = Number((wrap.querySelector("#cmp-b") as HTMLSelectElement).value);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return;
      compareWait = (body) => {
        const out = wrap.querySelector("#cmp-out");
        if (!out) return;
        out.replaceChildren();
        for (const part of diffWords(body.left, body.right)) {
          const span = document.createElement("span");
          span.textContent = part.text;
          if (part.kind === "add") span.style.background = "#ceead6";
          if (part.kind === "del") {
            span.style.background = "#fad2cf";
            span.style.textDecoration = "line-through";
          }
          out.appendChild(span);
        }
        if (!out.childNodes.length) out.textContent = "No difference.";
      };
      send({ t: "compare", a, b });
    });
  }

  function openWatermark(): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Text <input id="wm-text" maxlength="80"></label><p class="hint">Shown faintly behind every page. Leave blank to remove it.</p><button type="button" id="wm-go">Apply</button>`;
    openDialog("Watermark", wrap);
    const input = wrap.querySelector("#wm-text") as HTMLInputElement;
    input.value = currentPage().watermark;
    wrap.querySelector("#wm-go")!.addEventListener("click", () => {
      usePage({ ...currentPage(), watermark: input.value });
      editor.render();
      sendPage();
      closeDialog();
    });
    input.focus();
  }

  function openChart(): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Bars <textarea id="ch-data" rows="5" placeholder="North 10&#10;South 40"></textarea></label><button type="button" id="ch-go">Insert</button>`;
    openDialog("Chart", wrap);
    wrap.querySelector("#ch-go")!.addEventListener("click", () => {
      const raw = (wrap.querySelector("#ch-data") as HTMLTextAreaElement).value;
      const label = raw
        .split(/\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .join("; ");
      if (!label) return;
      editor.insertChart(label);
      closeDialog();
    });
  }

  function openDrawing(): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    const canvas = document.createElement("canvas");
    canvas.width = 280;
    canvas.height = 150;
    canvas.style.border = "1px solid #dadce0";
    canvas.style.touchAction = "none";
    const strokes: number[][][] = [];
    let current: number[][] | null = null;
    const ctx = canvas.getContext("2d");
    const paint = () => {
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "#202124";
      ctx.lineWidth = 1.6;
      ctx.lineCap = "round";
      for (const stroke of strokes) {
        ctx.beginPath();
        stroke.forEach((point, n) => (n ? ctx.lineTo(point[0], point[1]) : ctx.moveTo(point[0], point[1])));
        ctx.stroke();
      }
    };
    const point = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return [(ev.clientX - rect.left) * (canvas.width / rect.width), (ev.clientY - rect.top) * (canvas.height / rect.height)];
    };
    canvas.addEventListener("pointerdown", (ev) => {
      current = [point(ev)];
      strokes.push(current);
      canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (!current) return;
      current.push(point(ev));
      paint();
    });
    canvas.addEventListener("pointerup", () => {
      current = null;
    });
    const go = document.createElement("button");
    go.type = "button";
    go.textContent = "Insert";
    go.addEventListener("click", () => {
      const norm = strokes
        .filter((stroke) => stroke.length >= 2)
        .map((stroke) => stroke.map((p) => [(p[0] / canvas.width) * 100, (p[1] / canvas.height) * 100]));
      const src = encodeStrokes(norm);
      if (!src) return;
      editor.insertDrawing(src);
      closeDialog();
    });
    wrap.append(canvas, go);
    openDialog("Drawing", wrap);
  }

  function openCitation(): void {
    const wrap = document.createElement("div");
    wrap.className = "setup";
    wrap.innerHTML = `<label>Author <input id="ct-author" maxlength="80"></label><label>Year <input id="ct-year" maxlength="16"></label><label>Title <input id="ct-title" maxlength="160"></label><button type="button" id="ct-go">Insert</button>`;
    openDialog("Citation", wrap);
    wrap.querySelector("#ct-go")!.addEventListener("click", () => {
      const author = (wrap.querySelector("#ct-author") as HTMLInputElement).value;
      const year = (wrap.querySelector("#ct-year") as HTMLInputElement).value;
      const title = (wrap.querySelector("#ct-title") as HTMLInputElement).value;
      if (!author.trim() && !title.trim()) return;
      editor.insertCitation(author, year, title);
      closeDialog();
    });
  }

  function openSpelling(): void {
    const hits = editor.spellList();
    const wrap = document.createElement("div");
    if (!hits.length) {
      wrap.textContent = "No spelling suggestions.";
      openDialog("Spelling", wrap);
      return;
    }
    const hit = hits[Math.min(spellAt, hits.length - 1)];
    spellAt = Math.min(spellAt, hits.length - 1);
    const ideas = editor.suggestionsFor(hit.word);
    wrap.innerHTML = `<p><strong>${escapeHtml(hit.word)}</strong></p>`;
    for (const idea of ideas) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = idea;
      btn.addEventListener("click", () => {
        editor.replaceRange(hit.start, hit.end, idea);
        closeDialog();
      });
      wrap.appendChild(btn);
    }
    const ignore = document.createElement("button");
    ignore.type = "button";
    ignore.textContent = "Ignore";
    ignore.addEventListener("click", () => {
      editor.ignoreWord(hit.word);
      closeDialog();
    });
    const add = document.createElement("button");
    add.type = "button";
    add.textContent = "Add to dictionary";
    add.addEventListener("click", () => {
      editor.allowWord(hit.word);
      savePersonal();
      closeDialog();
    });
    wrap.append(ignore, add);
    editor.jumpTo(hit.start);
    openDialog("Spelling", wrap);
  }

  function openDictionary(): void {
    const wrap = document.createElement("div");
    const input = document.createElement("input");
    input.placeholder = "Word";
    input.setAttribute("aria-label", "Dictionary word");
    const add = document.createElement("button");
    add.type = "button";
    add.textContent = "Add";
    const list = document.createElement("ul");
    const paint = () => {
      list.replaceChildren();
      for (const word of [...editor.personal].sort()) {
        const li = document.createElement("li");
        li.textContent = word + " ";
        const rm = document.createElement("button");
        rm.type = "button";
        rm.textContent = "Remove";
        rm.addEventListener("click", () => {
          editor.personal.delete(word);
          editor.render();
          savePersonal();
          paint();
        });
        li.appendChild(rm);
        list.appendChild(li);
      }
    };
    add.addEventListener("click", () => {
      editor.allowWord(input.value.trim());
      input.value = "";
      savePersonal();
      paint();
    });
    wrap.append(input, add, list);
    paint();
    openDialog("Personal dictionary", wrap);
  }

  function openPreferences(): void {
    const wrap = document.createElement("div");
    const box = document.createElement("label");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = editor.autocorrect;
    box.append(check, document.createTextNode(" Autocorrect common typos"));
    check.addEventListener("change", () => {
      editor.autocorrect = check.checked;
      localStorage.setItem("felarumi-auto", check.checked ? "1" : "0");
    });
    const note = document.createElement("p");
    note.textContent = "Substitutions such as teh, recieve, (c), and ... apply as you type.";
    const emacs = document.createElement("label");
    const emacsCheck = document.createElement("input");
    emacsCheck.type = "checkbox";
    emacsCheck.id = "pref-emacs";
    emacsCheck.checked = editor.emacsKeys;
    emacs.append(emacsCheck, document.createTextNode(" Emacs keys (Ctrl+A/E/B/F/P/N/D/H/K/Y)"));
    emacsCheck.addEventListener("change", () => {
      editor.emacsKeys = emacsCheck.checked;
      localStorage.setItem("fipen:emacs-keys", emacsCheck.checked ? "1" : "0");
    });
    const emacsNote = document.createElement("p");
    emacsNote.textContent = "On by default on Mac, like native text fields; Cmd shortcuts are unchanged. Elsewhere, turning this on replaces Ctrl+A/B/E/… commands.";
    wrap.append(box, note, emacs, emacsNote);
    openDialog("Preferences", wrap);
  }

  function openMenuSearch(): void {
    const wrap = document.createElement("div");
    const input = document.createElement("input");
    input.placeholder = "Search the menus";
    input.setAttribute("aria-label", "Search the menus");
    const list = document.createElement("div");
    const items = [...document.querySelectorAll<HTMLButtonElement>("#menubar [data-act]")];
    const paint = () => {
      const q = input.value.trim().toLowerCase();
      list.replaceChildren();
      for (const item of items) {
        const label = item.textContent?.trim() || "";
        if (q && !label.toLowerCase().includes(q)) continue;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = label;
        btn.addEventListener("click", () => {
          closeDialog();
          item.click();
        });
        list.appendChild(btn);
      }
    };
    input.addEventListener("input", paint);
    wrap.append(input, list);
    paint();
    openDialog("Search the menus", wrap);
    window.setTimeout(() => input.focus(), 0);
  }

  function placeSelBar(): void {
    const bar = document.querySelector("#sel-bar") as HTMLElement;
    const phone = window.innerWidth <= 640 && navigator.maxTouchPoints > 0;
    const show = phone && editor.anchor !== editor.head;
    bar.hidden = !show;
    if (!show) return;
    const pt = editor.selectionPoint();
    const vv = window.visualViewport;
    // Never cover the formatting toolbar: unpinned it sits above the page; pinned (typing) it rides on the keyboard.
    const tb = document.querySelector("#toolbar")?.getBoundingClientRect();
    const pinned = document.body.classList.contains("phone-editing");
    const topLimit = pinned || !tb ? 80 : Math.max(80, tb.bottom + 4);
    const botLimit = (vv ? vv.offsetTop + vv.height : window.innerHeight) - (document.body.classList.contains("phone-editing") ? 56 : 8);
    const mid = pt.x;
    const width = bar.getBoundingClientRect().width || 280;
    const left = Math.max(8, Math.min(mid - width / 2, window.innerWidth - width - 8));
    const overlay = document.querySelector("#overlay") as HTMLElement;
    const orect = overlay.getBoundingClientRect();
    let top = orect.top + pt.y - 48;
    if (top < topLimit) top = orect.top + pt.y + pt.h + 28;
    if (top + 44 > botLimit) top = Math.max(topLimit, botLimit - 48);
    bar.style.left = left + "px";
    bar.style.top = top + "px";
  }

  const selBar = document.querySelector("#sel-bar") as HTMLElement;
  selBar.addEventListener("pointerdown", (ev) => ev.preventDefault()); // keep the selection; don't focus the button
  selBar.addEventListener("click", (ev) => {
    const act = (ev.target as HTMLElement).closest("[data-sel]")?.getAttribute("data-sel");
    if (act === "cut") actionsCut();
    else if (act === "copy") actionsCopy();
    else if (act === "paste") void actionsPaste();
    else if (act === "select-all") editor.selectAll();
    if (act && act !== "select-all") selBar.hidden = true;
    if (act === "select-all") placeSelBar();
  });

  function openContext(x: number, y: number, index: number): void {
    const lo = Math.min(editor.anchor, editor.head);
    const hi = Math.max(editor.anchor, editor.head);
    if (index < lo || index > hi) editor.setSelection(index, index);
    const menu = document.querySelector("#context") as HTMLElement;
    menu.replaceChildren();
    const word = editor.wordAt(index);
    const bad = word && editor.spellList().some((hit) => hit.start === word.start);
    if (word && bad) {
      const label = document.createElement("div");
      label.className = "menu-label";
      label.textContent = word.word;
      menu.appendChild(label);
      for (const idea of editor.suggestionsFor(word.word).slice(0, 5)) {
        addCtx(menu, idea, () => editor.replaceRange(word.start, word.end, idea));
      }
      addCtx(menu, "Ignore", () => editor.ignoreWord(word.word));
      addCtx(menu, "Add to personal dictionary", () => {
        editor.allowWord(word.word);
        savePersonal();
      });
    }
    addCtx(menu, "Cut", () => actionsCut());
    addCtx(menu, "Copy", () => actionsCopy());
    addCtx(menu, "Paste", () => void actionsPaste());
    addCtx(menu, "Paste without formatting", () => void pastePlain());
    addCtx(menu, "Delete", () => editor.deleteForward());
    const style = editor.styleAt(index);
    if (style.embed === "img") {
      addCtx(menu, "Alt text", () => openAlt(index));
      addCtx(menu, "Rotate 90°", () => editor.setImageRotation(index, ((style.rot || 0) + 90) % 360));
      addCtx(menu, "Inline", () => editor.setImageWrap(index, "inline"));
      addCtx(menu, "Wrap text", () => editor.setImageWrap(index, "wrap"));
      addCtx(menu, "Break text", () => editor.setImageWrap(index, "break"));
      addCtx(menu, "Replace image", () => openReplaceImage(index));
      addCtx(menu, "Reset image", () => editor.resetImage(index));
    }
    if (style.embed === "eq") addCtx(menu, "Edit equation", () => openEquation(index));
    if (editor.paraAt(index).list === "numbered") {
      addCtx(menu, "Restart numbering", () => openRestartNumbering());
      addCtx(menu, "Continue numbering", () => editor.setListStart(null));
    }
    if (editor.inTable()) {
      addCtx(menu, "Add row", () => editor.addRow());
      addCtx(menu, "Remove row", () => editor.removeRow());
      addCtx(menu, "Add column", () => editor.addColumn());
      addCtx(menu, "Remove column", () => editor.removeColumn());
      addCtx(menu, "Merge cells", () => mergeCells());
      addCtx(menu, "Merge down", () => mergeDown());
      addCtx(menu, "Unmerge cells", () => unmergeCells());
      addCtx(menu, "Table properties", () => openTableProps());
    }
    addCtx(menu, "Comment", () => chrome.openComment());
    if (editor.mode !== "suggest") addCtx(menu, "Suggest edits", () => editor.setMode("suggest"));
    addCtx(menu, "Link", () => chrome.openLink());
    addCtx(menu, "Clear formatting", () => editor.clearFormatting());
    menu.hidden = false;
    menu.style.maxHeight = "";
    menu.style.overflowY = "";
    const pad = 8;
    const width = Math.max(240, menu.offsetWidth);
    const maxH = Math.max(120, window.innerHeight - pad * 2);
    if (menu.offsetHeight > maxH) {
      menu.style.maxHeight = maxH + "px";
      menu.style.overflowY = "auto";
    }
    const height = menu.offsetHeight;
    menu.style.left = Math.max(pad, Math.min(x, window.innerWidth - width - pad)) + "px";
    menu.style.top = Math.max(pad, Math.min(y, window.innerHeight - height - pad)) + "px";
  }

  function addCtx(menu: HTMLElement, label: string, run: () => void): void {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      menu.hidden = true;
      run();
      editor.focus();
    });
    menu.appendChild(btn);
  }

  function actionsCut(): void {
    lastClip = editor.selectedPlain();
    void navigator.clipboard.writeText(lastClip).catch(() => undefined);
    editor.insertText("");
  }

  function actionsCopy(): void {
    lastClip = editor.selectedPlain();
    void navigator.clipboard.writeText(lastClip).then(() => toast("Copied")).catch(() => toast("Allow clipboard access to copy"));
  }

  // Chrome Android only lets a page read the system clipboard behind a permission prompt; text copied or cut
  // inside the editor is kept here so Paste works without it.
  let lastClip = "";
  async function actionsPaste(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      editor.paste("", text || lastClip);
    } catch {
      if (lastClip) editor.paste("", lastClip);
      else toast("Allow clipboard access to paste");
    }
  }

  function savePersonal(): void {
    localStorage.setItem("felarumi-dict", JSON.stringify([...editor.personal]));
  }

  function loadPrefs(): void {
    try {
      const words = JSON.parse(localStorage.getItem("felarumi-dict") || "[]") as unknown[];
      for (const word of words) if (typeof word === "string") editor.personal.add(word.toLowerCase());
      if (localStorage.getItem("felarumi-auto") === "0") editor.autocorrect = false;
      editor.subs = { ...DEFAULT_SUBS };
    } catch {
      editor.subs = { ...DEFAULT_SUBS };
    }
  }

  const ruler = document.querySelector("#ruler") as HTMLCanvasElement;
  let rulerDrag: "l" | "r" | "i" | null = null;
  const rulerPoint = (ev: PointerEvent) => {
    const rect = ruler.getBoundingClientRect();
    return ((ev.clientX - rect.left) / Math.max(1, rect.width)) * PAGE_W;
  };
  ruler.addEventListener("pointerdown", (ev) => {
    const x = rulerPoint(ev);
    if (Math.abs(x - ML) < 10) rulerDrag = "l";
    else if (Math.abs(x - (PAGE_W - MR)) < 10) rulerDrag = "r";
    else if (Math.abs(x - (ML + rulerIndentPx)) < 10) rulerDrag = "i";
    else return;
    ruler.setPointerCapture(ev.pointerId);
  });
  ruler.addEventListener("pointermove", (ev) => {
    if (!rulerDrag) return;
    const x = Math.max(36, Math.min(PAGE_W - 36, rulerPoint(ev)));
    if (rulerDrag === "i") {
      const steps = Math.max(0, Math.min(8, Math.round((x - ML) / 36)));
      editor.setParagraph({ ind: steps });
      return;
    }
    const page = currentPage();
    if (rulerDrag === "l") usePage({ ...page, ml: Math.min(x, PAGE_W - page.mr - 120) });
    else usePage({ ...page, mr: Math.min(PAGE_W - x, PAGE_W - page.ml - 120) });
    editor.render();
  });
  ruler.addEventListener("pointerup", () => {
    if (rulerDrag === "l" || rulerDrag === "r") sendPage();
    rulerDrag = null;
  });

  const vruler = document.querySelector("#vruler") as HTMLCanvasElement;
  let vDrag: "t" | "b" | null = null;
  const vPoint = (ev: PointerEvent) => {
    const rect = vruler.getBoundingClientRect();
    return ((ev.clientY - rect.top) / Math.max(1, rect.height)) * PAGE_H;
  };
  vruler.addEventListener("pointerdown", (ev) => {
    const y = vPoint(ev);
    if (Math.abs(y - MT) < 10) vDrag = "t";
    else if (Math.abs(y - (PAGE_H - MB)) < 10) vDrag = "b";
    else return;
    vruler.setPointerCapture(ev.pointerId);
  });
  vruler.addEventListener("pointermove", (ev) => {
    if (!vDrag) return;
    const y = Math.max(36, Math.min(PAGE_H - 36, vPoint(ev)));
    const page = currentPage();
    if (vDrag === "t") usePage({ ...page, mt: Math.min(y, PAGE_H - page.mb - 120) });
    else usePage({ ...page, mb: Math.min(PAGE_H - y, PAGE_H - page.mt - 120) });
    editor.render();
  });
  vruler.addEventListener("pointerup", () => {
    if (vDrag) sendPage();
    vDrag = null;
  });

  document.querySelector("#print-go")!.addEventListener("click", () => window.print());
  document.querySelector("#print-close")!.addEventListener("click", () => {
    document.body.classList.remove("print-preview");
    (document.querySelector("#print-preview") as HTMLElement).hidden = true;
    editor.focus();
  });
  document.querySelector("#trash-restore")!.addEventListener("click", () => {
    void fetch("/api/docs/" + encodeURIComponent(id) + "/restore", { method: "POST" }).then(() => location.reload());
  });
  document.querySelector("#trash-delete")!.addEventListener("click", () => {
    void fetch("/api/docs/" + encodeURIComponent(id), { method: "DELETE" }).then(() => {
      location.href = "/";
    });
  });

  document.querySelector("#outline-close")!.addEventListener("click", () => setOutline(false));
  document.querySelector("#tabs-toggle")!.addEventListener("click", () => setOutline(true));
  document.querySelector("#tab-add")!.addEventListener("click", () => editor.addTab());
  document.addEventListener("click", (e) => {
    const menu = document.querySelector("#tab-menu") as HTMLElement;
    if (!menu.hidden && !menu.contains(e.target as Node)) closeTabMenu();
  });
  {
    const pref = tabsPref();
    if (!phone() && (pref === "open" || (pref == null && window.innerWidth >= 1000))) setOutline(true, false);
    else renderOutline();
  }
  document.addEventListener("mousedown", (ev) => {
    const menu = document.querySelector("#context") as HTMLElement;
    if (!menu.hidden && !(ev.target as HTMLElement).closest("#context")) menu.hidden = true;
  });

  loadPrefs();
  const dictText = (name: string) => fetch(hostBase() + "/dict/" + name).then((res) => (res.ok ? res.text() : ""));
  void Promise.all([dictText("en_US.aff"), dictText("en_US.dic")])
    .then(([aff, dic]) => {
      loadHunspell(aff, dic);
      editor.render();
    })
    .catch(() => undefined);

  document.fonts.ready.then(() => editor.render()).catch(() => undefined);
  window.addEventListener("offline", () => {
    status.textContent = "Offline, changes will sync";
  });
  window.addEventListener("online", () => refreshChrome());
  window.addEventListener("pagehide", () => void persistQueue());
  void loadQueue(id).then((saved) => {
    if (saved && !saved.transformed && saved.baseSnap && (saved.inflight || saved.pending)) {
      editor.sync.restoreUnacked(restoreDoc(saved.baseSnap), saved.baseRev, saved.inflight, saved.pending);
      editor.ready = true;
      editor.paint();
      api.ready = true;
      refreshChrome();
    }
    connect();
  });
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function press(id: string, on: boolean): void {
  document.querySelector("#" + id)?.setAttribute("aria-pressed", on ? "true" : "false");
}

function setSelect(id: string, value: string): void {
  const el = document.querySelector("#" + id) as HTMLSelectElement | null;
  if (el && [...el.options].some((o) => o.value === value)) el.value = value;
}

function nearestZoom(z: number): number {
  return ZOOMS.reduce((best, n) => (Math.abs(n - z) < Math.abs(best - z) ? n : best));
}

function nextZoom(z: number, dir: number): number {
  const i = ZOOMS.findIndex((n) => n >= z - 0.01);
  const idx = i < 0 ? ZOOMS.length - 1 : i;
  return ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, idx + dir))];
}

function bindPeerNameTip(anchor: HTMLElement, name: string): void {
  const tipOf = (): HTMLElement => {
    let tip = document.querySelector<HTMLElement>("#avatar-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "avatar-tip";
      tip.className = "avatar-tip";
      tip.setAttribute("role", "tooltip");
      document.body.append(tip);
    }
    return tip;
  };
  const hide = () => {
    const tip = document.querySelector<HTMLElement>("#avatar-tip");
    if (tip) tip.style.display = "none";
  };
  const show = () => {
    const tip = tipOf();
    tip.textContent = name;
    tip.style.display = "block";
    tip.style.left = "0px";
    tip.style.top = "0px";
    const r = anchor.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), Math.max(8, window.innerWidth - tw - 8));
    let top = r.bottom + 6;
    if (top + th > window.innerHeight - 8) top = Math.max(8, r.top - th - 6);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  let hideTimer = 0;
  anchor.addEventListener("mouseenter", () => {
    window.clearTimeout(hideTimer);
    show();
  });
  anchor.addEventListener("mouseleave", hide);
  anchor.addEventListener("click", () => {
    window.clearTimeout(hideTimer);
    show();
    hideTimer = window.setTimeout(hide, 2500);
  });
}

function paintAvatars(editor: Editor, selfSid: string): void {
  const root = document.querySelector("#avatars") as HTMLElement;
  root.innerHTML = "";
  const people = [{ sid: selfSid, name: displayName(), color: editor.color }, ...editor.remotes.values()];
  for (const person of people) {
    const el = document.createElement("div");
    const mine = person.sid === selfSid;
    el.className = mine ? "avatar self" : "avatar";
    el.style.background = mine ? "#f1f3f4" : hexAlpha(person.color, 0.16);
    el.style.color = mine ? "#202124" : person.color;
    el.style.boxShadow = mine ? "none" : `0 0 0 2px ${person.color}`;
    el.title = mine ? "Your account" : person.name;
    el.dataset.sid = person.sid;
    if (mine) {
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", "Your account");
      el.tabIndex = 0;
    }
    const own = mine ? selfPerson() : null;
    if (own && (own.avatar?.emoji || own.address)) {
      el.innerHTML = avatarInnerHtml(own, 32);
      el.style.overflow = "hidden";
      if (own.avatar?.color && own.avatar.emoji) {
        el.style.background = own.avatar.color;
        el.style.color = "#fff";
      }
    } else el.textContent = (person.name.trim()[0] || "?").toUpperCase();
    el.addEventListener("mouseenter", () => {
      editor.hoverSid = person.sid;
      editor.syncFlags();
    });
    el.addEventListener("mouseleave", () => {
      if (editor.hoverSid === person.sid) editor.hoverSid = null;
      editor.syncFlags();
    });
    el.addEventListener("click", () => {
      const show = (window as unknown as { __showIdentity?: (el: HTMLElement) => void }).__showIdentity;
      if (mine && show) show(el);
      else editor.reveal(person.sid);
    });
    if (!mine) bindPeerNameTip(el, person.name);
    root.appendChild(el);
  }
}

function bindMenus(editor: Editor, actions: Record<string, () => void>): void {
  const bar = document.querySelector("#menubar") as HTMLElement;
  const toolbar = document.querySelector("#toolbar") as HTMLElement | null;
  const overflow = bar.querySelector("#menu-overflow") as HTMLElement | null;
  const morePop = bar.querySelector<HTMLElement>("[data-pop='more']");
  const phoneUi = () => window.matchMedia("(max-width: 640px)").matches;
  // Phones show menus as bottom sheets over a scrim; a tap on the scrim only closes the menu.
  const scrim = document.createElement("div");
  scrim.className = "menu-scrim";
  bar.append(scrim);
  let menuCursor = -1;
  const close = () => {
    for (const pop of bar.querySelectorAll<HTMLElement>(".menu-pop[data-pop]")) pop.hidden = true;
    for (const btn of bar.querySelectorAll(".menu-btn")) btn.setAttribute("aria-expanded", "false");
    for (const sub of bar.querySelectorAll(".menu-sub.open")) sub.classList.remove("open");
    for (const el of bar.querySelectorAll(".menu-active")) el.classList.remove("menu-active");
    menuCursor = -1;
    closeToolbarMore();
    document.body.classList.remove("menu-open");
  };
  const menuItems = (pop: HTMLElement): HTMLButtonElement[] => {
    const openSub = pop.querySelector<HTMLElement>(":scope > .menu-sub.open");
    const subPop = openSub?.querySelector<HTMLElement>(":scope > .menu-pop.sub");
    if (subPop) return [...subPop.querySelectorAll<HTMLButtonElement>(":scope > button")];
    const items: HTMLButtonElement[] = [];
    for (const child of pop.children) {
      if (child instanceof HTMLButtonElement) items.push(child);
      else {
        const label = child.querySelector<HTMLButtonElement>(":scope > .sub-label");
        if (label) items.push(label);
      }
    }
    return items;
  };
  const paintMenuCursor = (items: HTMLButtonElement[]) => {
    items.forEach((el, i) => el.classList.toggle("menu-active", i === menuCursor));
    items[menuCursor]?.scrollIntoView({ block: "nearest" });
  };
  const placeSub = (wrap: Element | null) => {
    if (!wrap || phoneUi()) return;
    const pop = wrap.querySelector<HTMLElement>(":scope > .menu-pop.sub");
    const label = wrap.querySelector<HTMLElement>(":scope > .sub-label");
    if (!pop || !label) return;
    const rect = label.getBoundingClientRect();
    pop.style.position = "fixed";
    pop.style.zIndex = "30";
    const height = pop.offsetHeight || 40;
    const width = Math.max(220, pop.offsetWidth);
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - height - 8));
    let left = rect.right - 4;
    if (left + width > window.innerWidth - 8) left = Math.max(8, rect.left - width + 4);
    pop.style.top = top + "px";
    pop.style.left = left + "px";
  };
  bar.addEventListener("mouseover", (ev) => placeSub((ev.target as HTMLElement).closest(".menu-sub")));
  const openMenu = (name: string) => {
    const pop = bar.querySelector<HTMLElement>(`[data-pop="${name}"]`);
    const menuBtn = bar.querySelector<HTMLElement>(`.menu-btn[data-menu="${name}"]`);
    if (!pop) return;
    close();
    pop.hidden = false;
    menuBtn?.setAttribute("aria-expanded", "true");
    document.body.classList.add("menu-open");
  };
  /** On phones, menus that would clip off the bar move into a More sheet. Desktop is unchanged. */
  const layoutOverflow = () => {
    if (!overflow || !morePop) return;
    const menus = [...bar.querySelectorAll<HTMLElement>(":scope > .menu:not(#menu-overflow)")];
    for (const menu of menus) menu.classList.remove("overflowed");
    overflow.hidden = true;
    morePop.replaceChildren();
    if (!phoneUi()) return;
    const fits = () => bar.scrollWidth <= bar.clientWidth + 1;
    if (fits()) return;
    overflow.hidden = false;
    for (let i = menus.length - 1; i >= 0 && !fits(); i--) menus[i].classList.add("overflowed");
    for (const menu of menus) {
      if (!menu.classList.contains("overflowed")) continue;
      const src = menu.querySelector<HTMLElement>(".menu-btn");
      if (!src?.dataset.menu) continue;
      const item = document.createElement("button");
      item.type = "button";
      item.dataset.openMenu = src.dataset.menu;
      item.textContent = src.textContent?.trim() || src.dataset.menu;
      morePop.append(item);
    }
    if (!morePop.childElementCount) overflow.hidden = true;
  };
  const tbOverflow = document.querySelector("#toolbar-overflow") as HTMLElement | null;
  const tbMoreBtn = document.querySelector("#toolbar-more") as HTMLElement | null;
  const tbMorePop = document.querySelector("#toolbar-more-pop") as HTMLElement | null;
  const toolbarHome = toolbar ? [...toolbar.children] : [];
  const closeToolbarMore = () => {
    if (!tbMorePop || !tbMoreBtn) return;
    tbMorePop.hidden = true;
    tbMoreBtn.setAttribute("aria-expanded", "false");
  };
  const openToolbarMore = () => {
    if (!tbMorePop || !tbMoreBtn || tbMorePop.hidden === false) return;
    close();
    tbMorePop.hidden = false;
    tbMoreBtn.setAttribute("aria-expanded", "true");
    document.body.classList.add("menu-open");
    const tb = toolbar?.getBoundingClientRect();
    if (tb) document.body.style.setProperty("--tb-h", `${Math.round(tb.height)}px`);
  };
  const layoutToolbarOverflow = () => {
    if (!toolbar || !tbOverflow || !tbMorePop || !tbMoreBtn) return;
    closeToolbarMore();
    for (const el of toolbarHome) toolbar.append(el);
    tbOverflow.hidden = true;
    toolbar.classList.remove("overflow-start", "overflow-end");
    if (!phoneUi() || toolbar.clientWidth <= 0) return;
    tbOverflow.hidden = false;
    // The mode menu stays in More tools so the phone toolbar keeps bold, italic, and undo on screen.
    const mode = document.getElementById("mode");
    if (mode) tbMorePop.append(mode);
    const fits = () => toolbar.scrollWidth <= toolbar.clientWidth + 1;
    let guard = 40;
    while (!fits() && guard--) {
      const vis = [...toolbar.children].filter((el) => el !== tbOverflow && getComputedStyle(el).display !== "none") as HTMLElement[];
      vis.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      if (!vis.length) break;
      tbMorePop.insertBefore(vis[vis.length - 1], tbMorePop.firstChild);
    }
    const remaining = [...toolbar.children].filter((el) => el !== tbOverflow && getComputedStyle(el).display !== "none") as HTMLElement[];
    remaining.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    const lastBar = remaining[remaining.length - 1];
    if (lastBar?.classList.contains("sep")) tbMorePop.insertBefore(lastBar, tbMorePop.firstChild);
    if (!tbMorePop.childElementCount) tbOverflow.hidden = true;
  };
  bar.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    if (target === scrim) {
      close();
      return;
    }
    const subLabel = target.closest(".sub-label") as HTMLElement | null;
    if (subLabel && phoneUi()) {
      ev.preventDefault();
      ev.stopPropagation();
      const wrap = subLabel.closest(".menu-sub");
      if (!wrap) return;
      const open = !wrap.classList.contains("open");
      for (const other of wrap.parentElement?.querySelectorAll(".menu-sub.open") || []) other.classList.remove("open");
      wrap.classList.toggle("open", open);
      return;
    }
    const jump = target.closest("[data-open-menu]") as HTMLElement | null;
    if (jump?.dataset.openMenu) {
      openMenu(jump.dataset.openMenu);
      return;
    }
    const menuBtn = target.closest(".menu-btn") as HTMLElement | null;
    if (menuBtn) {
      const name = menuBtn.dataset.menu;
      const pop = name ? bar.querySelector<HTMLElement>(`[data-pop="${name}"]`) : null;
      if (!name || !pop) return;
      const open = pop.hidden;
      close();
      pop.hidden = !open;
      menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
      document.body.classList.toggle("menu-open", open);
      return;
    }
    const act = target.closest("[data-act]") as HTMLElement | null;
    if (act?.dataset.act) {
      close();
      actions[act.dataset.act]?.();
      editor.focus();
    }
  });
  tbMoreBtn?.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (tbMorePop?.hidden === false) close();
    else openToolbarMore();
  });
  document.addEventListener("mousedown", (ev) => {
    const target = ev.target as HTMLElement;
    if (!target.closest("#menubar, #toolbar-more-pop, #toolbar-overflow")) close();
  });
  document.addEventListener("keydown", (ev) => {
    const pop = bar.querySelector<HTMLElement>(".menu-pop[data-pop]:not([hidden])");
    if (!pop) return;
    const items = menuItems(pop);
    if (!items.length) return;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      ev.stopPropagation();
      menuCursor = ev.key === "ArrowDown" ? Math.min(items.length - 1, menuCursor + 1) : Math.max(0, menuCursor - 1);
      paintMenuCursor(items);
    } else if (ev.key === "ArrowRight") {
      const current = items[menuCursor];
      const wrap = current?.closest(".menu-sub");
      if (!current || !wrap || !current.classList.contains("sub-label")) return;
      ev.preventDefault();
      ev.stopPropagation();
      wrap.classList.add("open");
      placeSub(wrap);
      menuCursor = 0;
      paintMenuCursor(menuItems(pop));
    } else if (ev.key === "ArrowLeft") {
      const openSub = pop.querySelector<HTMLElement>(":scope > .menu-sub.open");
      ev.preventDefault();
      ev.stopPropagation();
      if (openSub) {
        openSub.classList.remove("open");
        const label = openSub.querySelector<HTMLButtonElement>(":scope > .sub-label");
        const top = menuItems(pop);
        menuCursor = label ? Math.max(0, top.indexOf(label)) : 0;
        paintMenuCursor(top);
      } else close();
    } else if (ev.key === "Enter" && menuCursor >= 0) {
      ev.preventDefault();
      ev.stopPropagation();
      const current = items[menuCursor];
      if (current.classList.contains("sub-label")) {
        const wrap = current.closest(".menu-sub");
        wrap?.classList.add("open");
        placeSub(wrap);
        menuCursor = 0;
        paintMenuCursor(menuItems(pop));
      } else current.click();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      const openSub = pop.querySelector<HTMLElement>(":scope > .menu-sub.open");
      if (openSub) {
        openSub.classList.remove("open");
        const label = openSub.querySelector<HTMLButtonElement>(":scope > .sub-label");
        const top = menuItems(pop);
        menuCursor = label ? Math.max(0, top.indexOf(label)) : 0;
        paintMenuCursor(top);
      } else {
        close();
        editor.focus();
      }
    }
  }, true);
  const menuAccess: Record<string, string> = {
    f: "file", e: "edit", v: "view", i: "insert", o: "format", t: "tools", n: "extensions", h: "help",
  };
  document.addEventListener("keydown", (ev) => {
    if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const name = menuAccess[ev.key.toLowerCase()];
    if (!name) return;
    const dialog = document.querySelector<HTMLElement>("#dialog");
    if (dialog && !dialog.hidden) return;
    const target = ev.target as HTMLElement | null;
    if (target && target.id !== "input" && target.closest("input, textarea, [contenteditable='true']")) return;
    ev.preventDefault();
    ev.stopPropagation();
    openMenu(name);
    menuCursor = -1;
    for (const el of bar.querySelectorAll(".menu-active")) el.classList.remove("menu-active");
  }, true);
  const relayout = () => {
    layoutOverflow();
    layoutToolbarOverflow();
  };
  relayout();
  window.addEventListener("resize", relayout);
  void document.fonts?.ready.then(relayout);
}


function boot(): void {
  const path = routePath();
  const doc = path.match(/^\/d\/([^/]+)\/?$/);
  if (doc) {
    let id = doc[1];
    try {
      id = decodeURIComponent(doc[1]);
    } catch {
      /* malformed escape in an old link: use it raw */
    }
    mountEditor(id, new URLSearchParams(location.search).get("s") || "");
    return;
  }
  const linked = path.match(/^\/([vce])\/([^/]+)\/?$/);
  if (linked) {
    void fetch("/api/open/" + encodeURIComponent(linked[2]))
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { id?: string } | null) => {
        if (!body?.id) location.href = hostBase() + "/";
        else mountEditor(body.id, linked[2]);
      })
      .catch(() => {
        location.href = hostBase() + "/";
      });
    return;
  }
  void mountHome();
}

boot();
