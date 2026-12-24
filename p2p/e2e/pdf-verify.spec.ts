import { expect, test, type Page } from "playwright/test";
import { readFileSync } from "node:fs";
import { type Hex } from "viem";
import { blankSession } from "../../apps/provensign/src/model.ts";
import { appendSignatureUpdate } from "../../apps/provensign/src/pdf-sign-write.ts";
import { makeSamplePdf } from "../../apps/provensign/src/sample-pdf.ts";
import { addSignature, signPdf, signerFromPrivateKey } from "../../apps/provensign/src/sign.ts";
import { verifyPdf } from "../../apps/provensign/src/verify.ts";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const CID = "bafyMockPdfPieceCid";

async function signedFixture(): Promise<{ bytes: Buffer; sha: string; address: string }> {
  const base = await makeSamplePdf();
  const session = blankSession("Lease");
  const signer = signerFromPrivateKey(KEY, "wallet", "Ada");
  const stored = await signPdf(session, base, signer, { timestamp: 1_700_000_000_000, name: "Ada" }, { ensureBasePieceCid: async () => CID });
  const written = await appendSignatureUpdate(base, stored, base.length);
  stored.revisionEnd = written.revisionEnd;
  addSignature(session, stored);
  const verified = await verifyPdf(written.bytes);
  return { bytes: Buffer.from(written.bytes), sha: verified.baseSha256, address: signer.address };
}

async function openVerify(page: Page, path = "/provensign/?verify=1"): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => (window as unknown as { __pdfVerify?: { ready: boolean } }).__pdfVerify?.ready === true);
  await expect(page.locator("#verify-page")).toBeVisible();
}

async function dropPdf(page: Page, name: string, bytes: Buffer): Promise<void> {
  await page.locator("#verify-file").setInputFiles({ name, mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator("#verify-result")).toBeVisible();
}

async function noOverflow(page: Page, width: number): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

async function downloadNamed(page: Page, selector: string): Promise<Buffer> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator(selector).click()]);
  const file = await download.path();
  expect(file).toBeTruthy();
  return readFileSync(file!);
}

test("standalone verify lists signers, detects tampering, works offline, and exports audit files", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const fixture = await signedFixture();
  await openVerify(page);
  await dropPdf(page, "lease.pdf", fixture.bytes);
  await expect(page.locator("#standalone-overall")).toHaveText("Valid");
  await expect(page.locator("#standalone-filename")).toHaveText("lease.pdf");
  await expect(page.locator("#standalone-sha")).toHaveText(fixture.sha);
  await expect(page.locator("#standalone-cid")).toHaveText(CID);
  await expect(page.locator("#standalone-integrity")).toHaveText("intact");
  await expect(page.locator("#standalone-list")).toContainText("Ada");
  await expect(page.locator("#standalone-list")).toContainText(fixture.address);
  await expect(page.locator("#standalone-list")).toContainText("Wallet");
  await expect(page.locator("#standalone-list")).toContainText("Valid");
  await noOverflow(page, 1280);

  const tampered = Buffer.from(fixture.bytes);
  tampered[20] = tampered[20] ^ 0xff;
  await dropPdf(page, "lease.pdf", tampered);
  await expect(page.locator("#standalone-overall")).toHaveText("This PDF changed after it was signed");
  await expect(page.locator("#standalone-integrity")).toHaveText("changed");
  await expect(page.locator("#standalone-list")).toContainText("This PDF changed after it was signed");

  await dropPdf(page, "lease.pdf", fixture.bytes);
  await expect(page.locator("#standalone-overall")).toHaveText("Valid");

  await page.context().setOffline(true);
  await dropPdf(page, "lease.pdf", fixture.bytes);
  await expect(page.locator("#standalone-overall")).toHaveText("Valid");
  await expect(page.locator("#standalone-list")).toContainText("Valid");
  await page.context().setOffline(false);

  const auditPdf = await downloadNamed(page, "#audit-pdf");
  expect(auditPdf.subarray(0, 4).toString("latin1")).toBe("%PDF");
  const auditPdfText = auditPdf.toString("latin1");
  expect(auditPdfText).toContain("lease.pdf");
  expect(auditPdfText).toContain(fixture.sha);
  expect(auditPdfText).toContain("Ada");

  const auditJson = JSON.parse((await downloadNamed(page, "#audit-json")).toString("utf8")) as {
    fileName: string;
    baseSha256: string;
    signers: { name: string; address: string }[];
  };
  expect(auditJson.fileName).toBe("lease.pdf");
  expect(auditJson.baseSha256).toBe(fixture.sha);
  expect(auditJson.signers).toHaveLength(1);
  expect(auditJson.signers[0].name).toBe("Ada");
  expect(auditJson.signers[0].address.toLowerCase()).toBe(fixture.address.toLowerCase());

  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page, 390);
  await expect(page.locator("#audit-pdf")).toBeVisible();
  await expect(page.locator("#audit-json")).toBeVisible();
});

test("verify route and downloaded signed PDF re-verify cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const fixture = await signedFixture();
  await openVerify(page, "/provensign/verify");
  await dropPdf(page, "lease.pdf", fixture.bytes);
  await expect(page.locator("#standalone-overall")).toHaveText("Valid");

  await page.goto("/provensign/");
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
  await expect(page.locator("#verify-btn")).toHaveText("Verify");
  await expect(page.locator("#empty-verify")).toBeVisible();
  await page.locator("#file-pdf").setInputFiles({ name: "lease.pdf", mimeType: "application/pdf", buffer: fixture.bytes });
  await expect(page.locator("#page-indicator")).toHaveText(/Page 1 of \d+/);
  await expect(page.locator("#status")).toHaveText("Signed");

  const downloaded = await downloadNamed(page, "#download-btn");
  expect(downloaded.subarray(0, 4).toString("latin1")).toBe("%PDF");
  expect(downloaded.equals(fixture.bytes)).toBe(true);

  await page.locator("#verify-btn").click();
  await expect(page.locator("#signatures")).toBeVisible();
  await expect(page.locator("#verify-overall")).toHaveText("Valid");
  const drawerPdf = await downloadNamed(page, "#audit-pdf-drawer");
  expect(drawerPdf.subarray(0, 4).toString("latin1")).toBe("%PDF");
  expect(drawerPdf.toString("latin1")).toContain(fixture.sha);
  const drawerJson = JSON.parse((await downloadNamed(page, "#audit-json-drawer")).toString("utf8")) as { fileName: string; signers: unknown[] };
  expect(drawerJson.fileName).toBe("lease.pdf");
  expect(drawerJson.signers).toHaveLength(1);

  await openVerify(page);
  await dropPdf(page, "lease.pdf", downloaded);
  await expect(page.locator("#standalone-overall")).toHaveText("Valid");
  await expect(page.locator("#standalone-list")).toContainText("Ada");

  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page, 390);
  await page.goto("/provensign/");
  await page.waitForFunction(() => (window as unknown as { __pdf?: { ready: boolean } }).__pdf?.ready === true);
  await page.locator("#file-pdf").setInputFiles({ name: "lease.pdf", mimeType: "application/pdf", buffer: downloaded });
  await expect(page.locator(".page[data-page='1'] canvas")).toBeVisible();
  await page.locator("#verify-btn").click();
  await expect(page.locator("#sign-sheet")).toBeVisible();
  await expect(page.locator("#audit-pdf-drawer")).toBeVisible();
  await noOverflow(page, 390);
});
