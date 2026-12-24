import { type Annotation, type AnnotationKind, type PdfSession, type Rect, REDACT_LABEL, newId } from "./model.ts";
import { type FormWidget } from "./pdf-write.ts";
import { clientRectFromPdf, pdfPointFromClient, pdfRectFromClient, type PageView } from "./render.ts";

export type Tool =
  | "select"
  | "highlight"
  | "underline"
  | "strikeout"
  | "note"
  | "ink"
  | "textbox"
  | "rect"
  | "redact-mark"
  | "form-value"
  | "place-fields";

export interface AnnotateHost {
  session: () => PdfSession;
  pageView: (page: number) => PageView | undefined;
  widgets: () => FormWidget[];
  onChange: () => void;
  onNote: (annot: Annotation) => void;
  canAnnotate?: () => boolean;
}

const MARKUP: AnnotationKind[] = ["highlight", "underline", "strikeout"];

export class Annotator {
  tool: Tool = "select";
  private host: AnnotateHost;
  private drawing: { page: number; points: { x: number; y: number }[] } | null = null;
  private drag: { page: number; start: { x: number; y: number }; current: { x: number; y: number } } | null = null;

  constructor(host: AnnotateHost) {
    this.host = host;
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    document.body.dataset.tool = tool;
  }

  paint(): void {
    const session = this.host.session();
    for (const overlay of document.querySelectorAll<HTMLElement>(".annot-layer")) {
      overlay.replaceChildren();
      const page = Number(overlay.dataset.page || "0");
      const view = this.host.pageView(page);
      if (!view) continue;
      for (const annot of session.annotations.filter((item) => item.page === page)) {
        overlay.append(this.annotEl(annot, view));
      }
      if (this.tool === "form-value" || this.tool === "select") {
        for (const widget of this.host.widgets().filter((item) => item.page === page)) {
          overlay.append(this.formEl(widget, view, session));
        }
      }
    }
  }

  applyMarkupFromSelection(kind: AnnotationKind): boolean {
    if (this.host.canAnnotate && !this.host.canAnnotate()) return false;
    if (!MARKUP.includes(kind)) return false;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    const rects = [...range.getClientRects()].filter((box) => box.width > 1 && box.height > 1);
    if (!rects.length) return false;
    let added = false;
    for (const box of rects) {
      const pageEl = document.elementFromPoint(box.left + 1, box.top + 1)?.closest(".page") as HTMLElement | null;
      if (!pageEl) continue;
      const page = Number(pageEl.dataset.page || "0");
      const view = this.host.pageView(page);
      if (!view) continue;
      const rect = pdfRectFromClient(view.viewport, pageEl.getBoundingClientRect(), box);
      if (rect.w < 1 || rect.h < 1) continue;
      this.host.session().annotations.push({
        id: newId("ann"),
        kind,
        page,
        rect,
        color: kind === "highlight" ? "#ffe566" : kind === "underline" ? "#1a73e8" : "#c5221f",
        text: sel.toString().slice(0, 400),
      });
      added = true;
    }
    if (added) {
      sel.removeAllRanges();
      this.host.onChange();
    }
    return added;
  }

  bindPage(pageEl: HTMLElement): void {
    pageEl.addEventListener("pointerdown", (event) => this.onPointerDown(event, pageEl));
    pageEl.addEventListener("pointermove", (event) => this.onPointerMove(event, pageEl));
    pageEl.addEventListener("pointerup", (event) => this.onPointerUp(event, pageEl));
    pageEl.addEventListener("pointercancel", () => {
      this.drawing = null;
      this.drag = null;
    });
  }

