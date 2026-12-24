import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from "pdfjs-dist";

export interface PdfjsLib {
  getDocument: typeof import("pdfjs-dist").getDocument;
  GlobalWorkerOptions: typeof import("pdfjs-dist").GlobalWorkerOptions;
  TextLayer: typeof import("pdfjs-dist").TextLayer;
  AnnotationMode: typeof import("pdfjs-dist").AnnotationMode;
}

export interface OutlineItem {
  title: string;
  page: number;
  items: OutlineItem[];
}

export interface PageView {
  pageNumber: number;
  viewport: PageViewport;
  wrap: HTMLElement;
}

let pdfjs: PdfjsLib | null = null;

export async function loadPdfjs(): Promise<PdfjsLib> {
  if (pdfjs) return pdfjs;
  const lib = await import("pdfjs-dist");
  lib.GlobalWorkerOptions.workerSrc = new URL("/pdf/pdf.worker.min.mjs", location.origin).href;
  pdfjs = lib;
  return lib;
}

export async function openDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const lib = await loadPdfjs();
  const task = lib.getDocument({
    data: bytes.slice(),
    wasmUrl: new URL("/pdf/wasm/", location.origin).href,
    standardFontDataUrl: new URL("/pdf/standard_fonts/", location.origin).href,
    cMapUrl: new URL("/pdf/cmaps/", location.origin).href,
    cMapPacked: true,
    useWorkerFetch: true,
    disableWorkerRendering: true,
  });
  return task.promise;
}

async function outlinePage(doc: PDFDocumentProxy, dest: string | unknown[] | null): Promise<number> {
  if (!dest) return 1;
  try {
    const resolved = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!resolved || !resolved.length) return 1;
    const ref = resolved[0];
    if (ref && typeof ref === "object") return (await doc.getPageIndex(ref as { num: number; gen: number })) + 1;
  } catch {
    return 1;
  }
  return 1;
}

export async function readOutline(doc: PDFDocumentProxy): Promise<OutlineItem[]> {
  const raw = (await doc.getOutline()) || [];
  const walk = async (nodes: typeof raw): Promise<OutlineItem[]> => {
    const out: OutlineItem[] = [];
    for (const node of nodes) {
      out.push({
        title: node.title || "Untitled",
        page: await outlinePage(doc, node.dest),
        items: node.items?.length ? await walk(node.items) : [],
      });
    }
    return out;
  };
  return walk(raw);
}

export async function renderPage(
  page: PDFPageProxy,
  scale: number,
  host: HTMLElement,
): Promise<PageView> {
  const lib = await loadPdfjs();
  const viewport = page.getViewport({ scale });
  host.replaceChildren();
  host.style.width = `${viewport.width}px`;
  host.style.height = `${viewport.height}px`;
  host.style.setProperty("--total-scale-factor", String(scale));
  host.dataset.page = String(page.pageNumber);

  const canvas = document.createElement("canvas");
  canvas.className = "page-canvas";
  const output = window.devicePixelRatio || 1;
  canvas.width = Math.floor(viewport.width * output);
  canvas.height = Math.floor(viewport.height * output);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");
  ctx.setTransform(output, 0, 0, output, 0, 0);
  await page.render({
    canvasContext: ctx,
    canvas,
    viewport,
    annotationMode: lib.AnnotationMode.DISABLE,
  }).promise;

  const textLayer = document.createElement("div");
  textLayer.className = "textLayer";
  const textContent = await page.getTextContent();
  const layer = new lib.TextLayer({ textContentSource: textContent, container: textLayer, viewport });
  await layer.render();

  const overlay = document.createElement("div");
  overlay.className = "annot-layer";
  overlay.dataset.page = String(page.pageNumber);

  host.append(canvas, textLayer, overlay);
  return { pageNumber: page.pageNumber, viewport, wrap: host };
}

export async function renderThumb(page: PDFPageProxy, canvas: HTMLCanvasElement, width: number): Promise<void> {
  const base = page.getViewport({ scale: 1 });
  const scale = width / base.width;
  const viewport = page.getViewport({ scale });
  const output = window.devicePixelRatio || 1;
  canvas.width = Math.floor(viewport.width * output);
  canvas.height = Math.floor(viewport.height * output);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(output, 0, 0, output, 0, 0);
  const lib = await loadPdfjs();
  await page.render({
    canvasContext: ctx,
    canvas,
    viewport,
    annotationMode: lib.AnnotationMode.DISABLE,
  }).promise;
}

export function fitWidthScale(pageWidth: number, available: number): number {
  if (pageWidth <= 0) return 1;
  return Math.max(0.25, Math.min(3, (available - 24) / pageWidth));
}

export function pdfRectFromClient(
  viewport: PageViewport,
  pageBox: DOMRect,
  client: { left: number; top: number; right: number; bottom: number },
): { x: number; y: number; w: number; h: number } {
  const x1 = client.left - pageBox.left;
  const y1 = client.top - pageBox.top;
  const x2 = client.right - pageBox.left;
  const y2 = client.bottom - pageBox.top;
  const [px1, py1] = viewport.convertToPdfPoint(x1, y2);
  const [px2, py2] = viewport.convertToPdfPoint(x2, y1);
  const x = Math.min(px1, px2);
  const y = Math.min(py1, py2);
  return { x, y, w: Math.abs(px2 - px1), h: Math.abs(py2 - py1) };
}

export function clientRectFromPdf(
  viewport: PageViewport,
  rect: { x: number; y: number; w: number; h: number },
): { left: number; top: number; width: number; height: number } {
  const [x1, y1] = viewport.convertToViewportPoint(rect.x, rect.y + rect.h);
  const [x2, y2] = viewport.convertToViewportPoint(rect.x + rect.w, rect.y);
  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function pdfPointFromClient(viewport: PageViewport, pageBox: DOMRect, clientX: number, clientY: number): { x: number; y: number } {
  const [x, y] = viewport.convertToPdfPoint(clientX - pageBox.left, clientY - pageBox.top);
  return { x, y };
}
