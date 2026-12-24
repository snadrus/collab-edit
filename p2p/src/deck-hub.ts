import { assignColor } from "../../packages/core/src/palette.ts";
import { type Reply, validId } from "../../packages/core/src/threads.ts";
import { type Deck, blankDeck, cloneDeck, parseDeck, sanitizeDeckThread, serializeDeck, type DeckThread } from "../../apps/provendeck/src/model.ts";
import { type DeckDelta, type DeckOp, apply, transform } from "../../apps/provendeck/src/ot.ts";
import {
  type Role,
  type ShareTokens,
  ensureTokens,
  normalizeRole,
  permitsRole,
  rejectReason,
  roleForToken,
  stripTokens,
} from "./roles.ts";

export interface HubSocket {
  send(data: string): void;
}

export interface DeckConn {
  socket: HubSocket;
  sid: string;
  name: string;
  color: string;
  role: Role;
  slide: string;
  obj: string | null;
  owner?: boolean;
}

export interface DeckRecord {
  title: string;
  rev: number;
  deck: Deck;
  threads?: DeckThread[];
  tokens?: ShareTokens;
  access?: Role;
}

export interface QaQuestion {
  id: string;
  sid: string;
  name: string;
  text: string;
  ts: number;
  votes: number;
  voters: string[];
  dismissed: boolean;
}

export interface PresentState {
  active: boolean;
  slideId: string;
  presenterSid: string;
}

export interface LaserState {
  x: number;
  y: number;
  active: boolean;
}

const QA_WINDOW_MS = 60_000;
const QA_MAX_PER_WINDOW = 3;
const QA_MAX_CHARS = 500;

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function newQid(): string {
  return "q" + Math.random().toString(36).slice(2, 12);
}

interface LogEntry {
  delta: DeckDelta;
  sid: string;
  reqId: number;
}

export class ServerDeck {
  rev = 0;
  logBase = 0;
  deck: Deck;
  log: LogEntry[] = [];
  acks = new Map<string, number | null>();

  constructor(deck?: Deck) {
    this.deck = deck ? cloneDeck(deck) : blankDeck();
  }

  submit(sid: string, reqId: number, baseRev: number, delta: DeckDelta): { duplicate: boolean; assignedRev: number | null; serverRev: number; delta: DeckDelta | null; error?: string } {
    const key = sid + ":" + reqId;
    if (this.acks.has(key)) {
      return { duplicate: true, assignedRev: this.acks.get(key) ?? null, serverRev: this.rev, delta: null };
    }
    if (!Number.isInteger(baseRev) || baseRev < 0 || baseRev > this.rev) {
      return { duplicate: false, assignedRev: null, serverRev: this.rev, delta: null, error: "bad revision" };
    }
    let d = delta;
    for (let i = baseRev; i < this.rev; i++) {
      const hist = this.log[i - this.logBase];
      if (!hist) continue;
      d = transform(d, hist.delta, sid < hist.sid);
    }
    d = { ops: d.ops.filter((op) => op.t), sid };
    if (!d.ops.length) {
      this.acks.set(key, null);
      return { duplicate: false, assignedRev: null, serverRev: this.rev, delta: null };
    }
    this.deck = apply(this.deck, d);
    this.rev++;
    this.log.push({ delta: d, sid, reqId });
    this.acks.set(key, this.rev);
    return { duplicate: false, assignedRev: this.rev, serverRev: this.rev, delta: d };
  }
}

export class DeckSession {
  id: string;
  server: ServerDeck;
  title: string;
  threads: DeckThread[] = [];
  tokens: ShareTokens;
  access: Role = "edit";
  conns: DeckConn[] = [];
  save: ((record: DeckRecord) => void) | null = null;
  presenting = false;
  presenterSid = "";
  presentSlideId = "";
  laser: LaserState = { x: 0, y: 0, active: false };
  qaOpen = false;
  questions: QaQuestion[] = [];
  pinnedQid: string | null = null;
  qaAsks = new Map<string, number[]>();

  constructor(id: string, record?: DeckRecord | null) {
    this.id = id;
    this.title = record?.title || record?.deck?.title || "Untitled presentation";
    this.server = new ServerDeck(record?.deck || blankDeck());
    this.threads = (record?.threads || record?.deck?.threads || []).map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
    this.tokens = ensureTokens(record?.tokens);
    this.access = normalizeRole(record?.access);
    if (record) {
      this.server.rev = record.rev;
      this.server.logBase = record.rev;
    }
    this.server.deck.title = this.title;
  }

