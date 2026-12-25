import type { Thread } from "../../src/shared/threads.ts";
import { readPrivateVersion, splitPrivateFragment } from "./private-link.ts";
import { type Book, emptyBook } from "../../apps/felanumio/src/ot.ts";
import { type Deck, blankDeck, parseDeck, parseDeckFile, serializeDeck } from "../../apps/provendeck/src/model.ts";
import { type Snapshot, emptyDoc, restoreDoc, snapshotDoc } from "../../src/shared/doc.ts";
import { DEFAULT_PAGE } from "../../src/shared/page.ts";
import { BookSession, type BookRecord } from "./book-hub.ts";
import { DeckSession, type DeckRecord } from "./deck-hub.ts";
import { BoardSession, type BoardRecord } from "./board-hub.ts";
import { DocSession, type DocRecord } from "./docs-hub.ts";
import { PdfSessionHub, type PdfRecord } from "./pdf-hub.ts";
import { type PdfSession, blankSession, sanitizeSession } from "../../apps/provensign/src/model.ts";
import { type Board, blankBoard, parseBoard, serializeBoard } from "../../apps/provenboard/src/model.ts";
import { joinRoomFragment, liveShareLink, roleShareLinks, roleTokenFromHash, splitRoomFragment, stripTokens, type ShareTokens } from "./roles.ts";
import { getBlob, listRecords, loadRecord, putBlob, saveRecord } from "./idb.ts";
import {
  FELANUMIO_DIR,
  FIGRID_DIR,
  FIPEN_DIR,
  FELARUMI_DIR,
  GRID_EXT,
  NATIVE_EXT_RE,
  PEN_EXT,
  TREGRID_DIR,
  TREPEN_DIR,
  listSnapshots,
  openDriveVolume,
  registryFor,
  saveSnapshot,
  stripNativeExt,
  volumeHistory,
} from "./folder-save.ts";
import {
  createPasskey,
  findExistingPasskey,
  findPasskeyAccount,
  findPasskeyByCredential,
  isSponsored,
  loadPasskey,
  restore,
  savePasskey,
  settleReturnedCheckout,
  signIn,
  type Identity,
} from "@provenstorage/sponsored-client";
import { DEFAULT_NETWORK, commpAdapter, commpOf, fileAdapter, ipfsAdapter, explainFilecoinError, innerReason, isChunkLoadError, lazy, STALE_BUILD, normalizeNetwork, savedVersionUrls, walletNetwork, warmSigningModules, synapseAdapter, type FilecoinNetwork, type StorageAdapter, type SynapseLike } from "./storage.ts";
import type { Wire } from "./wire.ts";
import { installGuestCopy, receiveCopy } from "./guest-copy.ts";

const NativeWebSocket = globalThis.WebSocket;

const WAIT = "Waiting for the owner. This document is read-only until they are online.";
const DECK_WAIT = "Owner is away — read-only";
const files = fileAdapter();
const pieceMemory = new Map<string, Uint8Array>();

let docSession: DocSession | null = null;
let bookSession: BookSession | null = null;
let deckSession: DeckSession | null = null;
let pdfSession: PdfSessionHub | null = null;
let boardSession: BoardSession | null = null;
let activeSock: AppSocket | null = null;
let grantedRole: "edit" | "comment" | "view" | "signer" = "edit";

function randomId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function secretKey(kind: "doc" | "book" | "deck" | "pdf" | "board", id: string): string {
  return "felarumi-secret:" + kind + ":" + id;
}

function ownerKey(kind: "doc" | "book" | "deck" | "pdf" | "board", id: string): string {
  return "felarumi-owner:" + kind + ":" + id;
}

function rememberSecret(kind: "doc" | "book" | "deck" | "pdf" | "board", id: string): string {
  const parts = splitRoomFragment(location.hash);
  const hashTail = parts.token || parts.fp ? "&" + joinRoomFragment({ secret: "", token: parts.token, fp: parts.fp }) : "";
  // Private #fp= fragments and role tokens stay in the URL hash only. Never persist them.
  if (parts.fp && !parts.secret) return "";
  if (parts.secret) {
    localStorage.setItem(secretKey(kind, id), parts.secret);
    history.replaceState(null, "", location.pathname + location.search + "#" + parts.secret + hashTail);
    return parts.secret;
  }
  const saved = localStorage.getItem(secretKey(kind, id)) || "";
  if (saved) {
    history.replaceState(null, "", location.pathname + location.search + "#" + saved + hashTail);
    return saved;
  }
  if (localStorage.getItem(ownerKey(kind, id)) !== "1") return "";
  const secret = randomId() + randomId();
  localStorage.setItem(secretKey(kind, id), secret);
  history.replaceState(null, "", location.pathname + location.search + "#" + secret + hashTail);
  return secret;
}

function isOwner(kind: "doc" | "book" | "deck" | "pdf" | "board", id: string): boolean {
  return localStorage.getItem(ownerKey(kind, id)) === "1";
}

function isDeckPage(): boolean {
  const path = location.pathname;
  const spa = new URLSearchParams(location.search).get("spa") || "";
  return path === "/provendeck" || path.startsWith("/provendeck/") || path === "/deck" || path.startsWith("/deck/") || spa.startsWith("/provendeck") || spa.startsWith("/deck");
}

function isPdfPage(): boolean {
  const path = location.pathname;
  const spa = new URLSearchParams(location.search).get("spa") || "";
  return path === "/provensign" || path.startsWith("/provensign/") || path === "/pdf" || path.startsWith("/pdf/") || spa.startsWith("/provensign") || spa.startsWith("/pdf");
}

function isBoardPage(): boolean {
  const path = location.pathname;
  const spa = new URLSearchParams(location.search).get("spa") || "";
  return path === "/provenboard" || path.startsWith("/provenboard/") || path === "/board" || path.startsWith("/board/") || spa.startsWith("/provenboard") || spa.startsWith("/board");
}

