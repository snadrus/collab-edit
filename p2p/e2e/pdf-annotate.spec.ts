import { expect, test, type Page } from "playwright/test";
import { makeSamplePdf } from "../../apps/provensign/src/sample-pdf.ts";

async function openSign(page: Page): Promise<void> {
  await page.goto("/provensign/");
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
}

async function openSample(page: Page): Promise<void> {
  const bytes = Buffer.from(await makeSamplePdf());
  await page.locator("#file-pdf").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#page-indicator")).toHaveText(/Page 1 of \d+/);
  await expect(page.locator(".page[data-page='1'] canvas")).toBeVisible();
}

async function noOverflow(page: Page, width: number): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

test("open, annotate, save, and reload a PDF", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSign(page);
  await openSample(page);
  await expect(page.locator("#page-indicator")).toHaveText("Page 1 of 2");
  await noOverflow(page, 1280);

  const text = page.locator(".page[data-page='1'] .textLayer span").filter({ hasText: "Hello ProvenSign" }).first();
  await expect(text).toBeVisible();
  await text.selectText();
  await page.locator('[data-tool="highlight"]').click();
  await expect(page.locator(".annot-highlight")).toHaveCount(1);

  await page.locator('[data-tool="note"]').click();
  const pageBox = await page.locator(".page[data-page='1']").boundingBox();
  expect(pageBox).toBeTruthy();
  await page.mouse.click(pageBox!.x + 80, pageBox!.y + 120);
  await expect(page.locator("#notes-pane")).toBeVisible();
  await page.locator("#note-list textarea").fill("Please review");
  await page.locator("#note-list textarea").dispatchEvent("change");
  await expect(page.locator(".annot-note")).toHaveCount(1);

  await page.locator('[data-tool="redact-mark"]').click();
  await page.mouse.move(pageBox!.x + 70, pageBox!.y + 150);
  await page.mouse.down();
  await page.mouse.move(pageBox!.x + 220, pageBox!.y + 180, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".annot-redact-mark")).toHaveCount(1);
  await expect(page.locator(".redact-label")).toHaveText("Marked, not yet removed");

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#download-btn").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const savedPath = await download.path();
  expect(savedPath).toBeTruthy();
  const saved = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of saved!) chunks.push(Buffer.from(chunk));
  const savedBytes = Buffer.concat(chunks);

  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
  await page.locator("#file-pdf").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: savedBytes });
  await expect(page.locator("#page-indicator")).toHaveText("Page 1 of 2");
  await expect(page.locator(".annot-highlight")).toHaveCount(1);
  await expect(page.locator(".annot-note")).toHaveCount(1);
  await expect(page.locator(".redact-label")).toHaveText("Marked, not yet removed");
  const hashes = await page.evaluate(async () => {
    const api = (window as unknown as { __pdf: { baseSha256: () => string; baseLength: () => number; saveBytes: () => Promise<Uint8Array> } }).__pdf;
    const before = { hash: api.baseSha256(), length: api.baseLength() };
    await api.saveBytes();
    return { before, after: { hash: api.baseSha256(), length: api.baseLength() } };
  });
  expect(hashes.after.hash).toBe(hashes.before.hash);
  expect(hashes.after.length).toBe(hashes.before.length);
});

test("desktop and phone layouts have no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSign(page);
  await openSample(page);
  await noOverflow(page, 1280);
  await expect(page.locator("#thumbs .thumb")).toHaveCount(2);
  await expect(page.locator("#toolbar")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#toolbar")).toBeVisible();
  await noOverflow(page, 390);
  const toolbar = await page.locator("#toolbar").boundingBox();
  expect(toolbar).toBeTruthy();
  expect(toolbar!.y).toBeGreaterThan(700);
  expect(toolbar!.x + toolbar!.width).toBeLessThanOrEqual(390);
});