  static create(id: string, record?: DeckRecord | null, save?: (record: DeckRecord) => void): DeckSession {
    const session = new DeckSession(id, record);
    session.save = save || null;
    return session;
  }

  connect(socket: HubSocket, hello: Record<string, unknown>): DeckConn {
    const sid = typeof hello.sid === "string" && hello.sid.length < 80 ? hello.sid : "guest";
    const name = typeof hello.name === "string" && hello.name.trim() ? hello.name.trim().slice(0, 40) : "Guest";
    const token = typeof hello.token === "string" ? hello.token : typeof hello.share === "string" ? hello.share : "";
    const others = this.conns.filter((item) => item.sid !== sid).map((item) => item.color);
    const owner = hello.owner === true;
    const role: Role = owner ? "edit" : roleForToken(this.access, this.tokens, token);
    const conn: DeckConn = {
      socket,
      sid,
      name,
      color: assignColor(others, (typeof hello.pk === "string" && hello.pk.length < 40 ? hello.pk : "") || sid),
      role,
      slide: this.server.deck.slides[0]?.id || "",
      obj: null,
      ...(owner ? { owner: true } : {}),
    };
    this.conns.push(conn);
    this.pushInit(conn);
    this.send(conn, { t: "access", role: conn.role });
    this.broadcast({ t: "join", sid, name, color: conn.color, slide: conn.slide, obj: conn.obj }, conn);
    return conn;
  }

  disconnect(conn: DeckConn): void {
    this.conns = this.conns.filter((item) => item !== conn);
    this.broadcast({ t: "bye", sid: conn.sid }, null);
    if (this.presenting && conn.sid === this.presenterSid) this.endPresent();
  }

  handle(conn: DeckConn, msg: Record<string, unknown>): void {
    const t = typeof msg.t === "string" ? msg.t : "";
    if (!t) return;
    if (t === "hello") return;
    if (!conn.owner && !permitsRole(conn.role, t)) {
      this.send(conn, { t: "reject", reqId: msg.reqId ?? null, reason: rejectReason(conn.role), error: rejectReason(conn.role) });
      return;
    }
    if (t === "op") this.onOp(conn, msg);
    else if (t === "sel") {
      conn.slide = typeof msg.slide === "string" ? msg.slide : conn.slide;
      conn.obj = typeof msg.obj === "string" && msg.obj ? msg.obj : null;
      this.broadcast({ t: "sel", sid: conn.sid, name: conn.name, color: conn.color, slide: conn.slide, obj: conn.obj }, conn);
    } else if (t === "name" && typeof msg.name === "string" && msg.name.trim()) {
      conn.name = msg.name.trim().slice(0, 40);
      this.broadcast({ t: "join", sid: conn.sid, name: conn.name, color: conn.color, slide: conn.slide, obj: conn.obj }, conn);
    } else if (t === "title" && typeof msg.title === "string") {
      this.title = msg.title.slice(0, 200);
      this.server.deck.title = this.title;
      this.broadcast({ t: "title", title: this.title }, null);
      this.persist();
    } else if (t === "comment:add" || t === "thread") this.onCommentAdd(conn, msg);
    else if (t === "comment:reply" || t === "reply") this.onReply(conn, msg);
    else if (t === "comment:react" || t === "react") this.onReact(conn, msg);
    else if (t === "comment:assign" || t === "assign") this.onAssign(conn, msg);
    else if (t === "comment:resolve" || t === "resolve") this.onResolve(conn, msg);
    else if (t === "comment:edit" || t === "threadedit") this.onCommentEdit(conn, msg);
    else if (t === "comment:delete" || t === "threaddelete") this.onCommentDelete(conn, msg);
    else if (t === "present:start") this.onPresentStart(conn, msg);
    else if (t === "present:slide") this.onPresentSlide(conn, msg);
    else if (t === "present:end") this.onPresentEnd(conn);
    else if (t === "present:laser") this.onPresentLaser(conn, msg);
    else if (t === "qa:state") this.onQaState(conn, msg);
    else if (t === "qa:ask") this.onQaAsk(conn, msg);
    else if (t === "qa:vote") this.onQaVote(conn, msg);
    else if (t === "qa:pin") this.onQaPin(conn, msg);
    else if (t === "qa:unpin") this.onQaUnpin(conn);
    else if (t === "qa:dismiss") this.onQaDismiss(conn, msg);
  }

