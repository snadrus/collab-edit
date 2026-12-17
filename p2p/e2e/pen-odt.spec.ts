import { expect, test, type Page } from "playwright/test";
import { zipFiles } from "../../src/shared/zip.ts";

const enc = new TextEncoder();

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await page.locator("#pages .page").first().click({ position: { x: 200, y: 150 } });
}

async function body(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText());
}

async function importFile(page: Page, name: string, mimeType: string, data: Uint8Array): Promise<void> {
  await page.locator(".menu-btn[data-menu=file]").click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("[data-act=import]").click();
  await (await chooser).setFiles({ name, mimeType, buffer: Buffer.from(data) });
}

test("File > Open imports an OpenDocument file with paragraphs and bold, and docx and trepen still open", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("placeholder");
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"><office:automatic-styles><style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style></office:automatic-styles><office:body><office:text><text:p><text:span text:style-name="T1">OpenDocument</text:span> import works</text:p></office:text></office:body></office:document-content>`;
  const odt = await zipFiles([
    { name: "mimetype", data: enc.encode("application/vnd.oasis.opendocument.text"), store: true },
    { name: "content.xml", data: enc.encode(content) },
  ]);
  await importFile(page, "note.odt", "application/vnd.oasis.opendocument.text", odt);
  await expect.poll(() => body(page)).toContain("OpenDocument import works");
  await expect.poll(() => body(page)).not.toContain("<?xml");
  await expect.poll(() => body(page)).not.toContain("content.xml");
  const bold = await page.evaluate(() => {
    const ed = (window as unknown as { __editor: { styleAt: (i: number) => { b?: boolean } } }).__editor;
    return { first: ed.styleAt(0).b === true, lastOfWord: ed.styleAt(11).b === true, space: ed.styleAt(12).b === true };
  });
  expect(bold).toEqual({ first: true, lastOfWord: true, space: false });

  const docxXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Docx still opens</w:t></w:r></w:p></w:body></w:document>`;
  const docx = await zipFiles([{ name: "word/document.xml", data: enc.encode(docxXml) }]);
  await importFile(page, "note.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", docx);
  await expect.poll(() => body(page)).toContain("Docx still opens");
  await expect.poll(() => body(page)).not.toContain("OpenDocument");

  const trepen = enc.encode(JSON.stringify({
    format: "felarumi",
    version: 1,
    title: "Native",
    snapshot: { text: "Native file still opens\n", runs: [{ n: 24, s: { h: "normal", align: "left" } }] },
    threads: [],
  }));
  await importFile(page, "note.trepen", "application/json", trepen);
  await expect.poll(() => body(page)).toContain("Native file still opens");
  await expect.poll(() => body(page)).not.toContain("Docx still opens");
});
