import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Hex } from "viem";
import { blankDeck, emptyText } from "../src/model.ts";
import {
  SIGN_COST,
  SIGN_PURPOSE,
  addSignature,
  canonicalDeck,
  deckContentHash,
  passkeySignerFromPrf,
  signDeck,
  signerFromPrivateKey,
  verifyDeck,
  verifySignature,
} from "../src/sign.ts";

const KEY_A = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const KEY_B = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;

function setTitle(deck: ReturnType<typeof blankDeck>, text: string): void {
  const obj = deck.slides[0].objects.find((item) => item.type === "text" && item.placeholder === "title");
  if (obj && obj.type === "text") obj.text = emptyText(text);
}

describe("deck signatures", () => {
  it("hashes canonical content and ignores signatures so counter-signing stays valid", async () => {
    const deck = blankDeck("Hash me");
    setTitle(deck, "Hello");
    const hash = deckContentHash(deck);
    assert.equal(hash.length, 64);
    assert.equal(canonicalDeck(deck).includes("signatures"), false);
    const wallet = signerFromPrivateKey(KEY_A, "wallet", "Ada");
    const first = await signDeck(deck, wallet, 10);
    const signed = addSignature(deck, first);
    assert.equal(deckContentHash(signed), hash);
    const passkey = signerFromPrivateKey(KEY_B, "passkey", "Bea");
    const second = await signDeck(signed, passkey, 11);
    const both = addSignature(signed, second);
    assert.equal(deckContentHash(both), hash);
    const verified = await verifyDeck(both);
    assert.equal(verified[0].status, "Valid");
    assert.equal(verified[1].status, "Valid");
    assert.equal(verified[0].stored.method, "wallet");
    assert.equal(verified[1].stored.method, "passkey");
  });

  it("signs and verifies wallet and passkey secp256k1 signatures", async () => {
    const deck = blankDeck();
    const wallet = await signDeck(deck, signerFromPrivateKey(KEY_A, "wallet"), 1);
    assert.equal(await verifySignature(deck, wallet), "Valid");
    const prf = new Uint8Array(32).fill(7);
    const passkey = await signDeck(deck, passkeySignerFromPrf(prf, "Passkey user"), 2);
    assert.equal(passkey.method, "passkey");
    assert.equal(await verifySignature(deck, passkey), "Valid");
  });

  it("detects tampering after signing", async () => {
    const deck = blankDeck();
    setTitle(deck, "Before");
    const stored = await signDeck(deck, signerFromPrivateKey(KEY_A, "wallet"), 1);
    const signed = addSignature(deck, stored);
    assert.equal(await verifySignature(signed, stored), "Valid");
    setTitle(signed, "After");
    assert.equal(await verifySignature(signed, stored), "Modified after signing");
    stored.signature = "0x" + "11".repeat(65);
    assert.equal(await verifySignature(signed, stored), "Invalid");
  });

  it("states the purpose and zero cost in plain language", () => {
    assert.equal(SIGN_PURPOSE, "Sign this deck snapshot to prove authorship and integrity");
    assert.equal(SIGN_COST, "Free — off-chain signature, no gas or transaction");
  });
});