  isPresenter(conn: DeckConn): boolean {
    return this.presenting && conn.sid === this.presenterSid;
  }

  slideExists(slideId: string): boolean {
    return this.server.deck.slides.some((slide) => slide.id === slideId);
  }

  onPresentStart(conn: DeckConn, msg: Record<string, unknown>): void {
    if (conn.role !== "edit" && !conn.owner) {
      this.send(conn, { t: "reject", reason: rejectReason(conn.role), error: rejectReason(conn.role) });
      return;
    }
    if (this.presenting && this.presenterSid !== conn.sid) {
      this.send(conn, { t: "reject", reason: "already presenting" });
      return;
    }
    const slideId = typeof msg.slideId === "string" && this.slideExists(msg.slideId) ? msg.slideId : this.server.deck.slides[0]?.id || "";
    this.presenting = true;
    this.presenterSid = conn.sid;
    this.presentSlideId = slideId;
    this.laser = { x: 0, y: 0, active: false };
    this.broadcast({ t: "present:start", slideId, presenterSid: conn.sid }, null);
  }

  onPresentSlide(conn: DeckConn, msg: Record<string, unknown>): void {
    if (!this.isPresenter(conn)) {
      this.send(conn, { t: "reject", reason: "not presenting" });
      return;
    }
    const slideId = typeof msg.slideId === "string" ? msg.slideId : "";
    if (!slideId || !this.slideExists(slideId)) return;
    this.presentSlideId = slideId;
    this.broadcast({ t: "present:slide", slideId }, null);
  }

  onPresentEnd(conn: DeckConn): void {
    if (!this.isPresenter(conn) && !(conn.owner && this.presenting)) {
      this.send(conn, { t: "reject", reason: "not presenting" });
      return;
    }
    this.endPresent();
  }

  endPresent(): void {
    if (!this.presenting) return;
    this.presenting = false;
    this.presenterSid = "";
    this.presentSlideId = "";
    this.laser = { x: 0, y: 0, active: false };
    this.qaOpen = false;
    this.pinnedQid = null;
    this.broadcast({ t: "present:end" }, null);
    this.broadcast({ t: "qa:state", open: false }, null);
  }

  onPresentLaser(conn: DeckConn, msg: Record<string, unknown>): void {
    if (!this.isPresenter(conn)) {
      this.send(conn, { t: "reject", reason: "not presenting" });
      return;
    }
    const active = msg.active === true;
    const x = clamp01(typeof msg.x === "number" ? msg.x : 0);
    const y = clamp01(typeof msg.y === "number" ? msg.y : 0);
    this.laser = { x, y, active };
    this.broadcast({ t: "present:laser", x, y, active }, conn);
  }

  onQaState(conn: DeckConn, msg: Record<string, unknown>): void {
    if (!this.isPresenter(conn)) {
      this.send(conn, { t: "reject", reason: "not presenting" });
      return;
    }
    this.qaOpen = msg.open === true;
    if (!this.qaOpen) this.pinnedQid = null;
    this.broadcast({ t: "qa:state", open: this.qaOpen }, null);
  }

  onQaAsk(conn: DeckConn, msg: Record<string, unknown>): void {
    if (!this.qaOpen) {
      this.send(conn, { t: "reject", reason: "Q&A closed" });
      return;
    }
    const text = typeof msg.text === "string" ? msg.text.trim() : "";
    if (!text || text.length > QA_MAX_CHARS) {
      this.send(conn, { t: "reject", reason: "invalid question" });
      return;
    }
    const now = Date.now();
    const recent = (this.qaAsks.get(conn.sid) || []).filter((ts) => now - ts < QA_WINDOW_MS);
    if (recent.length >= QA_MAX_PER_WINDOW) {
      this.qaAsks.set(conn.sid, recent);
      this.send(conn, { t: "reject", reason: "rate limit" });
      return;
    }
    recent.push(now);
    this.qaAsks.set(conn.sid, recent);
    const question: QaQuestion = {
      id: newQid(),
      sid: conn.sid,
      name: conn.name,
      text,
      ts: now,
      votes: 0,
      voters: [],
      dismissed: false,
    };
    this.questions.push(question);
    this.broadcast({ t: "qa:ask", question: this.publicQuestion(question) }, null);
  }

