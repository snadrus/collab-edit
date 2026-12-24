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

export function ensureTokens(raw: unknown): ShareTokens {
  const parsed = parseTokens(raw);
  if (parsed.edit && parsed.comment && parsed.view) return parsed;
  const fresh = freshTokens();
  return {
    edit: parsed.edit || fresh.edit,
    comment: parsed.comment || fresh.comment,
    view: parsed.view || fresh.view,
  };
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

export function roleShareLinks(href: string, tokens: ShareTokens): { live: string; edit: string; comment: string; view: string } {
  const live = liveShareLink(href);
  return {
    live,
    edit: tokens.edit ? withRoleToken(live, tokens.edit) : live,
    comment: tokens.comment ? withRoleToken(live, tokens.comment) : live,
    view: tokens.view ? withRoleToken(live, tokens.view) : live,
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
  return role === "comment" ? "comment only" : "view only";
}

export interface ShareLinkSet {
  live: string;
  edit: string;
  comment: string;
  view: string;
}

function p2pShareLinks(): ShareLinkSet | null {
  const api = (globalThis as unknown as { __p2p?: { shareLinks?: () => ShareLinkSet } }).__p2p;
  try {
    return api?.shareLinks?.() ?? null;
  } catch {
    return null;
  }
}

/** Keep `#copy-link`. Adds Edit / Comment / View rows, each with Copy. */
export function appendRoleShareRows(container: HTMLElement, fallbackHref: string): void {
  const links = p2pShareLinks() || roleShareLinks(fallbackHref, emptyTokens());
  const rows: { role: Role; label: string; href: string; id: string }[] = [
    { role: "edit", label: "Edit link", href: links.edit, id: "copy-edit-link" },
    { role: "comment", label: "Comment link", href: links.comment, id: "copy-comment-link" },
    { role: "view", label: "View link", href: links.view, id: "copy-view-link" },
  ];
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
      const href = row.role === "edit" ? latest.edit : row.role === "comment" ? latest.comment : latest.view;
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