function deckIdFromPath(): string {
  const spa = new URLSearchParams(location.search).get("spa") || "";
  const path = spa || location.pathname;
  const match = path.match(/\/(?:provendeck|deck)\/d\/([A-Za-z0-9_-]+)/) || path.match(/^\/d\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : "";
}

function pdfIdFromPath(): string {
  const spa = new URLSearchParams(location.search).get("spa") || "";
  const path = spa || location.pathname;
  const match = path.match(/\/(?:provensign|pdf)\/d\/([A-Za-z0-9_-]+)/) || path.match(/^\/d\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : "";
}

function boardIdFromPath(): string {
  const spa = new URLSearchParams(location.search).get("spa") || "";
  const path = spa || location.pathname;
  const match = path.match(/\/(?:provenboard|board)\/d\/([A-Za-z0-9_-]+)/) || path.match(/^\/d\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : "";
}

function injectHelloToken(data: string): string {
  try {
    const msg = JSON.parse(data) as Record<string, unknown>;
    if (msg.t !== "hello") return data;
    const token = (typeof msg.token === "string" && msg.token) || (typeof msg.share === "string" && msg.share) || roleTokenFromHash();
    if (token) msg.token = token;
    return JSON.stringify(msg);
  } catch {
    return data;
  }
}

function noteRole(rec: Record<string, unknown>): void {
  if (rec.t === "init" || rec.t === "access") {
    grantedRole = rec.role === "comment" || rec.role === "view" || rec.role === "signer" ? rec.role : "edit";
  }
}

function currentNetwork(): FilecoinNetwork {
  try {
    return normalizeNetwork(sessionStorage.getItem("felarumi-filecoin-net"));
  } catch {
    return DEFAULT_NETWORK;
  }
}

function setCid(cid: string): void {
  const url = new URL(location.href);
  url.searchParams.set("cid", cid);
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

class AppSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  toHub: (data: string) => void = () => undefined;

  send(data: string): void {
    this.toHub(data);
  }

  deliver(data: string): void {
    this.onmessage?.({ data });
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

/** Bind the owner's local socket. Connect must finish before a nested send (init → sel) is handled. */
function bindOwnerHub<C extends { owner?: boolean; role: "edit" | "comment" | "view" | "signer" }>(
  sock: AppSocket,
  live: () => boolean,
  connect: (hello: Record<string, unknown>) => C,
  handle: (conn: C, msg: Record<string, unknown>) => void,
): void {
  let local: C | null = null;
  let opening = false;
  const queued: Record<string, unknown>[] = [];
  sock.toHub = (data: string) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!live()) return;
    if (!local) {
      if (opening) {
        queued.push(msg);
        return;
      }
      opening = true;
      try {
        local = connect({ ...msg, owner: true });
        local.owner = true;
        local.role = "edit";
      } finally {
        opening = false;
      }
      const conn = local;
      if (!conn) return;
      for (const next of queued.splice(0)) handle(conn, next);
      return;
    }
    handle(local, msg);
  };
}

function shimWebSocket(url: string): WebSocket {
  const parsed = new URL(url, location.href);
  // Only the app's own /ws endpoints are local. Nostr relays and the test relay must stay real sockets.
  const local = parsed.host === location.host && (parsed.pathname === "/ws" || parsed.pathname === "/ws/sheets" || parsed.pathname === "/ws/deck" || parsed.pathname === "/ws/pdf" || parsed.pathname === "/ws/board");
  if (!local) return new NativeWebSocket(url);
  const sock = new AppSocket();
  activeSock = sock;
  if (parsed.pathname === "/ws") void attachDoc(sock, parsed.searchParams.get("doc") || "");
  else if (parsed.pathname === "/ws/sheets") void attachBook(sock, parsed.searchParams.get("book") || "");
  else if (parsed.pathname === "/ws/deck") void attachDeck(sock, parsed.searchParams.get("deck") || "");
  else if (parsed.pathname === "/ws/pdf") void attachPdf(sock, parsed.searchParams.get("pdf") || "");
  else if (parsed.pathname === "/ws/board") void attachBoard(sock, parsed.searchParams.get("board") || "");
  else sock.close();
  return sock as unknown as WebSocket;
}
(shimWebSocket as unknown as { OPEN: number; CONNECTING: number; CLOSING: number; CLOSED: number }).OPEN = 1;
(shimWebSocket as unknown as { CONNECTING: number }).CONNECTING = 0;
(shimWebSocket as unknown as { CLOSING: number }).CLOSING = 2;
(shimWebSocket as unknown as { CLOSED: number }).CLOSED = 3;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function installFetch(): void {
  const orig = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, location.origin);
    // Only this origin's /api/ (the old server API); other hosts such as slack.com/api/* go to the network.
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return orig(input, init);
    const method = (init?.method || "GET").toUpperCase();
    if (url.pathname === "/api/docs" && method === "GET") {
      if (url.searchParams.get("trash") === "1") return jsonResponse([]);
      const rows = await listRecords("doc");
      return jsonResponse(rows.map((row) => ({ id: row.id, title: row.title, updated: row.updated })));
    }
    if (url.pathname === "/api/docs" && method === "POST") return jsonResponse(await createRoom("doc"), 201);
    const copy = url.pathname.match(/^\/api\/docs\/([A-Za-z0-9_-]+)\/copy$/);
    if (copy && method === "POST") return jsonResponse(await copyDoc(copy[1], copySnapshot(init?.body)), 201);
    if (url.pathname === "/api/books" && method === "GET") {
      const rows = await listRecords("book");
      return jsonResponse(rows.map((row) => ({ id: row.id, title: row.title, updated: row.updated })));
    }
    if (url.pathname === "/api/books" && method === "POST") return jsonResponse(await createRoom("book"), 201);
    const bookCopy = url.pathname.match(/^\/api\/books\/([A-Za-z0-9_-]+)\/copy$/);
    if (bookCopy && method === "POST") return jsonResponse(await copyBook(bookCopy[1]), 201);
    if (url.pathname === "/api/decks" && method === "POST") return jsonResponse(await createDeckRoom(init?.body), 201);
    if (url.pathname === "/api/pdfs" && method === "POST") return jsonResponse(await createPdfRoom(init?.body), 201);
    if (url.pathname === "/api/boards" && method === "POST") return jsonResponse(await createBoardRoom(init?.body), 201);
    // Old-format share links (/v|c|e/<id>): in P2P the token is the room id.
    const open = url.pathname.match(/^\/api\/open\/([A-Za-z0-9_-]+)$/);
    if (open && method === "GET") return jsonResponse({ id: open[1] });
    const tabs = url.pathname.match(/^\/api\/docs\/([A-Za-z0-9_-]+)\/tabs$/);
    if (tabs && method === "GET") return jsonResponse([{ id: tabs[1], title: "Tab" }]);
    return jsonResponse({ ok: true, access: "edit" });
  };
}

/** A version copy sends the preview snapshot. Anything else copies the document as it is now. */
function copySnapshot(body: BodyInit | null | undefined): Snapshot | undefined {
  if (typeof body !== "string" || !body.trim()) return undefined;
  try {
    const parsed = JSON.parse(body) as { snapshot?: Snapshot };
    if (!parsed.snapshot || typeof parsed.snapshot !== "object") return undefined;
    return snapshotDoc(restoreDoc(parsed.snapshot));
  } catch {
    return undefined;
  }
}

async function copyDoc(sourceId: string, snapshot?: Snapshot): Promise<{ id: string; title: string }> {
  const id = randomId();
  const secret = randomId() + randomId();
  let source: DocRecord | null = null;
  if (docSession && docSession.id === sourceId) {
    source = {
      title: docSession.title,
      rev: docSession.server.rev,
      snapshot: snapshotDoc(docSession.server.doc),
      page: docSession.page,
      ...(docSession.threads.size ? { threads: [...docSession.threads.values()] } : {}),
    };
  } else {
    const saved = await loadRecord("doc:" + sourceId);
    source = (saved?.data as DocRecord | null) ?? null;
  }
  const title = ("Copy of " + (source?.title || "Untitled document")).slice(0, 200);
  const record: DocRecord = {
    title,
    rev: 0,
    snapshot: snapshot ?? source?.snapshot ?? snapshotDoc(emptyDoc()),
    page: source?.page ?? { ...DEFAULT_PAGE },
    ...(!snapshot && source?.threads?.length ? { threads: source.threads } : {}),
  };
  localStorage.setItem(ownerKey("doc", id), "1");
  localStorage.setItem(secretKey("doc", id), secret);
  await saveRecord({ key: "doc:" + id, kind: "doc", id, title, updated: Date.now(), rev: 0, data: record });
  return { id, title };
}

async function copyBook(sourceId: string): Promise<{ id: string; title: string }> {
  const id = randomId();
  const secret = randomId() + randomId();
  let source: BookRecord | null = null;
  if (bookSession && bookSession.id === sourceId) {
    source = { title: bookSession.title, rev: bookSession.server.rev, book: bookSession.server.book, threads: bookSession.threads };
  } else {
    const saved = await loadRecord("book:" + sourceId);
    source = (saved?.data as BookRecord | null) ?? null;
  }
  const title = ("Copy of " + (source?.title || "Untitled spreadsheet")).slice(0, 200);
  const record: BookRecord = {
    title,
    rev: 0,
    book: source?.book ? (JSON.parse(JSON.stringify(source.book)) as Book) : emptyBook(),
    ...(source?.threads?.length ? { threads: JSON.parse(JSON.stringify(source.threads)) as NonNullable<BookRecord["threads"]> } : {}),
  };
  localStorage.setItem(ownerKey("book", id), "1");
  localStorage.setItem(secretKey("book", id), secret);
  await saveRecord({ key: "book:" + id, kind: "book", id, title, updated: Date.now(), rev: 0, data: record });
  return { id, title };
}

async function createRoom(kind: "doc" | "book" | "deck"): Promise<{ id: string; title: string }> {
  const id = randomId();
  const secret = randomId() + randomId();
  const title = kind === "doc" ? "Untitled document" : kind === "book" ? "Untitled spreadsheet" : "Untitled presentation";
  localStorage.setItem(ownerKey(kind, id), "1");
  localStorage.setItem(secretKey(kind, id), secret);
  await saveRecord({ key: kind + ":" + id, kind, id, title, updated: Date.now(), rev: 0, data: null });
  return { id, title };
}

async function createDeckRoom(body: BodyInit | null | undefined): Promise<{ id: string; title: string }> {
  const created = await createRoom("deck");
  if (typeof body === "string" && body.trim()) {
    try {
      const parsed = JSON.parse(body) as { deck?: Deck; title?: string };
      if (parsed.deck) {
        const deck = parseDeck(serializeDeck(parsed.deck));
        const title = (parsed.title || deck.title || created.title).slice(0, 200);
        deck.title = title;
        await saveRecord({
          key: "deck:" + created.id,
          kind: "deck",
          id: created.id,
          title,
          updated: Date.now(),
          rev: 0,
          data: { title, rev: 0, deck } satisfies DeckRecord,
        });
        return { id: created.id, title };
      }
    } catch {
      // Keep the blank room.
    }
  }
  return created;
}

async function createPdfRoom(body: BodyInit | null | undefined): Promise<{ id: string; title: string }> {
  const id = randomId();
  const secret = randomId() + randomId();
  let title = "Untitled PDF";
  let session: PdfSession = blankSession(title);
  let base = "";
  if (typeof body === "string" && body.trim()) {
    try {
      const parsed = JSON.parse(body) as { session?: PdfSession; title?: string; base?: string };
      if (parsed.session) session = sanitizeSession(parsed.session);
      title = (parsed.title || session.title || title).slice(0, 200);
      session.title = title;
      if (typeof parsed.base === "string") base = parsed.base;
    } catch {
      // Keep the blank room.
    }
  }
  localStorage.setItem(ownerKey("pdf", id), "1");
  localStorage.setItem(secretKey("pdf", id), secret);
  const record: PdfRecord = { title, rev: 0, session, base };
  await saveRecord({ key: "pdf:" + id, kind: "pdf", id, title, updated: Date.now(), rev: 0, data: record });
  return { id, title };
}

async function createBoardRoom(body: BodyInit | null | undefined): Promise<{ id: string; title: string }> {
  const id = randomId();
  const secret = randomId() + randomId();
  let title = "Untitled board";
  let board: Board = blankBoard(title);
  if (typeof body === "string" && body.trim()) {
    try {
      const parsed = JSON.parse(body) as { board?: Board; title?: string };
      if (parsed.board) board = parseBoard(serializeBoard(parsed.board));
      title = (parsed.title || board.title || title).slice(0, 200);
      board.title = title;
    } catch {
      // Keep the blank room.
    }
  }
  localStorage.setItem(ownerKey("board", id), "1");
  localStorage.setItem(secretKey("board", id), secret);
  const record: BoardRecord = { title, rev: 0, board };
  await saveRecord({ key: "board:" + id, kind: "board", id, title, updated: Date.now(), rev: 0, data: record });
  return { id, title };
}

function connectTest(room: string): Promise<Wire> {
  const peerId = randomId();
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new NativeWebSocket(`${proto}://${location.host}/relay?room=${encodeURIComponent(room)}&peer=${encodeURIComponent(peerId)}`);
  return new Promise((resolve, reject) => {
    let message: (from: string, body: unknown) => void = () => undefined;
    let join: (peerId: string) => void = () => undefined;
    let leave: (peerId: string) => void = () => undefined;
    ws.onopen = () => resolve(wire);
    ws.onerror = () => reject(new Error("relay failed"));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as { t: string; peer?: string; peers?: string[]; from?: string; body?: unknown };
      if (msg.t === "join" && msg.peer) join(msg.peer);
      else if (msg.t === "leave" && msg.peer) leave(msg.peer);
      else if (msg.t === "peers") for (const peer of msg.peers || []) join(peer);
      else if (msg.t === "msg" && msg.from) message(msg.from, msg.body);
    };
    const wire: Wire = {
      peerId,
      send(to: string, body: unknown): void {
        ws.send(JSON.stringify({ t: "msg", to, body }));
      },
      onMessage(fn: (from: string, body: unknown) => void): void {
        message = fn;
      },
      onJoin(fn: (peerId: string) => void): void {
        join = fn;
      },
      onLeave(fn: (peerId: string) => void): void {
        leave = fn;
      },
      close(): void {
        ws.close();
      },
    };
  });
}

async function connectWire(room: string, secret: string): Promise<Wire> {
  if (new URLSearchParams(location.search).get("wire") === "test") return connectTest(room);
  const { connectTrystero } = await lazy(() => import("./trystero-wire.ts"));
  return connectTrystero(room, secret);
}

/** Asks the ProvenStorage tab that opened this file for its bytes (same origin; works for encrypted volumes too). */
function askProvenStorage(cid: string, path: string, timeoutMs = 4000): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel("fifolders-ops");
    } catch {
      resolve(null);
      return;
    }
    const nonce = Math.random().toString(36).slice(2);
    const done = (value: Uint8Array | null) => {
      window.clearTimeout(timer);
      window.clearInterval(again);
      channel.close();
      resolve(value);
    };
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { have?: string; nonce?: string; bytes?: Uint8Array } | null;
      if (data && data.nonce === nonce && data.bytes instanceof Uint8Array) done(data.bytes);
    };
    const ask = () => channel.postMessage({ want: cid, path, nonce });
    ask();
    // ProvenStorage may still be loading its tree; ask again until the timeout.
    const again = window.setInterval(ask, 700);
    const timer = window.setTimeout(() => done(null), timeoutMs);
  });
}

function deckFromSaved(file: Record<string, unknown> | null): { deck: Deck; title: string } | null {
  if (!file) return null;
  try {
    const deck = parseDeckFile(JSON.stringify(file));
    return { deck, title: String(file.title || deck.title || "Untitled presentation") };
  } catch {
    return null;
  }
}

function boardFromSaved(file: Record<string, unknown> | null): { board: Board; title: string } | null {
  if (!file) return null;
  try {
    const board = parseBoard(JSON.stringify(file.board && typeof file.board === "object" ? file.board : file));
    return { board, title: String(file.title || board.title || "Untitled board") };
  } catch {
    return null;
  }
}

async function openPrivateDeckLink(): Promise<void> {
  if (!splitPrivateFragment(location.hash).fp) return;
  if (deckIdFromPath()) return;
  const opened = deckFromSaved(await readSavedVersion());
  if (!opened) return;
  (window as unknown as { __p2pPrivateDeck?: { deck: Deck; title: string } }).__p2pPrivateDeck = opened;
  window.dispatchEvent(new CustomEvent("provendeck-private"));
}

async function openPrivatePdfLink(): Promise<void> {
  if (!splitPrivateFragment(location.hash).fp) return;
  if (pdfIdFromPath()) return;
  const bytes = await readPrivateVersion().catch(() => null);
  if (!bytes || bytes.length < 5) return;
  const name = new URLSearchParams(location.search).get("name") || "Private PDF";
  (window as unknown as { __p2pPrivatePdf?: { bytes: Uint8Array; title: string } }).__p2pPrivatePdf = { bytes, title: name };
  window.dispatchEvent(new CustomEvent("provensign-private"));
}

async function openPrivateBoardLink(): Promise<void> {
  if (!splitPrivateFragment(location.hash).fp) return;
  if (boardIdFromPath()) return;
  const opened = boardFromSaved(await readSavedVersion());
  if (!opened) return;
  (window as unknown as { __p2pPrivateBoard?: { board: Board; title: string } }).__p2pPrivateBoard = opened;
  window.dispatchEvent(new CustomEvent("provenboard-private"));
}

