import { chipLabel, type CharStyle, type Doc, type Heading } from "../shared/doc.ts";
import { EMBED, isBreak } from "../shared/delta.ts";

const PREF = "fipen:screen-reader";

export function screenReaderPref(): boolean {
  try {
    return localStorage.getItem(PREF) !== "0";
  } catch {
    return true;
  }
}

export function storeScreenReader(on: boolean): void {
  try {
    localStorage.setItem(PREF, on ? "1" : "0");
  } catch {
    /* private mode */
  }
}

/** Polite announcement. The live region stays in the tree when support is off so the toggle itself is heard. */
export function speak(message: string): void {
  const live = document.querySelector("#sr-live");
  if (!live) return;
  live.textContent = message;
}

const MARK: Record<string, string> = {
  b: "Bold",
  i: "Italic",
  u: "Underline",
  strike: "Strikethrough",
  sup: "Superscript",
  sub: "Subscript",
  sc: "Small caps",
};

export function markAnnouncement(key: string, on: boolean): string {
  return (MARK[key] || key) + (on ? "" : " off");
}

const HEAD: Record<Heading, string> = {
  normal: "Normal text",
  title: "Title",
  subtitle: "Subtitle",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  h4: "Heading 4",
  h5: "Heading 5",
  h6: "Heading 6",
};

export function headingAnnouncement(h: Heading): string {
  return HEAD[h];
}

function inlineKey(style: CharStyle | undefined): string {
  const s = style || {};
  return [s.b ? "b" : "", s.i ? "i" : "", s.u ? "u" : "", s.strike ? "s" : "", s.link || ""].join("\0");
}

function blockTag(style: CharStyle): "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" {
  const h = style.h;
  if (h === "h1" || h === "h2" || h === "h3" || h === "h4" || h === "h5" || h === "h6") return h;
  return "p";
}

function visibleChar(doc: Doc, index: number): string {
  const ch = doc.text[index];
  if (ch === EMBED) return chipLabel(doc.styles[index]) || "Object";
  if (ch === "\u001c") return "";
  return ch;
}

function wrapInline(text: string, style: CharStyle | undefined): Node {
  let node: Node = document.createTextNode(text);
  if (!style || !text) return node;
  if (style.b) {
    const el = document.createElement("strong");
    el.append(node);
    node = el;
  }
  if (style.i) {
    const el = document.createElement("em");
    el.append(node);
    node = el;
  }
  if (style.u) {
    const el = document.createElement("u");
    el.append(node);
    node = el;
  }
  if (style.strike) {
    const el = document.createElement("s");
    el.append(node);
    node = el;
  }
  if (style.link) {
    const el = document.createElement("a");
    el.href = style.link;
    el.append(node);
    node = el;
  }
  return node;
}

function caretSpan(): HTMLSpanElement {
  const span = document.createElement("span");
  span.dataset.caret = "";
  return span;
}

/** Rebuild the offscreen document mirror, including a caret marker and the selected range. */
export function renderScreenReader(root: HTMLElement, doc: Doc, anchor: number, head: number, on: boolean): void {
  root.setAttribute("aria-hidden", on ? "false" : "true");
  root.dataset.anchor = String(anchor);
  root.dataset.head = String(head);
  root.replaceChildren();
  if (!on) return;
  const lo = Math.min(anchor, head);
  const hi = Math.max(anchor, head);
  const collapsed = anchor === head;
  let i = 0;
  while (i < doc.text.length) {
    let end = i;
    while (end < doc.text.length && !isBreak(doc.text[end])) end++;
    const para = doc.styles[Math.min(end, doc.styles.length - 1)] || {};
    const block = document.createElement(blockTag(para));
    if (para.h === "title" || para.h === "subtitle") block.dataset.style = para.h;
    let at = i;
    while (at < end) {
      if (collapsed && at === head) block.append(caretSpan());
      const embed = doc.text[at] === EMBED;
      const key = inlineKey(doc.styles[at]);
      let next = at + 1;
      if (!embed) {
        while (
          next < end &&
          doc.text[next] !== EMBED &&
          inlineKey(doc.styles[next]) === key &&
          next !== lo &&
          next !== hi &&
          next !== head
        ) next++;
      }
      let text = "";
      for (let k = at; k < next; k++) text += visibleChar(doc, k);
      let node = wrapInline(text, doc.styles[at]);
      if (!collapsed && at >= lo && at < hi && text) {
        const mark = document.createElement("mark");
        mark.append(node);
        node = mark;
      }
      if (text || node.nodeType === Node.ELEMENT_NODE) block.append(node);
      at = next;
    }
    if (collapsed && head === end) block.append(caretSpan());
    const list = para.list;
    if (list === "bullet" || list === "numbered" || list === "check") {
      const wrap = document.createElement(list === "numbered" ? "ol" : "ul");
      const item = document.createElement("li");
      if (list === "check") item.setAttribute("aria-checked", para.check ? "true" : "false");
      if (list === "numbered" && para.ls != null && para.ls > 1) wrap.setAttribute("start", String(para.ls));
      item.append(...block.childNodes);
      wrap.append(item);
      root.append(wrap);
    } else root.append(block);
    i = Math.min(doc.text.length, end + 1);
  }
}
