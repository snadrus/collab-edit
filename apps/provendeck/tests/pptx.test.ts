import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { snapshotDoc } from "../../../src/shared/doc.ts";
import { unzip, zipFiles } from "../../../src/shared/zip.ts";
import {
  blankDeck,
  cellKey,
  emptyText,
  textPlain,
  validateDeck,
  type Deck,
} from "../src/model.ts";
import { exportPptx, importPptx } from "../src/pptx.ts";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function richDeck(): Deck {
  const deck = blankDeck("Round trip");
  const slide = deck.slides[0];
  slide.bg = "#fff4cc";
  slide.notes = emptyText("Say hello");
  const title = slide.objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
  if (title && title.type === "text") {
    title.text = snapshotDoc({
      text: "Hello world\n",
      styles: [
        { h: "normal", align: "left", b: true, size: 36 },
        { h: "normal", align: "left", b: true, size: 36 },
        { h: "normal", align: "left", b: true, size: 36 },
        { h: "normal", align: "left", b: true, size: 36 },
        { h: "normal", align: "left", b: true, size: 36 },
        { h: "normal", align: "left", size: 36 },
        { h: "normal", align: "left", size: 36 },
        { h: "normal", align: "left", size: 36 },
        { h: "normal", align: "left", size: 36 },
        { h: "normal", align: "left", size: 36 },
        { h: "normal", align: "left", size: 36 },
        { h: "normal", align: "left" },
      ],
    });
  }
  const body = slide.objects.find((obj) => obj.type === "text" && obj.placeholder === "body");
  if (body && body.type === "text") {
    body.text = snapshotDoc({
      text: "First\nSecond\n",
      styles: [
        ...Array.from({ length: 5 }, () => ({ h: "normal" as const, align: "left" as const, list: "bullet" as const })),
        { h: "normal", align: "left", list: "bullet" },
        ...Array.from({ length: 6 }, () => ({ h: "normal" as const, align: "left" as const, list: "bullet" as const })),
        { h: "normal", align: "left", list: "bullet" },
      ],
    });
  }
  slide.objects.push(
    { type: "shape", id: "rect1", shape: "rect", x: 80, y: 420, w: 160, h: 90, z: 8, fill: "#fbbc04", stroke: "#202124", strokeW: 2, text: emptyText("Box") },
    { type: "shape", id: "ell1", shape: "ellipse", x: 260, y: 420, w: 120, h: 90, z: 9, fill: "#8ab4f8", stroke: "#174ea6", strokeW: 2 },
    { type: "image", id: "img1", src: PNG, alt: "dot", x: 420, y: 420, w: 48, h: 48, z: 10 },
    {
      type: "table",
      id: "tbl1",
      rows: 2,
      cols: 2,
      cells: {
        [cellKey(0, 0)]: emptyText("A1"),
        [cellKey(0, 1)]: emptyText("B1"),
        [cellKey(1, 0)]: emptyText("A2"),
        [cellKey(1, 1)]: emptyText("B2"),
      },
      x: 500,
      y: 400,
      w: 280,
      h: 120,
      z: 11,
    },
  );
  const second = blankDeck().slides[0];
  second.id = "slide-2";
  second.bg = PNG;
  second.notes = emptyText("Second notes");
  const t2 = second.objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
  if (t2 && t2.type === "text") t2.text = emptyText("Next");
  deck.slides.push(second);
  return deck;
}

function summarize(deck: Deck) {
  return deck.slides.map((slide) => ({
    bg: slide.bg?.startsWith("data:") ? "image" : slide.bg || "",
    notes: textPlain(slide.notes),
    texts: slide.objects.filter((obj) => obj.type === "text").map((obj) => (obj.type === "text" ? textPlain(obj.text) : "")),
    shapes: slide.objects.filter((obj) => obj.type === "shape").map((obj) => (obj.type === "shape" ? obj.shape + ":" + textPlain(obj.text) : "")),
    images: slide.objects.filter((obj) => obj.type === "image").map((obj) => (obj.type === "image" ? obj.src.slice(0, 30) + obj.src.length : "")),
    tables: slide.objects
      .filter((obj) => obj.type === "table")
      .map((obj) => (obj.type === "table" ? [textPlain(obj.cells["0,0"]), textPlain(obj.cells["0,1"]), textPlain(obj.cells["1,0"]), textPlain(obj.cells["1,1"])] : [])),
  }));
}