  onQaVote(conn: DeckConn, msg: Record<string, unknown>): void {
    if (!this.qaOpen) {
      this.send(conn, { t: "reject", reason: "Q&A closed" });
      return;
    }
    const qid = typeof msg.qid === "string" ? msg.qid : "";
    const question = this.questions.find((item) => item.id === qid && !item.dismissed);
    if (!question) return;
    const at = question.voters.indexOf(conn.sid);
    if (at >= 0) question.voters.splice(at, 1);
    else question.voters.push(conn.sid);
    question.votes = question.voters.length;
    this.broadcast({ t: "qa:vote", qid: question.id, votes: question.votes, voters: question.voters }, null);
  }

  onQaPin(conn: DeckConn, msg: Record<string, unknown>): void {
    if (!this.isPresenter(conn)) {
      this.send(conn, { t: "reject", reason: "not presenting" });
      return;
    }
    const qid = typeof msg.qid === "string" ? msg.qid : "";
    const question = this.questions.find((item) => item.id === qid && !item.dismissed);
    if (!question) return;
    this.pinnedQid = question.id;
    this.broadcast({ t: "qa:pin", qid: question.id, text: question.text, name: question.name }, null);
  }

  onQaUnpin(conn: DeckConn): void {
    if (!this.isPresenter(conn)) {
      this.send(conn, { t: "reject", reason: "not presenting" });
      return;
    }
    this.pinnedQid = null;
    this.broadcast({ t: "qa:unpin" }, null);
  }

  onQaDismiss(conn: DeckConn, msg: Record<string, unknown>): void {
    if (!this.isPresenter(conn)) {
      this.send(conn, { t: "reject", reason: "not presenting" });
      return;
    }
    const qid = typeof msg.qid === "string" ? msg.qid : "";
    const question = this.questions.find((item) => item.id === qid);
    if (!question) return;
    question.dismissed = true;
    if (this.pinnedQid === qid) {
      this.pinnedQid = null;
      this.broadcast({ t: "qa:unpin" }, null);
    }
    this.broadcast({ t: "qa:dismiss", qid }, null);
  }

  publicQuestion(question: QaQuestion): Omit<QaQuestion, "voters"> & { voters: string[] } {
    return { ...question, voters: [...question.voters] };
  }

  presentSnapshot(): Record<string, unknown> {
    return {
      present: this.presenting
        ? { active: true, slideId: this.presentSlideId, presenterSid: this.presenterSid, laser: this.laser }
        : { active: false },
      qa: {
        open: this.qaOpen,
        pinnedQid: this.pinnedQid,
        questions: this.questions.filter((item) => !item.dismissed).map((item) => this.publicQuestion(item)),
      },
    };
  }

  onOp(conn: DeckConn, msg: Record<string, unknown>): void {
    const reqId = msg.reqId;
    const rev = msg.rev;
    const ops = Array.isArray(msg.ops) ? (msg.ops as DeckOp[]) : Array.isArray((msg.delta as DeckDelta | undefined)?.ops) ? (msg.delta as DeckDelta).ops : null;
    if (typeof reqId !== "number" || typeof rev !== "number" || !ops) {
      this.send(conn, { t: "reject", reqId: reqId ?? null, error: "bad op" });
      return;
    }
    const result = this.server.submit(conn.sid, reqId, rev, { ops, sid: conn.sid });
    if (result.error) {
      this.send(conn, { t: "reject", reqId, error: result.error, reason: result.error });
      this.pushInit(conn);
      return;
    }
    this.send(conn, { t: "ack", reqId, assignedRev: result.assignedRev, serverRev: result.serverRev, delta: result.delta });
    if (result.delta && result.assignedRev != null) {
      this.broadcast({ t: "op", sid: conn.sid, rev: result.assignedRev, delta: result.delta, ops: result.delta.ops }, conn);
      this.persist();
    }
  }

  onCommentAdd(conn: DeckConn, msg: Record<string, unknown>): void {
    const incoming = msg.thread && typeof msg.thread === "object" ? (msg.thread as Record<string, unknown>) : msg;
    const id = validId(incoming.id);
    const text = typeof incoming.text === "string" ? incoming.text.trim().slice(0, 2000) : "";
    const slide = typeof incoming.slide === "string" ? incoming.slide : typeof incoming.slideId === "string" ? incoming.slideId : "";
    if (!id || !text || !slide) return;
    const existing = this.threads.find((item) => item.id === id);
    if (existing) {
      this.broadcast({ t: "thread", thread: existing }, null);
      return;
    }
    const clean = sanitizeDeckThread({
      id,
      sid: conn.sid,
      name: conn.name,
      color: conn.color,
      text,
      ts: Date.now(),
      quote: typeof incoming.quote === "string" ? incoming.quote : "",
      resolved: false,
      replies: [],
      slide,
      obj: typeof incoming.obj === "string" ? incoming.obj : undefined,
    });
    if (!clean) return;
    this.threads.push(clean);
    this.publishThread(clean);
  }

