/** Canonical ProvenBoard freeze payload: title + objects, ephemeral and vote state removed. */

import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import {
  type Board,
  type BoardFreeze,
  type BoardObject,
  type BoardSnapshot,
  cloneBoard,
  newId,
  sanitizeBoard,
  sanitizeSnapshot,
} from "./model.ts";

export const FREEZE_PURPOSE = "Freeze this board design";
export const FREEZE_COST = "Free — off-chain signature, no gas or transaction";
export const FREEZE_MESSAGE_PREFIX = "ProvenBoard freeze";
export const UPLOAD_FIRST_NOTE =
  "This board will be saved to ProvenStorage first so the freeze can record its Filecoin PieceCID before signing.";
export const NO_HOST_NOTICE =
  "Saving to ProvenStorage is required to record a Filecoin PieceCID before signing.";

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  const rec = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec).sort()) {
    if (rec[key] === undefined) continue;
    out[key] = stable(rec[key]);
  }
  return out;
}

function objectsForFreeze(objects: BoardObject[]): BoardObject[] {
  return objects.map((obj) => {
    if (!obj.votes) return obj;
    const copy = { ...obj };
    delete copy.votes;
    return copy;
  });
}

/** Snapshot of the signed design: title and objects only. */
export function freezeSnapshot(board: Board): BoardSnapshot {
  const clean = sanitizeBoard(board);
  const objects = objectsForFreeze([...clean.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id)));
  return { title: clean.title, objects };
}

/**
 * Canonical JSON for the freeze hash.
 * Keys sorted; objects sorted by z then id.
 * Included: title and objects (geometry, text, style, frame membership, connector ends).
 * Excluded: freezes, threads, votes and vote sessions, pieceCid, lockedByOwner, share/role tokens, camera.
 */
export function canonicalFreeze(board: Board | BoardSnapshot): string {
  const snapshot = "objects" in board && "title" in board && !("v" in board)
    ? sanitizeSnapshot(board) || { title: "Untitled board", objects: [] }
    : freezeSnapshot(board as Board);
  const objects = objectsForFreeze([...snapshot.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id)));
  return JSON.stringify(stable({ title: snapshot.title, objects }));
}

export function boardContentHash(board: Board | BoardSnapshot): string {
  return bytesToHex(sha256(new TextEncoder().encode(canonicalFreeze(board))));
}

export interface FreezeMessageFields {
  contentHash: string;
  pieceCid: string;
  purpose: string;
  signer: string;
  timestamp: number;
}

export function freezeMessage(fields: FreezeMessageFields): string {
  return [
    FREEZE_MESSAGE_PREFIX,
    "sha256:" + fields.contentHash.toLowerCase(),
    "pieceCid:" + fields.pieceCid,
    "purpose:" + fields.purpose,
    "signer:" + fields.signer,
    "timestamp:" + fields.timestamp,
  ].join("\n");
}

export function parseFreezeMessage(message: string): FreezeMessageFields | null {
  const lines = message.split("\n");
  if (lines.length !== 6) return null;
  if (lines[0] !== FREEZE_MESSAGE_PREFIX) return null;
  if (!lines[1].startsWith("sha256:")) return null;
  if (!lines[2].startsWith("pieceCid:")) return null;
  if (!lines[3].startsWith("purpose:")) return null;
  if (!lines[4].startsWith("signer:")) return null;
  if (!lines[5].startsWith("timestamp:")) return null;
  const timestamp = Number(lines[5].slice("timestamp:".length));
  if (!Number.isFinite(timestamp)) return null;
  return {
    contentHash: lines[1].slice("sha256:".length),
    pieceCid: lines[2].slice("pieceCid:".length),
    purpose: lines[3].slice("purpose:".length),
    signer: lines[4].slice("signer:".length),
    timestamp,
  };
}

export function snapshotBoard(board: Board, snapshot: BoardSnapshot): Board {
  const next = cloneBoard(board);
  next.title = snapshot.title;
  next.objects = snapshot.objects.map((obj) => {
    const copy = { ...obj };
    delete copy.votes;
    return copy;
  });
  return sanitizeBoard(next);
}

export function latestFreeze(board: Board): BoardFreeze | null {
  const rows = board.freezes || [];
  return rows.length ? rows[rows.length - 1]! : null;
}

export function findFreeze(board: Board, id: string): BoardFreeze | undefined {
  return (board.freezes || []).find((item) => item.id === id);
}

export function newFreezeId(): string {
  return newId("frz");
}