describe("pptx import export", () => {
  it("round-trips slides, runs, shapes, tables, images, backgrounds, and notes", async () => {
    const original = richDeck();
    const bytes = await exportPptx(original);
    assert.ok(bytes.length > 100);
    const files = await unzip(bytes);
    assert.ok(files.has("[Content_Types].xml"));
    assert.ok(files.has("ppt/presentation.xml"));
    assert.ok(files.has("ppt/slides/slide1.xml"));
    assert.ok(files.has("ppt/notesSlides/notesSlide1.xml"));
    assert.ok(files.has("ppt/theme/theme1.xml"));
    assert.ok([...files.keys()].some((name) => name.startsWith("ppt/media/")));
    const imported = await importPptx(bytes);
    const checked = validateDeck(imported.deck);
    assert.equal(checked.ok, true);
    assert.equal(imported.deck.slides.length, 2);
    assert.equal(imported.deck.size.w, 1280);
    assert.equal(imported.deck.size.h, 720);
    assert.equal(imported.deck.title, "Round trip");
    const title = imported.deck.slides[0].objects.find((obj) => obj.type === "text" && textPlain(obj.text).includes("Hello"));
    assert.ok(title && title.type === "text");
    assert.equal(textPlain(title.text), "Hello world");
    const restored = title.text.runs.some((run) => run.s.b);
    assert.equal(restored, true);
    const body = imported.deck.slides[0].objects.find((obj) => obj.type === "text" && textPlain(obj.text).includes("First"));
    assert.ok(body && body.type === "text");
    assert.equal(body.text.runs.some((run) => run.s.list === "bullet"), true);
    assert.deepEqual(summarize(imported.deck).map((slide) => ({ ...slide, images: slide.images.map(() => "img") })), summarize(original).map((slide) => ({ ...slide, images: slide.images.map(() => "img") })));
    const image = imported.deck.slides[0].objects.find((obj) => obj.type === "image");
    assert.ok(image && image.type === "image");
    assert.equal(image.src.startsWith("data:image/png"), true);
    assert.equal(imported.deck.slides[0].bg, "#fff4cc");
    assert.equal(imported.deck.slides[1].bg?.startsWith("data:image/png"), true);
    assert.equal(textPlain(imported.deck.slides[0].notes), "Say hello");
    assert.equal(textPlain(imported.deck.slides[1].notes), "Second notes");
    const table = imported.deck.slides[0].objects.find((obj) => obj.type === "table");
    assert.ok(table && table.type === "table");
    assert.equal(textPlain(table.cells["1,1"]), "B2");
    const rect = imported.deck.slides[0].objects.find((obj) => obj.type === "shape" && obj.shape === "rect");
    assert.ok(rect);
  });

  it("imports supported content and reports charts, SmartArt, and animations", async () => {
    const deck = blankDeck("Partial");
    const title = deck.slides[0].objects.find((obj) => obj.type === "text" && obj.placeholder === "title");
    if (title && title.type === "text") title.text = emptyText("Keep me");
    const packed = await exportPptx(deck);
    const files = await unzip(packed);
    const slide = new TextDecoder().decode(files.get("ppt/slides/slide1.xml"));
    const injected = slide.replace(
      "</p:spTree>",
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="90" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/></a:graphicData></a:graphic></p:graphicFrame>` +
        `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="91" name="Diagram"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:graphic></p:graphicFrame>` +
        `</p:spTree><p:timing><p:tnLst/></p:timing>`,
    );
    files.set("ppt/slides/slide1.xml", new TextEncoder().encode(injected));
    const rebuilt = await zipFiles([...files.entries()].map(([name, data]) => ({ name, data })));
    const imported = await importPptx(rebuilt);
    assert.equal(validateDeck(imported.deck).ok, true);
    const kept = imported.deck.slides[0].objects.find((obj) => obj.type === "text" && textPlain(obj.text) === "Keep me");
    assert.ok(kept);
    const reasons = imported.report.items.map((item) => item.slide + ":" + item.reason).join(" | ");
    assert.match(reasons, /1:.*chart/i);
    assert.match(reasons, /1:.*SmartArt/i);
    assert.match(reasons, /1:.*animation/i);
  });
});