  onCommentEdit(conn: DeckConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 2000) : "";
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || !text || thread.sid !== conn.sid) return;
    thread.text = text;
    this.publishThread(thread);
  }

  onCommentDelete(conn: DeckConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!id || !thread || thread.sid !== conn.sid) return;
    this.threads = this.threads.filter((item) => item.id !== id);
    this.broadcast({ t: "threadgone", id }, null);
    this.persist();
  }

  onReply(conn: DeckConn, msg: Record<string, unknown>): void {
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

  onResolve(conn: DeckConn, msg: Record<string, unknown>): void {
    if (!conn.owner) return;
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || typeof msg.resolved !== "boolean") return;
    thread.resolved = msg.resolved;
    this.publishThread(thread);
  }

  onAssign(conn: DeckConn, msg: Record<string, unknown>): void {
    const id = validId(msg.id);
    const thread = id ? this.threads.find((item) => item.id === id) : undefined;
    if (!thread || typeof msg.assignee !== "string") return;
    const name = msg.assignee.trim().slice(0, 40);
    if (name) thread.assignee = name;
    else delete thread.assignee;
    this.publishThread(thread);
  }

  onReact(conn: DeckConn, msg: Record<string, unknown>): void {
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

  publishThread(thread: DeckThread): void {
    this.broadcast({ t: "thread", thread }, null);
    this.persist();
  }

  replace(deck: Deck, title?: string, threads?: DeckThread[]): void {
    if (title) this.title = title.slice(0, 200);
    this.server = new ServerDeck(deck);
    this.server.deck.title = this.title;
    if (threads) this.threads = threads.map((item) => sanitizeDeckThread(item)).filter((item): item is DeckThread => !!item);
    this.persist();
    for (const conn of this.conns) this.pushInit(conn);
  }

  exportJson(guest = false): string {
    const deck = cloneDeck(this.server.deck);
    deck.title = this.title;
    if (this.threads.length) deck.threads = this.threads;
    if (guest) {
      delete deck.share;
      delete (deck as { tokens?: unknown }).tokens;
    }
    const payload: Record<string, unknown> = { kind: "feladeck-p2p", title: this.title, deck };
    if (!guest) payload.tokens = this.tokens;
    return JSON.stringify(payload);
  }

  /** Standalone guest copy: current deck with owner share and role tokens removed. */
  guestCopyJson(): string {
    return this.exportJson(true);
  }

  guestRecord(): DeckRecord {
    return stripTokens({
      title: this.title,
      rev: this.server.rev,
      deck: this.deckWithThreads(),
      threads: this.threads,
      tokens: this.tokens,
      access: this.access,
    }) as DeckRecord;
  }

  deckWithThreads(): Deck {
    const deck = cloneDeck(this.server.deck);
    deck.title = this.title;
    if (this.threads.length) deck.threads = this.threads;
    else delete deck.threads;
    return deck;
  }

  pushInit(conn: DeckConn): void {
    this.send(conn, {
      t: "init",
      rev: this.server.rev,
      deck: this.deckWithThreads(),
      title: this.title,
      role: conn.role,
      self: { sid: conn.sid, name: conn.name, color: conn.color },
      presence: this.conns.map((item) => ({ sid: item.sid, name: item.name, color: item.color, slide: item.slide, obj: item.obj })),
      threads: this.threads,
      ...this.presentSnapshot(),
      ...(conn.owner ? { tokens: this.tokens, access: this.access } : {}),
    });
  }

  persist(): void {
    this.save?.({
      title: this.title,
      rev: this.server.rev,
      deck: this.deckWithThreads(),
      threads: this.threads,
      tokens: this.tokens,
      access: this.access,
    });
  }

  send(conn: DeckConn, msg: unknown): void {
    conn.socket.send(JSON.stringify(msg));
  }

  broadcast(msg: unknown, except: DeckConn | null): void {
    const data = JSON.stringify(msg);
    for (const conn of this.conns) if (conn !== except) conn.socket.send(data);
  }
}

export function deckFromUnknown(raw: unknown): Deck {
  if (typeof raw === "string") return parseDeck(raw);
  return parseDeck(serializeDeck(raw as Deck));
}
