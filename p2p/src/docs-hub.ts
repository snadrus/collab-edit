import { assignColor } from "../../packages/core/src/palette.ts";
import { commandsToDelta, deltaToCommands, type Command } from "../../src/shared/commands.ts";
import { type Snapshot, applyDoc, docIsSigned, emptyDoc, plainText, restoreDoc, snapshotDoc } from "../../src/shared/doc.ts";
import { insertedRanges } from "../../src/shared/replace.ts";
import { ServerDoc } from "../../src/shared/engine.ts";
import { applyAnchor, signatureGate } from "../../src/shared/sign.ts";
import { DEFAULT_PAGE, type PageSpec } from "../../src/shared/page.ts";
import { type Reply, type Thread, sanitizeThread, validId } from "../../src/shared/threads.ts";
import { type Role, type ShareTokens, ensureTokens, normalizeRole, permitsRole, rejectReason, roleForToken } from "./roles.ts";

export interface HubSocket {
  send(data: string): void;
}

export interface DocConn {
  socket: HubSocket;
  sid: string;
  name: string;
  color: string;
  anchor: number;
  head: number;
  /** Wallet address the peer says it uses (for @-mention suggestions; unverified, like the name). */
  addr?: string;
  /** The host's own tab. Only the owner resolves comments. */
  owner?: boolean;
  role: Role;
}

export interface DocRecord {
  title: string;
  rev: number;
  snapshot: Snapshot;
  page: PageSpec;
  contentCid?: string;
  threads?: Thread[];
  tokens?: ShareTokens;
  access?: Role;
}

export class DocSession {
  id: string;
  server: ServerDoc;
  title: string;
  page: PageSpec;
  contentCid = "";
  locked = false;
  conns: DocConn[] = [];
  threads = new Map<string, Thread>();
  versions: { rev: number; ts: number; sid: string; name: string; color: string; label: string }[] = [];
  /** Document at logBase, so a preview can replay the ops kept in this session. */
  baseSnap: Snapshot;
  save: ((record: DocRecord) => void) | null = null;
  tokens: ShareTokens;
  access: Role = "edit";

  constructor(id: string, record?: DocRecord | null) {
    this.id = id;
    this.title = record?.title || "Untitled document";
    this.page = record?.page || { ...DEFAULT_PAGE };
    this.contentCid = record?.contentCid || "";
    this.server = new ServerDoc(record ? restoreDoc(record.snapshot) : emptyDoc());
    this.server.gate = signatureGate(this.id, () => ({ contentCid: this.contentCid, locked: this.locked }));
    if (record) {
      this.server.rev = record.rev;
      this.server.logBase = record.rev;
    }
    for (const thread of record?.threads || []) {
      const clean = sanitizeThread(thread);
      if (clean) this.threads.set(clean.id, clean);
    }
    this.locked = !!this.contentCid || docIsSigned(this.server.doc);
    this.baseSnap = snapshotDoc(this.server.doc);
    this.tokens = ensureTokens(record?.tokens);
    this.access = normalizeRole(record?.access);
  }

  static create(id: string, record?: DocRecord | null, save?: (record: DocRecord) => void): DocSession {
    const session = new DocSession(id, record);
    session.save = save || null;
    return session;
  }

  connect(socket: HubSocket, hello: Record<string, unknown>): DocConn {
    const sid = typeof hello.sid === "string" && hello.sid.length < 80 ? hello.sid : "guest";
    const name = typeof hello.name === "string" && hello.name.trim() ? hello.name.trim().slice(0, 40) : "Guest";
    const addr = typeof hello.addr === "string" && /^0x[0-9a-f]{40}$/i.test(hello.addr) ? hello.addr.toLowerCase() : undefined;
    // A reconnect (owner reload, network blip) keeps the person's color; otherwise their stable one.
    const others = this.conns.filter((item) => item.sid !== sid).map((item) => item.color);
    const token = typeof hello.token === "string" ? hello.token : typeof hello.share === "string" ? hello.share : "";
    const owner = hello.owner === true;
    const conn: DocConn = {
      socket,
      sid,
      name,
      color: assignColor(others, (typeof hello.pk === "string" && hello.pk.length < 40 ? hello.pk : "") || addr || sid),
      anchor: 0,
      head: 0,
      role: owner ? "edit" : roleForToken(this.access, this.tokens, token),
      ...(addr ? { addr } : {}),
      ...(owner ? { owner: true } : {}),
    };
    this.conns.push(conn);
    const since = typeof hello.since === "number" && Number.isInteger(hello.since) ? hello.since : null;
    this.pushInit(conn, hello.resume === true ? since : null);
    this.send(conn, { t: "access", role: conn.role });
    this.broadcast({ t: "join", sid, name, color: conn.color, addr: conn.addr }, conn);
    return conn;
  }

