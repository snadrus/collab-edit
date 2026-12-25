import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("pdf libraries stay on ProvenSign", () => {
  it("ProvenPen, ProvenGrid, and ProvenDeck bundles omit pdfjs-dist and pdf-lib", async () => {
    const outdir = path.join(ROOT, "p2p/dist-bundle-check");
    fs.rmSync(outdir, { recursive: true, force: true });
    const result = await esbuild.build({
      entryPoints: {
        app: path.join(ROOT, "src/client/main.ts"),
        "sheets/app": path.join(ROOT, "apps/felanumio/src/client.ts"),
        "deck/app": path.join(ROOT, "apps/provendeck/src/client.ts"),
        "pdf/app": path.join(ROOT, "apps/provensign/src/client.ts"),
        "board/app": path.join(ROOT, "apps/provenboard/src/client.ts"),
      },
      bundle: true,
      format: "esm",
      splitting: true,
      outdir,
      target: "es2022",
      metafile: true,
      write: true,
      legalComments: "none",
      define: {
        "process.env.NODE_ENV": '"production"',
        "import.meta.env": JSON.stringify({}),
      },
    });
    const inputs = Object.keys(result.metafile.inputs);
    const pdfInputs = inputs.filter((name) => name.includes("pdfjs-dist") || name.includes("pdf-lib"));
    assert.ok(pdfInputs.length > 0, "ProvenSign should bundle pdfjs-dist and pdf-lib");

    const reachesPdf = (entry: string): boolean => {
      const seen = new Set<string>();
      const stack = [entry];
      while (stack.length) {
        const file = stack.pop()!;
        if (seen.has(file)) continue;
        seen.add(file);
        if (file.includes("pdfjs-dist") || file.includes("/pdf-lib/") || file.includes("node_modules/pdf-lib")) return true;
        const meta = result.metafile.inputs[file];
        if (!meta) continue;
        for (const imp of meta.imports) stack.push(imp.path);
      }
      return false;
    };

    const entryOf = (suffix: string) => inputs.find((name) => name.endsWith(suffix));
    assert.equal(reachesPdf(entryOf("src/client/main.ts")!), false);
    assert.equal(reachesPdf(entryOf("apps/felanumio/src/client.ts")!), false);
    assert.equal(reachesPdf(entryOf("apps/provendeck/src/client.ts")!), false);
    assert.equal(reachesPdf(entryOf("apps/provensign/src/client.ts")!), true);
    assert.equal(reachesPdf(entryOf("apps/provenboard/src/client.ts")!), false);

    const pen = fs.readFileSync(path.join(outdir, "app.js"), "utf8");
    const grid = fs.readFileSync(path.join(outdir, "sheets/app.js"), "utf8");
    const deck = fs.readFileSync(path.join(outdir, "deck/app.js"), "utf8");
    const board = fs.readFileSync(path.join(outdir, "board/app.js"), "utf8");
    for (const bundle of [pen, grid, deck, board]) {
      assert.equal(bundle.includes("pdfjs-dist"), false);
      assert.equal(bundle.includes("GlobalWorkerOptions"), false);
    }
    fs.rmSync(outdir, { recursive: true, force: true });
  });
});
