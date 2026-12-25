/**
 * Decision D1: role tokens ride in the URL fragment as `&r=<token>`.
 * They are never sent to a server and never written to localStorage.
 * A live link with no `&r=` keeps the document's general access (default "edit").
 */
import {
  type Role,
  type ShareTokens,
  emptyTokens,
  normalizeRole,
  parseTokens,
  roleForToken,
} from "../../packages/core/src/access.ts";
import { splitPrivateFragment } from "./private-link.ts";

export type { Role, ShareTokens };
export { emptyTokens, normalizeRole, parseTokens, roleForToken };

const TOKEN_RE = /^[A-Za-z0-9_-]{6,80}$/;

export interface RoomFragment {
  secret: string;
  token: string;
  fp: string;
}

function randomToken(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function freshTokens(): ShareTokens {
  return { edit: randomToken(), comment: randomToken(), view: randomToken() };
}

/** ProvenSign share tokens, including the Signer link. Pen, Grid, and Deck keep `freshTokens`. */
export function freshPdfTokens(): ShareTokens {
  return { ...freshTokens(), signer: randomToken() };
}

export function ensureTokens(raw: unknown): ShareTokens {
  const parsed = parseTokens(raw);
  if (parsed.edit && parsed.comment && parsed.view) return parsed;
  const fresh = freshTokens();
  return {
    edit: parsed.edit || fresh.edit,
    comment: parsed.comment || fresh.comment,
    view: parsed.view || fresh.view,
    ...(parsed.signer ? { signer: parsed.signer } : {}),
  };
}

export function ensurePdfTokens(raw: unknown): ShareTokens {
  const parsed = ensureTokens(raw);
  if (parsed.signer) return parsed;
  return { ...parsed, signer: randomToken() };
}

/** Rotate one role's token. Older links of that role stop matching. */
export function rotateToken(tokens: ShareTokens, role: Role): ShareTokens {
  return { ...tokens, [role]: randomToken() };
}

export function stripTokens<T extends { tokens?: unknown }>(record: T): Omit<T, "tokens"> {
  const { tokens: _drop, ...rest } = record;
  return rest;
}

function cleanToken(value: string): string {
  let token = value;
  try {
    token = decodeURIComponent(value);
  } catch {
    token = value;
  }
  return TOKEN_RE.test(token) ? token : "";
}

/** Split `#secret`, `#secret&r=token`, and private `&fp=` tails. Role tokens stay out of the room secret. */
export function splitRoomFragment(hash: string): RoomFragment {
  const { secret: raw, fp } = splitPrivateFragment(hash);
  const at = raw.startsWith("r=") ? 0 : raw.indexOf("&r=");
  if (at < 0) return { secret: raw, token: "", fp };
  const secret = at === 0 ? "" : raw.slice(0, at);
  const rest = raw.slice(at === 0 ? 2 : at + 3);
  const end = rest.indexOf("&");
  const token = cleanToken(end < 0 ? rest : rest.slice(0, end));
  return { secret, token, fp };
}

export function joinRoomFragment(parts: RoomFragment): string {
  let hash = parts.secret || "";
  if (parts.token) hash += (hash ? "&" : "") + "r=" + encodeURIComponent(parts.token);
  if (parts.fp) hash += (hash ? "&" : "") + "fp=" + encodeURIComponent(parts.fp);
  return hash;
}

/** Role token from a location hash. Never persist this value. */
export function roleTokenFromHash(hash: string = typeof location === "undefined" ? "" : location.hash): string {
  return splitRoomFragment(hash).token;
}

export function withRoleToken(href: string, token: string): string {
  const url = new URL(href, typeof location === "undefined" ? "http://localhost" : location.href);
  const parts = splitRoomFragment(url.hash);
  url.hash = joinRoomFragment({ ...parts, token: token && TOKEN_RE.test(token) ? token : "" });
  return url.toString();
}

export function liveShareLink(href: string): string {
  return withRoleToken(href, "");
}

export function roleShareLinks(href: string, tokens: ShareTokens): { live: string; edit: string; comment: string; view: string; signer?: string } {
  const live = liveShareLink(href);
  return {
    live,
    edit: tokens.edit ? withRoleToken(live, tokens.edit) : live,
    comment: tokens.comment ? withRoleToken(live, tokens.comment) : live,
    view: tokens.view ? withRoleToken(live, tokens.view) : live,
    ...(tokens.signer ? { signer: withRoleToken(live, tokens.signer) } : {}),
  };
}

const COMMENT_TYPES = new Set([
  "thread",
  "threadedit",
  "threaddelete",
  "reply",
  "resolve",
  "assign",
  "react",
]);

const PRESENCE_TYPES = new Set(["sel", "name", "hello", "history", "preview", "compare"]);

/** Decision D8: View-link and Comment-link guests may ask and upvote while Q&A is open. */
const QA_AUDIENCE_TYPES = new Set(["qa:ask", "qa:vote"]);

export function isCommentMessage(t: string): boolean {
  return t.startsWith("comment:") || COMMENT_TYPES.has(t);
}

export function isPresenceMessage(t: string): boolean {
  return PRESENCE_TYPES.has(t);
}

export function isQaAudienceMessage(t: string): boolean {
  return QA_AUDIENCE_TYPES.has(t);
}

/** Hub-side permission. UI hiding is not enough. */
export function permitsRole(role: Role, t: string): boolean {
  if (role === "edit") return true;
  if (isPresenceMessage(t)) return true;
  if (isQaAudienceMessage(t)) return true;
  if (role === "comment") return isCommentMessage(t);
  return false;
}

export function rejectReason(role: Role): string {
  if (role === "comment") return "comment only";
  if (role === "signer") return "signer only";
  return "view only";
}

const PDF_SIGNER_TYPES = new Set(["field:complete", "request:decline", "sig:append"]);
const PDF_EDIT_TYPES = new Set([
  "annot:add",
  "annot:update",
  "annot:delete",
  "field:add",
  "field:update",
  "field:delete",
  "request:add",
  "request:decline",
  "sig:append",
  "base:replace",
  "title",
]);

export function isPdfAnnotMessage(t: string): boolean {
  return t.startsWith("annot:");
}

export function isPdfFieldEditMessage(t: string): boolean {
  return t === "field:add" || t === "field:update" || t === "field:delete";
}

export function isPdfLockedMutation(t: string): boolean {
  return isPdfAnnotMessage(t) || isPdfFieldEditMessage(t) || isCommentMessage(t) || t === "base:replace" || t === "request:add";
}

/** ProvenSign hub permission. Pen, Grid, and Deck keep `permitsRole`. */
const BOARD_EDIT_TYPES = new Set([
  "obj:add",
  "obj:update",
  "obj:move",
  "obj:delete",
  "obj:order",
  "obj:reparent",
  "conn:add",
  "conn:update",
  "conn:delete",
  "text:update",
  "title",
]);

const BOARD_COMMENT_TYPES = new Set(["comment:add", "comment:reply", "comment:react", "comment:assign"]);

/** Ephemeral workshop messages. Never stored in `.psboard` and never on the undo stack. */
export const BOARD_WORKSHOP_TYPES = new Set(["follow", "chat", "react"]);

/** Editor-only ephemeral messages: spotlight and the synchronized workshop timer. */
export const BOARD_EDITOR_WORKSHOP_TYPES = new Set(["spotlight", "timer:start", "timer:pause", "timer:add", "timer:reset"]);

/** Decision O1: only the edit role (and owner) may start, cast, or end a dot vote. */
export const BOARD_VOTE_TYPES = new Set(["vote:start", "vote:cast", "vote:end"]);

/** Decision BOARD-07: editors may append a freeze or restore a signed snapshot. */
export const BOARD_FREEZE_TYPES = new Set(["freeze:append", "freeze:restore"]);

/** Owner-only lock toggle. */
export const BOARD_LOCK_TYPES = new Set(["board:lock"]);

/** Mutations the hub rejects from non-owners while the board is owner-locked. */
export const BOARD_LOCKED_MUTATIONS = new Set([
  "obj:add",
  "obj:update",
  "obj:move",
  "obj:delete",
  "obj:order",
  "obj:reparent",
  "conn:add",
  "conn:update",
  "conn:delete",
  "text:update",
  "title",
  "freeze:restore",
]);

export const BOARD_REACT_EMOJIS = ["👍", "❤️", "👏", "🎉", "👀", "❓"] as const;

export function isBoardObjectMessage(t: string): boolean {
  return BOARD_EDIT_TYPES.has(t);
}

export function isBoardCommentMessage(t: string): boolean {
  return t.startsWith("comment:") || BOARD_COMMENT_TYPES.has(t);
}

export function isBoardWorkshopMessage(t: string): boolean {
  return BOARD_WORKSHOP_TYPES.has(t) || BOARD_EDITOR_WORKSHOP_TYPES.has(t);
}

/** ProvenBoard hub permission. Pen, Grid, Deck, and Sign keep their own checks. */
export function permitsBoardRole(role: Role, t: string): boolean {
  if (t === "hello" || t === "name") return true;
  if (BOARD_WORKSHOP_TYPES.has(t)) return role === "edit" || role === "comment" || role === "view";
  if (role === "edit") {
    return (
      BOARD_EDIT_TYPES.has(t) ||
      BOARD_COMMENT_TYPES.has(t) ||
      BOARD_EDITOR_WORKSHOP_TYPES.has(t) ||
      BOARD_VOTE_TYPES.has(t) ||
      BOARD_FREEZE_TYPES.has(t) ||
      t === "comment:resolve" ||
      t === "sel" ||
      t === "laser" ||
      t === "preview"
    );
  }
  if (role === "comment") return t === "sel" || t === "laser" || BOARD_COMMENT_TYPES.has(t);
  if (role === "view") return t === "sel" || t === "laser";
  return false;
}

export function permitsPdfRole(role: Role, t: string, locked: boolean): { ok: boolean; reason: string } {
  if (t === "hello" || isPresenceMessage(t)) return { ok: true, reason: "" };
  if (locked && isPdfLockedMutation(t)) return { ok: false, reason: "locked after signing" };
  if (role === "edit") return { ok: true, reason: "" };
  if (role === "comment") {
    if (isCommentMessage(t)) return { ok: true, reason: "" };
    return { ok: false, reason: "comment only" };
  }
  if (role === "signer") {
    if (PDF_SIGNER_TYPES.has(t)) return { ok: true, reason: "" };
    return { ok: false, reason: "signer only" };
  }
  if (role === "view") return { ok: false, reason: "view only" };
  if (PDF_EDIT_TYPES.has(t) || isCommentMessage(t)) return { ok: false, reason: rejectReason(role) };
  return { ok: false, reason: rejectReason(role) };
}

export interface ShareLinkSet {
  live: string;
  edit: string;
  comment: string;
  view: string;
  signer?: string;
}

function p2pShareLinks(): ShareLinkSet | null {
  const api = (globalThis as unknown as { __p2p?: { shareLinks?: () => ShareLinkSet } }).__p2p;
  try {
    return api?.shareLinks?.() ?? null;
  } catch {
    return null;
  }
}

function isPdfSharePage(): boolean {
  if (typeof location === "undefined") return false;
  const path = location.pathname;
  const spa = new URLSearchParams(location.search).get("spa") || "";
  return path === "/provensign" || path.startsWith("/provensign/") || path === "/pdf" || path.startsWith("/pdf/") || spa.startsWith("/provensign") || spa.startsWith("/pdf");
}

function hrefForRole(links: ShareLinkSet, role: Role): string {
  if (role === "edit") return links.edit;
  if (role === "comment") return links.comment;
  if (role === "signer") return links.signer || links.live;
  return links.view;
}

/** Keep `#copy-link`. Adds Edit / Comment / View rows, each with Copy. ProvenSign also adds Signer. */
export function appendRoleShareRows(container: HTMLElement, fallbackHref: string): void {
  const links = p2pShareLinks() || roleShareLinks(fallbackHref, emptyTokens());
  const rows: { role: Role; label: string; href: string; id: string }[] = [
    { role: "edit", label: "Edit link", href: links.edit, id: "copy-edit-link" },
    { role: "comment", label: "Comment link", href: links.comment, id: "copy-comment-link" },
    { role: "view", label: "View link", href: links.view, id: "copy-view-link" },
  ];
  if (isPdfSharePage()) {
    rows.push({ role: "signer", label: "Signer link", href: links.signer || links.live, id: "copy-signer-link" });
  }
  for (const row of rows) {
    const wrap = document.createElement("div");
    wrap.className = "role-share-row";
    wrap.dataset.role = row.role;
    const label = document.createElement("span");
    label.className = "role-share-label";
    label.textContent = row.label;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = row.id;
    btn.textContent = "Copy";
    btn.addEventListener("click", () => {
      const latest = p2pShareLinks() || links;
      const href = hrefForRole(latest, row.role);
      void navigator.clipboard.writeText(href).then(() => {
        btn.textContent = "Copied";
        window.setTimeout(() => {
          btn.textContent = "Copy";
        }, 1500);
      }).catch(() => {
        btn.textContent = href;
      });
    });
    wrap.append(label, btn);
    container.append(wrap);
  }
}