async function readSavedVersion(): Promise<Record<string, unknown> | null> {
  const params = new URLSearchParams(location.search);
  const cid = params.get("cid") || params.get("pieceCid") || "";
  const privateBytes = splitPrivateFragment(location.hash).fp ? await readPrivateVersion().catch(() => null) : null;
  if (!cid && !privateBytes) return null;
  let bytes = privateBytes ?? (await getBlob(cid).catch(() => null));
  if (!bytes && cid && params.get("fifolders") === "1") bytes = await askProvenStorage(cid, params.get("path") || "");
  for (const url of bytes || !cid ? [] : savedVersionUrls(cid, params.get("owner") || "", currentNetwork())) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        bytes = new Uint8Array(await res.arrayBuffer());
        break;
      }
    } catch {
      // Try the next public source.
    }
  }
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** A deploy replaced this tab's lazy chunks (or the network dropped them): say so, with a Reload button. */
function showStale(err: unknown): void {
  const stale = (err instanceof Error && err.message === STALE_BUILD) || isChunkLoadError(err);
  const bar = document.querySelector("#p2p-wait") as HTMLElement | null;
  if (!bar) return;
  bar.hidden = false;
  const app = isDeckPage() ? "ProvenDeck" : location.pathname.includes("/provengrid") || location.pathname.includes("/tregrid") || location.pathname.includes("/figrid") || new URLSearchParams(location.search).get("spa")?.startsWith("/s/") ? "ProvenGrid" : "ProvenPen";
  bar.textContent = stale ? STALE_BUILD.replace("ProvenPen", app) + " " : "Could not connect. ";
  const button = document.createElement("button");
  button.type = "button";
  button.id = "p2p-reload";
  button.textContent = "Reload";
  button.addEventListener("click", () => location.reload());
  bar.append(button);
}

/** Owner: a participant handed over the copy they saved while this owner was away. */
function noticeCopy(from: string): void {
  let el = document.querySelector("#p2p-copy-notice") as HTMLElement | null;
  if (!el) {
    el = document.createElement("div");
    el.id = "p2p-copy-notice";
    el.setAttribute("role", "status");
    el.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:50;max-width:340px;background:#fff;color:#202124;border:1px solid #dadce0;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.15);padding:12px 14px;font:14px/1.4 system-ui,sans-serif";
    document.body.append(el);
  }
  el.textContent = `${from} saved a copy while you were away. Find it in ProvenStorage under Participant copies. `;
  const ok = document.createElement("button");
  ok.type = "button";
  ok.textContent = "OK";
  ok.addEventListener("click", () => el!.remove());
  el.append(ok);
}

function showWait(text = WAIT): void {
  const bar = document.querySelector("#p2p-wait") as HTMLElement | null;
  if (!bar) return;
  bar.hidden = false;
  bar.textContent = text;
}

function hideWait(): void {
  const bar = document.querySelector("#p2p-wait") as HTMLElement | null;
  if (bar) bar.hidden = true;
}

async function attachDoc(sock: AppSocket, id: string): Promise<void> {
  if (!id) {
    sock.close();
    return;
  }
  const owner = isOwner("doc", id);
  const secret = rememberSecret("doc", id);
  let wire: Wire;
  try {
    wire = await connectWire("doc:" + id, secret);
  } catch (err) {
    showStale(err);
    throw err;
  }
  if (owner) await hostDoc(sock, wire, id);
  else joinDoc(sock, wire, id);
  sock.open();
}

async function hostDoc(sock: AppSocket, wire: Wire, id: string): Promise<void> {
  const saved = await loadRecord("doc:" + id);
  const data = saved?.data as DocRecord | null;
  restoredSession = !!data?.snapshot;
  docSession = DocSession.create(id, data && data.snapshot ? data : null, (record) => {
    void saveRecord({ key: "doc:" + id, kind: "doc", id, title: record.title, updated: Date.now(), rev: record.rev, data: record });
  });
  if (docSession.server.rev === 0 && !data?.snapshot) {
    // Opened from a saved piece (?cid= or ProvenStorage's ?pieceCid=): start from its content.
    const parsed = (await readSavedVersion()) as { snapshot?: Snapshot; title?: string; contentCid?: string; threads?: Thread[] } | null;
    if (parsed?.snapshot) docSession.replace(parsed.snapshot, parsed.title, parsed.contentCid, parsed.threads);
  }
  if (!data?.tokens) docSession.persist();
  markBaseline();
  const remotes = new Map<string, { conn: ReturnType<DocSession["connect"]> | null; socket: { send(data: string): void } }>();
  const bridge = { send: (data: string) => sock.deliver(data) };
  bindOwnerHub(
    sock,
    () => !!docSession,
    (hello) => docSession!.connect(bridge, hello),
    (conn, msg) => docSession!.handle(conn, msg),
  );
  wire.onJoin((peer) => wire.send(peer, { k: "owner" }));
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (!rec || rec.k === "join") {
      wire.send(from, { k: "owner" });
      return;
    }
    if (rec.k === "copy" && docSession) {
      if (receiveCopy("doc", id, rec, docSession.server.rev)) noticeCopy(String(rec.from || "A participant"));
      wire.send(from, { k: "copy-ack" });
      return;
    }
    if (rec.k === "owner" || !docSession) return;
    let remote = remotes.get(from);
    if (!remote) {
      const socket = { send: (data: string) => wire.send(from, JSON.parse(data) as unknown) };
      remote = { conn: null, socket };
      remotes.set(from, remote);
    }
    if (!remote.conn) remote.conn = docSession.connect(remote.socket, rec);
    else docSession.handle(remote.conn, rec);
  });
  wire.onLeave((peer) => {
    const remote = remotes.get(peer);
    if (remote?.conn && docSession) docSession.disconnect(remote.conn);
    remotes.delete(peer);
  });
  wire.send("*", { k: "owner" });
}

function joinDoc(sock: AppSocket, wire: Wire, id: string): void {
  let ownerPeer: string | null = null;
  let inited = false;
  let locked = false;
  const queue: string[] = [];
  // The editor's handshake. A reloaded owner is a new peer with a fresh hub, so the guest repeats it there.
  let hello = "";
  let lastOwner: string | null = null;
  const guestCopy = installGuestCopy({
    kind: "doc",
    id,
    ownerOnline: () => !!ownerPeer,
    ownerName: () => "",
    sendToOwner: (body) => {
      if (ownerPeer) wire.send(ownerPeer, body);
    },
  });
  guestSave = () => guestCopy.saveNow();
  const flush = () => {
    if (!ownerPeer) return;
    for (const data of queue.splice(0)) wire.send(ownerPeer, JSON.parse(data) as unknown);
  };
  sock.toHub = (data: string) => {
    const payload = injectHelloToken(data);
    if (payload.includes('"hello"')) {
      try {
        if ((JSON.parse(payload) as { t?: string }).t === "hello") hello = payload;
      } catch {
        // Not JSON; pass through.
      }
    }
    queue.push(payload);
    flush();
  };
  const lock = () => {
    locked = true;
    showWait();
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: "view", banner: WAIT }));
  };
  const unlock = () => {
    if (!locked) {
      hideWait();
      return;
    }
    locked = false;
    hideWait();
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: grantedRole }));
  };
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (rec?.k === "owner") {
      const rejoin = !!hello && lastOwner !== null && lastOwner !== from;
      ownerPeer = from;
      lastOwner = from;
      if (rejoin) {
        // A reloaded owner is a new hub. Ops queued for the old one are dropped; the editor says hello
        // again with its unacked edits (resume + since), gets the ops after that revision and replays its own.
        queue.length = 0;
        sock.open();
      }
      flush();
      unlock();
      guestCopy.ownerBack();
      return;
    }
    if (rec?.k === "copy-ack") {
      guestCopy.acked();
      return;
    }
    if (!rec || rec.k) return;
    if (rec.t === "init") inited = true;
    noteRole(rec);
    sock.deliver(JSON.stringify(rec));
    if (rec.t === "init" && ownerPeer) {
      void saveRecord({
        key: "doc:" + id,
        kind: "doc",
        id,
        title: String(rec.title || "Untitled document"),
        updated: Date.now(),
        rev: Number(rec.rev) || 0,
        data: stripTokens({ title: rec.title, rev: rec.rev, snapshot: rec.snapshot, page: rec.page, tokens: rec.tokens }),
      });
      unlock();
    }
  });
  wire.onLeave((peer) => {
    if (peer === ownerPeer) {
      ownerPeer = null;
      lock();
    }
  });
  wire.send("*", { k: "join" });
  window.setTimeout(() => {
    if (ownerPeer || inited) return;
    void loadRecord("doc:" + id).then(async (saved) => {
      if (ownerPeer || inited) return;
      let data = saved?.data as DocRecord | null;
      if (!data?.snapshot) {
        const file = await readSavedVersion();
        if (file?.snapshot) data = { title: String(file.title || "Untitled document"), rev: 0, snapshot: file.snapshot as Snapshot } as unknown as DocRecord;
      }
      if (ownerPeer || inited) return;
      if (data?.snapshot) {
        inited = true;
        sock.deliver(
          JSON.stringify({
            t: "init",
            rev: data.rev,
            snapshot: data.snapshot,
            title: data.title,
            self: { sid: "offline", name: "Guest", color: "#188038" },
            presence: [],
            threads: [],
            suggestions: [],
            page: data.page,
            role: "view",
            trashed: false,
            resume: false,
            catchup: [],
          }),
        );
      }
      lock();
    });
  }, 1500);
}

async function attachBook(sock: AppSocket, id: string): Promise<void> {
  if (!id) {
    sock.close();
    return;
  }
  const owner = isOwner("book", id);
  const secret = rememberSecret("book", id);
  let wire: Wire;
  try {
    wire = await connectWire("book:" + id, secret);
  } catch (err) {
    showStale(err);
    throw err;
  }
  if (owner) await hostBook(sock, wire, id);
  else joinBook(sock, wire, id);
  sock.open();
}

async function hostBook(sock: AppSocket, wire: Wire, id: string): Promise<void> {
  const saved = await loadRecord("book:" + id);
  const data = saved?.data as BookRecord | null;
  restoredSession = !!data?.book;
  bookSession = BookSession.create(id, data && data.book ? data : null, (record) => {
    void saveRecord({ key: "book:" + id, kind: "book", id, title: record.title, updated: Date.now(), rev: record.rev, data: record });
  });
  if (!data?.book) {
    const parsed = (await readSavedVersion()) as { book?: Book; title?: string } | null;
    if (parsed?.book) bookSession.replace(parsed.book, parsed.title);
  }
  if (!data?.tokens) bookSession.persist();
  markBaseline();
  const remotes = new Map<string, { conn: ReturnType<BookSession["connect"]> | null }>();
  const bridge = { send: (data: string) => sock.deliver(data) };
  bindOwnerHub(
    sock,
    () => !!bookSession,
    (hello) => bookSession!.connect(bridge, hello),
    (conn, msg) => bookSession!.handle(conn, msg),
  );
  wire.onJoin((peer) => wire.send(peer, { k: "owner" }));
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (!rec || rec.k === "join") {
      wire.send(from, { k: "owner" });
      return;
    }
    if (rec.k === "copy" && bookSession) {
      if (receiveCopy("book", id, rec, bookSession.server.rev)) noticeCopy(String(rec.from || "A participant"));
      wire.send(from, { k: "copy-ack" });
      return;
    }
    if (rec.k === "owner" || !bookSession) return;
    let remote = remotes.get(from);
    if (!remote) {
      const socket = { send: (data: string) => wire.send(from, JSON.parse(data) as unknown) };
      remote = { conn: bookSession.connect(socket, rec) };
      remotes.set(from, remote);
      return;
    }
    if (remote.conn) bookSession.handle(remote.conn, rec);
  });
  wire.onLeave((peer) => {
    const remote = remotes.get(peer);
    if (remote?.conn && bookSession) bookSession.disconnect(remote.conn);
    remotes.delete(peer);
  });
  wire.send("*", { k: "owner" });
}

