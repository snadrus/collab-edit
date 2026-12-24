import { assignColor } from "../../packages/core/src/palette.ts";
import { type Reply, type Thread, sanitizeThread, validId } from "../../packages/core/src/threads.ts";
import { type Book, type GridDelta, ServerBook, emptyBook } from "../../apps/felanumio/src/ot.ts";
import { type Role, type ShareTokens, ensureTokens, normalizeRole, permitsRole, rejectReason, roleForToken } from "./roles.ts";

export interface HubSocket {
  send(data: string): void;
}

interface BookConn {
  socket: HubSocket;
  sid: string;
  name: string;
  color: string;
  role: Role;
  owner?: boolean;
}

export interface BookRecord {
  title: string;
  rev: number;
  book: Book;
  threads?: Thread[];
  versions?: BookVersion[];
  tokens?: ShareTokens;
  access?: Role;
}

export interface BookVersion {
  rev: number;
  ts: number;
  name: string;
  label: string;
  book: Book;
}

export class BookSession {
  id: string;
  server: ServerBook;
  title: string;
  threads: Thread[] = [];
  versions: BookVersion[] = [];
  conns: BookConn[] = [];
  save: ((record: BookRecord) => void) | null = null;
  tokens: ShareTokens;
  access: Role = "edit";

  constructor(id: string, record?: BookRecord | null) {
    this.id = id;
    this.title = record?.title || "Untitled spreadsheet";
    this.server = new ServerBook(record?.book || emptyBook());
    this.threads = (record?.threads || []).map((item) => sanitizeThread(item)).filter((item): item is Thread => !!item);
    this.versions = (record?.versions || []).filter((item) => item && typeof item.rev === "number" && item.book).slice(-50);
    if (record) {
      this.server.rev = record.rev;
      this.server.logBase = record.rev;
    }
    this.tokens = ensureTokens(record?.tokens);
    this.access = normalizeRole(record?.access);
  }

  static create(id: string, record?: BookRecord | null, save?: (record: BookRecord) => void): BookSession {
    const session = new BookSession(id, record);
    session.save = save || null;
    return session;
  }

  connect(socket: HubSocket, hello: Record<string, unknown>): BookConn {
    const sid = typeof hello.sid === "string" && hello.sid.length < 80 ? hello.sid : "guest";
    const name = typeof hello.name === "string" && hello.name.trim() ? hello.name.trim().slice(0, 40) : "Guest";
    const others = this.conns.filter((item) => item.sid !== sid).map((item) => item.color);
    const token = typeof hello.token === "string" ? hello.token : typeof hello.share === "string" ? hello.share : "";
    const owner = hello.owner === true;
    const conn: BookConn = {
      socket,
      sid,
      name,
      color: assignColor(others, (typeof hello.pk === "string" && hello.pk.length < 40 ? hello.pk : "") || sid),
      role: owner ? "edit" : roleForToken(this.access, this.tokens, token),
      ...(owner ? { owner: true } : {}),
    };
    this.conns.push(conn);
    this.pushInit(conn);
    this.send(conn, { t: "access", role: conn.role });
    this.broadcast({ t: "join", sid, name, color: conn.color }, conn);
    return conn;
  }

  disconnect(conn: BookConn): void {
    this.conns = this.conns.filter((item) => item !== conn);
    this.broadcast({ t: "bye", sid: conn.sid }, null);
  }

