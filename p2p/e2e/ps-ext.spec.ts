import { expect, test, type Page } from "playwright/test";

/* New ProvenPen / ProvenGrid saves use .pspen / .psgrid. Existing .trepen / .tregrid files still open,
   and a re-save of an already-named file keeps that path so folder links do not break. */

type Ed = { ready: boolean; getText: () => string; insertText: (text: string) => void };

const TREPEN = JSON.stringify({
  format: "felarumi",
  version: 1,
  title: "Legacy notes",
  snapshot: { text: "Hello from an old trepen file\n", runs: [{ n: 30, s: { h: "normal", align: "left" } }] },
  threads: [],
});

async function newDoc(page: Page): Promise<void> {
  await page.goto("/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: Ed }).__editor?.ready === true && location.hash.length > 1);
}

test("a new ProvenPen download uses the .pspen extension", async ({ page }) => {
  await newDoc(page);
  await page.locator("#title").fill("Quarterly review");
  await page.locator('[data-menu="file"]').click();
  const download = page.waitForEvent("download");
  await page.locator('[data-act="download-felarumi"]').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Quarterly_review.pspen");
});

test("opening an existing .trepen file still loads its content", async ({ page }) => {
  await newDoc(page);
  await page.locator("#import-file").setInputFiles({
    name: "Legacy notes.trepen",
    mimeType: "application/json",
    buffer: Buffer.from(TREPEN),
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.getText())).toContain("Hello from an old trepen file");
});

test("re-saving an existing .trepen file keeps its name and path", async ({ page }) => {
  await page.goto("/?wire=test&fifolders=1&path=%2FTrePen%2FNotes.trepen&name=Notes.trepen");
  await page.waitForFunction(() => (window as unknown as { __editor?: Ed }).__editor?.ready === true);
  await page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.insertText("later edit"));
  await page.locator("#p2p-save").click();
  const op = await page.evaluate(() => {
    const ops = (JSON.parse(localStorage.getItem("fifolders:ops") || "{}").ops || []) as { path?: string; name?: string }[];
    return ops[0];
  });
  expect(op.path).toBe("/TrePen/Notes.trepen");
  expect(op.name).toBe("Notes.trepen");
  await page.locator("#title").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Renamed notes");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => new URL(location.href).searchParams.get("name"))).toBe("Renamed notes.trepen");
});