function joinBook(sock: AppSocket, wire: Wire, id: string): void {
  let ownerPeer: string | null = null;
  let inited = false;
  let locked = false;
  const queue: string[] = [];
  // The editor's handshake. A reloaded owner is a new peer with a fresh hub, so the guest repeats it there.
  let hello = "";
  let lastOwner: string | null = null;
  const guestCopy = installGuestCopy({
    kind: "book",
    id,
    ownerOnline: () => !!ownerPeer,
    ownerName: () => "",
    sendToOwner: (body) => {
      if (ownerPeer) wire.send(ownerPeer, body);
    },
  });
  guestSave = () => guestCopy.saveNow();
  const flush = () => {
    if (!ownerPeer) return;
    for (const data of queue.splice(0)) wire.send(ownerPeer, JSON.parse(data) as unknown);
  };
  sock.toHub = (data: string) => {
    const payload = injectHelloToken(data);
    if (payload.includes('"hello"')) {
      try {
        if ((JSON.parse(payload) as { t?: string }).t === "hello") hello = payload;
      } catch {
        // Not JSON; pass through.
      }
    }
    queue.push(payload);
    flush();
  };
  const lock = () => {
    locked = true;
    showWait();
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: "view", banner: WAIT }));
  };
  const unlock = () => {
    if (!locked) {
      hideWait();
      return;
    }
    locked = false;
    hideWait();
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: grantedRole }));
  };
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (rec?.k === "owner") {
      const rejoin = !!hello && lastOwner !== null && lastOwner !== from;
      ownerPeer = from;
      lastOwner = from;
      if (rejoin) {
        // Ops queued for the old hub are based on its revisions; the new init replaces them.
        queue.length = 0;
        const again = JSON.parse(hello) as Record<string, unknown>;
        wire.send(from, { ...again, resume: false, since: undefined });
      }
      flush();
      unlock();
      guestCopy.ownerBack();
      return;
    }
    if (rec?.k === "copy-ack") {
      guestCopy.acked();
      return;
    }
    if (!rec || rec.k) return;
    if (rec.t === "init") inited = true;
    noteRole(rec);
    sock.deliver(JSON.stringify(rec));
    if (rec.t === "init" && rec.book) {
      void saveRecord({
        key: "book:" + id,
        kind: "book",
        id,
        title: String(rec.title || "Untitled spreadsheet"),
        updated: Date.now(),
        rev: Number(rec.rev) || 0,
        data: stripTokens({ title: rec.title, rev: rec.rev, book: rec.book, tokens: rec.tokens }),
      });
      if (ownerPeer) unlock();
    }
  });
  wire.onLeave((peer) => {
    if (peer === ownerPeer) {
      ownerPeer = null;
      lock();
    }
  });
  wire.send("*", { k: "join" });
  window.setTimeout(() => {
    if (ownerPeer || inited) return;
    void loadRecord("book:" + id).then(async (saved) => {
      if (ownerPeer || inited) return;
      let data = saved?.data as BookRecord | null;
      if (!data?.book) {
        const file = await readSavedVersion();
        if (file?.book) data = { title: String(file.title || "Untitled spreadsheet"), rev: 0, book: file.book as Book } as BookRecord;
      }
      if (ownerPeer || inited) return;
      if (data?.book) {
        inited = true;
        sock.deliver(
          JSON.stringify({
            t: "init",
            rev: data.rev,
            book: data.book,
            title: data.title,
            role: "view",
            self: { sid: "offline", name: "Guest", color: "#188038" },
            presence: [],
            threads: [],
          }),
        );
      }
      lock();
    });
  }, 1500);
}

async function attachDeck(sock: AppSocket, id: string): Promise<void> {
  if (!id) {
    sock.close();
    return;
  }
  const owner = isOwner("deck", id);
  const secret = rememberSecret("deck", id);
  let wire: Wire;
  try {
    wire = await connectWire("deck:" + id, secret);
  } catch (err) {
    showStale(err);
    throw err;
  }
  if (owner) await hostDeck(sock, wire, id);
  else joinDeck(sock, wire, id);
  sock.open();
}

async function hostDeck(sock: AppSocket, wire: Wire, id: string): Promise<void> {
  const saved = await loadRecord("deck:" + id);
  const data = saved?.data as DeckRecord | null;
  restoredSession = !!data?.deck;
  deckSession = DeckSession.create(id, data && data.deck ? data : null, (record) => {
    void saveRecord({ key: "deck:" + id, kind: "deck", id, title: record.title, updated: Date.now(), rev: record.rev, data: record });
  });
  if (!data?.deck) {
    const parsed = await readSavedVersion();
    const opened = deckFromSaved(parsed);
    if (opened) deckSession.replace(opened.deck, opened.title);
  }
  if (!data?.tokens) deckSession.persist();
  markBaseline();
  const remotes = new Map<string, { conn: ReturnType<DeckSession["connect"]> | null }>();
  const bridge = { send: (data: string) => sock.deliver(data) };
  bindOwnerHub(
    sock,
    () => !!deckSession,
    (hello) => deckSession!.connect(bridge, hello),
    (conn, msg) => deckSession!.handle(conn, msg),
  );
  wire.onJoin((peer) => wire.send(peer, { k: "owner" }));
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (!rec || rec.k === "join") {
      wire.send(from, { k: "owner" });
      return;
    }
    if (rec.k === "copy" && deckSession) {
      if (receiveCopy("deck", id, rec, deckSession.server.rev)) noticeCopy(String(rec.from || "A participant"));
      wire.send(from, { k: "copy-ack" });
      return;
    }
    if (rec.k === "owner" || !deckSession) return;
    let remote = remotes.get(from);
    if (!remote) {
      const socket = { send: (data: string) => wire.send(from, JSON.parse(data) as unknown) };
      remote = { conn: deckSession.connect(socket, rec) };
      remotes.set(from, remote);
      return;
    }
    if (remote.conn) deckSession.handle(remote.conn, rec);
  });
  wire.onLeave((peer) => {
    const remote = remotes.get(peer);
    if (remote?.conn && deckSession) deckSession.disconnect(remote.conn);
    remotes.delete(peer);
  });
  wire.send("*", { k: "owner" });
}

function joinDeck(sock: AppSocket, wire: Wire, id: string): void {
  let ownerPeer: string | null = null;
  let inited = false;
  let locked = false;
  const queue: string[] = [];
  let hello = "";
  let lastOwner: string | null = null;
  const guestCopy = installGuestCopy({
    kind: "deck",
    id,
    ownerOnline: () => !!ownerPeer,
    ownerName: () => "",
    sendToOwner: (body) => {
      if (ownerPeer) wire.send(ownerPeer, body);
    },
    offerWhenAway: true,
  });
  guestSave = () => guestCopy.saveNow();
  const flush = () => {
    if (!ownerPeer) return;
    for (const data of queue.splice(0)) wire.send(ownerPeer, JSON.parse(data) as unknown);
  };
  sock.toHub = (data: string) => {
    const payload = injectHelloToken(data);
    if (payload.includes('"hello"')) {
      try {
        if ((JSON.parse(payload) as { t?: string }).t === "hello") hello = payload;
      } catch {
        // Not JSON; pass through.
      }
    }
    queue.push(payload);
    flush();
  };
  const lock = () => {
    locked = true;
    showWait(DECK_WAIT);
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: "view", banner: DECK_WAIT }));
  };
  const unlock = () => {
    if (!locked) {
      hideWait();
      return;
    }
    locked = false;
    hideWait();
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: grantedRole }));
  };
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (rec?.k === "owner") {
      const rejoin = !!hello && lastOwner !== null && lastOwner !== from;
      ownerPeer = from;
      lastOwner = from;
      if (rejoin) {
        queue.length = 0;
        const again = JSON.parse(hello) as Record<string, unknown>;
        wire.send(from, again);
      }
      flush();
      unlock();
      guestCopy.ownerBack();
      return;
    }
    if (rec?.k === "copy-ack") {
      guestCopy.acked();
      return;
    }
    if (!rec || rec.k) return;
    if (rec.t === "init") inited = true;
    noteRole(rec);
    sock.deliver(JSON.stringify(rec));
    if (rec.t === "init" && rec.deck) {
      void saveRecord({
        key: "deck:" + id,
        kind: "deck",
        id,
        title: String(rec.title || "Untitled presentation"),
        updated: Date.now(),
        rev: Number(rec.rev) || 0,
        data: stripTokens({ title: rec.title, rev: rec.rev, deck: rec.deck, tokens: rec.tokens }),
      });
      if (ownerPeer) unlock();
    }
  });
  wire.onLeave((peer) => {
    if (peer === ownerPeer) {
      ownerPeer = null;
      lock();
    }
  });
  wire.send("*", { k: "join" });
  window.setTimeout(() => {
    if (ownerPeer || inited) return;
    void loadRecord("deck:" + id).then(async (saved) => {
      if (ownerPeer || inited) return;
      let data = saved?.data as DeckRecord | null;
      if (!data?.deck) {
        const opened = deckFromSaved(await readSavedVersion());
        if (opened) data = { title: opened.title, rev: 0, deck: opened.deck };
      }
      if (ownerPeer || inited) return;
      if (data?.deck) {
        inited = true;
        sock.deliver(
          JSON.stringify({
            t: "init",
            rev: data.rev,
            deck: data.deck,
            title: data.title,
            role: "view",
            self: { sid: "offline", name: "Guest", color: "#188038" },
            presence: [],
            threads: data.threads || data.deck.threads || [],
          }),
        );
      }
      lock();
    });
  }, 1500);
}

async function attachPdf(sock: AppSocket, id: string): Promise<void> {
  if (!id) {
    sock.close();
    return;
  }
  const owner = isOwner("pdf", id);
  const secret = rememberSecret("pdf", id);
  let wire: Wire;
  try {
    wire = await connectWire("pdf:" + id, secret);
  } catch (err) {
    showStale(err);
    throw err;
  }
  if (owner) await hostPdf(sock, wire, id);
  else joinPdf(sock, wire, id);
  sock.open();
}

async function hostPdf(sock: AppSocket, wire: Wire, id: string): Promise<void> {
  const saved = await loadRecord("pdf:" + id);
  const data = saved?.data as PdfRecord | null;
  restoredSession = !!data?.session;
  pdfSession = PdfSessionHub.create(id, data && data.session ? data : null, (record) => {
    void saveRecord({ key: "pdf:" + id, kind: "pdf", id, title: record.title, updated: Date.now(), rev: record.rev, data: record });
  });
  if (!data?.tokens) pdfSession.persist();
  markBaseline();
  const remotes = new Map<string, { conn: ReturnType<PdfSessionHub["connect"]> | null }>();
  const bridge = { send: (data: string) => sock.deliver(data) };
  bindOwnerHub(
    sock,
    () => !!pdfSession,
    (hello) => pdfSession!.connect(bridge, hello),
    (conn, msg) => pdfSession!.handle(conn, msg),
  );
  wire.onJoin((peer) => wire.send(peer, { k: "owner" }));
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (!rec || rec.k === "join") {
      wire.send(from, { k: "owner" });
      return;
    }
    if (rec.k === "copy" && pdfSession) {
      if (receiveCopy("pdf", id, rec, pdfSession.rev)) noticeCopy(String(rec.from || "A participant"));
      wire.send(from, { k: "copy-ack" });
      return;
    }
    if (rec.k === "owner" || !pdfSession) return;
    let remote = remotes.get(from);
    if (!remote) {
      const socket = { send: (data: string) => wire.send(from, JSON.parse(data) as unknown) };
      remote = { conn: pdfSession.connect(socket, rec) };
      remotes.set(from, remote);
      return;
    }
    if (remote.conn) pdfSession.handle(remote.conn, rec);
  });
  wire.onLeave((peer) => {
    const remote = remotes.get(peer);
    if (remote?.conn && pdfSession) pdfSession.disconnect(remote.conn);
    remotes.delete(peer);
  });
  wire.send("*", { k: "owner" });
}

