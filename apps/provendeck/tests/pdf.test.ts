import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankDeck, emptyText } from "../src/model.ts";
import { exportPdf, pdfPageCount } from "../src/pdf.ts";

describe("pdf export", () => {
  it("writes a landscape PDF with one page per slide", async () => {
    const deck = blankDeck("PDF");
    const title = deck.slides[0].objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    if (title && title.type === "text") title.text = emptyText("Cover");
    deck.slides[0].notes = emptyText("Hello notes");
    deck.slides.push(blankDeck().slides[0]);
    deck.slides[1].id = "s2";
    const bytes = await exportPdf(deck);
    const text = new TextDecoder("latin1").decode(bytes);
    assert.equal(text.startsWith("%PDF-"), true);
    assert.ok(bytes.length > 100);
    assert.equal(pdfPageCount(bytes), 2);
    assert.match(text, /\/MediaBox \[0 0 960\.00 540\.00\]/);
    assert.match(text, /Cover/);
  });

  it("adds speaker notes pages when enabled", async () => {
    const deck = blankDeck("PDF notes");
    deck.slides[0].notes = emptyText("Speak this");
    const plain = await exportPdf(deck);
    const withNotes = await exportPdf(deck, { notes: true });
    assert.equal(new TextDecoder("latin1").decode(withNotes).startsWith("%PDF-"), true);
    assert.equal(pdfPageCount(plain), 1);
    assert.equal(pdfPageCount(withNotes), 2);
    assert.match(new TextDecoder("latin1").decode(withNotes), /Speak this/);
  });
});
