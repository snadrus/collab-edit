import { assignColor } from "../../packages/core/src/palette.ts";
import { type Reply, validId } from "../../packages/core/src/threads.ts";
import {
  type Board,
  type BoardFreeze,
  type BoardThread,
  blankBoard,
  cloneBoard,
  findObject,
  sanitizeBoard,
  sanitizeBoardThread,
  sanitizeFreeze,
} from "../../apps/provenboard/src/model.ts";
import { applyBoardOp, emptyLww, pinWorld, type LwwState } from "../../apps/provenboard/src/sync.ts";
import { castVote, endVote, startVote } from "../../apps/provenboard/src/voting.ts";
import { boardContentHash, findFreeze, snapshotBoard } from "../../apps/provenboard/src/freeze.ts";
import { verifyFreeze } from "../../apps/provenboard/src/verify.ts";
import {
  type Role,
  type ShareTokens,
  ensureTokens,
  normalizeRole,
  BOARD_LOCK_TYPES,
  BOARD_LOCKED_MUTATIONS,
  BOARD_REACT_EMOJIS,
  BOARD_VOTE_TYPES,
  permitsBoardRole,
  rejectReason,
  roleForToken,
  stripTokens,
} from "./roles.ts";

export interface HubSocket {
  send(data: string): void;
}

export interface BoardConn {
  socket: HubSocket;
  sid: string;
  name: string;
  color: string;
  role: Role;
  x: number;
  y: number;
  view: { x: number; y: number; zoom: number };
  tool: string;
  selection: string[];
  editing: string | null;
  follow: string | null;
  lastReactAt: number;
  owner?: boolean;
}

export interface BoardTimerState {
  running: boolean;
  endsAt: number | null;
  remainingMs: number;
  startedBy: string | null;
  durationMs: number;
}

export interface BoardTimerSnapshot {
  running: boolean;
  endsAt: number | null;
  remainingMs: number;
  startedBy: string | null;
}

const REACT_GAP_MS = 400;
const CHAT_MAX = 80;
const TIMER_MAX_SECONDS = 24 * 60 * 60;

export function emptyTimer(): BoardTimerState {
  return { running: false, endsAt: null, remainingMs: 0, startedBy: null, durationMs: 0 };
}

/** Remaining milliseconds from the hub clock. Late joiners use this same calculation. */
export function timerRemainingMs(timer: BoardTimerState, now: number): number {
  if (timer.running && typeof timer.endsAt === "number") return Math.max(0, timer.endsAt - now);
  return Math.max(0, timer.remainingMs);
}

export function snapshotTimer(timer: BoardTimerState, now: number): BoardTimerSnapshot {
  const remainingMs = timerRemainingMs(timer, now);
  return {
    running: timer.running && remainingMs > 0,
    endsAt: timer.running && remainingMs > 0 ? timer.endsAt : null,
    remainingMs,
    startedBy: timer.startedBy,
  };
}

function clampSeconds(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.min(TIMER_MAX_SECONDS, Math.max(0, n));
}

function isReactEmoji(value: unknown): value is (typeof BOARD_REACT_EMOJIS)[number] {
  return typeof value === "string" && (BOARD_REACT_EMOJIS as readonly string[]).includes(value);
}

export interface BoardRecord {
  title: string;
  rev: number;
  board: Board;
  threads?: BoardThread[];
  tokens?: ShareTokens;
  access?: Role;
}

