/** Editors-only dot voting helpers. Hub enforcement lives in board-hub; this module is shared with the UI. */

import {
  type Board,
  type BoardObject,
  type Id,
  type VoteSession,
  ballotKey,
  findObject,
  newId,
  objectsInFrame,
  sanitizeVoteSession,
} from "./model.ts";

export const DEFAULT_VOTE_BUDGET = 3;

export type { VoteSession };

export function voteSessionsOf(board: Board): VoteSession[] {
  return board.voteSessions ? [...board.voteSessions] : [];
}

export function openVote(board: Board): VoteSession | null {
  return voteSessionsOf(board).find((session) => session.state === "open") || null;
}

export function latestVote(board: Board): VoteSession | null {
  const list = voteSessionsOf(board);
  return list.length ? list[list.length - 1]! : null;
}

export function findVote(board: Board, id: string): VoteSession | undefined {
  return voteSessionsOf(board).find((session) => session.id === id);
}

export function clampBudget(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : DEFAULT_VOTE_BUDGET;
  return Math.min(99, Math.max(1, n || DEFAULT_VOTE_BUDGET));
}

export function makeVoteSession(opts: {
  by: string;
  budget?: number;
  scope?: string;
  anonymous?: boolean;
  id?: string;
  startedAt?: number;
}): VoteSession {
  const session: VoteSession = {
    id: opts.id || newId("vote"),
    by: (opts.by || "guest").slice(0, 80),
    budget: clampBudget(opts.budget ?? DEFAULT_VOTE_BUDGET),
    state: "open",
    anonymous: opts.anonymous === true,
    startedAt: opts.startedAt ?? Date.now(),
  };
  if (opts.scope) session.scope = opts.scope.slice(0, 80);
  return session;
}

export function eligibleForVote(board: Board, obj: BoardObject, session: VoteSession): boolean {
  if (obj.type === "connector" || obj.type === "stroke") return false;
  if (!session.scope) return obj.type !== "frame";
  if (obj.id === session.scope) return false;
  return obj.frameId === session.scope;
}

export function eligibleObjects(board: Board, session: VoteSession): BoardObject[] {
  if (session.scope) {
    const frame = findObject(board, session.scope);
    if (!frame || frame.type !== "frame") return [];
    return objectsInFrame(board, session.scope).filter((obj) => eligibleForVote(board, obj, session));
  }
  return board.objects.filter((obj) => eligibleForVote(board, obj, session));
}

export function voterDotsOn(obj: BoardObject, voteId: string, voterSid: string): number {
  return obj.votes?.[ballotKey(voteId, voterSid)] || 0;
}

export function voterDotsUsed(board: Board, voteId: string, voterSid: string): number {
  let total = 0;
  const key = ballotKey(voteId, voterSid);
  for (const obj of board.objects) total += obj.votes?.[key] || 0;
  return total;
}

export function remainingDots(board: Board, session: VoteSession, voterSid: string): number {
  return Math.max(0, session.budget - voterDotsUsed(board, session.id, voterSid));
}

export function objectVoteTotal(obj: BoardObject, voteId: string): number {
  if (!obj.votes) return 0;
  const prefix = "v." + voteId + ":";
  let total = 0;
  for (const [key, value] of Object.entries(obj.votes)) {
    if (key === "v." + voteId || key.startsWith(prefix)) total += value;
  }
  return total;
}

export function voteResults(board: Board, session: VoteSession): { obj: BoardObject; votes: number }[] {
  return eligibleObjects(board, session)
    .map((obj) => ({ obj, votes: objectVoteTotal(obj, session.id) }))
    .sort((a, b) => b.votes - a.votes || a.obj.id.localeCompare(b.obj.id));
}

export function topVotedIds(board: Board, session: VoteSession): string[] {
  const ranked = voteResults(board, session);
  const top = ranked[0]?.votes || 0;
  if (top <= 0) return [];
  return ranked.filter((row) => row.votes === top).map((row) => row.obj.id);
}

export function votersOn(obj: BoardObject, voteId: string): { sid: string; dots: number }[] {
  if (!obj.votes) return [];
  const prefix = "v." + voteId + ":";
  const rows: { sid: string; dots: number }[] = [];
  for (const [key, dots] of Object.entries(obj.votes)) {
    if (!key.startsWith(prefix) || dots <= 0) continue;
    rows.push({ sid: key.slice(prefix.length), dots });
  }
  return rows.sort((a, b) => b.dots - a.dots || a.sid.localeCompare(b.sid));
}

export function startVote(
  board: Board,
  opts: { by: string; budget?: number; scope?: string; anonymous?: boolean; id?: string },
): { ok: true; session: VoteSession } | { ok: false; error: string } {
  if (openVote(board)) return { ok: false, error: "vote already open" };
  if (opts.scope) {
    const frame = findObject(board, opts.scope);
    if (!frame || frame.type !== "frame") return { ok: false, error: "missing frame" };
  }
  const session = makeVoteSession(opts);
  board.voteSessions = [...voteSessionsOf(board), session];
  return { ok: true, session };
}

export function castVote(
  board: Board,
  voterSid: string,
  msg: { id: string; obj: string; dots: number },
): { ok: true; session: VoteSession; dots: number } | { ok: false; error: string } {
  const session = findVote(board, msg.id);
  if (!session) return { ok: false, error: "missing vote" };
  if (session.state !== "open") return { ok: false, error: "vote closed" };
  const obj = findObject(board, msg.obj);
  if (!obj) return { ok: false, error: "missing object" };
  if (!eligibleForVote(board, obj, session)) return { ok: false, error: "outside vote scope" };
  const next = typeof msg.dots === "number" && Number.isFinite(msg.dots) ? Math.max(0, Math.floor(msg.dots)) : NaN;
  if (!Number.isFinite(next)) return { ok: false, error: "bad dots" };
  const key = ballotKey(session.id, voterSid);
  const prev = obj.votes?.[key] || 0;
  const used = voterDotsUsed(board, session.id, voterSid) - prev + next;
  if (used > session.budget) return { ok: false, error: "vote budget exceeded" };
  const votes = { ...(obj.votes || {}) };
  if (next > 0) votes[key] = next;
  else delete votes[key];
  if (Object.keys(votes).length) obj.votes = votes;
  else delete obj.votes;
  return { ok: true, session, dots: next };
}

export function endVote(board: Board, id: string, now = Date.now()): { ok: true; session: VoteSession } | { ok: false; error: string } {
  const session = findVote(board, id);
  if (!session) return { ok: false, error: "missing vote" };
  if (session.state !== "open") return { ok: false, error: "vote closed" };
  session.state = "ended";
  session.endedAt = now;
  board.voteSessions = voteSessionsOf(board).map((item) => (item.id === id ? session : item));
  return { ok: true, session };
}

export function parseVoteSessions(input: unknown): VoteSession[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: VoteSession[] = [];
  for (const item of input) {
    const session = sanitizeVoteSession(item);
    if (!session || seen.has(session.id)) continue;
    seen.add(session.id);
    out.push(session);
  }
  return out;
}

export function objectLabel(obj: BoardObject): string {
  if (obj.type === "sticky" || obj.type === "shape" || obj.type === "text") return obj.text.trim() || obj.type;
  if (obj.type === "frame") return obj.title;
  if (obj.type === "image") return obj.alt || "Image";
  return obj.type;
}

export type { Id };
