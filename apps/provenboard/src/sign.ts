import { secp256k1 } from "@noble/curves/secp256k1";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import { hashMessage, recoverMessageAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  type Board,
  type BoardFreeze,
  type FreezeMethod,
  serializeBoard,
} from "./model.ts";
import {
  FREEZE_PURPOSE,
  NO_HOST_NOTICE,
  boardContentHash,
  freezeMessage,
  freezeSnapshot,
  newFreezeId,
} from "./freeze.ts";

export { FREEZE_COST, FREEZE_PURPOSE, NO_HOST_NOTICE, UPLOAD_FIRST_NOTE } from "./freeze.ts";
export type { FreezeMethod };

export const PASSKEY_RP_ID = "scionbase.ai";
export const OPS_CHANNEL = "fifolders-ops";

export interface BoardSigner {
  method: FreezeMethod;
  address: string;
  name?: string;
  sign(message: string): Promise<string>;
}

export interface BoardHostBridge {
  ensureBoardPieceCid?(bytes: Uint8Array): Promise<string>;
  passkeyAddress?(): Promise<string> | string;
  passkeyName?: string;
  signPasskeyMessage?(message: string): Promise<string | { signature: string; address: string; name?: string }>;
}

function hostWindow(): { __boardHost?: BoardHostBridge } {
  return globalThis as unknown as { __boardHost?: BoardHostBridge };
}

export function boardHost(): BoardHostBridge | null {
  return hostWindow().__boardHost || null;
}

function nonce(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function askBoardHost(op: string, extra: Record<string, unknown>, timeoutMs = 8000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel(OPS_CHANNEL);
    } catch {
      reject(new Error(NO_HOST_NOTICE));
      return;
    }
    const id = nonce();
    const done = (err: Error | null, value?: Record<string, unknown>) => {
      window.clearTimeout(timer);
      channel.close();
      if (err) reject(err);
      else resolve(value || {});
    };
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.boardHost !== op || data.nonce !== id) return;
      if (typeof data.error === "string" && data.error) done(new Error(data.error));
      else done(null, data);
    };
    channel.postMessage({ boardHost: op, nonce: id, ...extra });
    const timer = window.setTimeout(() => done(new Error(NO_HOST_NOTICE)), timeoutMs);
  });
}

export function channelBoardHost(): BoardHostBridge {
  return {
    async ensureBoardPieceCid(bytes: Uint8Array) {
      const reply = await askBoardHost("ensure-board", { bytes });
      return typeof reply.pieceCid === "string" ? reply.pieceCid : "";
    },
    async passkeyAddress() {
      const reply = await askBoardHost("passkey-address", {});
      return typeof reply.address === "string" ? reply.address : "";
    },
    async signPasskeyMessage(message: string) {
      const reply = await askBoardHost("passkey-sign", { message });
      const signature = typeof reply.signature === "string" ? reply.signature : "";
      const address = typeof reply.address === "string" ? reply.address : "";
      const name = typeof reply.name === "string" ? reply.name : undefined;
      return { signature, address, name };
    },
  };
}

export function resolveBoardHost(injected: BoardHostBridge | null = boardHost()): BoardHostBridge | null {
  if (injected?.ensureBoardPieceCid) return injected;
  if (typeof BroadcastChannel === "undefined") return injected;
  return channelBoardHost();
}

export function signerFromPrivateKey(privateKey: Hex, method: FreezeMethod, name?: string): BoardSigner {
  const account = privateKeyToAccount(privateKey);
  return {
    method,
    address: account.address,
    name,
    async sign(message: string) {
      return account.signMessage({ message });
    },
  };
}

/** Map a ProvenStorage passkey PRF secret onto a secp256k1 signer. */
export function privateKeyFromPrf(prf: Uint8Array): Hex {
  let seed = prf;
  for (let i = 0; i < 8; i++) {
    const hash = sha256(seed);
    if (secp256k1.utils.isValidSecretKey(hash)) return ("0x" + bytesToHex(hash)) as Hex;
    seed = hash;
  }
  throw new Error("Could not derive a passkey signer");
}

export function passkeySignerFromPrf(prf: Uint8Array, name?: string): BoardSigner {
  return signerFromPrivateKey(privateKeyFromPrf(prf), "passkey", name);
}

export function methodLabel(method: FreezeMethod): string {
  return method === "passkey" ? "Passkey" : "Wallet";
}

export function personalSignDigest(message: string): string {
  return hashMessage(message);
}

export async function recoverFreezeSigner(message: string, signature: string): Promise<string> {
  return recoverMessageAddress({ message, signature: signature as Hex });
}

export function boardBytes(board: Board): Uint8Array {
  return new TextEncoder().encode(serializeBoard(board));
}

export async function ensureBoardPieceCid(
  board: Board,
  host: BoardHostBridge | null = resolveBoardHost(),
): Promise<string> {
  if (!host?.ensureBoardPieceCid) throw new Error(NO_HOST_NOTICE);
  const cid = (await host.ensureBoardPieceCid(boardBytes(board))).trim();
  if (!cid) throw new Error(NO_HOST_NOTICE);
  board.pieceCid = cid;
  return cid;
}

export interface FreezeBoardOptions {
  purpose?: string;
  timestamp?: number;
  name?: string;
}

export async function freezeBoard(
  board: Board,
  signer: BoardSigner,
  options: FreezeBoardOptions = {},
  host: BoardHostBridge | null = resolveBoardHost(),
): Promise<BoardFreeze> {
  const cid = await ensureBoardPieceCid(board, host);
  const snapshot = freezeSnapshot(board);
  const contentHash = boardContentHash(snapshot);
  const purpose = (options.purpose || FREEZE_PURPOSE).trim() || FREEZE_PURPOSE;
  const timestamp = options.timestamp ?? Date.now();
  const message = freezeMessage({
    contentHash,
    pieceCid: cid,
    purpose,
    signer: signer.address,
    timestamp,
  });
  const signature = await signer.sign(message);
  const stored: BoardFreeze = {
    id: newFreezeId(),
    signer: signer.address,
    method: signer.method,
    timestamp,
    purpose,
    contentHash,
    pieceCid: cid,
    message,
    signature,
    snapshot,
  };
  const name = options.name || signer.name;
  if (name) stored.name = name;
  return stored;
}

export function addFreeze(board: Board, stored: BoardFreeze): Board {
  board.freezes = [...(board.freezes || []).filter((item) => item.id !== stored.id), stored];
  board.pieceCid = stored.pieceCid;
  return board;
}