  disconnect(conn: DocConn): void {
    this.conns = this.conns.filter((item) => item !== conn);
    this.broadcast({ t: "bye", sid: conn.sid }, null);
  }

  handle(conn: DocConn, msg: Record<string, unknown>): void {
    const t = msg.t;
    if (typeof t === "string" && t !== "hello" && !conn.owner && !permitsRole(conn.role, t)) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: rejectReason(conn.role), error: rejectReason(conn.role) });
      return;
    }
    if (t === "op") this.onOp(conn, msg);
    else if (t === "sel" && typeof msg.anchor === "number" && typeof msg.head === "number") {
      conn.anchor = msg.anchor;
      conn.head = msg.head;
      this.broadcast(
        { t: "sel", sid: conn.sid, name: conn.name, color: conn.color, addr: conn.addr, anchor: conn.anchor, head: conn.head, rev: this.server.rev },
        conn,
      );
    } else if (t === "name" && typeof msg.name === "string" && msg.name.trim()) {
      // Live rename (wallet connected, identity or display name changed): peers update the label in place.
      conn.name = msg.name.trim().slice(0, 40);
      if (typeof msg.addr === "string" && /^0x[0-9a-f]{40}$/i.test(msg.addr)) conn.addr = msg.addr.toLowerCase();
      this.broadcast({ t: "join", sid: conn.sid, name: conn.name, color: conn.color, addr: conn.addr }, conn);
    } else if (t === "title" && typeof msg.title === "string") {
      this.title = msg.title.slice(0, 200);
      this.broadcast({ t: "title", title: this.title }, null);
      this.persist();
    } else if (t === "anchor") this.onAnchor(conn, msg);
    else if (t === "thread") this.onThread(conn, msg);
    else if (t === "threadedit") this.onThreadEdit(conn, msg);
    else if (t === "threaddelete") this.onThreadDelete(conn, msg);
    else if (t === "reply") this.onReply(conn, msg);
    else if (t === "resolve") this.onResolve(conn, msg);
    else if (t === "assign") this.onAssign(conn, msg);
    else if (t === "react") this.onReact(conn, msg);
    else if (t === "history") this.onHistory(conn);
    else if (t === "preview") this.onPreview(conn, msg);
    else if (t === "compare") this.onCompare(conn, msg);
    else if (t === "namever") this.onNameVersion(conn, msg);
  }

  onThread(conn: DocConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 2000) : "";
    if (!id || !text) return;
    const existing = this.threads.get(id);
    if (existing) {
      this.broadcast({ t: "thread", thread: existing }, null);
      return;
    }
    const clean = sanitizeThread({
      id,
      sid: conn.sid,
      name: conn.name,
      color: conn.color,
      text,
      ts: Date.now(),
      quote: typeof msg.quote === "string" ? msg.quote.replace(/\s+/g, " ").trim().slice(0, 240) : "",
      resolved: false,
      replies: [],
    });
    if (!clean) return;
    this.threads.set(id, clean);
    this.publishThread(clean);
  }

  onThreadEdit(conn: DocConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 2000) : "";
    const thread = id ? this.threads.get(id) : undefined;
    if (!thread || !text || thread.sid !== conn.sid) return;
    thread.text = text;
    this.publishThread(thread);
  }

  onThreadDelete(conn: DocConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.get(id) : undefined;
    if (!id || !thread || thread.sid !== conn.sid) return;
    this.threads.delete(id);
    this.broadcast({ t: "threadgone", id }, null);
    this.persist();
  }

  onReply(conn: DocConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const replyId = validId(msg.replyId);
    const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 2000) : "";
    const thread = id ? this.threads.get(id) : undefined;
    if (!thread || !replyId || !text) return;
    if (!thread.replies.some((r) => r.id === replyId)) {
      const reply: Reply = { id: replyId, sid: conn.sid, name: conn.name, text, ts: Date.now() };
      thread.replies.push(reply);
    }
    this.publishThread(thread);
  }

  /** Resolved threads stay in the document data; clients hide them. */
  onResolve(conn: DocConn, msg: Record<string, unknown>): void {
    if (!conn.owner) return;
    const id = validId(msg.id);
    const thread = id ? this.threads.get(id) : undefined;
    if (!thread || typeof msg.resolved !== "boolean") return;
    thread.resolved = msg.resolved;
    this.publishThread(thread);
  }

  onAssign(conn: DocConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.get(id) : undefined;
    if (!thread || typeof msg.assignee !== "string") return;
    void conn;
    const name = msg.assignee.trim().slice(0, 40);
    if (name) thread.assignee = name;
    else delete thread.assignee;
    this.publishThread(thread);
  }

  onReact(conn: DocConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.get(id) : undefined;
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

  publishThread(thread: Thread): void {
    this.broadcast({ t: "thread", thread }, null);
    this.persist();
  }

  onAnchor(conn: DocConn, msg: Record<string, unknown>): void {
    const phase = typeof msg.phase === "string" ? msg.phase : "freeze";
    const next = applyAnchor(this, this.server.doc, phase, typeof msg.contentCid === "string" ? msg.contentCid : "");
    if (next.error) {
      this.send(conn, { t: "reject", reqId: null, error: next.error });
      return;
    }
    this.contentCid = next.state.contentCid;
    this.locked = next.state.locked;
    this.broadcast({ t: "anchor", locked: this.locked, contentCid: this.contentCid }, null);
    this.persist();
  }

  replace(snapshot: Snapshot, title?: string, contentCid?: string, threads?: Thread[]): void {
    if (title) this.title = title.slice(0, 200);
    if (Array.isArray(threads)) {
      this.threads.clear();
      for (const thread of threads) {
        const clean = sanitizeThread(thread);
        if (clean) this.threads.set(clean.id, clean);
      }
    }
    this.contentCid = contentCid || "";
    this.server = new ServerDoc(restoreDoc(snapshot));
    this.server.gate = signatureGate(this.id, () => ({ contentCid: this.contentCid, locked: this.locked }));
    this.locked = !!this.contentCid || docIsSigned(this.server.doc);
    this.persist();
    for (const conn of this.conns) this.pushInit(conn);
  }

  exportJson(): string {
    return JSON.stringify({
      kind: "felarumi-p2p",
      title: this.title,
      contentCid: this.contentCid,
      snapshot: snapshotDoc(this.server.doc),
      // Comments travel with the file so they survive Save → reload (only when there are any: older files stay byte-identical).
      ...(this.threads.size ? { threads: [...this.threads.values()] } : {}),
    });
  }

  /** `since`: the client's base revision when it reconnects with unacked edits; it gets the ops after it and resends its own. */
  pushInit(conn: DocConn, since: number | null = null): void {
    const server = this.server;
    const catchup: { rev: number; sid: string; reqId: number; commands: Command[] }[] = [];
    const resume = since != null && since >= server.logBase && since <= server.rev;
    if (resume) {
      for (let rev = since + 1; rev <= server.rev; rev++) {
        const entry = server.log[rev - 1 - server.logBase];
        if (entry) catchup.push({ rev, sid: entry.sid, reqId: entry.reqId, commands: deltaToCommands(entry.delta) });
      }
    }
    this.send(conn, {
      t: "init",
      rev: this.server.rev,
      snapshot: snapshotDoc(this.server.doc),
      title: this.title,
      self: { sid: conn.sid, name: conn.name, color: conn.color },
      presence: this.conns.map((item) => ({ sid: item.sid, name: item.name, color: item.color, addr: item.addr, anchor: item.anchor, head: item.head })),
      threads: [...this.threads.values()],
      suggestions: [],
      page: this.page,
      contentCid: this.contentCid,
      locked: this.locked,
      role: conn.role,
      trashed: false,
      ...(conn.owner ? { tokens: this.tokens, access: this.access } : {}),
      resume: resume && catchup.length === server.rev - (since ?? 0),
      catchup,
    });
  }

  onOp(conn: DocConn, msg: Record<string, unknown>): void {
    const sid = typeof msg.sid === "string" ? msg.sid : conn.sid;
    const reqId = msg.reqId;
    const rev = msg.rev;
    if (typeof reqId !== "number" || typeof rev !== "number" || !Array.isArray(msg.commands)) {
      this.send(conn, { t: "reject", reqId: reqId ?? null, error: "bad op" });
      return;
    }
    let delta;
    try {
      delta = commandsToDelta(msg.commands as Command[]);
    } catch (err) {
      this.send(conn, { t: "reject", reqId, error: err instanceof Error ? err.message : "bad commands" });
      return;
    }
    const res = this.server.submit(sid, reqId, rev, delta);
    if (res.error) {
      this.send(conn, { t: "reject", reqId, error: res.error, serverRev: res.serverRev });
      this.pushInit(conn);
      return;
    }
    if (res.duplicate || res.assignedRev == null) {
      this.send(conn, { t: "ack", reqId, assignedRev: res.assignedRev, serverRev: res.serverRev });
      return;
    }
    const commands = deltaToCommands(res.delta!);
    this.broadcast({ t: "op", rev: res.assignedRev, sid, reqId, commands }, null);
    this.noteVersion(res.assignedRev, Date.now(), conn.sid, conn.name, conn.color);
    this.persist();
  }

  /** Collapse a burst of edits from one person into the latest revision, same as the collab server. */
  noteVersion(rev: number, ts: number, sid: string, name: string, color: string): void {
    const last = this.versions[0];
    if (last && !last.label && last.sid === sid && ts - last.ts < 5 * 60 * 1000 && rev > last.rev) {
      last.rev = rev;
      return;
    }
    if (last && last.rev === rev) return;
    this.versions.unshift({ rev, ts, sid, name, color, label: "" });
    this.versions.sort((a, b) => b.rev - a.rev);
  }

  docAt(rev: number): ReturnType<typeof restoreDoc> {
    if (rev >= this.server.rev) return this.server.doc;
    const target = Math.max(this.server.logBase, Math.max(0, rev));
    let doc = restoreDoc(this.baseSnap);
    for (let r = this.server.logBase + 1; r <= target; r++) {
      const entry = this.server.log[r - 1 - this.server.logBase];
      if (!entry) break;
      doc = applyDoc(doc, entry.delta);
    }
    return doc;
  }

  onHistory(conn: DocConn): void {
    this.send(conn, {
      t: "history",
      versions: this.versions.map(({ rev, ts, sid, name, color, label }) => ({ rev, ts, sid, name, color, label })),
    });
  }

  onPreview(conn: DocConn, msg: Record<string, unknown>): void {
    const rev = msg.rev;
    if (typeof rev !== "number" || rev < 0 || rev > this.server.rev) return;
    const current = this.versions.find((item) => item.rev === rev) || this.versions.find((item) => item.rev <= rev);
    const prevRev = this.versions.filter((item) => item.rev < rev).reduce((max, item) => Math.max(max, item.rev), 0);
    const doc = this.docAt(rev);
    const prev = this.docAt(prevRev);
    const color = current?.color || conn.color;
    const marks = insertedRanges(prev.text, doc.text).map((span) => ({ ...span, color }));
    this.send(conn, { t: "preview", rev, snapshot: snapshotDoc(doc), marks, name: current?.name || "", label: current?.label || "" });
  }

  onCompare(conn: DocConn, msg: Record<string, unknown>): void {
    const a = msg.a;
    const b = msg.b;
    if (typeof a !== "number" || typeof b !== "number" || a < 0 || b < 0) return;
    const cap = this.server.rev;
    const left = plainText(this.docAt(Math.min(cap, Math.floor(a))));
    const right = plainText(this.docAt(Math.min(cap, Math.floor(b))));
    this.send(conn, { t: "compare", a, b, left, right });
  }

  onNameVersion(conn: DocConn, msg: Record<string, unknown>): void {
    const label = typeof msg.label === "string" ? msg.label.trim().slice(0, 80) : "";
    if (!label) return;
    const row = this.versions.find((item) => item.rev === this.server.rev);
    if (row) row.label = label;
    else this.versions.unshift({ rev: this.server.rev, ts: Date.now(), sid: conn.sid, name: conn.name, color: conn.color, label });
    this.send(conn, { t: "named", rev: this.server.rev, label });
  }

  persist(): void {
    this.save?.({
      title: this.title,
      rev: this.server.rev,
      snapshot: snapshotDoc(this.server.doc),
      page: this.page,
      contentCid: this.contentCid,
      threads: [...this.threads.values()],
      tokens: this.tokens,
      access: this.access,
    });
  }

  send(conn: DocConn, msg: unknown): void {
    conn.socket.send(JSON.stringify(msg));
  }

  broadcast(msg: unknown, except: DocConn | null): void {
    const data = JSON.stringify(msg);
    for (const conn of this.conns) if (conn !== except) conn.socket.send(data);
  }
}
