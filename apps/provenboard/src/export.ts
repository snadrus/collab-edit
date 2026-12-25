/** Board export: SVG, PNG, PDF, and canonical `.psboard` JSON. */

import { rerouteConnectors, routeConnector } from "./connectors.ts";
import {
  BOARD_MIME,
  type Board,
  type BoardObject,
  type ShapeObject,
  canonicalBoard,
  cloneBoard,
  contentBounds,
  parseBoardFile,
  sanitizeBoard,
} from "./model.ts";

export { BOARD_MIME };

function xml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function shapePath(obj: ShapeObject): string {
  const { x, y, w, h } = obj;
  if (obj.shape === "ellipse") {
    const cx = x + w / 2;
    const cy = y + h / 2;
    return `M ${cx - w / 2} ${cy} a ${w / 2} ${h / 2} 0 1 0 ${w} 0 a ${w / 2} ${h / 2} 0 1 0 ${-w} 0`;
  }
  if (obj.shape === "diamond") {
    return `M ${x + w / 2} ${y} L ${x + w} ${y + h / 2} L ${x + w / 2} ${y + h} L ${x} ${y + h / 2} Z`;
  }
  if (obj.shape === "roundRect") {
    const r = Math.min(16, w / 4, h / 4);
    return `M ${x + r} ${y} H ${x + w - r} Q ${x + w} ${y} ${x + w} ${y + r} V ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} H ${x + r} Q ${x} ${y + h} ${x} ${y + h - r} V ${y + r} Q ${x} ${y} ${x + r} ${y} Z`;
  }
  return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
}

function objectSvg(board: Board, obj: BoardObject): string {
  if (obj.type === "frame") {
    return `<g data-id="${xml(obj.id)}"><rect x="${obj.x}" y="${obj.y}" width="${obj.w}" height="${obj.h}" fill="none" stroke="#5f6368" stroke-dasharray="6 4"/><text x="${obj.x + 8}" y="${obj.y - 6}" font-size="13" fill="#5f6368">${xml(obj.title)}</text></g>`;
  }
  if (obj.type === "sticky") {
    return `<g data-id="${xml(obj.id)}"><rect x="${obj.x}" y="${obj.y}" width="${obj.w}" height="${obj.h}" fill="${xml(obj.fill)}" stroke="#e0c36a"/><text x="${obj.x + 10}" y="${obj.y + 24}" font-size="${obj.textSize}" fill="#202124">${xml(obj.text)}</text>${obj.author ? `<text x="${obj.x + 10}" y="${obj.y + obj.h - 10}" font-size="11" fill="#5f6368">${xml(obj.author)}</text>` : ""}</g>`;
  }
  if (obj.type === "shape") {
    return `<g data-id="${xml(obj.id)}"><path d="${shapePath(obj)}" fill="${xml(obj.fill)}" stroke="${xml(obj.stroke)}" stroke-width="2"/>${obj.text ? `<text x="${obj.x + obj.w / 2}" y="${obj.y + obj.h / 2}" font-size="${obj.textSize}" text-anchor="middle" fill="#202124">${xml(obj.text)}</text>` : ""}</g>`;
  }
  if (obj.type === "text") {
    return `<g data-id="${xml(obj.id)}"><text x="${obj.x}" y="${obj.y + obj.textSize}" font-size="${obj.textSize}" fill="${xml(obj.color)}">${xml(obj.text)}</text></g>`;
  }
  if (obj.type === "image") {
    return `<image data-id="${xml(obj.id)}" href="${xml(obj.src)}" x="${obj.x}" y="${obj.y}" width="${obj.w}" height="${obj.h}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  if (obj.type === "stroke") {
    const d = obj.points.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" ");
    const opacity = obj.kind === "marker" ? 0.45 : 1;
    return `<path data-id="${xml(obj.id)}" d="${d}" fill="none" stroke="${xml(obj.color)}" stroke-width="${obj.width}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`;
  }
  if (obj.type === "connector") {
    const { from, to } = routeConnector(board, obj);
    const marker = obj.arrow ? ` marker-end="url(#arrow)"` : "";
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2;
    return `<g data-id="${xml(obj.id)}"><line x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" stroke="${xml(obj.stroke)}" stroke-width="2"${marker}/>${obj.label ? `<text x="${midX}" y="${midY - 6}" font-size="12" text-anchor="middle" fill="#202124">${xml(obj.label)}</text>` : ""}</g>`;
  }
  return "";
}

