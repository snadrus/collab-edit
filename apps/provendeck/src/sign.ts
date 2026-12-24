import { secp256k1 } from "@noble/curves/secp256k1";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import { hashMessage, recoverMessageAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { type Deck, type DeckSignature, type SignMethod, cloneDeck, newId } from "./model.ts";

export const SIGN_PURPOSE = "Sign this deck snapshot to prove authorship and integrity";
export const SIGN_COST = "Free — off-chain signature, no gas or transaction";
export const SIGN_MESSAGE_PREFIX = "ProvenDeck snapshot";

export interface DeckSigner {
  method: SignMethod;
  address: string;
  name?: string;
  sign(message: string): Promise<string>;
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  const rec = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec).sort()) out[key] = stable(rec[key]);
  return out;
}

/** Canonical deck JSON with signatures (and version history) removed. */
export function canonicalDeck(deck: Deck): string {
  const copy = cloneDeck(deck);
  delete copy.signatures;
  delete copy.versions;
  copy.slides = copy.slides.map((slide) => ({
    ...slide,
    objects: [...slide.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id)),
  }));
  return JSON.stringify(stable(copy));
}

export function deckContentHash(deck: Deck): string {
  return bytesToHex(sha256(new TextEncoder().encode(canonicalDeck(deck))));
}

export function deckSignMessage(hash: string): string {
  return SIGN_MESSAGE_PREFIX + "\nsha256:" + hash.toLowerCase();
}

export function signerFromPrivateKey(privateKey: Hex, method: SignMethod, name?: string): DeckSigner {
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

export function passkeySignerFromPrf(prf: Uint8Array, name?: string): DeckSigner {
  return signerFromPrivateKey(privateKeyFromPrf(prf), "passkey", name);
}

export async function signDeck(deck: Deck, signer: DeckSigner, at = Date.now()): Promise<DeckSignature> {
  const contentHash = deckContentHash(deck);
  const signature = await signer.sign(deckSignMessage(contentHash));
  return {
    id: newId("sig"),
    signer: signer.address,
    ...(signer.name ? { name: signer.name } : {}),
    method: signer.method,
    timestamp: at,
    contentHash,
    signature,
    purpose: SIGN_PURPOSE,
  };
}

export async function verifySignature(deck: Deck, stored: DeckSignature): Promise<"Valid" | "Modified after signing" | "Invalid"> {
  const current = deckContentHash(deck);
  let recovered = "";
  try {
    recovered = await recoverMessageAddress({
      message: deckSignMessage(stored.contentHash),
      signature: stored.signature as Hex,
    });
  } catch {
    return "Invalid";
  }
  if (recovered.toLowerCase() !== stored.signer.toLowerCase()) return "Invalid";
  if (stored.contentHash.toLowerCase() !== current.toLowerCase()) return "Modified after signing";
  return "Valid";
}

export async function verifyDeck(deck: Deck): Promise<{ stored: DeckSignature; status: "Valid" | "Modified after signing" | "Invalid" }[]> {
  const rows = deck.signatures || [];
  const out: { stored: DeckSignature; status: "Valid" | "Modified after signing" | "Invalid" }[] = [];
  for (const stored of rows) out.push({ stored, status: await verifySignature(deck, stored) });
  return out;
}

export function deckSignState(results: { status: string }[]): "unsigned" | "valid" | "modified" | "invalid" {
  if (!results.length) return "unsigned";
  if (results.some((row) => row.status === "Valid") && results.every((row) => row.status === "Valid" || row.status === "Invalid")) {
    if (results.some((row) => row.status === "Valid")) return "valid";
  }
  if (results.some((row) => row.status === "Modified after signing")) return "modified";
  if (results.some((row) => row.status === "Valid")) return "valid";
  return "invalid";
}

export function methodLabel(method: SignMethod): string {
  return method === "passkey" ? "Passkey" : "Wallet";
}

/** Ethereum personal_sign digest, exported for tests. */
export function personalSignDigest(message: string): string {
  return hashMessage(message);
}

export function addSignature(deck: Deck, stored: DeckSignature): Deck {
  const next = cloneDeck(deck);
  next.signatures = [...(next.signatures || []), stored];
  return next;
}
