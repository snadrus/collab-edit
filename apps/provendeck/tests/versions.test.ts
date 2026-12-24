import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankDeck, emptyText, textPlain } from "../src/model.ts";
import { apply } from "../src/ot.ts";
import { listVersions, nameVersion, previewVersion, restoreVersion } from "../src/versions.ts";

function titleOf(deck: ReturnType<typeof blankDeck>): string {
  const obj = deck.slides[0].objects.find((item) => item.type === "text" && item.placeholder === "title");
  return obj && obj.type === "text" ? textPlain(obj.text) : "";
}

function setTitle(deck: ReturnType<typeof blankDeck>, text: string): void {
  const obj = deck.slides[0].objects.find((item) => item.type === "text" && item.placeholder === "title");
  if (obj && obj.type === "text") obj.text = emptyText(text);
}

describe("deck versions", () => {
  it("names a checkpoint with author, hash, and snapshot", () => {
    const deck = blankDeck("Pitch");
    setTitle(deck, "Hello");
    const named = nameVersion(deck, "Kickoff", "Ada", 100);
    assert.equal(named.version.name, "Kickoff");
    assert.equal(named.version.author, "Ada");
    assert.equal(named.version.at, 100);
    assert.ok(named.version.deckHash);
    assert.equal(titleOf(named.version.snapshot!), "Hello");
    assert.equal(named.deck.versions?.length, 1);
    const applied = apply(deck, [{ t: "version:name", id: named.version.id, name: "Kickoff", at: 100, author: "Ada", deckHash: named.version.deckHash, snapshot: named.version.snapshot }]);
    assert.equal(applied.versions?.[0].name, "Kickoff");
    assert.equal(titleOf(applied.versions![0].snapshot!), "Hello");
  });

  it("previews a named version without changing the live deck", () => {
    let deck = blankDeck();
    setTitle(deck, "One");
    deck = nameVersion(deck, "First", "Ada", 1).deck;
    setTitle(deck, "Two");
    const preview = previewVersion(deck, deck.versions![0].id);
    assert.ok(preview);
    assert.equal(titleOf(preview), "One");
    assert.equal(titleOf(deck), "Two");
  });

  it("restores a version, keeps history, and records a new checkpoint", () => {
    let deck = blankDeck();
    setTitle(deck, "Original");
    deck = nameVersion(deck, "Original", "Ada", 1).deck;
    const namedId = deck.versions![0].id;
    setTitle(deck, "Changed");
    const restored = restoreVersion(deck, namedId, "Ada", 50);
    assert.ok(restored);
    assert.equal(titleOf(restored.deck), "Original");
    const names = listVersions(restored.deck).map((item) => item.name);
    assert.ok(names.includes("Original"));
    assert.ok(names.includes("Before restore"));
    assert.ok(names.some((name) => name?.startsWith("Restored")));
    assert.equal(restored.deck.versions!.length, 3);
    assert.equal(titleOf(deck), "Changed");
  });
});