function joinPdf(sock: AppSocket, wire: Wire, id: string): void {
  let ownerPeer: string | null = null;
  let inited = false;
  let locked = false;
  const queue: string[] = [];
  let hello = "";
  let lastOwner: string | null = null;
  const guestCopy = installGuestCopy({
    kind: "pdf",
    id,
    ownerOnline: () => !!ownerPeer,
    ownerName: () => "",
    sendToOwner: (body) => {
      if (ownerPeer) wire.send(ownerPeer, body);
    },
    offerWhenAway: true,
  });
  guestSave = () => guestCopy.saveNow();
  const flush = () => {
    if (!ownerPeer) return;
    for (const data of queue.splice(0)) wire.send(ownerPeer, JSON.parse(data) as unknown);
  };
  sock.toHub = (data: string) => {
    const payload = injectHelloToken(data);
    if (payload.includes('"hello"')) {
      try {
        if ((JSON.parse(payload) as { t?: string }).t === "hello") hello = payload;
      } catch {
        // Not JSON; pass through.
      }
    }
    queue.push(payload);
    flush();
  };
  const lock = () => {
    locked = true;
    showWait(DECK_WAIT);
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: "view", banner: DECK_WAIT }));
  };
  const unlock = () => {
    if (!locked) {
      hideWait();
      return;
    }
    locked = false;
    hideWait();
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: grantedRole }));
  };
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (rec?.k === "owner") {
      const rejoin = !!hello && lastOwner !== null && lastOwner !== from;
      ownerPeer = from;
      lastOwner = from;
      if (rejoin) {
        queue.length = 0;
        const again = JSON.parse(hello) as Record<string, unknown>;
        wire.send(from, again);
      }
      flush();
      unlock();
      guestCopy.ownerBack();
      return;
    }
    if (rec?.k === "copy-ack") {
      guestCopy.acked();
      return;
    }
    if (!rec || rec.k) return;
    if (rec.t === "init") inited = true;
    noteRole(rec);
    sock.deliver(JSON.stringify(rec));
    if (rec.t === "init" && rec.session) {
      void saveRecord({
        key: "pdf:" + id,
        kind: "pdf",
        id,
        title: String(rec.title || "Untitled PDF"),
        updated: Date.now(),
        rev: Number(rec.rev) || 0,
        data: stripTokens({ title: rec.title, rev: rec.rev, session: rec.session, tokens: rec.tokens, base: rec.base, file: rec.file }),
      });
      if (ownerPeer) unlock();
    }
  });
  wire.onLeave((peer) => {
    if (peer === ownerPeer) {
      ownerPeer = null;
      lock();
    }
  });
  wire.send("*", { k: "join" });
  window.setTimeout(() => {
    if (ownerPeer || inited) return;
    void loadRecord("pdf:" + id).then((saved) => {
      if (ownerPeer || inited) return;
      const data = saved?.data as PdfRecord | null;
      if (data?.session) {
        inited = true;
        sock.deliver(
          JSON.stringify({
            t: "init",
            rev: data.rev,
            session: data.session,
            title: data.title,
            role: "view",
            self: { sid: "offline", name: "Guest", color: "#188038" },
            presence: [],
            threads: data.threads || data.session.threads || [],
            base: data.base || "",
            file: data.file || data.base || "",
          }),
        );
      }
      lock();
    });
  }, 1500);
}

async function attachBoard(sock: AppSocket, id: string): Promise<void> {
  if (!id) {
    sock.close();
    return;
  }
  const owner = isOwner("board", id);
  const secret = rememberSecret("board", id);
  let wire: Wire;
  try {
    wire = await connectWire("board:" + id, secret);
  } catch (err) {
    showStale(err);
    throw err;
  }
  if (owner) await hostBoard(sock, wire, id);
  else joinBoard(sock, wire, id);
  sock.open();
}

async function hostBoard(sock: AppSocket, wire: Wire, id: string): Promise<void> {
  const saved = await loadRecord("board:" + id);
  const data = saved?.data as BoardRecord | null;
  restoredSession = !!data?.board;
  boardSession = BoardSession.create(id, data && data.board ? data : null, (record) => {
    void saveRecord({ key: "board:" + id, kind: "board", id, title: record.title, updated: Date.now(), rev: record.rev, data: record });
  });
  if (!data?.tokens) boardSession.persist();
  markBaseline();
  const remotes = new Map<string, { conn: ReturnType<BoardSession["connect"]> | null }>();
  const bridge = { send: (data: string) => sock.deliver(data) };
  bindOwnerHub(
    sock,
    () => !!boardSession,
    (hello) => boardSession!.connect(bridge, hello),
    (conn, msg) => {
      void boardSession!.handle(conn, msg);
    },
  );
  wire.onJoin((peer) => wire.send(peer, { k: "owner" }));
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (!rec || rec.k === "join") {
      wire.send(from, { k: "owner" });
      return;
    }
    if (rec.k === "copy" && boardSession) {
      if (receiveCopy("board", id, rec, boardSession.rev)) noticeCopy(String(rec.from || "A participant"));
      wire.send(from, { k: "copy-ack" });
      return;
    }
    if (rec.k === "owner" || !boardSession) return;
    let remote = remotes.get(from);
    if (!remote) {
      const socket = { send: (data: string) => wire.send(from, JSON.parse(data) as unknown) };
      remote = { conn: boardSession.connect(socket, rec) };
      remotes.set(from, remote);
      return;
    }
    if (remote.conn) void boardSession.handle(remote.conn, rec);
  });
  wire.onLeave((peer) => {
    const remote = remotes.get(peer);
    if (remote?.conn && boardSession) boardSession.disconnect(remote.conn);
    remotes.delete(peer);
  });
  wire.send("*", { k: "owner" });
}

function joinBoard(sock: AppSocket, wire: Wire, id: string): void {
  let ownerPeer: string | null = null;
  let inited = false;
  let locked = false;
  const queue: string[] = [];
  let hello = "";
  let lastOwner: string | null = null;
  const guestCopy = installGuestCopy({
    kind: "board",
    id,
    ownerOnline: () => !!ownerPeer,
    ownerName: () => "",
    sendToOwner: (body) => {
      if (ownerPeer) wire.send(ownerPeer, body);
    },
    offerWhenAway: true,
  });
  guestSave = () => guestCopy.saveNow();
  const flush = () => {
    if (!ownerPeer) return;
    for (const data of queue.splice(0)) wire.send(ownerPeer, JSON.parse(data) as unknown);
  };
  sock.toHub = (data: string) => {
    const payload = injectHelloToken(data);
    if (payload.includes('"hello"')) {
      try {
        if ((JSON.parse(payload) as { t?: string }).t === "hello") hello = payload;
      } catch {
        // Not JSON; pass through.
      }
    }
    queue.push(payload);
    flush();
  };
  const lock = () => {
    locked = true;
    showWait(DECK_WAIT);
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: "view", banner: DECK_WAIT }));
  };
  const unlock = () => {
    if (!locked) {
      hideWait();
      return;
    }
    locked = false;
    hideWait();
    if (inited) sock.deliver(JSON.stringify({ t: "access", role: grantedRole }));
  };
  wire.onMessage((from, body) => {
    const rec = body as Record<string, unknown>;
    if (rec?.k === "owner") {
      const rejoin = !!hello && lastOwner !== null && lastOwner !== from;
      ownerPeer = from;
      lastOwner = from;
      if (rejoin) {
        queue.length = 0;
        const again = JSON.parse(hello) as Record<string, unknown>;
        wire.send(from, again);
      }
      flush();
      unlock();
      guestCopy.ownerBack();
      return;
    }
    if (rec?.k === "copy-ack") {
      guestCopy.acked();
      return;
    }
    if (!rec || rec.k) return;
    if (rec.t === "init") inited = true;
    noteRole(rec);
    sock.deliver(JSON.stringify(rec));
    if (rec.t === "init" && rec.board) {
      void saveRecord({
        key: "board:" + id,
        kind: "board",
        id,
        title: String(rec.title || "Untitled board"),
        updated: Date.now(),
        rev: Number(rec.rev) || 0,
        data: stripTokens({ title: rec.title, rev: rec.rev, board: rec.board, tokens: rec.tokens, threads: rec.threads }),
      });
      if (ownerPeer) unlock();
    }
  });
  wire.onLeave((peer) => {
    if (peer === ownerPeer) {
      ownerPeer = null;
      lock();
    }
  });
  wire.send("*", { k: "join" });
  window.setTimeout(() => {
    if (ownerPeer || inited) return;
    void loadRecord("board:" + id).then((saved) => {
      if (ownerPeer || inited) return;
      const data = saved?.data as BoardRecord | null;
      if (data?.board) {
        inited = true;
        sock.deliver(
          JSON.stringify({
            t: "init",
            rev: data.rev,
            board: data.board,
            title: data.title,
            role: "view",
            self: { sid: "offline", name: "Guest", color: "#188038" },
            presence: [],
            threads: data.threads || [],
          }),
        );
      }
      lock();
    });
  }, 1500);
}

