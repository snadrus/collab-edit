import { recoverMessageAddress, type Hex } from "viem";
import { type Board, type BoardFreeze } from "./model.ts";
import { boardContentHash, freezeMessage, parseFreezeMessage } from "./freeze.ts";

export type FreezeStatus = "Valid" | "Modified after signing" | "Invalid";

export interface FreezeVerifyRow {
  stored: BoardFreeze;
  status: FreezeStatus;
}

function sameAddr(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export async function verifyFreeze(board: Board, stored: BoardFreeze): Promise<FreezeStatus> {
  if (!stored.pieceCid || !stored.pieceCid.trim()) return "Invalid";
  const parsed = parseFreezeMessage(stored.message);
  if (!parsed) return "Invalid";
  if (parsed.pieceCid !== stored.pieceCid) return "Invalid";
  if (parsed.contentHash.toLowerCase() !== stored.contentHash.toLowerCase()) return "Invalid";
  if (parsed.purpose !== stored.purpose) return "Invalid";
  if (!sameAddr(parsed.signer, stored.signer)) return "Invalid";
  if (parsed.timestamp !== stored.timestamp) return "Invalid";

  const expected = freezeMessage({
    contentHash: stored.contentHash,
    pieceCid: stored.pieceCid,
    purpose: stored.purpose,
    signer: stored.signer,
    timestamp: stored.timestamp,
  });
  if (stored.message !== expected) return "Invalid";

  let recovered = "";
  try {
    recovered = await recoverMessageAddress({ message: stored.message, signature: stored.signature as Hex });
  } catch {
    return "Invalid";
  }
  if (!sameAddr(recovered, stored.signer)) return "Invalid";

  const snapshotHash = boardContentHash(stored.snapshot);
  if (snapshotHash.toLowerCase() !== stored.contentHash.toLowerCase()) return "Invalid";

  const current = boardContentHash(board);
  if (current.toLowerCase() !== stored.contentHash.toLowerCase()) return "Modified after signing";
  return "Valid";
}

export async function verifyBoardFreezes(board: Board): Promise<FreezeVerifyRow[]> {
  const rows = board.freezes || [];
  const out: FreezeVerifyRow[] = [];
  for (const stored of rows) out.push({ stored, status: await verifyFreeze(board, stored) });
  return out;
}

export async function latestFreezeStatus(board: Board): Promise<FreezeStatus | ""> {
  const rows = await verifyBoardFreezes(board);
  if (!rows.length) return "";
  return rows[rows.length - 1]!.status;
}
