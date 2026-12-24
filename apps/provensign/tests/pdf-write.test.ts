import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bytesEqual, sha256Hex } from "../src/model.ts";
import { openPdfBytes, readFormWidgets, readProvenSign, writeIncremental } from "../src/pdf-write.ts";
import { makeSamplePdf } from "../src/sample-pdf.ts";

describe("incremental pdf writer", () => {
  it("preserves unsigned base bytes and round-trips annotations", async () => {
    const base = await makeSamplePdf();
    const opened = await openPdfBytes(base, "sample.pdf");
    assert.equal(opened.session.baseLength, base.length);
    const hash = await sha256Hex(base);
    assert.equal(opened.session.baseSha256, hash);

    opened.session.annotations.push(
      {
        id: "ann-hl",
        kind: "highlight",
        page: 1,
        rect: { x: 72, y: 690, w: 180, h: 24 },
        text: "Hello ProvenSign",
        color: "#ffe566",
      },
      {
        id: "ann-note",
        kind: "note",
        page: 1,
        rect: { x: 300, y: 640, w: 18, h: 18 },
        text: "Check this clause",
      },
      {
        id: "ann-redact",
        kind: "redact-mark",
        page: 1,
        rect: { x: 72, y: 640, w: 160, h: 20 },
        text: "Marked, not yet removed",
      },
    );

    const saved = await writeIncremental(opened.base, opened.session);
    assert.equal(saved.length > base.length, true);
    assert.equal(bytesEqual(saved.subarray(0, opened.session.baseLength), base), true);
    assert.equal(new TextDecoder("latin1").decode(saved.subarray(0, 5)), "%PDF-");
    assert.match(new TextDecoder("latin1").decode(saved), /\/ProvenSignAnnot/);
    assert.match(new TextDecoder("latin1").decode(saved), /Marked, not yet removed/);

    const reloaded = await readProvenSign(saved);
    assert.equal(reloaded.session.baseLength, base.length);
    assert.equal(reloaded.session.baseSha256, hash);
    assert.equal(bytesEqual(reloaded.base, base), true);
    assert.equal(reloaded.session.annotations.length, 3);
    assert.equal(reloaded.session.annotations[0].kind, "highlight");
    assert.equal(reloaded.session.annotations[1].text, "Check this clause");
    assert.equal(reloaded.session.annotations[2].kind, "redact-mark");

    const savedAgain = await writeIncremental(reloaded.base, reloaded.session);
    assert.equal(bytesEqual(savedAgain.subarray(0, base.length), base), true);
    const again = await readProvenSign(savedAgain);
    assert.equal(again.session.baseSha256, hash);
    assert.equal(again.session.baseLength, base.length);
    assert.equal(again.session.annotations.length, 3);
  });

  it("reads AcroForm widgets from the sample", async () => {
    const base = await makeSamplePdf();
    const widgets = await readFormWidgets(base);
    assert.ok(widgets.some((item) => item.name === "fullName" && item.page === 1));
  });
});