export function exportSvg(board: Board): string {
  const copy = cloneBoard(sanitizeBoard(board));
  rerouteConnectors(copy);
  const bounds = contentBounds(copy) || { x: 0, y: 0, w: 800, h: 600 };
  const pad = 32;
  const x = bounds.x - pad;
  const y = bounds.y - pad;
  const w = bounds.w + pad * 2;
  const h = bounds.h + pad * 2;
  const objects = [...copy.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  const body = objects.map((obj) => objectSvg(copy, obj)).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#202124"/></marker></defs><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#f8f9fa"/>${body}</svg>`;
}

export function exportJson(board: Board): string {
  const copy = cloneBoard(sanitizeBoard(board));
  rerouteConnectors(copy);
  return canonicalBoard(copy);
}

export function importBoard(raw: string): Board {
  const board = parseBoardFile(raw);
  rerouteConnectors(board);
  return board;
}

function pdfEscape(s: string): string {
  return [...s].map((ch) => {
    const c = ch.charCodeAt(0);
    if (ch === "\\" || ch === "(" || ch === ")") return "\\" + ch;
    if (c < 32 || c > 126) return "?";
    return ch;
  }).join("");
}

function hexRgb(color: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const m = (color || "").trim().match(/^#?([0-9a-fA-F]{6})$/);
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgb(c: [number, number, number]): string {
  return `${c[0].toFixed(3)} ${c[1].toFixed(3)} ${c[2].toFixed(3)}`;
}

function encodeLatin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function drawText(cmds: string[], text: string, x: number, y: number, size: number, color: string, pageH: number, originY: number): void {
  const fill = hexRgb(color, [0.125, 0.129, 0.141]);
  cmds.push("BT", `/F1 ${size.toFixed(2)} Tf`, `${rgb(fill)} rg`, `${x.toFixed(2)} ${(pageH - (y - originY) - size).toFixed(2)} Td`, `(${pdfEscape(text.slice(0, 200))}) Tj`, "ET");
}

export function exportPdf(board: Board): Uint8Array {
  const copy = cloneBoard(sanitizeBoard(board));
  rerouteConnectors(copy);
  const bounds = contentBounds(copy) || { x: 0, y: 0, w: 800, h: 600 };
  const pad = 36;
  const originX = bounds.x - pad;
  const originY = bounds.y - pad;
  const pageW = Math.max(200, bounds.w + pad * 2);
  const pageH = Math.max(200, bounds.h + pad * 2);
  const cmds: string[] = ["0.973 0.976 0.980 rg", `0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)} re f`];
  const objects = [...copy.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  for (const obj of objects) {
    const x = obj.x - originX;
    const y = obj.y - originY;
    const pdfY = pageH - y - obj.h;
    if (obj.type === "frame") {
      cmds.push("0.373 0.388 0.408 RG", "1 w", `${x.toFixed(2)} ${pdfY.toFixed(2)} ${obj.w.toFixed(2)} ${obj.h.toFixed(2)} re S`);
      drawText(cmds, obj.title, x, obj.y - 4, 12, "#5f6368", pageH, originY);
      continue;
    }
    if (obj.type === "sticky") {
      cmds.push(`${rgb(hexRgb(obj.fill, [0.992, 0.886, 0.576]))} rg`, `${x.toFixed(2)} ${pdfY.toFixed(2)} ${obj.w.toFixed(2)} ${obj.h.toFixed(2)} re f`);
      if (obj.text) drawText(cmds, obj.text, x + 8, obj.y + 8, obj.textSize, "#202124", pageH, originY);
      continue;
    }
    if (obj.type === "shape") {
      cmds.push(`${rgb(hexRgb(obj.fill, [1, 1, 1]))} rg`, `${rgb(hexRgb(obj.stroke, [0.125, 0.129, 0.141]))} RG`, "2 w");
      if (obj.shape === "ellipse") {
        const cx = x + obj.w / 2;
        const cy = pdfY + obj.h / 2;
        const rx = obj.w / 2;
        const ry = obj.h / 2;
        const k = 0.5523;
        cmds.push(
          `${(cx + rx).toFixed(2)} ${cy.toFixed(2)} m`,
          `${(cx + rx).toFixed(2)} ${(cy + ry * k).toFixed(2)} ${(cx + rx * k).toFixed(2)} ${(cy + ry).toFixed(2)} ${cx.toFixed(2)} ${(cy + ry).toFixed(2)} c`,
          `${(cx - rx * k).toFixed(2)} ${(cy + ry).toFixed(2)} ${(cx - rx).toFixed(2)} ${(cy + ry * k).toFixed(2)} ${(cx - rx).toFixed(2)} ${cy.toFixed(2)} c`,
          `${(cx - rx).toFixed(2)} ${(cy - ry * k).toFixed(2)} ${(cx - rx * k).toFixed(2)} ${(cy - ry).toFixed(2)} ${cx.toFixed(2)} ${(cy - ry).toFixed(2)} c`,
          `${(cx + rx * k).toFixed(2)} ${(cy - ry).toFixed(2)} ${(cx + rx).toFixed(2)} ${(cy - ry * k).toFixed(2)} ${(cx + rx).toFixed(2)} ${cy.toFixed(2)} c`,
          "B",
        );
      } else if (obj.shape === "diamond") {
        cmds.push(
          `${(x + obj.w / 2).toFixed(2)} ${(pdfY + obj.h).toFixed(2)} m`,
          `${(x + obj.w).toFixed(2)} ${(pdfY + obj.h / 2).toFixed(2)} l`,
          `${(x + obj.w / 2).toFixed(2)} ${pdfY.toFixed(2)} l`,
          `${x.toFixed(2)} ${(pdfY + obj.h / 2).toFixed(2)} l`,
          "h B",
        );
      } else {
        cmds.push(`${x.toFixed(2)} ${pdfY.toFixed(2)} ${obj.w.toFixed(2)} ${obj.h.toFixed(2)} re B`);
      }
      if (obj.text) drawText(cmds, obj.text, x + 8, obj.y + obj.h / 2, obj.textSize, "#202124", pageH, originY);
      continue;
    }
    if (obj.type === "text") {
      drawText(cmds, obj.text, x, obj.y, obj.textSize, obj.color, pageH, originY);
      continue;
    }
    if (obj.type === "stroke") {
      cmds.push(`${rgb(hexRgb(obj.color, [0.125, 0.129, 0.141]))} RG`, `${obj.width.toFixed(2)} w`, "1 J 1 j");
      obj.points.forEach((p, i) => {
        const px = p.x - originX;
        const py = pageH - (p.y - originY);
        cmds.push(`${px.toFixed(2)} ${py.toFixed(2)} ${i ? "l" : "m"}`);
      });
      cmds.push("S");
      continue;
    }
    if (obj.type === "connector") {
      const { from, to } = routeConnector(copy, obj);
      cmds.push(`${rgb(hexRgb(obj.stroke, [0.125, 0.129, 0.141]))} RG`, "2 w");
      cmds.push(`${(from.x - originX).toFixed(2)} ${(pageH - (from.y - originY)).toFixed(2)} m`);
      cmds.push(`${(to.x - originX).toFixed(2)} ${(pageH - (to.y - originY)).toFixed(2)} l S`);
      if (obj.arrow) {
        const ang = Math.atan2(to.y - from.y, to.x - from.x);
        const ax = to.x - originX;
        const ay = pageH - (to.y - originY);
        const len = 10;
        cmds.push(
          `${ax.toFixed(2)} ${ay.toFixed(2)} m`,
          `${(ax - len * Math.cos(ang - 0.4)).toFixed(2)} ${(ay + len * Math.sin(ang - 0.4)).toFixed(2)} l`,
          `${(ax - len * Math.cos(ang + 0.4)).toFixed(2)} ${(ay + len * Math.sin(ang + 0.4)).toFixed(2)} l h f`,
        );
      }
      continue;
    }
    if (obj.type === "image") {
      cmds.push("0.9 0.9 0.9 rg", `${x.toFixed(2)} ${pdfY.toFixed(2)} ${obj.w.toFixed(2)} ${obj.h.toFixed(2)} re f`);
    }
  }
  const stream = encodeLatin1(cmds.join("\n"));
  const objectsPdf: Uint8Array[] = [];
  const add = (body: string | Uint8Array) => {
    objectsPdf.push(typeof body === "string" ? encodeLatin1(body) : body);
    return objectsPdf.length;
  };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PLACEHOLDER");
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const contentId = add(concat([encodeLatin1(`<< /Length ${stream.length} >>\nstream\n`), stream, encodeLatin1("\nendstream")]));
  const pageId = add(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`,
  );
  objectsPdf[1] = encodeLatin1(`<< /Type /Pages /Count 1 /Kids [${pageId} 0 R] >>`);
  const chunks: Uint8Array[] = [encodeLatin1("%PDF-1.4\n")];
  const offsets: number[] = [0];
  let pos = chunks[0].length;
  objectsPdf.forEach((body, i) => {
    offsets.push(pos);
    const head = encodeLatin1(`${i + 1} 0 obj\n`);
    const tail = encodeLatin1("\nendobj\n");
    chunks.push(head, body, tail);
    pos += head.length + body.length + tail.length;
  });
  const xref = pos;
  let xrefStr = `xref\n0 ${objectsPdf.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objectsPdf.length; i++) xrefStr += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  xrefStr += `trailer\n<< /Size ${objectsPdf.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  chunks.push(encodeLatin1(xrefStr));
  return concat(chunks);
}

export async function exportPngBlob(board: Board): Promise<Blob> {
  const svg = exportSvg(board);
  const blob = new Blob([svg], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, img.width || 800);
    canvas.height = Math.max(1, img.height || 600);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#f8f9fa";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("PNG export failed");
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not rasterize board"));
    img.src = url;
  });
}

export function downloadBlob(bytes: BlobPart, name: string, type: string): void {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
