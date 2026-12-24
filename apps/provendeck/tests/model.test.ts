import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DECK_H,
  DECK_W,
  applyLayout,
  blankDeck,
  parseDeck,
  parseDeckFile,
  serializeDeck,
  templateDeck,
  textPlain,
  validateDeck,
} from "../src/model.ts";

describe("deck model", () => {
  it("blank deck matches the .psdeck v1 schema", () => {
    const deck = blankDeck("Notes");
    assert.equal(deck.v, 1);
    assert.equal(deck.type, "deck");
    assert.equal(deck.title, "Notes");
    assert.deepEqual(deck.size, { w: DECK_W, h: DECK_H });
    assert.equal(deck.size.w, 1280);
    assert.equal(deck.size.h, 720);
    assert.equal(deck.slides.length, 1);
    assert.equal(deck.slides[0].layout, "title-body");
    const title = deck.slides[0].objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    const body = deck.slides[0].objects.find((obj) => obj.type === "text" && obj.placeholder === "body");
    assert.ok(title && title.type === "text");
    assert.ok(body && body.type === "text");
    assert.equal(textPlain(title.text), "");
    const checked = validateDeck(deck);
    assert.equal(checked.ok, true);
  });

  it("round-trips JSON and rejects a bad payload", () => {
    const deck = blankDeck();
    deck.comments = [{ id: "c1", slideId: deck.slides[0].id, text: "Nice" }];
    deck.versions = [{ id: "v1", name: "Draft", at: 1 }];
    deck.contentCid = "bafydeck";
    deck.share = { role: "edit" };
    const again = parseDeck(serializeDeck(deck));
    assert.equal(again.title, deck.title);
    assert.equal(again.contentCid, "bafydeck");
    assert.equal(validateDeck({ v: 1, type: "deck" }).ok, false);
    assert.equal(validateDeck({ ...deck, size: { w: 800, h: 600 } }).ok, false);
    assert.equal(validateDeck({ ...deck, size: { w: 960, h: 720 } }).ok, true);
    assert.equal(validateDeck({ ...deck, slides: [] }).ok, false);
  });

  it("opens a native .psdeck or a p2p wrapper", () => {
    const deck = blankDeck("Pitch");
    assert.equal(parseDeckFile(serializeDeck(deck)).title, "Pitch");
    assert.equal(parseDeckFile(JSON.stringify({ kind: "feladeck-p2p", title: "Shared", deck })).title, "Shared");
  });

  it("templates include Blank, Title and body, and Pitch", () => {
    const blank = templateDeck("Blank");
    assert.equal(blank.slides[0].layout, "blank");
    assert.equal(blank.slides[0].objects.length, 0);
    const body = templateDeck("Title and body");
    assert.equal(body.slides[0].layout, "title-body");
    const pitch = templateDeck("Pitch");
    assert.equal(pitch.title, "Pitch");
    assert.ok(pitch.slides.length >= 4);
    assert.equal(pitch.slides[0].layout, "title");
    const heading = pitch.slides[0].objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    assert.ok(heading && heading.type === "text");
    assert.equal(textPlain(heading.text), "Company name");
    assert.equal(validateDeck(pitch).ok, true);
  });

  it("layout switch keeps matching placeholder text", () => {
    const slide = blankDeck().slides[0];
    const title = slide.objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    const body = slide.objects.find((obj) => obj.type === "text" && obj.placeholder === "body");
    assert.ok(title && title.type === "text" && body && body.type === "text");
    title.text = { text: "Hello\n", runs: [{ n: 6, s: { h: "normal", align: "left" } }] };
    body.text = { text: "World\n", runs: [{ n: 6, s: { h: "normal", align: "left" } }] };
    const next = applyLayout(slide, "two-col");
    assert.equal(next.layout, "two-col");
    const keptTitle = next.objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    const left = next.objects.find((obj) => obj.type === "text" && obj.placeholder === "left");
    assert.ok(keptTitle && keptTitle.type === "text");
    assert.equal(textPlain(keptTitle.text), "Hello");
    assert.ok(left && left.type === "text");
    const leftover = next.objects.find((obj) => obj.type === "text" && !obj.placeholder && textPlain(obj.text) === "World");
    assert.ok(leftover);
    const back = applyLayout(slide, "title");
    const keptTitleOnly = back.objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    assert.ok(keptTitleOnly && keptTitleOnly.type === "text");
    assert.equal(textPlain(keptTitleOnly.text), "Hello");
  });

  it("accepts shape, image, table, grid, and sig objects", () => {
    const deck = blankDeck();
    const slide = deck.slides[0];
    slide.objects.push(
      { type: "shape", id: "r1", shape: "rect", x: 10, y: 10, w: 80, h: 40, z: 9, fill: "#fbbc04", stroke: "#202124", strokeW: 2 },
      { type: "image", id: "i1", src: "data:image/png;base64,aaa", alt: "dot", x: 20, y: 20, w: 40, h: 40, z: 10 },
      { type: "table", id: "t1", rows: 2, cols: 2, cells: { "0,0": blankDeck().slides[0].notes! }, x: 30, y: 30, w: 200, h: 80, z: 11 },
      { type: "grid", id: "g1", embed: { sheet: "Sheet1" }, x: 40, y: 40, w: 200, h: 80, z: 12 },
      { type: "sig", id: "s1", signature: { purpose: "I approve" }, x: 50, y: 50, w: 160, h: 48, z: 13 },
    );
    assert.equal(validateDeck(deck).ok, true);
  });
});
