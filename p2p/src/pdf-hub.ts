import { assignColor } from "../../packages/core/src/palette.ts";
import { type Reply, validId } from "../../packages/core/src/threads.ts";
import { assigneeMatches } from "../../apps/provensign/src/fields.ts";
import {
  type Annotation,
  type PdfSession,
  type PdfSignature,
  type PdfThread,
  type SignField,
  type SignRequest,
  blankSession,
  bytesEqual,
  cloneSession,
  sanitizeAnnotation,
  sanitizeField,
  sanitizePdfThread,
  sanitizeRequest,
  sanitizeSignature,
  sanitizeSession,
} from "../../apps/provensign/src/model.ts";
import { markSignerRequests } from "../../apps/provensign/src/requests.ts";
import {
  type Role,
  type ShareTokens,
  ensurePdfTokens,
  isPresenceMessage,
  normalizeRole,
  permitsPdfRole,
  roleForToken,
  stripTokens,
} from "./roles.ts";

export interface HubSocket {
  send(data: string): void;
}

export interface PdfConn {
  socket: HubSocket;
  sid: string;
  name: string;
  color: string;
  role: Role;
  page: number;
  annot: string | null;
  owner?: boolean;
  wallet?: string;
}

export interface PdfRecord {
  title: string;
  rev: number;
  session: PdfSession;
  threads?: PdfThread[];
  tokens?: ShareTokens;
  access?: Role;
  /** Unsigned base PDF bytes, base64. */
  base?: string;
  /** Current PDF bytes, including signature incremental updates, base64. */
  file?: string;
}

const LOCKED = "locked after signing";
const NOT_ASSIGNED = "not assigned";
const BAD_UPDATE = "signature update must extend the current PDF";