  handle(conn: BookConn, msg: Record<string, unknown>): void {
    const t = typeof msg.t === "string" ? msg.t : "";
    if (t && t !== "hello" && !conn.owner && !permitsRole(conn.role, t)) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: rejectReason(conn.role), error: rejectReason(conn.role) });
      return;
    }
    if (msg.t !== "op") {
      if (msg.t === "sel") this.broadcast({ t: "sel", sid: conn.sid, name: conn.name, color: conn.color, sheet: msg.sheet, r: msg.r, c: msg.c, r2: msg.r2, c2: msg.c2 }, conn);
      else if (msg.t === "name" && typeof msg.name === "string" && msg.name.trim()) {
        conn.name = msg.name.trim().slice(0, 40);
        this.broadcast({ t: "join", sid: conn.sid, name: conn.name, color: conn.color }, conn);
      }       else if (msg.t === "title" && typeof msg.title === "string") {
        this.title = msg.title.slice(0, 200);
        this.broadcast({ t: "title", title: this.title }, null);
        this.persist();
      } else if (msg.t === "thread") {
        const thread = sanitizeThread(msg.thread);
        if (!thread) return;
        thread.sid = conn.sid;
        thread.name = conn.name;
        thread.color = conn.color;
        const at = this.threads.findIndex((item) => item.id === thread.id);
        if (at >= 0) this.threads[at] = thread;
        else this.threads.push(thread);
        this.broadcast({ t: "thread", thread }, null);
        this.persist();
      } else if (msg.t === "reply") {
        const id = validId(msg.id);
        const replyId = validId(msg.replyId);
        const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 2000) : "";
        const thread = id ? this.threads.find((item) => item.id === id) : undefined;
        if (!thread || !replyId || !text) return;
        if (!thread.replies.some((reply) => reply.id === replyId)) {
          const reply: Reply = { id: replyId, sid: conn.sid, name: conn.name, text, ts: Date.now() };
          thread.replies.push(reply);
        }
        this.broadcast({ t: "thread", thread }, null);
        this.persist();
      } else if (msg.t === "resolve") {
        if (!conn.owner) return;
        const id = validId(msg.id);
        const thread = id ? this.threads.find((item) => item.id === id) : undefined;
        if (!thread || typeof msg.resolved !== "boolean") return;
        thread.resolved = msg.resolved;
        this.broadcast({ t: "thread", thread }, null);
        this.persist();
      } else if (msg.t === "history") {
        this.send(conn, { t: "history", versions: this.versions.map(({ rev, ts, name, label }) => ({ rev, ts, name, label })) });
      } else if (msg.t === "namever") {
        const name = typeof msg.name === "string" ? msg.name.slice(0, 80) : "";
        const label = typeof msg.label === "string" ? msg.label.slice(0, 80) : "";
        const existing = this.versions.find((item) => item.rev === this.server.rev);
        if (existing) {
          existing.name = name;
          existing.label = label;
        } else {
          this.versions.push({ rev: this.server.rev, ts: Date.now(), name, label, book: structuredClone(this.server.book) });
          this.versions = this.versions.slice(-50);
        }
        this.persist();
      } else if (msg.t === "preview") {
        const rev = typeof msg.rev === "number" ? msg.rev : -1;
        const version = this.versions.find((item) => item.rev === rev);
        if (version) this.send(conn, { t: "preview", rev, book: version.book });
      } else if (msg.t === "restore") {
        const rev = typeof msg.rev === "number" ? msg.rev : -1;
        const version = this.versions.find((item) => item.rev === rev);
        if (!version) return;
        this.server.book = structuredClone(version.book);
        this.server.rev += 1;
        this.server.log.push({ delta: { ops: [] }, sid: conn.sid, reqId: -1 });
        this.broadcast({ t: "reset", rev: this.server.rev, book: this.server.book }, null);
        this.persist();
      }
      return;
    }
    const reqId = msg.reqId;
    const rev = msg.rev;
    const delta = msg.delta as GridDelta;
    if (typeof reqId !== "number" || typeof rev !== "number" || !delta || !Array.isArray(delta.ops)) return;
    const result = this.server.submit(conn.sid, reqId, rev, delta);
    if (result.error) {
      this.send(conn, { t: "reject", error: result.error });
      return;
    }
    this.send(conn, { t: "ack", reqId, assignedRev: result.assignedRev, serverRev: result.serverRev, delta: result.delta });
    if (result.delta && result.assignedRev != null) {
      this.broadcast({ t: "op", sid: conn.sid, rev: result.assignedRev, delta: result.delta }, conn);
      this.persist();
    }
  }

  replace(book: Book, title?: string): void {
    if (title) this.title = title.slice(0, 200);
    this.server = new ServerBook(book);
    this.persist();
    for (const conn of this.conns) this.pushInit(conn);
  }

  exportJson(): string {
    return JSON.stringify({ kind: "felanumio-p2p", title: this.title, book: this.server.book });
  }

  pushInit(conn: BookConn): void {
    this.send(conn, {
      t: "init",
      rev: this.server.rev,
      book: this.server.book,
      title: this.title,
      role: conn.role,
      self: { sid: conn.sid, name: conn.name, color: conn.color },
      ...(conn.owner ? { tokens: this.tokens, access: this.access } : {}),
      presence: this.conns.filter((item) => item !== conn).map((item) => ({ sid: item.sid, name: item.name, color: item.color })),
      threads: this.threads,
    });
  }

  persist(): void {
    this.save?.({ title: this.title, rev: this.server.rev, book: this.server.book, threads: this.threads, versions: this.versions, tokens: this.tokens, access: this.access });
  }

  send(conn: BookConn, msg: unknown): void {
    conn.socket.send(JSON.stringify(msg));
  }

  broadcast(msg: unknown, except: BookConn | null): void {
    const data = JSON.stringify(msg);
    for (const conn of this.conns) if (conn !== except) conn.socket.send(data);
  }
}