  private annotEl(annot: Annotation, view: PageView): HTMLElement {
    const box = clientRectFromPdf(view.viewport, annot.rect);
    const el = document.createElement("div");
    el.className = `annot annot-${annot.kind}`;
    el.dataset.annotId = annot.id;
    el.style.left = `${box.left}px`;
    el.style.top = `${box.top}px`;
    el.style.width = `${Math.max(box.width, 8)}px`;
    el.style.height = `${Math.max(box.height, 8)}px`;
    if (annot.kind === "note") {
      el.textContent = "Note";
      el.title = annot.text || "Sticky note";
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        this.host.onNote(annot);
      });
    } else if (annot.kind === "textbox" || annot.kind === "form-value") {
      el.textContent = annot.text || annot.value || "";
    } else if (annot.kind === "redact-mark") {
      const label = document.createElement("span");
      label.className = "redact-label";
      label.textContent = REDACT_LABEL;
      el.append(label);
    } else if (annot.kind === "ink" && annot.ink) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `0 0 ${view.viewport.width} ${view.viewport.height}`);
      svg.classList.add("ink-svg");
      for (const stroke of annot.ink) {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
        const pts = stroke
          .map((pt) => {
            const [x, y] = view.viewport.convertToViewportPoint(pt.x, pt.y);
            return `${x},${y}`;
          })
          .join(" ");
        path.setAttribute("points", pts);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", annot.color || "#202124");
        path.setAttribute("stroke-width", "2");
        svg.append(path);
      }
      el.replaceChildren(svg);
      el.style.left = "0";
      el.style.top = "0";
      el.style.width = `${view.viewport.width}px`;
      el.style.height = `${view.viewport.height}px`;
      el.style.pointerEvents = "none";
    }
    return el;
  }

  private formEl(widget: FormWidget, view: PageView, session: PdfSession): HTMLElement {
    const box = clientRectFromPdf(view.viewport, widget.rect);
    const saved = session.annotations.find((item) => item.kind === "form-value" && item.field === widget.name);
    const input = document.createElement("input");
    input.className = "form-fill";
    input.dataset.field = widget.name;
    input.value = saved?.value ?? widget.value;
    input.setAttribute("aria-label", widget.name);
    input.style.left = `${box.left}px`;
    input.style.top = `${box.top}px`;
    input.style.width = `${Math.max(box.width, 24)}px`;
    input.style.height = `${Math.max(box.height, 18)}px`;
    input.disabled = !!(this.host.canAnnotate && !this.host.canAnnotate());
    input.addEventListener("change", () => {
      if (this.host.canAnnotate && !this.host.canAnnotate()) return;
      const existing = session.annotations.find((item) => item.kind === "form-value" && item.field === widget.name);
      if (existing) existing.value = input.value;
      else {
        session.annotations.push({
          id: newId("ann"),
          kind: "form-value",
          page: widget.page,
          rect: widget.rect,
          field: widget.name,
          value: input.value,
        });
      }
      this.host.onChange();
    });
    return input;
  }

  private onPointerDown(event: PointerEvent, pageEl: HTMLElement): void {
    if (this.host.canAnnotate && !this.host.canAnnotate()) return;
    if (this.tool === "select" || this.tool === "form-value" || this.tool === "place-fields") return;
    if ((event.target as HTMLElement).closest(".form-fill, .annot-note")) return;
    const page = Number(pageEl.dataset.page || "0");
    const view = this.host.pageView(page);
    if (!view) return;
    const pt = pdfPointFromClient(view.viewport, pageEl.getBoundingClientRect(), event.clientX, event.clientY);
    if (this.tool === "ink") {
      this.drawing = { page, points: [pt] };
      pageEl.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (this.tool === "note") {
      const annot: Annotation = {
        id: newId("ann"),
        kind: "note",
        page,
        rect: { x: pt.x, y: pt.y - 18, w: 18, h: 18 },
        text: "",
        color: "#fbbc04",
      };
      this.host.session().annotations.push(annot);
      this.host.onNote(annot);
      this.host.onChange();
      event.preventDefault();
      return;
    }
    if (this.tool === "textbox") {
      const text = window.prompt("Text box", "") || "";
      this.host.session().annotations.push({
        id: newId("ann"),
        kind: "textbox",
        page,
        rect: { x: pt.x, y: pt.y - 18, w: 160, h: 22 },
        text,
      });
      this.host.onChange();
      event.preventDefault();
      return;
    }
    if (MARKUP.includes(this.tool as AnnotationKind)) {
      if (this.applyMarkupFromSelection(this.tool as AnnotationKind)) event.preventDefault();
      return;
    }
    this.drag = { page, start: pt, current: pt };
    pageEl.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  private onPointerMove(event: PointerEvent, pageEl: HTMLElement): void {
    const page = Number(pageEl.dataset.page || "0");
    const view = this.host.pageView(page);
    if (!view) return;
    const pt = pdfPointFromClient(view.viewport, pageEl.getBoundingClientRect(), event.clientX, event.clientY);
    if (this.drawing && this.drawing.page === page) {
      this.drawing.points.push(pt);
      return;
    }
    if (this.drag && this.drag.page === page) this.drag.current = pt;
  }

  private onPointerUp(event: PointerEvent, pageEl: HTMLElement): void {
    const page = Number(pageEl.dataset.page || "0");
    if (this.drawing && this.drawing.page === page) {
      const points = this.drawing.points;
      this.drawing = null;
      if (points.length < 2) return;
      const xs = points.map((pt) => pt.x);
      const ys = points.map((pt) => pt.y);
      const rect: Rect = {
        x: Math.min(...xs),
        y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs) || 1,
        h: Math.max(...ys) - Math.min(...ys) || 1,
      };
      this.host.session().annotations.push({
        id: newId("ann"),
        kind: "ink",
        page,
        rect,
        ink: [points],
        color: "#202124",
      });
      this.host.onChange();
      return;
    }
    if (this.drag && this.drag.page === page) {
      const a = this.drag.start;
      const b = this.drag.current;
      this.drag = null;
      const rect: Rect = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.abs(b.x - a.x),
        h: Math.abs(b.y - a.y),
      };
      if (rect.w < 4 || rect.h < 4) return;
      const kind = this.tool === "redact-mark" ? "redact-mark" : "rect";
      this.host.session().annotations.push({
        id: newId("ann"),
        kind,
        page,
        rect,
        color: kind === "redact-mark" ? "#202124" : "#c5221f",
        text: kind === "redact-mark" ? REDACT_LABEL : "",
      });
      this.host.onChange();
    }
    void event;
    void pageEl;
  }
}
