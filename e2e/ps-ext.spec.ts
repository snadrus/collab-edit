import { expect, test, type Page } from "playwright/test";

const TREPEN = JSON.stringify({
  format: "felarumi",
  version: 1,
  title: "Legacy notes",
  snapshot: { text: "Hello from an old trepen file\n", runs: [{ n: 30, s: { h: "normal", align: "left" } }] },
  threads: [],
});

async function openDoc(page: Page): Promise<void> {
  const created = await page.request.post("/api/docs", { data: { title: "Notes" } });
  expect(created.ok()).toBeTruthy();
  const { id } = (await created.json()) as { id: string };
  await page.goto("/d/" + id);
  await page.waitForFunction(() => window.__editor?.ready === true);
  await page.locator(".page").first().waitFor();
}

test("File → ProvenPen download uses the .pspen extension", async ({ page }) => {
  await openDoc(page);
  await page.locator("#title").fill("Quarterly review");
  await page.locator('[data-menu="file"]').click();
  const download = page.waitForEvent("download");
  await page.locator('[data-act="download-felarumi"]').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Quarterly_review.pspen");
});

test("opening an existing .trepen file still loads its content", async ({ page }) => {
  await openDoc(page);
  await page.locator("#import-file").setInputFiles({
    name: "Legacy notes.trepen",
    mimeType: "application/json",
    buffer: Buffer.from(TREPEN),
  });
  await expect.poll(() => page.evaluate(() => window.__editor!.getText())).toContain("Hello from an old trepen file");
});
