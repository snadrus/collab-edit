import { assignColor } from "../../packages/core/src/palette.ts";
import { type Reply, validId } from "../../packages/core/src/threads.ts";
import {
  type Board,
  type BoardThread,
  blankBoard,
  cloneBoard,
  findObject,
  sanitizeBoard,
  sanitizeBoardThread,
} from "../../apps/provenboard/src/model.ts";
import { applyBoardOp, emptyLww, pinWorld, type LwwState } from "../../apps/provenboard/src/sync.ts";
import {
  type Role,
  type ShareTokens,
  ensureTokens,
  normalizeRole,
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
  owner?: boolean;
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
      ...(owner ? { owner: true } : {}),
    };
    this.conns.push(conn);
    this.pushInit(conn);
    this.send(conn, { t: "access", role: conn.role });
    this.broadcast({ t: "join", sid, name, color: conn.color, x: conn.x, y: conn.y, view: conn.view, tool: conn.tool, selection: conn.selection, editing: conn.editing }, conn);
    return conn;
  }

  disconnect(conn: BoardConn): void {
    this.conns = this.conns.filter((item) => item !== conn);
    this.broadcast({ t: "bye", sid: conn.sid }, null);
  }

  handle(conn: BoardConn, msg: Record<string, unknown>): void {
    const t = typeof msg.t === "string" ? msg.t : "";
    if (!t) return;
    if (t === "hello") return;
    if (!conn.owner && !permitsBoardRole(conn.role, t)) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: rejectReason(conn.role), error: rejectReason(conn.role) });
      return;
    }
    if (t === "sel") this.onSel(conn, msg);
    else if (t === "preview") this.onPreview(conn, msg);
    else if (t === "laser") this.onLaser(conn, msg);
    else if (t === "name" && typeof msg.name === "string" && msg.name.trim()) {
      conn.name = msg.name.trim().slice(0, 40);
      this.broadcast(this.presenceOf(conn, "join"), conn);
    } else if (BOARD_OPS.has(t)) this.onBoardOp(conn, msg);
    else if (t === "comment:add" || t === "thread") this.onCommentAdd(conn, msg);
    else if (t === "comment:reply" || t === "reply") this.onReply(conn, msg);
    else if (t === "comment:react" || t === "react") this.onReact(conn, msg);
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

  onReact(conn: BoardConn, msg: Record<string, unknown>): void {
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
      })),
      threads: this.threads,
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