function download(bytes: Uint8Array, name: string): void {
  const blob = new Blob([bytes], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function exportActive(saveDownload = false): Promise<string> {
  const raw = docSession ? docSession.exportJson() : bookSession ? bookSession.exportJson() : deckSession ? deckSession.exportJson() : "";
  if (!raw) throw new Error("Nothing to save");
  const bytes = new TextEncoder().encode(raw);
  const cid = await files.put(bytes);
  await putBlob(cid, bytes);
  setCid(cid);
  if (saveDownload) {
    const title = (docSession?.title || bookSession?.title || deckSession?.title || (docSession ? "Untitled" : deckSession ? "Untitled presentation" : "Untitled spreadsheet")).replace(/[\\/:*?"<>|]+/g, " ").trim() || "Untitled";
    download(bytes, title + (docSession ? PEN_EXT : deckSession ? ".psdeck" : GRID_EXT));
  }
  return raw;
}

async function loadActive(raw: string): Promise<void> {
  const parsed = JSON.parse(raw) as { kind?: string; title?: string; snapshot?: Snapshot; book?: Book };
  const bytes = new TextEncoder().encode(raw);
  const cid = await files.put(bytes);
  await putBlob(cid, bytes);
  setCid(cid);
  if (parsed.snapshot && docSession) {
    const { contentCid, threads } = parsed as { contentCid?: string; threads?: Thread[] };
    docSession.replace(parsed.snapshot, parsed.title, contentCid, threads);
  }
  else if (parsed.book && bookSession) bookSession.replace(parsed.book, parsed.title);
  else if (deckSession) {
    const opened = deckFromSaved(parsed as Record<string, unknown>);
    if (!opened) throw new Error("This file does not match the open editor");
    deckSession.replace(opened.deck, opened.title);
  }
  else throw new Error("This file does not match the open editor");
}

async function saveToVolume(volume: { owner: `0x${string}`; storage: Parameters<typeof saveSnapshot>[0]["storage"]; registry: Parameters<typeof saveSnapshot>[0]["registry"] }, bytes: Uint8Array, raw: string): Promise<{ pieceCid: string; path: string; notice: string }> {
  const saved = await saveSnapshot({
    kind: docSession ? "felarumi" : "felanumio",
    title: docSession?.title || bookSession?.title || "Untitled",
    bytes,
    owner: volume.owner,
    storage: volume.storage,
    registry: volume.registry,
  });
  await putBlob(saved.pieceCid, bytes);
  setCid(saved.pieceCid);
  markFilecoinSaved(raw, activeTitle());
  return { pieceCid: saved.pieceCid, path: saved.path, notice: "" };
}

async function walletIdentity(network: FilecoinNetwork, address: `0x${string}`, provider: { request(args: { method: string; params?: unknown }): Promise<unknown> }): Promise<Identity> {
  const { createWalletClient, custom } = await lazy(() => import("viem"));
  const chains = await lazy(() => import("@filoz/synapse-core/chains"));
  const chain = network === "mainnet" ? chains.mainnet : chains.calibration;
  const client = createWalletClient({ account: address, chain, transport: custom(provider) });
  return { kind: "wallet", address, sign: (typed) => client.signTypedData(typed as never) };
}

async function existingPasskey(network: FilecoinNetwork) {
  return findExistingPasskey({
    byCredential: (id) => findPasskeyByCredential(id, network),
    hasAccount: async (pub) => Boolean(await findPasskeyAccount(pub, network)),
  });
}

async function openSponsoredDrive(network: FilecoinNetwork, kind: "restore" | "saved" | "new" | "existing" | "wallet" = "restore") {
  await settleReturnedCheckout({ chain: network });
  if (kind === "restore" || kind === "saved") {
    const session = await restore(network);
    if (session) return session;
    if (kind === "restore") throw new Error("No ProvenStorage session on this device. Save with your passkey, or use Advanced to connect a wallet.");
  }
  let identity: Identity;
  if (kind === "wallet") {
    const eth = (window as unknown as { ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> } }).ethereum;
    if (!eth) throw new Error("Connect a browser wallet, or use a passkey.");
    const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
    const address = accounts?.[0] as `0x${string}` | undefined;
    if (!address) throw new Error("The wallet returned no account.");
    identity = await walletIdentity(network, address, eth);
  } else {
    let key = kind === "saved" || kind === "restore" ? loadPasskey() : null;
    if (kind === "existing" || (!key && kind !== "new")) key = await existingPasskey(network);
    if (kind === "new" || !key) key = await createPasskey("ProvenStorage");
    if (!key) throw new Error("No passkey was created.");
    savePasskey(key);
    identity = { kind: "passkey", key };
  }
  const result = await signIn({ chain: network, identity });
  if ("checkoutUrl" in result) {
    window.location.assign(result.checkoutUrl);
    throw new Error("Finish payment to set up your storage account, then save again.");
  }
  return result;
}

/** Standalone Filecoin save. Embedded `?fifolders=1` never calls this. */
async function saveFilecoin(network: FilecoinNetwork, privateKey: string, mode: "sponsored" | "wallet" | "key" = "wallet"): Promise<{ pieceCid: string; path: string; notice: string }> {
  const raw = docSession ? docSession.exportJson() : bookSession ? bookSession.exportJson() : "";
  if (!raw) throw new Error("Nothing to save");
  const bytes = new TextEncoder().encode(raw);
  const eth = (window as unknown as { ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> } }).ethereum;
  const mock = mockSynapse();
  if (!mock && !privateKey && mode === "sponsored" && isSponsored(network)) {
    const kind = loadPasskey() ? "saved" : "new";
    const session = await openSponsoredDrive(network, kind);
    return saveToVolume({ owner: session.payer, storage: session.storage, registry: session.registry }, bytes, raw);
  }
  const volume = await openDriveVolume({
    network,
    privateKey: privateKey || undefined,
    provider: privateKey || mock ? undefined : eth,
    synapse: mock ?? undefined,
  });
  return saveToVolume(volume, bytes, raw);
}

function installUi(): void {
  const style = document.createElement("style");
  style.textContent = "#p2p-wait{position:sticky;top:0;z-index:80;background:#fef7e0;color:#202124;padding:8px 16px;text-align:center}#p2p-dialog{position:fixed;inset:0;background:rgba(32,33,36,.32);display:grid;place-items:center;z-index:90}#p2p-dialog .card{background:#fff;border-radius:12px;padding:16px;width:min(520px,92vw);max-height:88vh;overflow:auto;display:grid;gap:8px}#p2p-dialog[hidden]{display:none}#p2p-files,#p2p-history{display:grid;gap:4px;font-size:12px;word-break:break-all}#p2p-registry{margin:0}.p2p-saverow{display:inline-flex;align-items:center;gap:6px;margin-left:8px;white-space:nowrap;vertical-align:middle}.p2p-saverow .status,.p2p-saverow #status{padding-left:0}.p2p-save{padding:2px 12px;border:1px solid #dadce0;border-radius:14px;background:#fff;color:#1a73e8;font:500 13px system-ui,sans-serif;cursor:pointer}.p2p-save:hover{background:#f1f3f4}";
  document.head.append(style);
  const bar = document.createElement("div");
  bar.id = "p2p-wait";
  bar.hidden = true;
  bar.textContent = WAIT;
  document.body.prepend(bar);

  const fileMenu = document.querySelector("[data-pop=file]");
  if (!fileMenu) return;
  const end = document.createElement("button");
  end.type = "button";
  end.id = "p2p-end";
  end.textContent = "End session";
  fileMenu.append(end);

  const dialog = document.createElement("div");
  dialog.id = "p2p-dialog";
  dialog.hidden = true;
  dialog.innerHTML = `<div class="card"><h2>Save this session</h2><p>Saves to the same Filecoin Drive volume as ProvenStorage (“My Drive”).</p>
    <label><input type="radio" name="p2p-net" value="mainnet" checked> Filecoin mainnet</label>
    <label><input type="radio" name="p2p-net" value="calibration"> Calibration testnet</label>
    <p id="p2p-registry"></p>
    <button type="button" id="p2p-passkey">Save with your passkey</button>
    <p class="p2p-hint"><button type="button" id="p2p-passkey-existing" class="text">Use an existing passkey</button></p>
    <details id="p2p-advanced"><summary>Advanced</summary>
      <p>Use a browser wallet or a key. On a sponsored network the file is still stored under your ProvenStorage storage account.</p>
      <button type="button" id="p2p-wallet">Connect wallet</button>
      <input id="p2p-key" type="password" placeholder="Or paste a private key" autocomplete="off">
      <button type="button" id="p2p-key-save">Save with key</button>
    </details>
    <button type="button" id="p2p-open">Open from Filecoin</button>
    <div id="p2p-files"></div>
    <div id="p2p-history"></div>
    <p>IPFS is optional.</p>
    <input id="p2p-ipfs" type="password" placeholder="IPFS token" autocomplete="off">
    <button type="button" id="p2p-ipfs-save">Save to IPFS</button>
    <button type="button" id="p2p-file">Download file</button>
    <p id="p2p-status"></p>
    <button type="button" id="p2p-close">Close</button></div>`;
  document.body.append(dialog);
  const status = dialog.querySelector("#p2p-status") as HTMLElement;
  const registryNote = dialog.querySelector("#p2p-registry") as HTMLElement;
  const filesEl = dialog.querySelector("#p2p-files") as HTMLElement;
  const historyEl = dialog.querySelector("#p2p-history") as HTMLElement;
  const network = (): FilecoinNetwork => {
    const picked = dialog.querySelector('input[name="p2p-net"]:checked') as HTMLInputElement | null;
    const value = normalizeNetwork(picked?.value);
    sessionStorage.setItem("felarumi-filecoin-net", value);
    return value;
  };
  const showRegistry = (net: FilecoinNetwork) => {
    const deployed = registryFor(net);
    registryNote.textContent = `FolderRegistry ${deployed.address} from block ${deployed.fromBlock} · volume “My Drive”`;
    const passkeyBtn = dialog.querySelector("#p2p-passkey") as HTMLButtonElement;
    const existingBtn = dialog.querySelector("#p2p-passkey-existing") as HTMLButtonElement;
    const on = isSponsored(net);
    passkeyBtn.hidden = !on;
    existingBtn.parentElement!.hidden = !on;
    passkeyBtn.textContent = loadPasskey() ? "Save with your passkey" : "Create a passkey and save";
  };
  const clearBrowser = () => {
    filesEl.replaceChildren();
    historyEl.replaceChildren();
  };
  for (const input of dialog.querySelectorAll<HTMLInputElement>('input[name="p2p-net"]')) {
    input.addEventListener("change", () => {
      const net = network();
      showRegistry(net);
      if (net !== "calibration") clearBrowser();
    });
  }
  end.addEventListener("click", () => {
    const current = currentNetwork();
    for (const input of dialog.querySelectorAll<HTMLInputElement>('input[name="p2p-net"]')) input.checked = input.value === current;
    showRegistry(current);
    dialog.hidden = false;
  });
  dialog.querySelector("#p2p-close")!.addEventListener("click", () => {
    dialog.hidden = true;
  });
  dialog.querySelector("#p2p-file")!.addEventListener("click", () => {
    void exportActive(true).then(() => {
      status.textContent = "Saved a file. The content id is in this link.";
    }).catch((err: Error) => {
      status.textContent = err.message;
    });
  });
  const reportSave = (saved: { pieceCid: string; path: string; notice: string }) => {
    const where = saved.path ? saved.path + " " : "PieceCID ";
    status.textContent = where + saved.pieceCid + (saved.notice ? ". " + saved.notice : "");
  };
  dialog.querySelector("#p2p-passkey")!.addEventListener("click", () => {
    void saveFilecoin(network(), "", "sponsored").then(reportSave).catch((err: Error) => {
      status.textContent = explained(err, network()).message;
    });
  });
  dialog.querySelector("#p2p-passkey-existing")!.addEventListener("click", () => {
    void (async () => {
      const raw = docSession ? docSession.exportJson() : bookSession ? bookSession.exportJson() : "";
      if (!raw) throw new Error("Nothing to save");
      const bytes = new TextEncoder().encode(raw);
      const session = await openSponsoredDrive(network(), "existing");
      return saveToVolume({ owner: session.payer, storage: session.storage, registry: session.registry }, bytes, raw);
    })().then(reportSave).catch((err: Error) => {
      status.textContent = explained(err, network()).message;
    });
  });
  dialog.querySelector("#p2p-wallet")!.addEventListener("click", () => {
    const key = dialog.querySelector("#p2p-key") as HTMLInputElement;
    key.value = "";
    const net = network();
    const run = isSponsored(net) && !mockSynapse()
      ? (async () => {
          const raw = docSession ? docSession.exportJson() : bookSession ? bookSession.exportJson() : "";
          if (!raw) throw new Error("Nothing to save");
          const bytes = new TextEncoder().encode(raw);
          const session = await openSponsoredDrive(net, "wallet");
          return saveToVolume({ owner: session.payer, storage: session.storage, registry: session.registry }, bytes, raw);
        })()
      : saveFilecoin(net, "", "wallet");
    void run.then(reportSave).catch((err: Error) => {
      status.textContent = explained(err, net).message;
    });
  });
  dialog.querySelector("#p2p-key-save")!.addEventListener("click", () => {
    const key = dialog.querySelector("#p2p-key") as HTMLInputElement;
    const value = key.value.trim();
    key.value = "";
    void saveFilecoin(network(), value).then(reportSave).catch((err: Error) => {
      status.textContent = explained(err, network()).message;
    });
  });
  dialog.querySelector("#p2p-open")!.addEventListener("click", () => {
    const key = dialog.querySelector("#p2p-key") as HTMLInputElement;
    const value = key.value.trim();
    key.value = "";
    void openFromFilecoin(value, network()).catch((err: Error) => {
      status.textContent = err.message;
    });
  });
  dialog.querySelector("#p2p-ipfs-save")!.addEventListener("click", () => {
    const token = (dialog.querySelector("#p2p-ipfs") as HTMLInputElement).value.trim();
    (dialog.querySelector("#p2p-ipfs") as HTMLInputElement).value = "";
    const raw = docSession ? docSession.exportJson() : bookSession ? bookSession.exportJson() : "";
    void ipfsAdapter(token).put(new TextEncoder().encode(raw)).then((cid) => {
      setCid(cid);
      status.textContent = "IPFS " + cid;
    }).catch((err: Error) => {
      status.textContent = err.message;
    });
  });

  async function paintHistory(volume: Awaited<ReturnType<typeof openDriveVolume>>, path?: string): Promise<void> {
    historyEl.replaceChildren();
    const heading = document.createElement("div");
    heading.textContent = path ? "Version history " + path : "Version history";
    historyEl.append(heading);
    const versions = await volumeHistory(volume, path);
    if (!versions.length) {
      const empty = document.createElement("div");
      empty.textContent = "No versions yet";
      historyEl.append(empty);
      return;
    }
    for (const entry of versions.slice().reverse()) {
      const row = document.createElement("div");
      row.className = "p2p-version";
      const ms = entry.timestamp < 1e12 ? entry.timestamp * 1000 : entry.timestamp;
      const when = Number.isFinite(ms) ? new Date(ms).toISOString() : "";
      row.textContent = `v${entry.version} ${when} ${entry.pieceCid}`;
      historyEl.append(row);
    }
  }

  async function openFromFilecoin(privateKey: string, net: FilecoinNetwork = "calibration"): Promise<void> {
    const eth = (window as unknown as { ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> } }).ethereum;
    const mock = mockSynapse();
    let volume;
    if (!privateKey && !mock && isSponsored(net)) {
      try {
        volume = await openSponsoredDrive(net, "restore");
      } catch {
        volume = await openDriveVolume({
          network: net,
          provider: eth,
        });
      }
    } else {
      volume = await openDriveVolume({
        network: net,
        privateKey: privateKey || undefined,
        provider: privateKey || mock ? undefined : eth,
        synapse: mock ?? undefined,
      });
    }
    clearBrowser();
    const docs = [...(await listSnapshots(volume, TREPEN_DIR)), ...(await listSnapshots(volume, FIPEN_DIR)), ...(await listSnapshots(volume, FELARUMI_DIR))];
    const sheets = [...(await listSnapshots(volume, TREGRID_DIR)), ...(await listSnapshots(volume, FIGRID_DIR)), ...(await listSnapshots(volume, FELANUMIO_DIR))];
    const files = [...docs, ...sheets].filter((entry) => entry.type === "file");
    if (!files.length) {
      const empty = document.createElement("p");
      empty.textContent = "No files in /TrePen, /TreGrid, /Felarumi, or /Felanumio";
      filesEl.append(empty);
    }
    for (const entry of files) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "p2p-file";
      button.textContent = entry.path;
      button.addEventListener("click", () => {
        void volume.get(entry.path).then(async (bytes) => {
          await loadActive(new TextDecoder().decode(bytes));
          status.textContent = "Opened " + entry.path;
          await paintHistory(volume, entry.path);
        }).catch((err: Error) => {
          status.textContent = err.message;
        });
      });
      filesEl.append(button);
    }
    await paintHistory(volume);
    status.textContent = files.length ? "Choose a file" : "No files in /TrePen, /TreGrid, /Felarumi, or /Felanumio";
  }
}

