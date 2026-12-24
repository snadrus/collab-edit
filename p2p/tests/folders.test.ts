import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertSupportedRuntime, openVolume } from "fil-folders";
import {
  CALIBRATION_FROM_BLOCK,
  CALIBRATION_REGISTRY,
  FELANUMIO_DIR,
  FELARUMI_DIR,
  FIGRID_DIR,
  FIPEN_DIR,
  TREGRID_DIR,
  TREPEN_DIR,
  VOLUME_NAME,
  listSnapshots,
  memoryVolumeParts,
  openCalibrationVolume,
  registryFor,
  saveSnapshot,
  snapshotPath,
  stripNativeExt,
  volumeHistory,
} from "../src/folder-save.ts";

const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

describe("filecoin folders", () => {
  it("uses the drive volume and the same registries as ProvenStorage", () => {
    const mainnet = registryFor("mainnet");
    assert.equal(mainnet.address, "0x0ADf3E4fc709EAC4973Ca5D17FCfEB10eB7b01EB");
    assert.equal(mainnet.fromBlock, 6580537n);
    const calibration = registryFor("calibration");
    assert.equal(calibration.address, CALIBRATION_REGISTRY);
    assert.equal(calibration.address, "0x4893FfF3611240fbB4Be68eFe4AA0Ec634279331");
    assert.equal(calibration.fromBlock, CALIBRATION_FROM_BLOCK);
    assert.equal(calibration.fromBlock, 4207373n);
    assert.equal(VOLUME_NAME, "My Drive");
    assert.doesNotThrow(() => assertSupportedRuntime());
  });

  it("saves docs and sheets on volume My Drive and reads them back", async () => {
    assert.equal(snapshotPath("felarumi", "My/Doc"), "/TrePen/My Doc.pspen");
    assert.equal(snapshotPath("felanumio", ""), "/TreGrid/Untitled.psgrid");
    assert.equal(snapshotPath("feladeck", "Pitch"), "/ProvenDeck/Pitch.psdeck");
    const { storage, registry } = memoryVolumeParts(OWNER);
    const doc = new TextEncoder().encode('{"kind":"felarumi-p2p","contentCid":"bafyunsigned"}');
    const book = new TextEncoder().encode('{"kind":"felanumio-p2p"}');
    const saved = await saveSnapshot({ kind: "felarumi", title: "Notes", bytes: doc, owner: OWNER, storage, registry });
    const sheet = await saveSnapshot({ kind: "felanumio", title: "Budget", bytes: book, owner: OWNER, storage, registry });
    assert.equal(saved.path, "/TrePen/Notes.pspen");
    assert.equal(sheet.path, "/TreGrid/Budget.psgrid");
    assert.equal(saved.version, 1n);
    assert.equal(sheet.version, 2n);
    assert.notEqual(saved.rootCid, sheet.rootCid);
    assert.equal(registry.commits, 2);

    const volume = await openCalibrationVolume({ storage, registry, owner: OWNER });
    assert.equal(volume.name, VOLUME_NAME);
    const docs = await listSnapshots(volume, TREPEN_DIR);
    const sheets = await listSnapshots(volume, TREGRID_DIR);
    assert.deepEqual(await listSnapshots(volume, FELARUMI_DIR), []);
    assert.deepEqual(await listSnapshots(volume, FELANUMIO_DIR), []);
    assert.deepEqual(docs.map((entry) => entry.path), [saved.path]);
    assert.deepEqual(sheets.map((entry) => entry.path), [sheet.path]);
    assert.equal(new TextDecoder().decode(await volume.get(saved.path)), new TextDecoder().decode(doc));
    assert.equal(new TextDecoder().decode(await volume.get(sheet.path)), new TextDecoder().decode(book));

    const history = await volumeHistory(volume);
    assert.equal(history.length, 2);
    assert.equal(history[0]?.version, 1n);
    assert.equal(history[1]?.version, 2n);
    assert.equal(history[1]?.pieceCid, sheet.rootCid);
    const noteHistory = await volumeHistory(volume, saved.path);
    assert.equal(noteHistory.length, 1);
    assert.equal(noteHistory[0]?.change, "added");

    const revised = new TextEncoder().encode('{"kind":"felarumi-p2p","contentCid":"bafyunsigned","rev":2}');
    const again = await saveSnapshot({ kind: "felarumi", title: "Notes", bytes: revised, owner: OWNER, storage, registry });
    assert.equal(again.version, 3n);
    assert.equal(new TextDecoder().decode(await volume.get(saved.path)), new TextDecoder().decode(revised));
    const updated = await volumeHistory(volume, saved.path);
    assert.equal(updated.at(-1)?.change, "updated");
  });

  it("still lists and reads files saved before the rename (/FiPen/*.fipen, /TrePen/*.trepen)", async () => {
    const { storage, registry } = memoryVolumeParts(OWNER);
    const volume = await openVolume({ storage, registry, owner: OWNER, name: VOLUME_NAME });
    await volume.put("/FiPen/Old.fipen", new TextEncoder().encode("old doc"));
    await volume.put("/FiGrid/Old.figrid", new TextEncoder().encode("old sheet"));
    await volume.put("/TrePen/Legacy.trepen", new TextEncoder().encode("trepen doc"));
    await volume.put("/TreGrid/Legacy.tregrid", new TextEncoder().encode("tregrid sheet"));
    assert.deepEqual((await listSnapshots(volume, FIPEN_DIR)).map((entry) => entry.path), ["/FiPen/Old.fipen"]);
    assert.deepEqual((await listSnapshots(volume, FIGRID_DIR)).map((entry) => entry.path), ["/FiGrid/Old.figrid"]);
    assert.deepEqual((await listSnapshots(volume, TREPEN_DIR)).map((entry) => entry.path), ["/TrePen/Legacy.trepen"]);
    assert.deepEqual((await listSnapshots(volume, TREGRID_DIR)).map((entry) => entry.path), ["/TreGrid/Legacy.tregrid"]);
    assert.equal(new TextDecoder().decode(await volume.get("/FiPen/Old.fipen")), "old doc");
    assert.equal(new TextDecoder().decode(await volume.get("/TrePen/Legacy.trepen")), "trepen doc");
    assert.equal(new TextDecoder().decode(await volume.get("/TreGrid/Legacy.tregrid")), "tregrid sheet");
  });

  it("strips every native extension the editors still open", () => {
    assert.equal(stripNativeExt("Notes.pspen"), "Notes");
    assert.equal(stripNativeExt("Notes.trepen"), "Notes");
    assert.equal(stripNativeExt("Notes.fipen"), "Notes");
    assert.equal(stripNativeExt("Notes.felarumi"), "Notes");
    assert.equal(stripNativeExt("Budget.psgrid"), "Budget");
    assert.equal(stripNativeExt("Budget.tregrid"), "Budget");
    assert.equal(stripNativeExt("Budget.figrid"), "Budget");
    assert.equal(stripNativeExt("Pitch.psdeck"), "Pitch");
    assert.equal(stripNativeExt("/TrePen/Notes.trepen"), "/TrePen/Notes");
  });

  it("lists an empty folder as no files", async () => {
    const { storage, registry } = memoryVolumeParts(OWNER);
    const volume = await openVolume({ storage, registry, owner: OWNER, name: VOLUME_NAME });
    assert.deepEqual(await listSnapshots(volume, TREPEN_DIR), []);
    assert.deepEqual(await listSnapshots(volume, TREGRID_DIR), []);
    assert.deepEqual(await listSnapshots(volume, FELARUMI_DIR), []);
    assert.deepEqual(await listSnapshots(volume, FELANUMIO_DIR), []);
    assert.deepEqual(await volumeHistory(volume), []);
  });
});

describe("Filecoin Drive names", () => {
  it("ProvenPen and ProvenGrid saves carry Drive file name and folder metadata", async () => {
    const { storage, registry } = memoryVolumeParts(OWNER);
    const enc = new TextEncoder();
    const doc = await saveSnapshot({ kind: "felarumi", title: "Notes", bytes: enc.encode("x".repeat(200)), owner: OWNER, storage, registry });
    const sheet = await saveSnapshot({ kind: "felanumio", title: "Budget", bytes: enc.encode("y".repeat(200)), owner: OWNER, storage, registry });
    const meta = (storage as unknown as { metadata: Map<string, Record<string, string>> }).metadata;
    const docMeta = meta.get(doc.rootCid) ?? {};
    assert.equal(docMeta.label, "Notes.pspen");
    assert.equal(docMeta.path, TREPEN_DIR.replace(/^\//, ""));
    assert.equal(docMeta.version, undefined);
    assert.ok(!("version" in docMeta));
    assert.equal(meta.get(sheet.rootCid)?.label, "Budget.psgrid");
    assert.equal(meta.get(sheet.rootCid)?.version, undefined);
  });
});
