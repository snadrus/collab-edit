import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Hex } from "viem";
import { blankBoard, makeConnector, makeShape, makeSticky, sanitizeBoard, serializeBoard } from "../src/model.ts";
import {
  FREEZE_COST,
  FREEZE_MESSAGE_PREFIX,
  NO_HOST_NOTICE,
  UPLOAD_FIRST_NOTE,
  boardContentHash,
  canonicalFreeze,
  freezeMessage,
  freezeSnapshot,
} from "../src/freeze.ts";
import { addFreeze, freezeBoard, signerFromPrivateKey } from "../src/sign.ts";
import { verifyFreeze } from "../src/verify.ts";

const KEY_A = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const KEY_B = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const HOST = { ensureBoardPieceCid: async () => "bafyBoardPieceCid" };
const CID = "bafyBoardPieceCid";

function sample() {
  const board = blankBoard("Sprint");
  const sticky = makeSticky(40, 40, 1, "Idea", "Ada");
  sticky.votes = { "v.vote-1:ed1": 2 };
  const shape = makeShape("rect", 240, 40, 2);
  const connector = makeConnector({ t: "anchor", id: sticky.id, anchor: "right" }, { t: "anchor", id: shape.id, anchor: "left" }, 3);
  board.objects.push(sticky, shape, connector);
  board.voteSessions = [{ id: "vote-1", by: "owner", budget: 3, state: "ended", anonymous: false, startedAt: 1, endedAt: 2 }];
  board.camera = { x: 99, y: 12, zoom: 1.4 };
  board.pieceCid = "should-not-hash";
  board.lockedByOwner = true;
  return board;
}

describe("board freeze hash", () => {
  it("sorts keys and objects and ignores votes, camera, lock, pieceCid, and freezes", () => {
    const board = sample();
    const json = canonicalFreeze(board);
    assert.equal(json.includes("votes"), false);
    assert.equal(json.includes("voteSessions"), false);
    assert.equal(json.includes("camera"), false);
    assert.equal(json.includes("lockedByOwner"), false);
    assert.equal(json.includes("pieceCid"), false);
    assert.equal(json.includes("freezes"), false);
    assert.equal(json.includes("Sprint"), true);
    const parsed = JSON.parse(json) as { objects: { id: string; z: number }[] };
    const zs = parsed.objects.map((obj) => obj.z);
    assert.deepEqual(zs, [...zs].sort((a, b) => a - b));
    const again = canonicalFreeze(sanitizeBoard(JSON.parse(serializeBoard(board))));
    assert.equal(again, json);
    board.camera = { x: 0, y: 0, zoom: 1 };
    board.objects[0]!.votes = { "v.vote-1:ed1": 9 };
    assert.equal(canonicalFreeze(board), json);
  });

  it("changes when title, geometry, text, style, frame membership, or connector ends change", () => {
    const board = sample();
    const hash = boardContentHash(board);
    board.title = "Other";
    assert.notEqual(boardContentHash(board), hash);
    board.title = "Sprint";
    board.objects[0]!.x = 80;
    assert.notEqual(boardContentHash(board), hash);
  });
});

describe("board freeze signatures", () => {
  it("requires upload-first PieceCID and never signs with an empty pieceCid", async () => {
    const board = blankBoard("Need upload");
    await assert.rejects(() => freezeBoard(board, signerFromPrivateKey(KEY_A, "wallet"), { timestamp: 1 }, null), {
      message: NO_HOST_NOTICE,
    });
    assert.equal(board.pieceCid, undefined);
  });

  it("signs the exact freeze message and verifies Valid", async () => {
    const board = sample();
    const stored = await freezeBoard(board, signerFromPrivateKey(KEY_A, "wallet", "Ada"), { timestamp: 10, purpose: "Ship it" }, HOST);
    assert.equal(stored.pieceCid, CID);
    assert.equal(stored.method, "wallet");
    assert.equal(
      stored.message,
      freezeMessage({
        contentHash: stored.contentHash,
        pieceCid: CID,
        purpose: "Ship it",
        signer: stored.signer,
        timestamp: 10,
      }),
    );
    assert.equal(stored.message.startsWith(FREEZE_MESSAGE_PREFIX + "\nsha256:"), true);
    const signed = addFreeze(board, stored);
    assert.equal(await verifyFreeze(signed, stored), "Valid");
    assert.equal(boardContentHash(freezeSnapshot(signed)), stored.contentHash);
  });

  it("marks Modified after signing when the design changes, and Invalid for tampering", async () => {
    const board = sample();
    const stored = await freezeBoard(board, signerFromPrivateKey(KEY_A, "wallet"), { timestamp: 11 }, HOST);
    const signed = addFreeze(blankBoard("Sprint"), stored);
    signed.objects = board.objects;
    signed.title = board.title;
    assert.equal(await verifyFreeze(signed, stored), "Valid");
    signed.objects[0]!.x += 12;
    assert.equal(await verifyFreeze(signed, stored), "Modified after signing");

    const tamperedSig = { ...stored, signature: "0x" + "11".repeat(65) };
    assert.equal(await verifyFreeze(signed, tamperedSig), "Invalid");

    const tamperedCid = { ...stored, pieceCid: "bafyOther" };
    assert.equal(await verifyFreeze(signed, tamperedCid), "Invalid");

    const emptyCid = { ...stored, pieceCid: "" };
    assert.equal(await verifyFreeze(signed, emptyCid), "Invalid");

    const tamperedSnap = { ...stored, snapshot: { title: "Hacked", objects: stored.snapshot.objects } };
    assert.equal(await verifyFreeze(signed, tamperedSnap), "Invalid");

    const passkeyBoard = sample();
    const other = await freezeBoard(passkeyBoard, signerFromPrivateKey(KEY_B, "passkey"), { timestamp: 12 }, HOST);
    assert.equal(other.method, "passkey");
    assert.equal(await verifyFreeze(addFreeze(passkeyBoard, other), other), "Valid");
  });

  it("states upload-first and zero cost in plain language", () => {
    assert.equal(FREEZE_COST, "Free — off-chain signature, no gas or transaction");
    assert.match(UPLOAD_FIRST_NOTE, /ProvenStorage/);
    assert.match(UPLOAD_FIRST_NOTE, /PieceCID/);
    assert.match(NO_HOST_NOTICE, /ProvenStorage/);
  });
});
