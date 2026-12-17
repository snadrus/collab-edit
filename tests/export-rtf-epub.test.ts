import assert from "node:assert/strict";
import test from "node:test";
import { fromMarkdown, toEpub, toRtf } from "../src/shared/io.ts";
import { unzip } from "../src/shared/zip.ts";

test("rtf export wraps bold and epub is one xhtml chapter", async () => {
  const doc = fromMarkdown("Hi **bold**");
  assert.match(toRtf(doc), /\{\\b bold\}/);

  const epub = await toEpub(doc, "Hi");
  const files = await unzip(epub);
  assert.equal(new TextDecoder().decode(files.get("mimetype")), "application/epub+zip");
  const chapters = [...files.keys()].filter((name) => name.endsWith(".xhtml"));
  assert.equal(chapters.length, 1);
  const chapter = new TextDecoder().decode(files.get(chapters[0]));
  assert.match(chapter, /Hi/);
  assert.match(chapter, /bold/);
});