function clip(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").trim().slice(0, max);
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

const BOARD_OPS = new Set([
  "obj:add",
  "obj:update",
  "obj:move",
  "obj:delete",
  "obj:order",
  "obj:reparent",
  "conn:add",
  "conn:update",
  "conn:delete",
  "text:update",
  "title",
]);

export class BoardSession {
  id: string;
  title: string;
  state: LwwState;
  threads: BoardThread[] = [];
  tokens: ShareTokens;
  access: Role = "edit";
  conns: BoardConn[] = [];
  timer: BoardTimerState = emptyTimer();
  save: ((record: BoardRecord) => void) | null = null;

  constructor(id: string, record?: BoardRecord | null) {
    this.id = id;
    const board = record?.board ? sanitizeBoard(record.board) : blankBoard();
    this.title = record?.title || board.title || "Untitled board";
    board.title = this.title;
    this.state = emptyLww(board, record?.rev || 0);
    this.threads = (record?.threads || []).map((item) => sanitizeBoardThread(item)).filter((item): item is BoardThread => !!item);
    this.tokens = ensureTokens(record?.tokens);
    this.access = normalizeRole(record?.access);
  }

  static create(id: string, record?: BoardRecord | null, save?: (record: BoardRecord) => void): BoardSession {
    const session = new BoardSession(id, record);
    session.save = save || null;
    return session;
  }

  get rev(): number {
    return this.state.rev;
  }

  get board(): Board {
    return this.state.board;
  }

  connect(socket: HubSocket, hello: Record<string, unknown>): BoardConn {
    const sid = typeof hello.sid === "string" && hello.sid.length < 80 ? hello.sid : "guest";
    const name = typeof hello.name === "string" && hello.name.trim() ? hello.name.trim().slice(0, 40) : "Guest";
    const token = typeof hello.token === "string" ? hello.token : typeof hello.share === "string" ? hello.share : "";
    const others = this.conns.filter((item) => item.sid !== sid).map((item) => item.color);
    const owner = hello.owner === true;
    const role: Role = owner ? "edit" : roleForToken(this.access, this.tokens, token);
    const conn: BoardConn = {
      socket,
      sid,
      name,
      color: assignColor(others, (typeof hello.pk === "string" && hello.pk.length < 40 ? hello.pk : "") || sid),
      role,
      x: 0,
      y: 0,
      view: { x: 80, y: 80, zoom: 1 },
      tool: "select",
      selection: [],
      editing: null,
      follow: null,
      lastReactAt: 0,
      ...(owner ? { owner: true } : {}),
    };
    this.conns.push(conn);
    this.pushInit(conn);
    this.send(conn, { t: "access", role: conn.role });
    this.broadcast(this.presenceOf(conn, "join"), conn);
    return conn;
  }

  disconnect(conn: BoardConn): void {
    this.conns = this.conns.filter((item) => item !== conn);
    for (const other of this.conns) {
      if (other.follow === conn.sid) {
        other.follow = null;
        this.broadcast({ t: "follow", sid: other.sid, follow: null, name: other.name }, null);
      }
    }
    this.broadcast({ t: "bye", sid: conn.sid }, null);
  }

  lockedFor(conn: BoardConn): boolean {
    return this.board.lockedByOwner === true && !conn.owner;
  }

  async handle(conn: BoardConn, msg: Record<string, unknown>): Promise<void> {
    const t = typeof msg.t === "string" ? msg.t : "";
    if (!t) return;
    if (t === "hello") return;
    if (BOARD_LOCK_TYPES.has(t) && !conn.owner) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "owner only", error: "owner only" });
      return;
    }
    if (!conn.owner && !permitsBoardRole(conn.role, t)) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: rejectReason(conn.role), error: rejectReason(conn.role) });
      return;
    }
    if (this.lockedFor(conn) && BOARD_LOCKED_MUTATIONS.has(t)) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "board locked", error: "board locked" });
      return;
    }
    if (t === "sel") this.onSel(conn, msg);
    else if (t === "preview") this.onPreview(conn, msg);
    else if (t === "laser") this.onLaser(conn, msg);
    else if (t === "name" && typeof msg.name === "string" && msg.name.trim()) {
      conn.name = msg.name.trim().slice(0, 40);
      this.broadcast(this.presenceOf(conn, "join"), conn);
    } else if (t === "follow") this.onFollow(conn, msg);
    else if (t === "chat") this.onChat(conn, msg);
    else if (t === "react") this.onFloatReact(conn, msg);
    else if (t === "spotlight") this.onSpotlight(conn, msg);
    else if (t === "timer:start" || t === "timer:pause" || t === "timer:add" || t === "timer:reset") this.onTimer(conn, t, msg);
    else if (BOARD_VOTE_TYPES.has(t)) this.onVote(conn, t, msg);
    else if (t === "freeze:append") await this.onFreezeAppend(conn, msg);
    else if (t === "freeze:restore") this.onFreezeRestore(conn, msg);
    else if (t === "board:lock") this.onBoardLock(conn, msg);
    else if (BOARD_OPS.has(t)) this.onBoardOp(conn, msg);
    else if (t === "comment:add" || t === "thread") this.onCommentAdd(conn, msg);
    else if (t === "comment:reply" || t === "reply") this.onReply(conn, msg);
    else if (t === "comment:react") this.onCommentReact(conn, msg);
    else if (t === "comment:assign" || t === "assign") this.onAssign(conn, msg);
    else if (t === "comment:resolve" || t === "resolve") this.onResolve(conn, msg);
  }

  onSel(conn: BoardConn, msg: Record<string, unknown>): void {
    conn.x = finite(msg.x, conn.x);
    conn.y = finite(msg.y, conn.y);
    const view = msg.view && typeof msg.view === "object" ? (msg.view as Record<string, unknown>) : {};
    conn.view = {
      x: finite(view.x, conn.view.x),
      y: finite(view.y, conn.view.y),
      zoom: Math.min(4, Math.max(0.1, finite(view.zoom, conn.view.zoom))),
    };
    conn.tool = clip(msg.tool, 24) || conn.tool;
    conn.selection = Array.isArray(msg.selection) ? msg.selection.filter((id): id is string => typeof id === "string").slice(0, 80) : conn.selection;
    conn.editing = typeof msg.editing === "string" && msg.editing ? msg.editing.slice(0, 80) : null;
    this.broadcast(this.presenceOf(conn, "sel"), conn);
  }

  onPreview(conn: BoardConn, msg: Record<string, unknown>): void {
    const kind = msg.kind === "resize" || msg.kind === "stroke" || msg.kind === "connector" ? msg.kind : "drag";
    const ids = Array.isArray(msg.ids) ? msg.ids.filter((id): id is string => typeof id === "string").slice(0, 80) : [];
    this.broadcast({ t: "preview", sid: conn.sid, name: conn.name, color: conn.color, kind, ids, data: msg.data ?? null }, conn);
  }

  onLaser(conn: BoardConn, msg: Record<string, unknown>): void {
    this.broadcast(
      { t: "laser", sid: conn.sid, name: conn.name, color: conn.color, x: finite(msg.x, 0), y: finite(msg.y, 0), active: msg.active === true },
      conn,
    );
  }

  onFollow(conn: BoardConn, msg: Record<string, unknown>): void {
    const raw = msg.sid;
    let follow: string | null = null;
    if (typeof raw === "string" && raw && raw !== conn.sid) {
      follow = this.conns.some((item) => item.sid === raw) ? raw : null;
    }
    conn.follow = follow;
    this.broadcast({ t: "follow", sid: conn.sid, follow, name: conn.name }, null);
  }

  onChat(conn: BoardConn, msg: Record<string, unknown>): void {
    const text = clip(msg.text, CHAT_MAX);
    if (!text) return;
    this.broadcast(
      { t: "chat", sid: conn.sid, name: conn.name, color: conn.color, text, x: finite(msg.x, conn.x), y: finite(msg.y, conn.y) },
      null,
    );
  }

  onFloatReact(conn: BoardConn, msg: Record<string, unknown>): void {
    if (!isReactEmoji(msg.emoji)) return;
    const now = Date.now();
    if (now - conn.lastReactAt < REACT_GAP_MS) return;
    conn.lastReactAt = now;
    this.broadcast(
      { t: "react", sid: conn.sid, name: conn.name, color: conn.color, emoji: msg.emoji, x: finite(msg.x, conn.x), y: finite(msg.y, conn.y) },
      null,
    );
  }

  onSpotlight(conn: BoardConn, msg: Record<string, unknown>): void {
    const view = msg.view && typeof msg.view === "object" ? (msg.view as Record<string, unknown>) : {};
    const next = {
      x: finite(view.x, conn.view.x),
      y: finite(view.y, conn.view.y),
      zoom: Math.min(4, Math.max(0.1, finite(view.zoom, conn.view.zoom))),
    };
    const frame = clip(msg.frame, 80);
    this.broadcast(
      { t: "spotlight", sid: conn.sid, name: conn.name, view: next, ...(frame ? { frame } : {}) },
      conn,
    );
  }

  onTimer(conn: BoardConn, t: string, msg: Record<string, unknown>): void {
    const now = Date.now();
    if (t === "timer:start") {
      const seconds = clampSeconds(msg.seconds);
      const remainingMs = Math.round(seconds * 1000);
      this.timer = {
        running: remainingMs > 0,
        endsAt: remainingMs > 0 ? now + remainingMs : null,
        remainingMs,
        startedBy: conn.sid,
        durationMs: remainingMs,
      };
    } else if (t === "timer:pause") {
      const remainingMs = timerRemainingMs(this.timer, now);
      this.timer = { ...this.timer, running: false, endsAt: null, remainingMs };
    } else if (t === "timer:add") {
      const addMs = Math.round(clampSeconds(msg.seconds) * 1000);
      const remainingMs = timerRemainingMs(this.timer, now) + addMs;
      this.timer = {
        ...this.timer,
        remainingMs,
        durationMs: this.timer.durationMs + addMs,
        endsAt: this.timer.running ? now + remainingMs : null,
        running: this.timer.running && remainingMs > 0,
      };
    } else if (t === "timer:reset") {
      const remainingMs = this.timer.durationMs;
      this.timer = {
        running: false,
        endsAt: null,
        remainingMs,
        startedBy: this.timer.startedBy,
        durationMs: this.timer.durationMs,
      };
    }
    this.broadcast({ t: "timer", ...snapshotTimer(this.timer, Date.now()) }, null);
  }

  onVote(conn: BoardConn, t: string, msg: Record<string, unknown>): void {
    if (t === "vote:start") {
      const budget = typeof msg.budget === "number" ? msg.budget : 3;
      const scope = typeof msg.scope === "string" && msg.scope ? msg.scope.slice(0, 80) : undefined;
      const result = startVote(this.board, {
        by: conn.sid,
        budget,
        scope,
        anonymous: msg.anonymous === true,
        id: typeof msg.id === "string" && msg.id ? msg.id.slice(0, 80) : undefined,
      });
      if (!result.ok) {
        this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: result.error, error: result.error });
        return;
      }
      this.publishVote();
      return;
    }
    if (t === "vote:cast") {
      const id = typeof msg.id === "string" ? msg.id : "";
      const obj = typeof msg.obj === "string" ? msg.obj : "";
      const dots = typeof msg.dots === "number" ? msg.dots : NaN;
      const result = castVote(this.board, conn.sid, { id, obj, dots });
      if (!result.ok) {
        this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: result.error, error: result.error });
        return;
      }
      this.publishVote();
      return;
    }
    if (t === "vote:end") {
      const id = typeof msg.id === "string" ? msg.id : "";
      const result = endVote(this.board, id);
      if (!result.ok) {
        this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: result.error, error: result.error });
        return;
      }
      this.publishVote();
    }
  }

  publishVote(): void {
    this.state.rev += 1;
    this.broadcast({ t: "vote", rev: this.state.rev, board: cloneBoard(this.board), voteSessions: this.board.voteSessions || [] }, null);
    this.persist();
  }

  async onFreezeAppend(conn: BoardConn, msg: Record<string, unknown>): Promise<void> {
    const freeze = sanitizeFreeze(msg.freeze);
    if (!freeze) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "bad freeze", error: "bad freeze" });
      return;
    }
    if (!freeze.pieceCid.trim()) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "pieceCid required", error: "pieceCid required" });
      return;
    }
    const current = boardContentHash(this.board);
    if (freeze.contentHash.toLowerCase() !== current.toLowerCase()) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "content hash mismatch", error: "content hash mismatch" });
      return;
    }
    const status = await verifyFreeze(this.board, freeze);
    if (status !== "Valid") {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "invalid signature", error: "invalid signature" });
      return;
    }
    const next: BoardFreeze = freeze;
    this.board.freezes = [...(this.board.freezes || []).filter((item) => item.id !== next.id), next];
    this.board.pieceCid = next.pieceCid;
    this.publishFreeze();
  }

  onFreezeRestore(conn: BoardConn, msg: Record<string, unknown>): void {
    const id = typeof msg.id === "string" ? msg.id : "";
    const freeze = id ? findFreeze(this.board, id) : undefined;
    if (!freeze) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "unknown freeze", error: "unknown freeze" });
      return;
    }
    const restored = snapshotBoard(this.board, freeze.snapshot);
    restored.freezes = this.board.freezes;
    restored.lockedByOwner = this.board.lockedByOwner;
    restored.pieceCid = freeze.pieceCid;
    if (this.board.voteSessions) restored.voteSessions = this.board.voteSessions;
    this.title = restored.title;
    this.state = emptyLww(restored, this.state.rev + 1);
    this.broadcast({ t: "freeze:restore", id: freeze.id, rev: this.state.rev, sid: conn.sid, board: cloneBoard(this.board), title: this.title }, null);
    this.persist();
  }

  onBoardLock(conn: BoardConn, msg: Record<string, unknown>): void {
    if (!conn.owner) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "owner only", error: "owner only" });
      return;
    }
    if (typeof msg.locked !== "boolean") {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "bad lock", error: "bad lock" });
      return;
    }
    if (msg.locked) this.board.lockedByOwner = true;
    else delete this.board.lockedByOwner;
    this.state.rev += 1;
    this.broadcast({ t: "board:lock", locked: this.board.lockedByOwner === true, rev: this.state.rev, board: cloneBoard(this.board) }, null);
    this.persist();
  }

  publishFreeze(): void {
    this.state.rev += 1;
    this.broadcast({ t: "freeze", rev: this.state.rev, board: cloneBoard(this.board), freezes: this.board.freezes || [] }, null);
    this.persist();
  }

  onBoardOp(conn: BoardConn, msg: Record<string, unknown>): void {
    const nextRev = this.state.rev + 1;
    const result = applyBoardOp(this.state, msg, nextRev);
    if (!result.ok) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: result.error || "bad op", error: result.error || "bad op" });
      return;
    }
    this.state.rev = nextRev;
    this.title = this.board.title;
    this.broadcast({ ...msg, t: msg.t, rev: this.state.rev, sid: conn.sid, board: cloneBoard(this.board) }, null);
    this.persist();
  }

  onCommentAdd(conn: BoardConn, msg: Record<string, unknown>): void {
    const incoming = msg.thread && typeof msg.thread === "object" ? (msg.thread as Record<string, unknown>) : msg;
    const id = validId(incoming.id);
    const text = typeof incoming.text === "string" ? incoming.text.trim().slice(0, 2000) : "";
    if (!id || !text) return;
    const existing = this.threads.find((item) => item.id === id);
    if (existing) {
      this.broadcast({ t: "thread", thread: existing }, null);
      return;
    }
    const rawAnchor = incoming.anchor && typeof incoming.anchor === "object" ? (incoming.anchor as Record<string, unknown>) : incoming;
    let x = finite(rawAnchor.x, finite(incoming.x, 0));
    let y = finite(rawAnchor.y, finite(incoming.y, 0));
    const objId = clip(rawAnchor.obj, 80) || clip(incoming.obj, 80);
    const frameId = clip(rawAnchor.frame, 80) || clip(incoming.frame, 80);
    const host = (objId && findObject(this.board, objId)) || (frameId && findObject(this.board, frameId)) || undefined;
    if (host) {
      x = x - host.x;
      y = y - host.y;
    }
    const clean = sanitizeBoardThread({
      id,
      sid: conn.sid,
      name: conn.name,
      color: conn.color,
      text,
      ts: Date.now(),
      quote: typeof incoming.quote === "string" ? incoming.quote : "",
      resolved: false,
      replies: [],
      anchor: { x, y, ...(objId ? { obj: objId } : {}), ...(frameId ? { frame: frameId } : {}) },
    });
    if (!clean) return;
    this.threads.push(clean);
    this.publishThread(clean);
  }

  onReply(conn: BoardConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const replyId = validId(msg.replyId);
    const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 2000) : "";
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || !replyId || !text) return;
    if (!thread.replies.some((reply) => reply.id === replyId)) {
      const reply: Reply = { id: replyId, sid: conn.sid, name: conn.name, text, ts: Date.now() };
      thread.replies.push(reply);
    }
    this.publishThread(thread);
  }

  onResolve(conn: BoardConn, msg: Record<string, unknown>): void {
    if (!conn.owner) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: "owner only", error: "owner only" });
      return;
    }
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || typeof msg.resolved !== "boolean") return;
    thread.resolved = msg.resolved;
    this.publishThread(thread);
  }

  onAssign(conn: BoardConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || typeof msg.assignee !== "string") return;
    const name = msg.assignee.trim().slice(0, 40);
    if (name) thread.assignee = name;
    else delete thread.assignee;
    this.publishThread(thread);
  }

  onCommentReact(conn: BoardConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    const emoji = typeof msg.emoji === "string" ? msg.emoji : "";
    if (!thread || !["👍", "❤️", "🎉", "👀"].includes(emoji)) return;
    const list = thread.reactions ? [...thread.reactions] : [];
    const at = list.findIndex((hit) => hit.sid === conn.sid && hit.emoji === emoji);
    if (at >= 0) list.splice(at, 1);
    else list.push({ emoji, sid: conn.sid, name: conn.name });
    if (list.length) thread.reactions = list.slice(0, 24);
    else delete thread.reactions;
    this.publishThread(thread);
  }

  publishThread(thread: BoardThread): void {
    this.broadcast({ t: "thread", thread }, null);
    this.persist();
  }

  pinOf(thread: BoardThread): { x: number; y: number } {
    return pinWorld(this.board, thread.anchor);
  }

  replace(board: Board, title?: string, threads?: BoardThread[]): void {
    if (title) this.title = title.slice(0, 200);
    const next = sanitizeBoard(board);
    next.title = this.title;
    this.state = emptyLww(next, this.state.rev);
    if (threads) this.threads = threads.map((item) => sanitizeBoardThread(item)).filter((item): item is BoardThread => !!item);
    this.persist();
    for (const conn of this.conns) this.pushInit(conn);
  }

  boardWithThreads(): Board & { threads?: BoardThread[] } {
    const board = cloneBoard(this.board) as Board & { threads?: BoardThread[] };
    board.title = this.title;
    if (this.threads.length) board.threads = this.threads;
    return board;
  }

  presenceOf(conn: BoardConn, t: string): Record<string, unknown> {
    return {
      t,
      sid: conn.sid,
      name: conn.name,
      color: conn.color,
      x: conn.x,
      y: conn.y,
      view: conn.view,
      tool: conn.tool,
      selection: conn.selection,
      editing: conn.editing,
      role: conn.role,
      follow: conn.follow,
    };
  }

  pushInit(conn: BoardConn): void {
    this.send(conn, {
      t: "init",
      rev: this.state.rev,
      board: this.boardWithThreads(),
      title: this.title,
      role: conn.role,
      self: { sid: conn.sid, name: conn.name, color: conn.color },
      presence: this.conns.map((item) => ({
        sid: item.sid,
        name: item.name,
        color: item.color,
        x: item.x,
        y: item.y,
        view: item.view,
        tool: item.tool,
        selection: item.selection,
        editing: item.editing,
        role: item.role,
        follow: item.follow,
      })),
      threads: this.threads,
      timer: snapshotTimer(this.timer, Date.now()),
      lockedByOwner: this.board.lockedByOwner === true,
      owner: conn.owner === true,
      ...(conn.owner ? { tokens: this.tokens, access: this.access } : {}),
    });
  }

  persist(): void {
    this.save?.({
      title: this.title,
      rev: this.state.rev,
      board: this.boardWithThreads(),
      threads: this.threads,
      tokens: this.tokens,
      access: this.access,
    });
  }

  guestRecord(): BoardRecord {
    return stripTokens({
      title: this.title,
      rev: this.state.rev,
      board: this.boardWithThreads(),
      threads: this.threads,
      tokens: this.tokens,
      access: this.access,
    }) as BoardRecord;
  }

  send(conn: BoardConn, msg: unknown): void {
    conn.socket.send(JSON.stringify(msg));
  }

  broadcast(msg: unknown, except: BoardConn | null): void {
    const data = JSON.stringify(msg);
    for (const conn of this.conns) if (conn !== except) conn.socket.send(data);
  }
}
