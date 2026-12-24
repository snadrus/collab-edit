import { secp256k1 } from "@noble/curves/secp256k1";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import { hashMessage, recoverMessageAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { type PdfSession, type PdfSignature, type Rect, newId } from "./model.ts";

export const SIGN_PURPOSE = "Approve & sign";
export const SIGN_COST = "Free — off-chain signature, no gas or transaction";
export const SIGN_MESSAGE_PREFIX = "ProvenPDF signature";
export const UPLOAD_FIRST_NOTE =
  "The unsigned base PDF will be saved to Filecoin first so this signature can record its piece CID.";
export const NO_HOST_NOTICE =
  "Saving or uploading this PDF from ProvenStorage is required to record a Filecoin piece CID before signing.";

export type SignMethod = "wallet" | "passkey";

export interface PdfSigner {
  method: SignMethod;
  address: string;
  name?: string;
  sign(message: string): Promise<string>;
}

export interface PdfHostBridge {
  ensureBasePieceCid?(baseBytes: Uint8Array): Promise<string>;
  signPasskeyMessage?(message: string): Promise<string | { signature: string; address: string; name?: string }>;
}

export interface PdfSignFields {
  baseSha256: string;
  baseLength: number;
  basePieceCid: string;
  prevSignaturesSha256: string;
  purpose: string;
  signer: string;
  timestamp: number;
}

function hostWindow(): { __pdfHost?: PdfHostBridge } {
  return globalThis as unknown as { __pdfHost?: PdfHostBridge };
}

export function pdfHost(): PdfHostBridge | null {
  return hostWindow().__pdfHost || null;
}

export function sha256HexBytes(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

export function sha256HexText(text: string): string {
  return sha256HexBytes(new TextEncoder().encode(text));
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  const rec = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec).sort()) out[key] = stable(rec[key]);
  return out;
}

/** Canonical JSON for one `/ProvenSign` payload, used in the prev-signature chain. */
export function canonicalSignature(record: PdfSignature): string {
  const copy: Record<string, unknown> = {
    id: record.id,
    signer: record.signer,
    method: record.method,
    timestamp: record.timestamp,
    contentHash: record.contentHash,
    signature: record.signature,
    purpose: record.purpose,
  };
  if (record.name) copy.name = record.name;
  if (record.basePieceCid) copy.basePieceCid = record.basePieceCid;
  if (record.baseSha256) copy.baseSha256 = record.baseSha256;
  if (typeof record.baseLength === "number") copy.baseLength = record.baseLength;
  if (record.prevSignaturesSha256) copy.prevSignaturesSha256 = record.prevSignaturesSha256;
  if (typeof record.page === "number") copy.page = record.page;
  if (record.rect) copy.rect = record.rect;
  return JSON.stringify(stable(copy));
}

export function serializeSignatureRecords(records: PdfSignature[]): string {
  if (!records.length) return "";
  return JSON.stringify(records.map((record) => JSON.parse(canonicalSignature(record)) as unknown));
}

export function prevSignaturesSha256(records: PdfSignature[]): string {
  return sha256HexText(serializeSignatureRecords(records));
}

export function pdfSignMessage(fields: PdfSignFields): string {
  return [
    SIGN_MESSAGE_PREFIX,
    "sha256:" + fields.baseSha256.toLowerCase(),
    "baseLength:" + fields.baseLength,
    "basePieceCid:" + fields.basePieceCid,
    "prevSignatures:" + fields.prevSignaturesSha256.toLowerCase(),
    "purpose:" + fields.purpose,
    "signer:" + fields.signer,
    "timestamp:" + fields.timestamp,
  ].join("\n");
}

export function signerFromPrivateKey(privateKey: Hex, method: SignMethod, name?: string): PdfSigner {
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

export function passkeySignerFromPrf(prf: Uint8Array, name?: string): PdfSigner {
  return signerFromPrivateKey(privateKeyFromPrf(prf), "passkey", name);
}

export function methodLabel(method: SignMethod): string {
  return method === "passkey" ? "Passkey" : "Wallet";
}

export function personalSignDigest(message: string): string {
  return hashMessage(message);
}

export function needsBaseUpload(session: PdfSession): boolean {
  return !session.basePieceCid;
}

export async function ensureBasePieceCid(
  session: PdfSession,
  baseBytes: Uint8Array,
  host: PdfHostBridge | null = pdfHost(),
): Promise<string> {
  if (session.basePieceCid) return session.basePieceCid;
  if (!host?.ensureBasePieceCid) throw new Error(NO_HOST_NOTICE);
  const cid = (await host.ensureBasePieceCid(baseBytes)).trim();
  if (!cid) throw new Error(NO_HOST_NOTICE);
  session.basePieceCid = cid;
  return cid;
}

export async function recoverPdfSigner(message: string, signature: string): Promise<string> {
  return recoverMessageAddress({ message, signature: signature as Hex });
}

export interface SignPdfOptions {
  purpose?: string;
  timestamp?: number;
  page?: number;
  rect?: Rect;
  name?: string;
}

export async function signPdf(
  session: PdfSession,
  baseBytes: Uint8Array,
  signer: PdfSigner,
  options: SignPdfOptions = {},
  host: PdfHostBridge | null = pdfHost(),
): Promise<PdfSignature> {
  const cid = await ensureBasePieceCid(session, baseBytes, host);
  const baseSha256 = sha256HexBytes(baseBytes);
  const baseLength = baseBytes.length;
  session.baseSha256 = baseSha256;
  session.baseLength = baseLength;
  const purpose = (options.purpose || SIGN_PURPOSE).trim() || SIGN_PURPOSE;
  const timestamp = options.timestamp ?? Date.now();
  const prev = prevSignaturesSha256(session.signatures);
  const message = pdfSignMessage({
    baseSha256,
    baseLength,
    basePieceCid: cid,
    prevSignaturesSha256: prev,
    purpose,
    signer: signer.address,
    timestamp,
  });
  const signature = await signer.sign(message);
  const stored: PdfSignature = {
    id: newId("sig"),
    signer: signer.address,
    method: signer.method,
    timestamp,
    contentHash: baseSha256,
    signature,
    purpose,
    basePieceCid: cid,
    baseSha256,
    baseLength,
    prevSignaturesSha256: prev,
    page: options.page && options.page >= 1 ? options.page : 1,
    rect: options.rect || { x: 340, y: 700, w: 196, h: 52 },
  };
  const name = options.name || signer.name;
  if (name) stored.name = name;
  return stored;
}

export function addSignature(session: PdfSession, stored: PdfSignature): PdfSession {
  session.signatures = session.signatures.filter((item) => item.id !== stored.id).concat(stored);
  return session;
}