function mockSynapse(): SynapseLike | null {
  return (window as unknown as { __synapseClient?: SynapseLike }).__synapseClient ?? null;
}

async function signingAdapter(): Promise<StorageAdapter> {
  const mock = mockSynapse();
  if (mock) return synapseAdapter({ client: mock, network: currentNetwork() });
  let mode = "filecoin";
  try {
    mode = sessionStorage.getItem("felarumi-storage") || "filecoin";
  } catch {
    mode = "filecoin";
  }
  if (mode === "file") return commpAdapter(pieceMemory);
  if (mode === "ipfs") {
    const token = sessionStorage.getItem("felarumi-ipfs-token") || "";
    if (!token) throw new Error("Add an IPFS token before signing");
    return ipfsAdapter(token);
  }
  const eth = (window as unknown as { ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> } }).ethereum;
  if (!eth) throw new Error("Connect a wallet to anchor this document on Filecoin");
  const network = await signingNetwork(eth);
  try {
    return await synapseAdapter({ network, provider: eth });
  } catch (err) {
    throw explained(err, network);
  }
}

/** The network picked in the save dialog, else the Filecoin network the wallet is already on. */
async function signingNetwork(eth: { request(args: { method: string; params?: unknown[] }): Promise<unknown> }): Promise<FilecoinNetwork> {
  let explicit: string | null = null;
  try {
    explicit = sessionStorage.getItem("felarumi-filecoin-net");
  } catch {
    explicit = null;
  }
  if (explicit) return normalizeNetwork(explicit);
  const picked = (await walletNetwork(eth)) ?? DEFAULT_NETWORK;
  try {
    // The typed-data signature uses this network's chain id, so keep the two in step.
    sessionStorage.setItem("felarumi-filecoin-net", picked);
  } catch {
    // Session storage off: the signature falls back to the default network.
  }
  return picked;
}

function explained(err: unknown, network: FilecoinNetwork): Error {
  console.error("Filecoin save failed:", innerReason(err));
  return new Error(explainFilecoinError(err, network));
}

async function putUnsigned(bytes: Uint8Array): Promise<string> {
  const adapter = await signingAdapter();
  let cid: string;
  try {
    cid = await adapter.put(bytes);
  } catch (err) {
    throw explained(err, currentNetwork());
  }
  pieceMemory.set(cid, bytes);
  await putBlob(cid, bytes);
  return cid;
}

async function fetchCid(cid: string): Promise<Uint8Array> {
  const saved = await getBlob(cid);
  if (saved) return saved;
  const cached = pieceMemory.get(cid);
  if (cached) return cached;
  return (await signingAdapter()).get(cid);
}

function installApi(): void {
  (window as unknown as { __p2p: unknown }).__p2p = {
    network: () => currentNetwork(),
    setNetwork: (value: string) => {
      sessionStorage.setItem("felarumi-filecoin-net", normalizeNetwork(value));
    },
    exportFile: () => exportActive(),
    loadFile: (raw: string) => loadActive(raw),
    pieceCid: () => new URLSearchParams(location.search).get("cid") || "",
    putUnsigned: (bytes: Uint8Array) => putUnsigned(bytes),
    fetchCid: (cid: string) => fetchCid(cid),
    pieceCidOf: (bytes: Uint8Array) => commpOf(bytes),
    shareLinks: () => {
      const href = liveShareLink(location.href);
      const tokens = docSession?.tokens || bookSession?.tokens || deckSession?.tokens || pdfSession?.tokens || boardSession?.tokens;
      return tokens ? roleShareLinks(href, tokens) : { live: href, edit: href, comment: href, view: href };
    },
    send: (msg: unknown) => {
      if (activeSock) activeSock.toHub(JSON.stringify(msg));
    },
    role: () => grantedRole,
  };
}

type SaveState = "fresh" | "clean" | "saved" | "dirty" | "saving" | "queued" | "failed";

const SAVE_TEXT: Record<SaveState, string> = {
  fresh: "New, unsaved",
  clean: "All changes saved",
  saved: "Saved to Filecoin",
  dirty: "Unsaved changes",
  saving: "Saving…",
  // Embedded: ProvenStorage owns the commit; "Saved to Filecoin" waits for its on-chain confirmation.
  queued: "Queued for ProvenStorage",
  failed: "Save failed",
};

/** Filecoin autosave period. Each save is a paid piece, so it only runs when there are unsaved changes. */
export const AUTOSAVE_MS = 5 * 60 * 1000;

/** Last content known to be on Filecoin. Standalone saves (the dialog) report here too. */
const filecoinMark = { raw: "", title: "", saved: false };

function markFilecoinSaved(raw: string, title: string): void {
  filecoinMark.raw = raw;
  filecoinMark.title = title;
  filecoinMark.saved = true;
}

/** The one writer of #status. The editors skip their own status text once this owns it. */
function paintSave(state: SaveState): void {
  const status = document.querySelector("#status");
  if (!status) return;
  status.textContent = SAVE_TEXT[state];
  status.setAttribute("data-save", state);
}

function activeJson(): string {
  return docSession ? docSession.exportJson() : bookSession ? bookSession.exportJson() : "";
}

function activeTitle(): string {
  const input = document.querySelector("#title") as HTMLInputElement | null;
  return (input?.value || docSession?.title || bookSession?.title || "").trim();
}

/** Puts the save status and a Save button to the right of the title, and binds Cmd/Ctrl+S. */
function installSaveButton(save: () => void): void {
  const place = () => {
    const status = document.querySelector("#status") as HTMLElement | null;
    const title = document.querySelector("#title") as HTMLElement | null;
    if (!status || !title) return false;
    if (document.querySelector("#p2p-save")) return true;
    const row = document.createElement("span");
    row.id = "p2p-saverow";
    row.className = "p2p-saverow";
    title.after(row);
    const button = document.createElement("button");
    button.type = "button";
    button.id = "p2p-save";
    button.className = "p2p-save";
    button.textContent = "Save";
    button.title = "Save to Filecoin (Ctrl+S)";
    // Keep the editor's focus and caret: clicking Save must not steal typing from the document.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", save);
    row.append(status, button);
    return true;
  };
  if (!place()) {
    const timer = window.setInterval(() => {
      if (place()) window.clearInterval(timer);
    }, 250);
  }
  window.addEventListener(
    "keydown",
    (event) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopImmediatePropagation();
        save();
      }
    },
    true,
  );
}

/** The owner's session came back from this browser's own store (a reload), not fresh from ProvenStorage. */
let restoredSession = false;

/** A guest (no local session): Save keeps a copy in the guest's own folders, committed with their own wallet. */
let guestSave: (() => boolean) | null = null;

/** Set by the save flow: the session's opening content is the clean baseline. */
let markBaseline: () => void = () => {};

/** The saved content without its title (the title is compared on its own). */
function bodyOf(raw: string): string {
  try {
    const { title: _title, ...rest } = JSON.parse(raw) as Record<string, unknown>;
    return JSON.stringify(rest);
  } catch {
    return raw;
  }
}

/** True for a document or sheet with no content yet. */
function isBlankBody(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as { snapshot?: { text?: string }; book?: { sheets?: { cells?: Record<string, unknown> }[] } };
    if (parsed.snapshot) return !(parsed.snapshot.text || "").trim();
    if (parsed.book) return (parsed.book.sheets || []).every((sheet) => !sheet.cells || Object.keys(sheet.cells).length === 0);
  } catch {
    // Unknown shape: not blank.
  }
  return false;
}

function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16) + ":" + text.length;
}

function syncSessionTitle(title: string): void {
  const session = docSession || bookSession;
  if (!session || !title || session.title === title) return;
  const conns = session.conns as { owner?: boolean }[];
  const local = conns.find((conn) => conn.owner) || conns[0];
  if (local) (session as { handle(conn: unknown, msg: Record<string, unknown>): void }).handle(local, { t: "title", title });
}

