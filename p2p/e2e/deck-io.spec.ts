import { readFileSync } from "node:fs";
import { expect, test, type Page } from "playwright/test";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function openDeck(page: Page): Promise<void> {
  await page.goto("/provendeck/");
  await page.evaluate(() => indexedDB.deleteDatabase("felarumi-p2p"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

async function fileAction(page: Page, kind: string): Promise<void> {
  const fileBtn = page.locator("#file-btn");
  if (await fileBtn.isVisible()) await fileBtn.click();
  else {
    await page.locator("#overflow-btn").click();
    await page.locator('[data-overflow="file"]').click();
  }
  await page.locator(`[data-file="${kind}"]`).click();
}

async function deckDump(page: Page) {
  return page.evaluate(() => {
    const api = (window as unknown as { __deck: { deck: () => { title: string; slides: { notes?: { text: string }; bg?: string; objects: { type: string; text?: { text: string }; shape?: string; src?: string; cells?: Record<string, { text: string }> }[] }[] } } }).__deck;
    return api.deck();
  });
}

test("pptx download and re-import keeps authored slide content", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDeck(page);
  await page.locator("#title").fill("IO Deck");
  await page.locator("#title").press("Enter");

  const title = page.locator('[data-placeholder="title"]');
  await title.click();
  await page.keyboard.type("Hello");
  await page.locator("#notes").fill("Speak clearly");
  await page.locator("#notes").dispatchEvent("change");

  await page.locator("#insert-btn").click();
  await page.locator('[data-insert="rect"]').click();
  await page.locator("#insert-btn").click();
  await page.locator('[data-insert="table"]').click();
  await page.locator("#file-image").setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator(".obj.image")).toHaveCount(1);

  await page.locator("#new-slide").click();
  await expect(page.locator(".thumb")).toHaveCount(2);
  await page.locator('[data-placeholder="title"]').click();
  await page.keyboard.type("Second");

  const downloadPromise = page.waitForEvent("download");
  await fileAction(page, "download-pptx");
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.pptx$/);
  const pptxPath = await download.path();
  expect(pptxPath).toBeTruthy();
  const pptx = readFileSync(pptxPath!);
  expect(pptx.subarray(0, 2).toString()).toBe("PK");

  await page.locator("#file-pptx").setInputFiles({ name: "IO Deck.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", buffer: pptx });
  await expect.poll(async () => (await deckDump(page)).slides.length).toBe(2);
  const dump = await deckDump(page);
  const firstTexts = dump.slides[0].objects.filter((obj) => obj.type === "text").map((obj) => obj.text?.text || "");
  expect(firstTexts.some((text) => text.includes("Hello"))).toBe(true);
  expect(dump.slides[0].objects.some((obj) => obj.type === "shape")).toBe(true);
  expect(dump.slides[0].objects.some((obj) => obj.type === "table")).toBe(true);
  expect(dump.slides[0].objects.some((obj) => obj.type === "image" && (obj.src || "").startsWith("data:image"))).toBe(true);
  expect(dump.slides[0].notes?.text || "").toContain("Speak clearly");
  const secondTexts = dump.slides[1].objects.filter((obj) => obj.type === "text").map((obj) => obj.text?.text || "");
  expect(secondTexts.some((text) => text.includes("Second"))).toBe(true);
});

test("importing a pptx with unsupported parts shows the fidelity report", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDeck(page);
  await page.locator('[data-placeholder="title"]').click();
  await page.keyboard.type("Keep me");
  const downloadPromise = page.waitForEvent("download");
  await fileAction(page, "download-pptx");
  const download = await downloadPromise;
  const original = readFileSync((await download.path())!);

  const { unzipSync, zipSync, strFromU8, strToU8 } = await import("fflate");
  const files = unzipSync(original);
  const slide = strFromU8(files["ppt/slides/slide1.xml"]);
  files["ppt/slides/slide1.xml"] = strToU8(
    slide.replace(
      "</p:spTree>",
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="90" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame></p:spTree><p:timing><p:tnLst/></p:timing>`,
    ),
  );
  const rebuilt = zipSync(files);
  await page.locator("#file-pptx").setInputFiles({
    name: "partial.pptx",
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    buffer: Buffer.from(rebuilt),
  });
  await expect(page.locator("#fidelity")).toBeVisible();
  await expect(page.locator("#fidelity")).toContainText("Slide 1");
  await expect(page.locator("#fidelity")).toContainText(/chart|animation/i);
  await expect(page.locator('[data-placeholder="title"]')).toContainText("Keep me");
  await page.locator("#fidelity-dismiss").click();
  await expect(page.locator("#fidelity")).toBeHidden();
});

test("pdf download is a non-empty PDF", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDeck(page);
  await page.locator('[data-placeholder="title"]').click();
  await page.keyboard.type("Print me");
  await fileAction(page, "download-pdf");
  await expect(page.locator("#pdf-dialog")).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#pdf-go").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const bytes = readFileSync((await download.path())!);
  expect(bytes.length).toBeGreaterThan(20);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
});

test("psdeck download and re-import is lossless", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDeck(page);
  await page.locator("#title").fill("Native");
  await page.locator("#title").press("Enter");
  await page.locator('[data-placeholder="title"]').click();
  await page.keyboard.type("Lossless");
  await page.locator("#notes").fill("Native notes");
  await page.locator("#notes").dispatchEvent("change");
  const before = await deckDump(page);
  const downloadPromise = page.waitForEvent("download");
  await fileAction(page, "download-psdeck");
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.psdeck$/);
  const raw = readFileSync((await download.path())!, "utf8");
  await page.locator("#file-deck").setInputFiles({ name: "Native.psdeck", mimeType: "application/json", buffer: Buffer.from(raw) });
  await expect.poll(async () => JSON.stringify(await deckDump(page))).toBe(JSON.stringify(before));
});

test("phone file menu stays on screen without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDeck(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#overflow-btn").click();
  await page.locator('[data-overflow="file"]').click();
  await expect(page.locator("#file-pop")).toBeVisible();
  await expect(page.locator('[data-file="import-pptx"]')).toBeVisible();
  await expect(page.locator('[data-file="download-pdf"]')).toBeVisible();
  const box = await page.locator("#file-pop").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
