import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { restoreDoc } from "../../../src/shared/doc.ts";
import {
  type Deck,
  type DeckObject,
  blankDeck,
  cloneDeck,
  deckEqual,
  emptyText,
  makeSlide,
  newId,
  textPlain,
} from "../src/model.ts";
import { type DeckOp, apply, invert, insertDelta, moveSlideOp, transform } from "../src/ot.ts";

function titleText(deck: Deck): string {
  const obj = deck.slides[0].objects.find((item) => item.type === "text" && item.placeholder === "title");
  return obj && obj.type === "text" ? textPlain(obj.text) : "";
}

function rect(id: string, z: number, x = 100): DeckObject {
  return { type: "shape", id, shape: "rect", x, y: 200, w: 120, h: 80, z, fill: "#fbbc04" };
}

describe("deck OT", () => {
  it("applies slide, object, text, theme, and version ops", () => {
    let deck = blankDeck();
    const slideId = deck.slides[0].id;
    const title = deck.slides[0].objects.find((obj) => obj.placeholder === "title")!;
    deck = apply(deck, [{ t: "text:op", slideId, target: { kind: "obj", objId: title.id }, delta: insertDelta("Hello", 0), sid: "a" }]);
    assert.equal(titleText(deck), "Hello");
    deck = apply(deck, [{ t: "obj:insert", slideId, object: rect("r1", 8) }]);
    assert.equal(deck.slides[0].objects.some((obj) => obj.id === "r1"), true);
    deck = apply(deck, [{ t: "obj:patch", slideId, objId: "r1", patch: { x: 200, fill: "#1a73e8" } }]);
    const moved = deck.slides[0].objects.find((obj) => obj.id === "r1")!;
    assert.equal(moved.x, 200);
    assert.equal(moved.type === "shape" && moved.fill, "#1a73e8");
    deck = apply(deck, [{ t: "obj:zorder", slideId, objId: "r1", z: 0 }]);
    assert.equal(deck.slides[0].objects.find((obj) => obj.id === "r1")!.z, 0);
    const extra = makeSlide("section");
    deck = apply(deck, [{ t: "slide:insert", index: 1, slide: extra, sid: "a" }]);
    assert.equal(deck.slides.length, 2);
    const move = moveSlideOp(deck, extra.id, 0)!;
    deck = apply(deck, [move]);
    assert.equal(deck.slides[0].id, extra.id);
    deck = apply(deck, [{ t: "slide:update", slideId: extra.id, patch: { hidden: true, bg: "#111111" } }]);
    assert.equal(deck.slides[0].hidden, true);
    deck = apply(deck, [{ t: "theme:update", patch: { accent: "#0b57d0" } }]);
    assert.equal(deck.theme.accent, "#0b57d0");
    deck = apply(deck, [{ t: "version:name", id: "v1", name: "Kickoff", at: 10 }]);
    assert.equal(deck.versions?.[0].name, "Kickoff");
    deck = apply(deck, [{ t: "obj:delete", slideId, objId: "r1" }]);
    deck = apply(deck, [{ t: "slide:delete", slideId: extra.id, index: 0 }]);
    assert.equal(deck.slides.length, 1);
  });

  it("inverts ops so undo restores the previous deck", () => {
    const start = blankDeck();
    const slideId = start.slides[0].id;
    const title = start.slides[0].objects.find((obj) => obj.placeholder === "title")!;
    const ops: DeckOp[] = [
      { t: "text:op", slideId, target: { kind: "obj", objId: title.id }, delta: insertDelta("Hi", 0), sid: "a" },
      { t: "obj:insert", slideId, object: rect("r1", 5) },
      { t: "obj:zorder", slideId, objId: "r1", z: 0 },
      { t: "theme:update", patch: { bg: "#eeeeee" } },
    ];
    const after = apply(start, ops);
    const undone = apply(after, invert(start, ops));
    assert.equal(deckEqual(undone, start), true);
    const redone = apply(undone, ops);
    assert.equal(deckEqual(redone, after), true);
  });

  it("orders concurrent slide inserts at the same index by session id", () => {
    const deck = blankDeck();
    const a = makeSlide("blank", "slide-a");
    const b = makeSlide("blank", "slide-b");
    const opA: DeckOp = { t: "slide:insert", index: 1, slide: a, sid: "aaa" };
    const opB: DeckOp = { t: "slide:insert", index: 1, slide: b, sid: "bbb" };
    const left = apply(apply(deck, [opA]), transform({ ops: [opB] }, { ops: [opA] }, true).ops);
    const right = apply(apply(deck, [opB]), transform({ ops: [opA] }, { ops: [opB] }, false).ops);
    assert.equal(deckEqual(left, right), true);
    assert.deepEqual(left.slides.map((slide) => slide.id), [deck.slides[0].id, "slide-a", "slide-b"]);
  });

  it("drops ops that target a deleted slide or object", () => {
    let deck = blankDeck();
    const extra = makeSlide("blank", "gone");
    deck = apply(deck, [{ t: "slide:insert", index: 1, slide: extra, sid: "a" }]);
    const del: DeckOp = { t: "slide:delete", slideId: "gone", index: 1 };
    const patch: DeckOp = { t: "slide:update", slideId: "gone", patch: { hidden: true } };
    const after = apply(apply(deck, [del]), transform({ ops: [patch] }, { ops: [del] }, true).ops);
    assert.equal(after.slides.some((slide) => slide.id === "gone"), false);

    const slideId = deck.slides[0].id;
    deck = apply(deck, [{ t: "obj:insert", slideId, object: rect("r1", 4) }]);
    const drop: DeckOp = { t: "obj:delete", slideId, objId: "r1" };
    const move: DeckOp = { t: "obj:patch", slideId, objId: "r1", patch: { x: 9 } };
    const cleaned = apply(apply(deck, [drop]), transform({ ops: [move] }, { ops: [drop] }, false).ops);
    assert.equal(cleaned.slides[0].objects.some((obj) => obj.id === "r1"), false);
  });

  it("uses per-key last-writer-wins on patches", () => {
    let deck = blankDeck();
    const slideId = deck.slides[0].id;
    deck = apply(deck, [{ t: "obj:insert", slideId, object: rect("r1", 4, 10) }]);
    const a: DeckOp = { t: "obj:patch", slideId, objId: "r1", patch: { x: 50, fill: "#ff0000" } };
    const b: DeckOp = { t: "obj:patch", slideId, objId: "r1", patch: { x: 80, y: 40 } };
    const left = apply(apply(deck, [a]), transform({ ops: [b] }, { ops: [a] }, true).ops);
    const right = apply(apply(deck, [b]), transform({ ops: [a] }, { ops: [b] }, false).ops);
    assert.equal(deckEqual(left, right), true);
    const obj = left.slides[0].objects.find((item) => item.id === "r1")!;
    assert.equal(obj.x, 80);
    assert.equal(obj.y, 40);
    assert.equal(obj.type === "shape" && obj.fill, "#ff0000");
  });

  it("transforms concurrent text inserts with ProvenPen OT", () => {
    const deck = blankDeck();
    const slideId = deck.slides[0].id;
    const title = deck.slides[0].objects.find((obj) => obj.placeholder === "title")!;
    const a: DeckOp = { t: "text:op", slideId, target: { kind: "obj", objId: title.id }, delta: insertDelta("A", 0), sid: "aaa" };
    const b: DeckOp = { t: "text:op", slideId, target: { kind: "obj", objId: title.id }, delta: insertDelta("B", 0), sid: "bbb" };
    const left = apply(apply(deck, [a]), transform({ ops: [b] }, { ops: [a] }, true).ops);
    const right = apply(apply(deck, [b]), transform({ ops: [a] }, { ops: [b] }, false).ops);
    assert.equal(deckEqual(left, right), true);
    const text = titleText(left);
    assert.equal(text.includes("A") && text.includes("B"), true);
  });

  it("converges under randomized concurrent transforms", () => {
    let seed = 17;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)]!;

    function randomOp(deck: Deck, sid: string): DeckOp {
      const slide = pick(deck.slides);
      const roll = rand();
      if (roll < 0.12) return { t: "slide:insert", index: Math.floor(rand() * (deck.slides.length + 1)), slide: makeSlide(pick(["blank", "title", "title-body", "section"] as const)), sid };
      if (roll < 0.18 && deck.slides.length > 1) {
        const victim = pick(deck.slides);
        return { t: "slide:delete", slideId: victim.id, index: deck.slides.findIndex((item) => item.id === victim.id) };
      }
      if (roll < 0.24 && deck.slides.length > 1) {
        const moving = pick(deck.slides);
        return moveSlideOp(deck, moving.id, Math.floor(rand() * deck.slides.length))!;
      }
      if (roll < 0.32) return { t: "slide:update", slideId: slide.id, patch: rand() < 0.5 ? { hidden: rand() < 0.5 } : { bg: rand() < 0.5 ? "#ffffff" : "#fbbc04" } };
      if (roll < 0.42) {
        const object: DeckObject = rand() < 0.5
          ? rect(newId("r"), 20 + Math.floor(rand() * 10), Math.floor(rand() * 400))
          : { type: "text", id: newId("t"), x: 40, y: 40, w: 200, h: 60, z: 15, text: emptyText() };
        return { t: "obj:insert", slideId: slide.id, object };
      }
      if (roll < 0.5 && slide.objects.length) {
        return { t: "obj:delete", slideId: slide.id, objId: pick(slide.objects).id };
      }
      if (roll < 0.62 && slide.objects.length) {
        const obj = pick(slide.objects);
        return { t: "obj:patch", slideId: slide.id, objId: obj.id, patch: rand() < 0.5 ? { x: Math.floor(rand() * 500) } : { y: Math.floor(rand() * 300) } };
      }
      if (roll < 0.7 && slide.objects.length) {
        return { t: "obj:zorder", slideId: slide.id, objId: pick(slide.objects).id, z: Math.floor(rand() * 30) };
      }
      if (roll < 0.88) {
        const textObj = slide.objects.find((obj) => obj.type === "text" || (obj.type === "shape" && obj.text));
        if (textObj) {
          const current = textObj.type === "text" ? textObj.text : textObj.type === "shape" ? textObj.text! : emptyText();
          const len = Math.max(0, restoreDoc(current).text.length - 1);
          const at = Math.floor(rand() * (len + 1));
          const target = textObj.type === "shape" ? { kind: "shape" as const, objId: textObj.id } : { kind: "obj" as const, objId: textObj.id };
          return { t: "text:op", slideId: slide.id, target, delta: insertDelta(rand() < 0.5 ? "x" : "y", at), sid };
        }
        const notesLen = Math.max(0, restoreDoc(slide.notes || emptyText()).text.length - 1);
        return { t: "text:op", slideId: slide.id, target: { kind: "notes" }, delta: insertDelta("n", Math.floor(rand() * (notesLen + 1))), sid };
      }
      if (roll < 0.94) return { t: "theme:update", patch: rand() < 0.5 ? { accent: "#c5221f" } : { bg: "#ffffff" } };
      return { t: "version:name", id: "v" + Math.floor(rand() * 3), name: "N" + Math.floor(rand() * 9), at: Math.floor(rand() * 100) };
    }

    for (let n = 0; n < 80; n++) {
      let deck = blankDeck();
      for (let warm = 0; warm < 4; warm++) deck = apply(deck, [randomOp(deck, "warm")]);
      const a = randomOp(deck, "aaa");
      const b = randomOp(deck, "bbb");
      const left = apply(apply(cloneDeck(deck), [a]), transform({ ops: [b] }, { ops: [a] }, true).ops);
      const right = apply(apply(cloneDeck(deck), [b]), transform({ ops: [a] }, { ops: [b] }, false).ops);
      assert.equal(deckEqual(left, right), true, `trial ${n} ${a.t} vs ${b.t}`);
      const inverted = apply(apply(deck, [a]), invert(deck, [a]));
      assert.equal(deckEqual(inverted, deck), true, `invert ${a.t}`);
    }
  });
});