const DEFAULT_TITLES = new Set(["", "Untitled document", "Untitled spreadsheet", "Untitled"]);

/**
 * The name ProvenStorage wants on open, or "" to keep the document's own title. The document's title is the source of
 * truth (like Docs); ProvenStorage's name wins only on a fresh open, for a doc with no title yet, or after a rename done in
 * the folders since this editor last saved. A stale `?name=` (reloaded tab, old link) never puts an old title back.
 */
function folderName(path: string, urlName: string, own: string): string {
  let alias: { path?: string; title?: string } | undefined;
  try {
    alias = (JSON.parse(localStorage.getItem("fifolders:fel-alias") || "{}") as Record<string, { path?: string; title?: string }>)[path];
  } catch {
    alias = undefined;
  }
  const strip = (file: string) => stripNativeExt(file.split("/").pop() || "");
  if (alias?.path) {
    const current = strip(alias.path);
    return current && current !== (alias.title || "").trim() ? current : "";
  }
  if (!restoredSession || DEFAULT_TITLES.has(own.trim())) return urlName;
  return "";
}

/** Keep `?name=` on the document's current title, so a reload does not put the old file name back. */
function keepUrlName(title: string, params: URLSearchParams): void {
  const clean = title.trim();
  const name = params.get("name") || "";
  if (!clean || !name) return;
  const ext = (name.match(NATIVE_EXT_RE) || [""])[0];
  if (name === clean + ext) return;
  params.set("name", clean + ext);
  const url = new URL(location.href);
  url.searchParams.set("name", clean + ext);
  history.replaceState(history.state, "", url.toString());
}

function installSaveFlow(): void {
  const params = new URLSearchParams(location.search);
  const embedded = params.get("fifolders") === "1";
  const privateLink = Boolean(splitPrivateFragment(location.hash).fp);
  document.documentElement.dataset.saveOwner = embedded ? "fifolders" : "p2p";
  const path = params.get("path") || "";
  const id = "fel:" + path;
  let baseRaw = "";
  let baseTitle = "";
  let sent = "";
  let sentTitle = "";
  // A new embedded doc that ProvenStorage has never confirmed: any content is unsaved, even after a reload.
  let neverSaved = false;
  const readOps = (): { id?: string; kind?: string; path?: string; stage?: string; status?: string; content?: string }[] => {
    try {
      const parsed = JSON.parse(localStorage.getItem("fifolders:ops") || "{}") as { ops?: unknown };
      return Array.isArray(parsed.ops) ? (parsed.ops as { id?: string }[]) : [];
    } catch {
      return [];
    }
  };
  // Only this editor's own row: ProvenStorage's "Save pending" placeholder for the same path has no content and is not ours.
  // Only this editor's own row: ProvenStorage's "Save pending" placeholder for the same path has no content and is not ours.
  const ownOp = () => readOps().find((item) => item.id === id);
  // Embedded docs remember what ProvenStorage last confirmed, so a reload still knows saved from unsaved.
  const savedKey = "fipen:saved:" + path;
  const savedHash = (): string => {
    try {
      return (embedded && path && localStorage.getItem(savedKey)) || "";
    } catch {
      return "";
    }
  };
  const rememberSaved = (raw: string, title: string) => {
    markFilecoinSaved(raw, title);
    try {
      if (embedded && path) localStorage.setItem(savedKey, hashText(bodyOf(raw)) + "|" + title);
    } catch {
      // Storage full: the in-memory mark still works for this tab.
    }
  };
  const dirty = (raw: string): boolean => {
    const title = activeTitle();
    if (filecoinMark.saved) return bodyOf(raw) !== bodyOf(filecoinMark.raw) || title !== filecoinMark.title;
    const stored = savedHash();
    if (stored) {
      const [hash, ...rest] = stored.split("|");
      return hashText(bodyOf(raw)) !== hash || title !== rest.join("|");
    }
    if (neverSaved) return !isBlankBody(raw);
    return bodyOf(raw) !== bodyOf(baseRaw) || title !== baseTitle;
  };
  const state = (raw: string): SaveState => {
    if (embedded) {
      const op = ownOp();
      if (sent && (!op || op.stage === "saved" || op.stage === "done" || op.status === "done")) {
        // ProvenStorage drops the op once the bytes are in the volume.
        rememberSaved(sent, sentTitle);
        sent = "";
      } else if (op && (op.status === "error" || op.stage === "error" || op.stage === "interrupted")) return "failed";
      else if (op && op.content === raw) {
        // Also after a reload: remember what was queued so its commit flips the status to saved.
        if (!sent) {
          sent = raw;
          sentTitle = op.title || activeTitle();
        }
        return "queued";
      }
    }
    if (!dirty(raw)) {
      if (filecoinMark.saved || savedHash()) return "saved";
      // "New, unsaved" until the first Filecoin save: a fresh standalone doc, or a ProvenStorage New doc
      // (embedded with a path but no stored piece yet). An existing ProvenStorage file opens with its pieceCid.
      return params.get("cid") || params.get("pieceCid") ? "clean" : "fresh";
    }
    return "dirty";
  };
  const paint = () => {
    const raw = activeJson();
    if (raw) paintSave(state(raw));
  };
  const queueSave = () => {
    const title = activeTitle();
    // The title input debounces its sync; the saved file must carry the title being saved under.
    syncSessionTitle(title);
    const raw = activeJson();
    if (!raw) return;
    const name = params.get("name") || "";
    const now = Date.now();
    const ops = readOps().filter((op) => op.id !== id);
    const next = {
      id,
      v: 1,
      kind: "fel-save",
      label: title || name || path || "Save",
      status: "pending",
      stage: "saving",
      path,
      name,
      title,
      content: raw,
      volume: params.get("volume") || "",
      owner: params.get("owner") || "",
      pieceCid: params.get("pieceCid") || undefined,
      created: now,
      updated: now,
    };
    localStorage.setItem("fifolders:ops", JSON.stringify({ v: 1, ops: [...ops, next] }));
    sent = raw;
    sentTitle = title;
    try {
      const channel = new BroadcastChannel("fifolders-ops");
      channel.postMessage({ v: 1 });
      channel.close();
    } catch {
      // The storage write is enough for the ProvenStorage tab.
    }
    paint();
  };
  const isDirty = () => {
    const raw = activeJson();
    return !!raw && !!baseRaw && dirty(raw) && sent !== raw;
  };
  const save = (auto: boolean) => {
    if (!docSession && !bookSession) {
      // Guests have no session of their own: the owner keeps the shared document. Their Save makes their own copy.
      if (!auto && guestSave) guestSave();
      return;
    }
    if (!activeJson()) return;
    if (!isDirty()) {
      paint();
      return;
    }
    if (embedded) queueSave();
    else if (!auto) {
      const dialog = document.querySelector("#p2p-dialog") as HTMLElement | null;
      if (dialog) dialog.hidden = false;
    }
  };
  installSaveButton(() => save(false));
  // Test hook: read-only view of the save state.
  (window as unknown as { __p2pSave?: unknown }).__p2pSave = {
    state: () => {
      const raw = activeJson();
      return raw ? state(raw) : "none";
    },
    dirty: () => isDirty(),
    baseLen: () => baseRaw.length,
    rawLen: () => activeJson().length,
    base: () => baseRaw,
    raw: () => activeJson(),
  };
  // Standalone autosave needs a signer the tab does not keep, so only the embedded mode autosaves.
  window.setInterval(() => save(true), Number((window as unknown as { __p2pAutosaveMs?: number }).__p2pAutosaveMs) || AUTOSAVE_MS);
  window.addEventListener("beforeunload", (event) => {
    if (!isDirty()) return;
    event.preventDefault();
    event.returnValue = "";
  });
  const tick = () => {
    const title = document.querySelector("#title") as HTMLInputElement | null;
    const name = stripNativeExt(params.get("name") || "");
    // Only the owner's own ProvenStorage tab names the document, once, when it opens. A guest never renames it from a
    // URL, and a title the user already typed is never put back to the file name.
    if (title && !title.dataset.typed) {
      title.addEventListener("input", (event) => {
        if (event.isTrusted) title.dataset.typed = "1";
        // Right away, not on the next tick: a background tab's timers are throttled.
        if (embedded && title.dataset.fifolders) keepUrlName(title.value, params);
      });
    }
    if (title) title.dataset.typed ||= "0";
    // After the session holds its opening content (a saved piece carries its own title), never before.
    if (embedded && title && name && !title.dataset.fifolders && (docSession || bookSession) && baseRaw) {
      title.dataset.fifolders = "1";
      const wanted = folderName(path, name, title.value);
      if (title.dataset.typed !== "1" && wanted && title.value !== wanted) {
        title.value = wanted;
        title.dispatchEvent(new Event("input", { bubbles: true }));
        title.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    if (embedded && title?.dataset.fifolders) keepUrlName(title.value, params);
    const saveBtn = document.querySelector("#p2p-save") as HTMLButtonElement | null;
    if (saveBtn && guestSave && !docSession && !bookSession) {
      saveBtn.textContent = "Save a copy";
      saveBtn.title = "Save a copy to your folders (Ctrl+S)";
    }
    const home = document.querySelector("#home") as HTMLElement | null;
    const blank = document.querySelector("#blank") as HTMLButtonElement | null;
    // A private ProvenStorage link (#fp=…) opens straight into a document holding the shared file.
    if ((embedded || privateLink) && home && !home.hidden && blank && !blank.dataset.fifolders) {
      blank.dataset.fifolders = "1";
      blank.click();
    }
    paint();
  };
  markBaseline = () => {
    // Called once the host session holds its opening content, before any edit can land.
    const raw = activeJson();
    if (!raw || baseRaw) return;
    baseRaw = raw;
    neverSaved = embedded && !params.get("pieceCid") && !params.get("cid");
    const name = stripNativeExt(params.get("name") || "");
    baseTitle = embedded && name ? name : activeTitle();
    paint();
  };
  window.setInterval(tick, 1000);
  window.setTimeout(tick, 50);
  window.addEventListener("storage", (event) => {
    if (event.key === "fifolders:ops") paint();
  });
}

if ((window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__) {
  window.WebSocket = shimWebSocket as unknown as typeof WebSocket;
  installFetch();
  installApi();
  if (isPdfPage()) {
    const bar = document.createElement("div");
    bar.id = "p2p-wait";
    bar.hidden = true;
    bar.setAttribute("role", "status");
    bar.textContent = DECK_WAIT;
    bar.style.cssText = "position:sticky;top:0;z-index:80;background:#fef7e0;color:#202124;padding:8px 16px;text-align:center";
    document.body.prepend(bar);
    void openPrivatePdfLink();
  } else if (isBoardPage()) {
    const bar = document.createElement("div");
    bar.id = "p2p-wait";
    bar.hidden = true;
    bar.setAttribute("role", "status");
    bar.textContent = DECK_WAIT;
    bar.style.cssText = "position:sticky;top:0;z-index:80;background:#fef7e0;color:#202124;padding:8px 16px;text-align:center";
    document.body.prepend(bar);
    void openPrivateBoardLink();
  } else if (isDeckPage()) {
    const bar = document.createElement("div");
    bar.id = "p2p-wait";
    bar.hidden = true;
    bar.setAttribute("role", "status");
    bar.textContent = DECK_WAIT;
    bar.style.cssText = "position:sticky;top:0;z-index:80;background:#fef7e0;color:#202124;padding:8px 16px;text-align:center";
    document.body.prepend(bar);
    void openPrivateDeckLink();
  } else {
    installUi();
    installSaveFlow();
    window.setTimeout(() => void warmSigningModules(), 3000);
  }
}

export {};