function clip(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").trim().slice(0, max);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(value: string): Uint8Array {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class PdfSessionHub {
  id: string;
  title: string;
  rev = 0;
  session: PdfSession;
  threads: PdfThread[] = [];
  tokens: ShareTokens;
  access: Role = "edit";
  base = "";
  file = "";
  conns: PdfConn[] = [];
  save: ((record: PdfRecord) => void) | null = null;

  constructor(id: string, record?: PdfRecord | null) {
    this.id = id;
    this.session = record?.session ? sanitizeSession(record.session) : blankSession();
    this.title = record?.title || this.session.title || "Untitled PDF";
    this.session.title = this.title;
    this.rev = record?.rev || 0;
    this.threads = (record?.threads || this.session.threads || [])
      .map((item) => sanitizePdfThread(item))
      .filter((item): item is PdfThread => !!item);
    this.session.threads = this.threads;
    this.tokens = ensurePdfTokens(record?.tokens);
    this.access = normalizeRole(record?.access);
    this.base = typeof record?.base === "string" ? record.base : "";
    this.file = typeof record?.file === "string" && record.file ? record.file : this.base;
  }

  static create(id: string, record?: PdfRecord | null, save?: (record: PdfRecord) => void): PdfSessionHub {
    const hub = new PdfSessionHub(id, record);
    hub.save = save || null;
    return hub;
  }

  locked(): boolean {
    return this.session.signatures.length > 0;
  }

  connect(socket: HubSocket, hello: Record<string, unknown>): PdfConn {
    const sid = typeof hello.sid === "string" && hello.sid.length < 80 ? hello.sid : "guest";
    const name = typeof hello.name === "string" && hello.name.trim() ? hello.name.trim().slice(0, 40) : "Guest";
    const token = typeof hello.token === "string" ? hello.token : typeof hello.share === "string" ? hello.share : "";
    const others = this.conns.filter((item) => item.sid !== sid).map((item) => item.color);
    const owner = hello.owner === true;
    const role: Role = owner ? "edit" : roleForToken(this.access, this.tokens, token);
    const conn: PdfConn = {
      socket,
      sid,
      name,
      color: assignColor(others, (typeof hello.pk === "string" && hello.pk.length < 40 ? hello.pk : "") || sid),
      role,
      page: 1,
      annot: null,
      ...(owner ? { owner: true } : {}),
      ...(typeof hello.wallet === "string" && hello.wallet.trim() ? { wallet: hello.wallet.trim().slice(0, 80) } : {}),
    };
    this.conns.push(conn);
    this.pushInit(conn);
    this.send(conn, { t: "access", role: conn.role, locked: this.locked() });
    this.broadcast({ t: "join", sid, name, color: conn.color, page: conn.page, annot: conn.annot }, conn);
    return conn;
  }

  disconnect(conn: PdfConn): void {
    this.conns = this.conns.filter((item) => item !== conn);
    this.broadcast({ t: "bye", sid: conn.sid }, null);
  }

  handle(conn: PdfConn, msg: Record<string, unknown>): void {
    const t = typeof msg.t === "string" ? msg.t : "";
    if (!t) return;
    if (t === "hello") return;
    if (!conn.owner && !isPresenceMessage(t) && t !== "hello") {
      const gate = permitsPdfRole(conn.role, t, this.locked());
      if (!gate.ok) {
        this.reject(conn, msg, gate.reason);
        return;
      }
    } else if (conn.owner && this.locked()) {
      const gate = permitsPdfRole("edit", t, true);
      if (!gate.ok && t !== "sel" && t !== "name") {
        this.reject(conn, msg, gate.reason);
        return;
      }
    }
    if (t === "sel") {
      conn.page = typeof msg.page === "number" && msg.page >= 1 ? Math.floor(msg.page) : conn.page;
      conn.annot = typeof msg.annot === "string" && msg.annot ? msg.annot.slice(0, 80) : null;
      this.broadcast({ t: "sel", sid: conn.sid, name: conn.name, color: conn.color, page: conn.page, annot: conn.annot }, conn);
    } else if (t === "name" && typeof msg.name === "string" && msg.name.trim()) {
      conn.name = msg.name.trim().slice(0, 40);
      this.broadcast({ t: "join", sid: conn.sid, name: conn.name, color: conn.color, page: conn.page, annot: conn.annot }, conn);
    } else if (t === "title" && typeof msg.title === "string") {
      if (this.locked()) {
        this.reject(conn, msg, LOCKED);
        return;
      }
      this.title = msg.title.slice(0, 200);
      this.session.title = this.title;
      this.broadcast({ t: "title", title: this.title }, null);
      this.persist();
    } else if (t === "annot:add") this.onAnnotAdd(conn, msg);
    else if (t === "annot:update") this.onAnnotUpdate(conn, msg);
    else if (t === "annot:delete") this.onAnnotDelete(conn, msg);
    else if (t === "field:add") this.onFieldAdd(conn, msg);
    else if (t === "field:update") this.onFieldUpdate(conn, msg);
    else if (t === "field:delete") this.onFieldDelete(conn, msg);
    else if (t === "field:complete") this.onFieldComplete(conn, msg);
    else if (t === "comment:add" || t === "thread") this.onCommentAdd(conn, msg);
    else if (t === "comment:reply" || t === "reply") this.onReply(conn, msg);
    else if (t === "comment:react" || t === "react") this.onReact(conn, msg);
    else if (t === "comment:assign" || t === "assign") this.onAssign(conn, msg);
    else if (t === "comment:resolve" || t === "resolve") this.onResolve(conn, msg);
    else if (t === "comment:edit" || t === "threadedit") this.onCommentEdit(conn, msg);
    else if (t === "comment:delete" || t === "threaddelete") this.onCommentDelete(conn, msg);
    else if (t === "request:add") this.onRequestAdd(conn, msg);
    else if (t === "request:decline") this.onRequestDecline(conn, msg);
    else if (t === "sig:append") this.onSigAppend(conn, msg);
    else if (t === "base:replace") this.onBaseReplace(conn, msg);
  }

  reject(conn: PdfConn, msg: Record<string, unknown>, reason: string): void {
    this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason, error: reason });
  }

  bump(): void {
    this.rev++;
    this.session.threads = this.threads;
    this.persist();
  }

  onAnnotAdd(conn: PdfConn, msg: Record<string, unknown>): void {
    const annot = sanitizeAnnotation(msg.annot && typeof msg.annot === "object" ? msg.annot : msg);
    if (!annot) return;
    const existing = this.session.annotations.find((item) => item.id === annot.id);
    if (existing) {
      this.broadcast({ t: "annot:add", annot: existing, rev: this.rev }, null);
      return;
    }
    this.session.annotations.push(annot);
    this.bump();
    this.broadcast({ t: "annot:add", annot, rev: this.rev, sid: conn.sid }, null);
  }

  onAnnotUpdate(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = clip(msg.id, 80) || (msg.annot && typeof msg.annot === "object" ? clip((msg.annot as { id?: unknown }).id, 80) : "");
    const current = id ? this.session.annotations.find((item) => item.id === id) : undefined;
    if (!current) return;
    const patch = msg.annot && typeof msg.annot === "object" ? (msg.annot as Record<string, unknown>) : (msg.patch as Record<string, unknown> | undefined) || msg;
    const next = sanitizeAnnotation({ ...current, ...patch, id: current.id, kind: current.kind, page: patch.page ?? current.page });
    if (!next) return;
    this.session.annotations = this.session.annotations.map((item) => (item.id === current.id ? next : item));
    this.bump();
    this.broadcast({ t: "annot:update", annot: next, rev: this.rev, sid: conn.sid }, null);
  }

  onAnnotDelete(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = clip(msg.id, 80);
    if (!id || !this.session.annotations.some((item) => item.id === id)) return;
    this.session.annotations = this.session.annotations.filter((item) => item.id !== id);
    this.bump();
    this.broadcast({ t: "annot:delete", id, rev: this.rev, sid: conn.sid }, null);
  }

  onFieldAdd(conn: PdfConn, msg: Record<string, unknown>): void {
    const field = sanitizeField(msg.field && typeof msg.field === "object" ? msg.field : msg);
    if (!field) return;
    if (this.session.fields.some((item) => item.id === field.id)) return;
    this.session.fields.push(field);
    this.bump();
    this.broadcast({ t: "field:add", field, rev: this.rev, sid: conn.sid }, null);
  }

  onFieldUpdate(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = clip(msg.id, 80) || (msg.field && typeof msg.field === "object" ? clip((msg.field as { id?: unknown }).id, 80) : "");
    const current = id ? this.session.fields.find((item) => item.id === id) : undefined;
    if (!current) return;
    const patch = msg.field && typeof msg.field === "object" ? (msg.field as Record<string, unknown>) : (msg.patch as Record<string, unknown> | undefined) || msg;
    const next = sanitizeField({ ...current, ...patch, id: current.id, kind: patch.kind ?? current.kind, page: patch.page ?? current.page });
    if (!next) return;
    this.session.fields = this.session.fields.map((item) => (item.id === current.id ? next : item));
    this.bump();
    this.broadcast({ t: "field:update", field: next, rev: this.rev, sid: conn.sid }, null);
  }

  onFieldDelete(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = clip(msg.id, 80);
    if (!id || !this.session.fields.some((item) => item.id === id)) return;
    this.session.fields = this.session.fields.filter((item) => item.id !== id);
    this.bump();
    this.broadcast({ t: "field:delete", id, rev: this.rev, sid: conn.sid }, null);
  }

  identity(conn: PdfConn): { sid: string; name: string; wallet?: string } {
    return { sid: conn.sid, name: conn.name, wallet: conn.wallet };
  }

  assignedTo(conn: PdfConn, field: SignField): boolean {
    const who = (field.assignee || "").trim();
    if (!who) return conn.role === "edit" || conn.role === "signer" || !!conn.owner;
    return assigneeMatches(who, this.identity(conn));
  }

  onFieldComplete(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = clip(msg.id, 80);
    const field = id ? this.session.fields.find((item) => item.id === id) : undefined;
    if (!field) return;
    if (typeof msg.wallet === "string" && msg.wallet.trim()) conn.wallet = msg.wallet.trim().slice(0, 80);
    if (conn.role !== "edit" && conn.role !== "signer" && !conn.owner) {
      this.reject(conn, msg, conn.role === "comment" ? "comment only" : "view only");
      return;
    }
    if (!this.assignedTo(conn, field)) {
      this.reject(conn, msg, (field.assignee || "").trim() ? NOT_ASSIGNED : conn.role === "signer" ? "signer only" : "view only");
      return;
    }
    if (field.completed) return;
    field.completed = true;
    if (typeof msg.value === "string") field.value = clip(msg.value, 4000);
    this.bump();
    this.broadcast({ t: "field:complete", id: field.id, field, rev: this.rev, sid: conn.sid }, null);
  }

  onCommentAdd(conn: PdfConn, msg: Record<string, unknown>): void {
    const incoming = msg.thread && typeof msg.thread === "object" ? (msg.thread as Record<string, unknown>) : msg;
    const id = validId(incoming.id);
    const text = typeof incoming.text === "string" ? incoming.text.trim().slice(0, 2000) : "";
    const page = typeof incoming.page === "number" && incoming.page >= 1 ? Math.floor(incoming.page) : 0;
    if (!id || !text || !page) return;
    const existing = this.threads.find((item) => item.id === id);
    if (existing) {
      this.broadcast({ t: "thread", thread: existing }, null);
      return;
    }
    const clean = sanitizePdfThread({
      id,
      sid: conn.sid,
      name: conn.name,
      color: conn.color,
      text,
      ts: Date.now(),
      quote: typeof incoming.quote === "string" ? incoming.quote : "",
      resolved: false,
      replies: [],
      page,
      rect: incoming.rect,
      annotation: typeof incoming.annotation === "string" ? incoming.annotation : undefined,
    });
    if (!clean) return;
    this.threads.push(clean);
    this.publishThread(clean);
  }

  onCommentEdit(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 2000) : "";
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || !text || thread.sid !== conn.sid) return;
    thread.text = text;
    this.publishThread(thread);
  }

  onCommentDelete(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!id || !thread || thread.sid !== conn.sid) return;
    this.threads = this.threads.filter((item) => item.id !== id);
    this.session.threads = this.threads;
    this.broadcast({ t: "threadgone", id }, null);
    this.persist();
  }

  onReply(conn: PdfConn, msg: Record<string, unknown>): void {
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

  onResolve(conn: PdfConn, msg: Record<string, unknown>): void {
    if (!conn.owner) return;
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || typeof msg.resolved !== "boolean") return;
    thread.resolved = msg.resolved;
    this.publishThread(thread);
  }

  onAssign(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || typeof msg.assignee !== "string") return;
    const name = msg.assignee.trim().slice(0, 40);
    if (name) thread.assignee = name;
    else delete thread.assignee;
    this.publishThread(thread);
  }

  onReact(conn: PdfConn, msg: Record<string, unknown>): void {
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

  publishThread(thread: PdfThread): void {
    this.session.threads = this.threads;
    this.broadcast({ t: "thread", thread }, null);
    this.persist();
  }

  onRequestAdd(conn: PdfConn, msg: Record<string, unknown>): void {
    const req = sanitizeRequest(msg.request && typeof msg.request === "object" ? msg.request : msg);
    if (!req) return;
    const list = this.session.requests ? [...this.session.requests] : [];
    const existing = list.find((item) => item.id === req.id || (item.signer && req.signer && item.signer.toLowerCase() === req.signer.toLowerCase()));
    if (existing) {
      existing.fields = [...new Set([...existing.fields, ...req.fields])];
      if (req.name) existing.name = req.name;
      this.bump();
      this.broadcast({ t: "request:add", request: existing, rev: this.rev, sid: conn.sid }, null);
      return;
    }
    req.status = "pending";
    list.push(req);
    this.session.requests = list;
    this.bump();
    this.broadcast({ t: "request:add", request: req, rev: this.rev, sid: conn.sid }, null);
  }

  onRequestDecline(conn: PdfConn, msg: Record<string, unknown>): void {
    const id = clip(msg.id, 80);
    const list = this.session.requests || [];
    const req = list.find((item) => item.id === id);
    if (!req || req.status !== "pending") return;
    if (typeof msg.wallet === "string" && msg.wallet.trim()) conn.wallet = msg.wallet.trim().slice(0, 80);
    const assigned = (req.signer || req.name || "").trim();
    if (assigned && !assigneeMatches(assigned, this.identity(conn)) && !(req.name && assigneeMatches(req.name, this.identity(conn)))) {
      this.reject(conn, msg, NOT_ASSIGNED);
      return;
    }
    req.status = "declined";
    const reason = clip(msg.reason, 400);
    if (reason) req.reason = reason;
    this.bump();
    this.broadcast({ t: "request:decline", id: req.id, request: req, rev: this.rev, sid: conn.sid }, null);
  }

  currentBytes(): Uint8Array {
    const raw = this.file || this.base;
    return raw ? base64ToBytes(raw) : new Uint8Array();
  }

  baseBytes(): Uint8Array {
    return this.base ? base64ToBytes(this.base) : new Uint8Array();
  }

  acceptsIncremental(next: Uint8Array): boolean {
    const base = this.baseBytes();
    const current = this.currentBytes();
    const baseLength = this.session.baseLength || base.length;
    if (!baseLength || next.length <= Math.max(current.length, baseLength)) return false;
    if (base.length >= baseLength && !bytesEqual(next.subarray(0, baseLength), base.subarray(0, baseLength))) return false;
    if (!current.length) return true;
    if (next.length >= current.length && bytesEqual(next.subarray(0, current.length), current)) return true;
    if (current.length && current[current.length - 1] !== 0x0a && next[current.length] === 0x0a) {
      return bytesEqual(next.subarray(0, current.length), current);
    }
    return false;
  }

  onSigAppend(conn: PdfConn, msg: Record<string, unknown>): void {
    const stored = sanitizeSignature(msg.signature && typeof msg.signature === "object" ? msg.signature : msg);
    if (!stored) return;
    if (this.session.signatures.some((item) => item.id === stored.id)) return;
    if (typeof msg.wallet === "string" && msg.wallet.trim()) conn.wallet = msg.wallet.trim().slice(0, 80);
    const incoming = typeof msg.file === "string" ? msg.file : typeof msg.bytes === "string" ? msg.bytes : "";
    if (this.base) {
      if (!incoming) {
        this.reject(conn, msg, BAD_UPDATE);
        return;
      }
      let next: Uint8Array;
      try {
        next = base64ToBytes(incoming);
      } catch {
        this.reject(conn, msg, BAD_UPDATE);
        return;
      }
      if (!this.acceptsIncremental(next)) {
        this.reject(conn, msg, BAD_UPDATE);
        return;
      }
      this.file = incoming;
    } else if (incoming) {
      this.file = incoming;
    }
    if (typeof msg.basePieceCid === "string" && msg.basePieceCid && !this.session.basePieceCid) {
      this.session.basePieceCid = clip(msg.basePieceCid, 200);
    }
    this.session.signatures.push(stored);
    markSignerRequests(this.session, stored.signer, stored.name || conn.name);
    this.bump();
    this.broadcast(
      { t: "sig:append", signature: stored, file: this.file, basePieceCid: this.session.basePieceCid, rev: this.rev, sid: conn.sid, locked: true },
      null,
    );
    for (const peer of this.conns) this.send(peer, { t: "access", role: peer.role, locked: true });
  }

  onBaseReplace(conn: PdfConn, msg: Record<string, unknown>): void {
    if (!conn.owner) {
      this.reject(conn, msg, "owner only");
      return;
    }
    if (this.locked()) {
      this.reject(conn, msg, LOCKED);
      return;
    }
    const base = typeof msg.base === "string" ? msg.base : "";
    if (!base) return;
    this.base = base;
    this.file = base;
    if (typeof msg.baseSha256 === "string") this.session.baseSha256 = clip(msg.baseSha256, 64).toLowerCase();
    if (typeof msg.baseLength === "number" && msg.baseLength >= 0) this.session.baseLength = Math.floor(msg.baseLength);
    if (typeof msg.title === "string" && msg.title.trim()) {
      this.title = msg.title.trim().slice(0, 200);
      this.session.title = this.title;
    }
    this.bump();
    for (const peer of this.conns) this.pushInit(peer);
  }

  replace(session: PdfSession, title?: string, threads?: PdfThread[], base?: string): void {
    if (title) this.title = title.slice(0, 200);
    this.session = sanitizeSession(session);
    this.session.title = this.title;
    if (threads) this.threads = threads.map((item) => sanitizePdfThread(item)).filter((item): item is PdfThread => !!item);
    this.session.threads = this.threads;
    if (typeof base === "string") {
      this.base = base;
      if (!this.session.signatures.length) this.file = base;
    }
    this.persist();
    for (const conn of this.conns) this.pushInit(conn);
  }

  sessionWithThreads(): PdfSession {
    const session = cloneSession(this.session);
    session.title = this.title;
    session.threads = this.threads;
    return session;
  }

  pushInit(conn: PdfConn): void {
    this.send(conn, {
      t: "init",
      rev: this.rev,
      session: this.sessionWithThreads(),
      title: this.title,
      role: conn.role,
      locked: this.locked(),
      self: { sid: conn.sid, name: conn.name, color: conn.color },
      presence: this.conns.map((item) => ({ sid: item.sid, name: item.name, color: item.color, page: item.page, annot: item.annot })),
      threads: this.threads,
      base: this.base,
      file: this.file || this.base,
      ...(conn.owner ? { tokens: this.tokens, access: this.access } : {}),
    });
  }

  persist(): void {
    this.save?.({
      title: this.title,
      rev: this.rev,
      session: this.sessionWithThreads(),
      threads: this.threads,
      tokens: this.tokens,
      access: this.access,
      base: this.base,
      file: this.file || this.base,
    });
  }

  guestRecord(): PdfRecord {
    return stripTokens({
      title: this.title,
      rev: this.rev,
      session: this.sessionWithThreads(),
      threads: this.threads,
      tokens: this.tokens,
      access: this.access,
      base: this.base,
      file: this.file || this.base,
    }) as PdfRecord;
  }

  send(conn: PdfConn, msg: unknown): void {
    conn.socket.send(JSON.stringify(msg));
  }

  broadcast(msg: unknown, except: PdfConn | null): void {
    const data = JSON.stringify(msg);
    for (const conn of this.conns) if (conn !== except) conn.socket.send(data);
  }
}

export type { Annotation, PdfSignature, SignField, SignRequest };
