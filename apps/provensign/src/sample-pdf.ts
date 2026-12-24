import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

/** Two-page sample with selectable text, an outline-friendly title, and one AcroForm field. */
export async function makeSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page1 = doc.addPage([612, 792]);
  page1.drawText("Hello ProvenSign", { x: 72, y: 700, size: 24, font, color: rgb(0.1, 0.1, 0.1) });
  page1.drawText("Select this sentence to highlight.", { x: 72, y: 660, size: 14, font });
  const form = doc.getForm();
  const name = form.createTextField("fullName");
  name.setText("");
  name.addToPage(page1, { x: 72, y: 600, width: 220, height: 24, font });
  const page2 = doc.addPage([612, 792]);
  page2.drawText("Page two of the sample.", { x: 72, y: 700, size: 18, font });
  doc.setTitle("ProvenSign sample");
  return doc.save({ useObjectStreams: false });
}
