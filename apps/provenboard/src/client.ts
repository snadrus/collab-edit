import { clusterStickies, dropSticky, nextStickyBeside } from "./brainstorm.ts";
import { nearestAnchor, rerouteConnectors } from "./connectors.ts";
import {
  BOARD_EXT,
  BOARD_MIME,
  type Board,
  type BoardThread,
  type Camera,
  type Point,
  BoardHistory,
  assignFrameContainment,
  blankBoard,
  bringToFront,
  cloneBoard,
  contentBounds,
  deleteObjects,
  findObject,
  framesInOrder,
  groupIntoFrame,
  makeImage,
  moveObjects,
  nextZ,
  sanitizeBoardThread,
  sendToBack,
  serializeBoard,
  setLocked,
} from "./model.ts";
import {
  DEFAULT_VOTE_BUDGET,
  castVote,
  endVote,
  latestVote,
  objectLabel,
  openVote,
  remainingDots,
  startVote,
  topVotedIds,
  voteResults,
  voterDotsOn,
} from "./voting.ts";
import { downloadBlob, exportJson, exportPdf, exportPngBlob, exportSvg, importBoard } from "./export.ts";
import { fitCamera, renderFrames, renderMinimap, renderWorld, worldFromClient } from "./render.ts";
import {
  TOOL_KEYS,
  type Tool,
  finishConnector,
  finishFrame,
  finishStroke,
  hitObject,
  isShapeTool,
  placeShape,
  placeSticky,
  placeText,
  resizeObject,
} from "./tools.ts";
import { applyBoardOp, emptyLww, type LwwState } from "./sync.ts";
import { type LaserTrail, type PeerPresence, type PeerPreview, pushLaser, renderPresence } from "./presence.ts";
import { FollowSession } from "./follow.ts";
import {
  type ChatBubble,
  type FloatReact,
  type TimerView,
  clampChat,
  emptyTimerView,
  formatTimer,
  isReactEmoji,
  liveRemainingMs,
  parseTimer,
  playChime,
  pruneChat,
  pruneReacts,
} from "./workshop.ts";
import { hostBase, routePath, shareLink } from "../../../p2p/src/host-base.ts";
import { appendRoleShareRows, joinRoomFragment, liveShareLink, roleTokenFromHash, splitRoomFragment } from "../../../p2p/src/roles.ts";
import { readPrivateVersion, splitPrivateFragment } from "../../../p2p/src/private-link.ts";
import {
  FREEZE_COST,
  FREEZE_PURPOSE,
  NO_HOST_NOTICE,
  UPLOAD_FIRST_NOTE,
  addFreeze,
  freezeBoard,
  methodLabel,
  resolveBoardHost,
  signerFromPrivateKey,
  type BoardHostBridge,
  type BoardSigner,
} from "./sign.ts";
import { snapshotBoard } from "./freeze.ts";
import { latestFreezeStatus, verifyBoardFreezes, type FreezeStatus } from "./verify.ts";
import { type Hex } from "viem";

const STORE_KEY = "board:local";
const SID = sessionStorage.getItem("provenboard-sid") || crypto.randomUUID().replace(/-/g, "").slice(0, 16);
sessionStorage.setItem("provenboard-sid", SID);
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

let board: Board = blankBoard();
let camera: Camera = { x: 80, y: 80, zoom: 1 };
let tool: Tool = "select";
let selection: string[] = [];
let editingId: string | null = null;
let history = new BoardHistory();
let spaceDown = false;
let minimapOn = true;
let saveTimer = 0;
let world: HTMLElement;
let drag: Drag | null = null;
let pinch: { dist: number; zoom: number; cx: number; cy: number } | null = null;
const pointers = new Map<number, Point>();
let lww: LwwState = emptyLww(board);
let threads: BoardThread[] = [];
let remotes: PeerPresence[] = [];
let previews: PeerPreview[] = [];
let lasers: LaserTrail[] = [];
let role: "edit" | "comment" | "view" = "edit";
let live = false;
let owner = false;
let liveReady = false;
let selfColor = "#188038";
let selfName = "Guest";
let ws: WebSocket | null = null;
let boardId = "";
let lastSel = 0;
let lastReject = "";
let pendingAnchor: { x: number; y: number; obj?: string; frame?: string } | null = null;
let laserDown = false;
let localRev = 0;
let follow: FollowSession;
let timer: TimerView = emptyTimerView();
let chats: ChatBubble[] = [];
let reacts: FloatReact[] = [];
let selfChat: ChatBubble | null = null;
let timerTick = 0;
let chimedFor: number | null = null;
let lastClientX = 0;
let lastClientY = 0;
let selfFollow: string | null = null;
let votePanelOpen = false;
let freezePanelOpen = false;
let freezeStatus: FreezeStatus | "" = "";
let walletCalls = 0;
let passkeyCalls = 0;
let lastObjectClick: { id: string; at: number } | null = null;
let ownerAway = false;
let hubUp = false;
let privateOpen = false;
let reconnectTimer = 0;
const OFFLINE_CHIP = "Offline — changes queued locally";
const AWAY_BANNER = "Owner is away — read-only";
const AWAY_CHIP = "Owner is away — read-only";

type Drag =
  | { kind: "pan"; x: number; y: number; cx: number; cy: number }
  | { kind: "move"; ids: string[]; x: number; y: number; start: Board }
  | { kind: "resize"; id: string; handle: string; start: Board }
  | { kind: "stroke"; points: Point[] }
  | { kind: "connector"; from: Point; to: Point }
  | { kind: "frame"; from: Point; to: Point }
  | { kind: "marquee"; from: Point; to: Point }
  | { kind: "laser" };

function phone(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

function viewport(): HTMLElement {
  return $("#viewport");
}

function setStatus(text: string): void {
  $("#status").textContent = text;
}

function announce(text: string): void {
  $("#live").textContent = text;
}

function canEdit(): boolean {
  if (ownerAway) return false;
  if (role !== "edit") return false;
  if (board.lockedByOwner && !owner) return false;
  return true;
}

function canComment(): boolean {
  if (ownerAway) return false;
  return role === "edit" || role === "comment";
}

function browserOffline(): boolean {
  return navigator.onLine === false;
}

function hubDisconnected(): boolean {
  return live && liveReady && !hubUp;
}

function isOffline(): boolean {
  return browserOffline() || hubDisconnected() || ownerAway;
}

function paintOfflineChip(): void {
  let chip = document.getElementById("offline-chip");
  if (!chip) {
    chip = document.createElement("div");
    chip.id = "offline-chip";
    chip.dataset.testid = "offline-chip";
    chip.setAttribute("role", "status");
    chip.setAttribute("aria-live", "polite");
    chip.hidden = true;
    document.body.append(chip);
  }
  const offline = isOffline();
  chip.hidden = !offline;
  chip.textContent = ownerAway ? AWAY_CHIP : OFFLINE_CHIP;
  document.body.dataset.offline = offline ? "1" : "0";
  if (offline) setStatus(chip.textContent || OFFLINE_CHIP);
  else if (live) setStatus(owner ? "Saved on this device" : "Live");
}

function displayName(): string {
  try {
    return (localStorage.getItem("fifolders:display-name") || "").trim().slice(0, 40) || (owner ? "Owner" : "Guest");
  } catch {
    return owner ? "Owner" : "Guest";
  }
}

function roomId(): string {
  const path = routePath();
  const match = path.match(/^\/d\/([^/]+)\/?$/);
  return match ? match[1] : "";
}

function send(msg: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function sendSel(force = false): void {
  if (!live) return;
  const now = Date.now();
  if (!force && now - lastSel < 50) return;
  lastSel = now;
  const pt = lastPointer || { x: 0, y: 0 };
  send({
    t: "sel",
    x: pt.x,
    y: pt.y,
    view: { x: camera.x, y: camera.y, zoom: camera.zoom },
    tool,
    selection: [...selection],
    editing: editingId,
  });
}

let lastPointer: Point | null = null;

function sendPreview(kind: PeerPreview["kind"], ids: string[], data: unknown): void {
  if (!live || !canEdit()) return;
  send({ t: "preview", kind, ids, data });
}

function commit(): void {
  history.push(board);
}

function persist(): void {
  window.clearTimeout(saveTimer);
  if (!isOffline()) setStatus("Saving…");
  saveTimer = window.setTimeout(() => {
    try {
      // Private #fp= boards stay in memory. Never persist the fragment, room secret, or decrypted payload keys.
      if (!privateOpen) localStorage.setItem(STORE_KEY, serializeBoard({ ...board, camera }));
      if (isOffline()) paintOfflineChip();
      else setStatus(live ? (owner ? "Saved on this device" : "Live") : "Saved on this device");
    } catch {
      setStatus("Could not save");
    }
  }, 200);
}

function loadLocal(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    board = importBoard(raw);
    camera = { ...board.camera };
    lww = emptyLww(board);
    board = lww.board;
  } catch {
    board = blankBoard();
  }
}

function setTool(next: Tool): void {
  if (!canEdit() && next !== "select" && next !== "hand" && next !== "laser" && !(next === "comment" && canComment())) {
    next = "select";
  }
  if (next === "comment" && !canComment()) next = "select";
  tool = next;
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.dataset.tool === next ? "true" : "false");
  });
  document.querySelectorAll<HTMLButtonElement>("[data-phone-tool]").forEach((btn) => {
    const kind = btn.dataset.phoneTool || "";
    const on = kind === "shape" ? isShapeTool(next) || next === "connector" : kind === next;
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  viewport().style.cursor = next === "hand" ? "grab" : next === "select" ? "default" : next === "laser" ? "crosshair" : "crosshair";
  sendSel(true);
  render();
}

function viewSize(): { w: number; h: number } {
  const rect = viewport().getBoundingClientRect();
  return { w: rect.width, h: rect.height };
}

function worldPoint(event: { clientX: number; clientY: number }): Point {
  return worldFromClient(viewport(), camera, event.clientX, event.clientY);
}

function zoomAt(clientX: number, clientY: number, nextZoom: number): void {
  follow?.onLocalNavigate();
  const rect = viewport().getBoundingClientRect();
  const before = worldFromClient(viewport(), camera, clientX, clientY);
  camera.zoom = Math.min(4, Math.max(0.1, nextZoom));
  camera.x = clientX - rect.left - before.x * camera.zoom;
  camera.y = clientY - rect.top - before.y * camera.zoom;
  sendSel(true);
  render();
}

function zoomToFit(): void {
  follow?.onLocalNavigate();
  const bounds = contentBounds(board);
  const { w, h } = viewSize();
  camera = bounds ? fitCamera(bounds, w, h) : { x: 80, y: 80, zoom: 1 };
  sendSel(true);
  render();
}

function zoomToSelection(): void {
  follow?.onLocalNavigate();
  const bounds = contentBounds(board, selection);
  if (!bounds) return zoomToFit();
  const { w, h } = viewSize();
  camera = fitCamera(bounds, w, h);
  render();
}

function jumpToFrame(id: string): void {
  if (!follow?.applying) follow?.onLocalNavigate();
  const frame = findObject(board, id);
  if (!frame) return;
  const { w, h } = viewSize();
  camera = fitCamera(frame, w, h);
  selection = [id];
  sendSel(true);
  render();
}

function applyRemoteView(view: Camera): void {
  camera = { x: view.x, y: view.y, zoom: view.zoom };
  sendSel(true);
  render();
}

function nameOf(sid: string): string {
  if (sid === SID) return selfName;
  return remotes.find((person) => person.sid === sid)?.name || "Guest";
}

function peerOf(sid: string): PeerPresence | undefined {
  return remotes.find((person) => person.sid === sid);
}

function openParticipants(): void {
  $("#participants").hidden = false;
  paintParticipants();
}

function paintFollowBanner(): void {
  const banner = $("#follow-banner");
  if (!banner) return;
  const label = follow?.bannerLabel() || "";
  banner.hidden = !label;
  $("#follow-label").textContent = label;
  $("#follow-stop").textContent = follow?.stopLabel() || "Stop";
}

function paintParticipants(): void {
  const list = $("#participants-list");
  if (!list) return;
  list.innerHTML = "";
  const people: { sid: string; name: string; color: string; role: string; tool: string; follow: string | null }[] = [
    { sid: SID, name: selfName, color: selfColor, role, tool, follow: selfFollow },
    ...remotes.map((person) => ({
      sid: person.sid,
      name: person.name,
      color: person.color,
      role: person.role || "edit",
      tool: person.tool,
      follow: person.follow || null,
    })),
  ];
  for (const person of people) {
    const row = document.createElement("div");
    row.className = "person-row";
    row.dataset.sid = person.sid;
    const avatar = document.createElement("button");
    avatar.type = "button";
    avatar.className = "avatar";
    avatar.style.background = person.color;
    avatar.dataset.sid = person.sid;
    avatar.title = person.name;
    avatar.textContent = (person.name.trim()[0] || "?").toUpperCase();
    avatar.addEventListener("click", () => follow?.follow(person.sid));
    const meta = document.createElement("div");
    meta.className = "person-meta";
    const name = document.createElement("div");
    name.className = "person-name";
    name.textContent = person.name;
    const sub = document.createElement("div");
    sub.className = "person-sub";
    const following = person.follow ? " · following " + nameOf(person.follow) : "";
    const session = openVote(board);
    const votesLeft =
      session && person.role === "edit" ? " · " + remainingDots(board, session, person.sid) + " votes left" : "";
    sub.textContent = person.role + " · " + (person.tool || "select") + following + votesLeft;
    meta.append(name, sub);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "person-follow";
    btn.dataset.followSid = person.sid;
    btn.textContent = person.sid === SID ? "You" : "Follow";
    btn.disabled = person.sid === SID;
    btn.addEventListener("click", () => follow?.follow(person.sid));
    row.append(avatar, meta, btn);
    list.append(row);
  }
}

function paintTimer(): void {
  const remaining = liveRemainingMs(timer, Date.now());
  const display = $("#timer-display");
  const up = $("#timer-up");
  const active = timer.running || remaining > 0 || !!timer.startedBy;
  display.hidden = !active;
  display.textContent = formatTimer(remaining);
  const done = remaining <= 0 && !!timer.startedBy && !timer.running;
  up.hidden = !done;
  if (done && chimedFor !== timer.endsAt && chimedFor !== 0) {
    chimedFor = 0;
    playChime();
    announce("Time is up");
  }
  if (remaining > 0) chimedFor = timer.endsAt;
  const pause = $("#timer-pause") as HTMLButtonElement | null;
  if (pause) pause.textContent = timer.running ? "Pause" : "Resume";
}

function startTimerLoop(): void {
  window.clearInterval(timerTick);
  timerTick = window.setInterval(() => {
    const had = chats.length + reacts.length + (selfChat ? 1 : 0);
    chats = pruneChat(chats, Date.now());
    reacts = pruneReacts(reacts, Date.now());
    if (selfChat && selfChat.until <= Date.now()) selfChat = null;
    paintTimer();
    if (had) render();
  }, 250);
}

function placeChatBox(): void {
  const form = $("#cursor-chat");
  const rect = viewport().getBoundingClientRect();
  form.style.left = Math.max(8, lastClientX - rect.left + 12) + "px";
  form.style.top = Math.max(8, lastClientY - rect.top - 36) + "px";
}

function openCursorChat(): void {
  const form = $("#cursor-chat");
  form.hidden = false;
  placeChatBox();
  const input = $("#cursor-chat-input") as HTMLInputElement;
  input.value = "";
  input.focus();
}

function sendCursorChat(text: string): void {
  const clean = clampChat(text).trim();
  if (!clean) return;
  const pt = lastPointer || { x: 0, y: 0 };
  sendSel(true);
  if (live) send({ t: "chat", text: clean, x: pt.x, y: pt.y });
  else {
    selfChat = { sid: SID, name: selfName, color: selfColor, text: clean, x: pt.x, y: pt.y, until: Date.now() + 5000 };
    render();
  }
}

function sendReact(emoji: string): void {
  if (!isReactEmoji(emoji)) return;
  const pt = lastPointer || { x: 0, y: 0 };
  sendSel(true);
  if (live) send({ t: "react", emoji, x: pt.x, y: pt.y });
  else reacts.push({ id: SID + ":" + Date.now(), sid: SID, emoji, x: pt.x, y: pt.y, until: Date.now() + 2400 });
  $("#react-pop").hidden = true;
  render();
}

function paintSelectionBar(): void {
  const bar = $("#sel-toolbar");
  if (!canEdit() || tool !== "select" || !selection.length) {
    bar.hidden = true;
    return;
  }
  const bounds = contentBounds(board, selection);
  if (!bounds) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const rect = viewport().getBoundingClientRect();
  const left = rect.left + camera.x + bounds.x * camera.zoom;
  const top = rect.top + camera.y + bounds.y * camera.zoom - 44;
  bar.style.left = Math.max(8, left) + "px";
  bar.style.top = Math.max(64, top) + "px";
  const first = findObject(board, selection[0]);
  if (first && first.type === "sticky") ($("#sel-color") as HTMLInputElement).value = first.fill;
  if (first && first.type === "shape") ($("#sel-color") as HTMLInputElement).value = first.fill;
  if (first && (first.type === "sticky" || first.type === "shape" || first.type === "text")) {
    ($("#sel-size") as HTMLInputElement).value = String(first.textSize);
  }
  const clusterBtn = $("#sel-cluster");
  if (clusterBtn) clusterBtn.hidden = selection.filter((id) => findObject(board, id)?.type === "sticky").length < 2;
}

function paintRole(): void {
  const banner = $("#role-banner");
  if (ownerAway) {
    banner.hidden = false;
    banner.textContent = AWAY_BANNER;
    banner.setAttribute("role", "status");
    document.body.dataset.role = "view";
    ($("#title") as HTMLInputElement).readOnly = true;
    paintOfflineChip();
    const viewOnly = $("#timer-view-only");
    if (viewOnly) viewOnly.hidden = false;
    const editControls = $("#timer-edit-controls");
    if (editControls) editControls.hidden = true;
    return;
  }
  banner.hidden = role === "edit";
  banner.textContent = role === "comment" ? "Commenting" : role === "view" ? "Viewing" : "";
  document.body.dataset.role = role;
  ($("#title") as HTMLInputElement).readOnly = !canEdit();
  if (board.lockedByOwner && !owner) {
    banner.hidden = false;
    banner.textContent = role === "edit" ? "Board locked" : banner.textContent;
  }
  const viewOnly = $("#timer-view-only");
  if (viewOnly) viewOnly.hidden = canEdit();
  const editControls = $("#timer-edit-controls");
  if (editControls) editControls.hidden = !canEdit();
}

function paintAvatars(): void {
  const root = $("#avatars");
  if (!root) return;
  root.innerHTML = "";
  const people = [{ sid: SID, name: selfName, color: selfColor }, ...remotes];
  for (const person of people) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "avatar";
    el.style.background = person.color;
    el.title = person.sid === SID ? person.name : "Follow " + person.name;
    el.dataset.sid = person.sid;
    el.setAttribute("aria-label", person.sid === SID ? person.name : "Follow " + person.name);
    el.textContent = (person.name.trim()[0] || "?").toUpperCase();
    el.addEventListener("click", () => {
      if (person.sid !== SID) follow?.follow(person.sid);
    });
    root.append(el);
  }
}

function paintComments(): void {
  const list = $("#comment-list");
  if (!list) return;
  list.innerHTML = "";
  for (const thread of threads.filter((item) => !item.resolved)) {
    const card = document.createElement("article");
    card.className = "note";
    card.dataset.threadId = thread.id;
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = thread.name;
    const text = document.createElement("p");
    text.className = "note-text";
    text.textContent = thread.text;
    card.append(who, text);
    if (thread.assignee) {
      const assigned = document.createElement("div");
      assigned.className = "who";
      assigned.textContent = "Assigned to " + thread.assignee;
      card.append(assigned);
    }
    for (const reply of thread.replies) {
      const row = document.createElement("div");
      row.className = "note-reply";
      row.textContent = reply.name + ": " + reply.text;
      card.append(row);
    }
    if (thread.reactions?.length) {
      const reacts = document.createElement("div");
      reacts.className = "who";
      reacts.textContent = thread.reactions.map((item) => item.emoji).join(" ");
      card.append(reacts);
    }
    const actions = document.createElement("div");
    actions.className = "note-actions";
    if (canComment()) {
      const reply = document.createElement("button");
      reply.type = "button";
      reply.textContent = "Reply";
      reply.addEventListener("click", () => {
        const next = window.prompt("Reply");
        if (!next?.trim()) return;
        send({ t: "comment:reply", id: thread.id, replyId: commentId(), text: next.trim() });
      });
      const react = document.createElement("button");
      react.type = "button";
      react.textContent = "👍";
      react.addEventListener("click", () => send({ t: "comment:react", id: thread.id, emoji: "👍" }));
      const assign = document.createElement("button");
      assign.type = "button";
      assign.textContent = "Assign";
      assign.addEventListener("click", () => {
        const name = window.prompt("Assign to", thread.assignee || "");
        if (name == null) return;
        send({ t: "comment:assign", id: thread.id, assignee: name });
      });
      actions.append(reply, react, assign);
    }
    if (owner) {
      const resolve = document.createElement("button");
      resolve.type = "button";
      resolve.className = "resolve-btn";
      resolve.textContent = "Resolve";
      resolve.addEventListener("click", () => send({ t: "comment:resolve", id: thread.id, resolved: true }));
      actions.append(resolve);
    }
    card.append(actions);
    list.append(card);
  }
}

function commentId(): string {
  return ("c" + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 6)).slice(0, 20);
}

function openComments(): void {
  $("#comments").hidden = false;
  paintComments();
}

function emitOp(msg: Record<string, unknown>): void {
  if (!canEdit() && msg.t !== "comment:add") return;
  localRev += 1;
  lww.board = board;
  applyBoardOp(lww, msg, localRev);
  board = lww.board;
  if (live) send(msg);
}

function render(): void {
  syncEditingText();
  rerouteConnectors(board);
  ($("#title") as HTMLInputElement).value = board.title;
  $("#zoom-label").textContent = Math.round(camera.zoom * 100) + "%";
  renderWorld({
    world,
    board,
    camera,
    selection,
    editingId,
    showAnchors: tool === "connector" || drag?.kind === "connector",
    connectorPreview: drag?.kind === "connector" ? { from: drag.from, to: drag.to } : null,
    strokePreview:
      drag?.kind === "stroke"
        ? { points: drag.points, color: tool === "marker" ? "#fbbc04" : "#202124", width: tool === "marker" ? 16 : 3, marker: tool === "marker" }
        : null,
    vote: votePaint(),
  });
  renderFrames($("#frames-list"), board, selection[0] || null);
  renderFrames($("#frames-sheet-list"), board, selection[0] || null);
  const mini = $("#minimap") as HTMLCanvasElement;
  mini.hidden = !minimapOn;
  if (minimapOn) {
    const { w, h } = viewSize();
    renderMinimap(mini, board, camera, w, h);
  }
  paintSelectionBar();
  paintAvatars();
  paintRole();
  paintFollowBanner();
  paintParticipants();
  paintTimer();
  paintVotePanel();
  void paintFreeze();
  const overlay = $("#presence-overlay");
  if (overlay) {
    renderPresence({
      overlay,
      viewport: viewport(),
      camera,
      board,
      peers: remotes,
      previews,
      lasers,
      threads,
      selfSid: SID,
      chats,
      reacts,
      selfChat,
    });
  }
  if (editingId) {
    const el = world.querySelector(`[data-obj-id="${editingId}"] .obj-text`) as HTMLElement | null;
    if (el) {
      el.contentEditable = canEdit() ? "true" : "false";
      el.addEventListener("input", () => {
        syncEditingText();
        persist();
      });
      if (document.activeElement !== el) {
        el.focus();
        queueMicrotask(() => el.focus());
      }
    }
  }
  (window as unknown as { __board: unknown }).__board = api();
}

function api() {
  return {
    ready: !live || liveReady,
    board: () => cloneBoard(board),
    camera: () => ({ ...camera }),
    selection: () => [...selection],
    tool: () => tool,
    role: () => role,
    threads: () => threads.map((item) => ({ ...item })),
    lastReject: () => lastReject,
    follow: () => follow?.followingSid || null,
    timer: () => ({ ...timer, remainingMs: liveRemainingMs(timer, Date.now()) }),
    vote: () => openVote(board) || latestVote(board),
    remainingVotes: () => {
      const session = openVote(board);
      return session ? remainingDots(board, session, SID) : 0;
    },
    setTool,
    zoomToFit,
    zoomToSelection,
    forceOp: (msg: Record<string, unknown>) => send(msg),
    exportJson: () => serializeBoard({ ...board, camera }),
    freezeStatus: () => freezeStatus,
    locked: () => board.lockedByOwner === true,
    canEdit: () => canEdit(),
    owner: () => owner,
    ownerAway: () => ownerAway,
    offline: () => isOffline(),
    walletCalls: () => walletCalls,
    passkeyCalls: () => passkeyCalls,
    copyState: () => ({
      raw: serializeBoard({ ...board, camera }),
      title: board.title,
      rev: localRev,
      dirty: ownerAway,
    }),
  };
}

function votePaint() {
  const session = openVote(board) || (latestVote(board)?.state === "ended" ? latestVote(board) : null);
  if (!session) return null;
  return {
    session,
    canVote: canEdit() && session.state === "open",
    selfSid: SID,
    remaining: remainingDots(board, session, SID),
    topIds: session.state === "ended" ? topVotedIds(board, session) : [],
  };
}

function capturePoint(): Point {
  if (lastPointer) return { ...lastPointer };
  const { w, h } = viewSize();
  return { x: (w / 2 - camera.x) / camera.zoom, y: (h / 2 - camera.y) / camera.zoom };
}

function placeCapturedSticky(point: Point): void {
  if (!canEdit()) return;
  commit();
  const obj = dropSticky(board, point, displayName());
  board.objects = board.objects.filter((item) => item.id !== obj.id);
  emitOp({ t: "obj:add", object: obj });
  selection = [obj.id];
  persist();
  setTool("select");
  startEdit(obj.id);
}

function commitStickyAndNext(): void {
  if (!editingId || !canEdit()) return;
  const current = findObject(board, editingId);
  if (!current || current.type !== "sticky") {
    applyTextEdit();
    render();
    return;
  }
  applyTextEdit();
  commit();
  const next = nextStickyBeside(board, current, displayName());
  board.objects = board.objects.filter((item) => item.id !== next.id);
  emitOp({ t: "obj:add", object: next });
  selection = [next.id];
  persist();
  startEdit(next.id);
}

function paintVotePanel(): void {
  const panel = $("#vote-panel");
  if (!panel) return;
  panel.hidden = !votePanelOpen;
  const session = openVote(board);
  const latest = latestVote(board);
  const startBox = $("#vote-start");
  const endBtn = $("#vote-end-btn");
  const remainingEl = $("#vote-remaining");
  const status = $("#vote-status");
  const results = $("#vote-results");
  const peopleVotes = $("#participants-votes");
  if (startBox) startBox.hidden = !canEdit() || !!session;
  if (endBtn) endBtn.hidden = !canEdit() || !session;
  const scope = $("#vote-scope") as HTMLSelectElement | null;
  if (scope && canEdit() && !session) {
    const current = scope.value;
    scope.innerHTML = "";
    const all = document.createElement("option");
    all.value = "";
    all.textContent = "Whole board";
    scope.append(all);
    for (const frame of framesInOrder(board)) {
      const opt = document.createElement("option");
      opt.value = frame.id;
      opt.textContent = frame.title;
      scope.append(opt);
    }
    scope.value = [...scope.options].some((opt) => opt.value === current) ? current : "";
  }
  if (session) {
    status.textContent = session.anonymous ? "Vote open · anonymous" : "Vote open";
    if (canEdit()) {
      remainingEl.hidden = false;
      remainingEl.textContent = remainingDots(board, session, SID) + " votes left";
    } else {
      remainingEl.hidden = false;
      remainingEl.textContent = "Vote in progress";
    }
    if (peopleVotes) {
      peopleVotes.hidden = false;
      peopleVotes.textContent = canEdit() ? remainingDots(board, session, SID) + " votes left" : "Vote in progress";
    }
  } else if (latest?.state === "ended") {
    status.textContent = latest.anonymous ? "Vote ended · anonymous" : "Vote ended";
    remainingEl.hidden = true;
    if (peopleVotes) peopleVotes.hidden = true;
  } else {
    status.textContent = canEdit() ? "Start a dot vote for this board." : "No vote in progress.";
    remainingEl.hidden = true;
    if (peopleVotes) peopleVotes.hidden = true;
  }
  results.innerHTML = "";
  const show = latest && (latest.state === "ended" || latest.state === "open") ? latest : null;
  if (!show) return;
  const ranked = voteResults(board, show);
  const tops = new Set(show.state === "ended" ? topVotedIds(board, show) : []);
  for (const row of ranked) {
    const li = document.createElement("li");
    li.dataset.objId = row.obj.id;
    li.dataset.votes = String(row.votes);
    if (tops.has(row.obj.id)) li.className = "top";
    li.textContent = objectLabel(row.obj) + " · " + row.votes + (row.votes === 1 ? " vote" : " votes");
    results.append(li);
  }
}

function purposeText(): string {
  const input = $("#freeze-purpose-input") as HTMLInputElement | null;
  return (input?.value || "").trim() || FREEZE_PURPOSE;
}

function freezeHost(): BoardHostBridge | null {
  return resolveBoardHost();
}

function openFreeze(): void {
  if (role !== "edit" || ownerAway) {
    setStatus("You cannot freeze this board");
    return;
  }
  $("#freeze-cost").textContent = FREEZE_COST;
  $("#freeze-upload").textContent = UPLOAD_FIRST_NOTE;
  const host = freezeHost();
  const missingHost = !host?.ensureBoardPieceCid;
  $("#freeze-host-notice").hidden = !missingHost;
  $("#freeze-host-notice").textContent = NO_HOST_NOTICE;
  $("#freeze-dialog").hidden = false;
}

async function walletSigner(): Promise<BoardSigner> {
  const injected = (window as unknown as { __boardWalletSigner?: BoardSigner }).__boardWalletSigner;
  if (injected) return injected;
  const key = (window as unknown as { __boardWalletKey?: Hex }).__boardWalletKey;
  if (key) return signerFromPrivateKey(key, "wallet", displayName());
  const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  if (!eth) throw new Error("Connect a wallet to sign.");
  walletCalls += 1;
  const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  const address = accounts?.[0];
  if (!address) throw new Error("The wallet returned no account.");
  return {
    method: "wallet",
    address,
    name: displayName(),
    async sign(message: string) {
      walletCalls += 1;
      const hex = "0x" + [...new TextEncoder().encode(message)].map((b) => b.toString(16).padStart(2, "0")).join("");
      return String(await eth.request({ method: "personal_sign", params: [hex, address] }));
    },
  };
}

async function passkeySigner(): Promise<BoardSigner> {
  const injected = (window as unknown as { __boardPasskeySigner?: BoardSigner }).__boardPasskeySigner;
  if (injected) return injected;
  const key = (window as unknown as { __boardPasskeyKey?: Hex }).__boardPasskeyKey;
  if (key) return signerFromPrivateKey(key, "passkey", displayName());
  const host = freezeHost();
  if (host?.signPasskeyMessage && host.passkeyAddress) {
    passkeyCalls += 1;
    const address = await host.passkeyAddress();
    if (!address) throw new Error("No passkey signer is available.");
    return {
      method: "passkey",
      address,
      name: host.passkeyName || displayName(),
      async sign(message: string) {
        passkeyCalls += 1;
        const result = await host.signPasskeyMessage!(message);
        return typeof result === "string" ? result : result.signature;
      },
    };
  }
  throw new Error("No passkey signer is available.");
}

async function finishFreeze(kind: "wallet" | "passkey"): Promise<void> {
  try {
    if (role !== "edit") throw new Error("You cannot freeze this board");
    const host = freezeHost();
    if (!host?.ensureBoardPieceCid) {
      $("#freeze-host-notice").hidden = false;
      setStatus("ProvenStorage upload required");
      announce(NO_HOST_NOTICE);
      return;
    }
    const signer = kind === "wallet" ? await walletSigner() : await passkeySigner();
    const stored = await freezeBoard(board, signer, { purpose: purposeText(), name: signer.name || displayName() }, host);
    $("#freeze-dialog").hidden = true;
    if (live) send({ t: "freeze:append", freeze: stored });
    else {
      addFreeze(board, stored);
      persist();
      render();
    }
    announce("Frozen with " + methodLabel(stored.method));
  } catch (err) {
    const text = err instanceof Error ? err.message : "Could not freeze";
    setStatus(text);
    announce(text);
  }
}

function restoreFreeze(id: string): void {
  if (!canEdit()) return;
  const freeze = (board.freezes || []).find((item) => item.id === id);
  if (!freeze) return;
  if (live) send({ t: "freeze:restore", id });
  else {
    board = snapshotBoard(board, freeze.snapshot);
    lww.board = board;
    persist();
    render();
  }
}

function toggleOwnerLock(): void {
  if (!owner) return;
  const locked = board.lockedByOwner !== true;
  if (live) send({ t: "board:lock", locked });
  else {
    if (locked) board.lockedByOwner = true;
    else delete board.lockedByOwner;
    persist();
    render();
  }
}

function closeFreezePanel(): void {
  freezePanelOpen = false;
  $("#freeze-panel").hidden = true;
  const sheet = $("#freeze-sheet");
  if (sheet) sheet.hidden = true;
}

function openFreezePanel(): void {
  freezePanelOpen = true;
  void paintFreeze();
  if (phone()) {
    const sheet = $("#freeze-sheet");
    const panel = $("#freeze-panel");
    panel.hidden = false;
    sheet.replaceChildren();
    sheet.append(panel);
    sheet.hidden = false;
    return;
  }
  $("#freeze-panel").hidden = false;
}

async function paintFreeze(): Promise<void> {
  freezeStatus = await latestFreezeStatus(board);
  const badge = $("#freeze-badge");
  if (badge) {
    badge.hidden = !freezeStatus;
    badge.textContent = freezeStatus;
    badge.dataset.status = freezeStatus;
  }
  const freezeBtn = $("#freeze-btn");
  if (freezeBtn) freezeBtn.hidden = role !== "edit";
  if (!freezePanelOpen) return;
  const list = $("#freeze-list");
  if (!list) return;
  const lockBtn = $("#freeze-lock-btn") as HTMLButtonElement | null;
  const lockStatus = $("#freeze-lock-status");
  if (lockStatus) lockStatus.hidden = board.lockedByOwner !== true;
  if (lockBtn) {
    lockBtn.hidden = !owner;
    lockBtn.textContent = board.lockedByOwner ? "Unlock board" : "Lock board";
  }
  const rows = await verifyBoardFreezes(board);
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "This board has no signed freezes.";
    list.append(empty);
    return;
  }
  for (const row of [...rows].reverse()) {
    const card = document.createElement("article");
    card.className = "freeze-row";
    card.dataset.freezeId = row.stored.id;
    card.dataset.status = row.status;
    const status = document.createElement("div");
    status.className = "verify-status";
    status.textContent = row.status;
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = (row.stored.name || row.stored.signer) + " · " + methodLabel(row.stored.method);
    const addr = document.createElement("div");
    addr.className = "who";
    addr.textContent = row.stored.signer;
    const when = document.createElement("div");
    when.className = "meta";
    when.textContent = new Date(row.stored.timestamp).toISOString() + " · " + row.stored.purpose;
    const cid = document.createElement("div");
    cid.className = "meta";
    cid.dataset.pieceCid = row.stored.pieceCid;
    cid.textContent = row.stored.pieceCid;
    card.append(status, who, addr, when, cid);
    if (canEdit() || (role === "edit" && owner)) {
      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "freeze-restore";
      restore.textContent = "Restore snapshot";
      restore.addEventListener("click", () => restoreFreeze(row.stored.id));
      card.append(restore);
    }
    list.append(card);
  }
}

function applyBoardMessage(msg: Record<string, unknown>): void {
  if (msg.board) {
    board = importBoard(JSON.stringify(msg.board));
    lww.board = board;
    lww.rev = Number(msg.rev) || lww.rev;
  }
  localRev = Number(msg.rev) || localRev;
  persist();
  render();
}

function sendVoteCast(objId: string, dots: number): void {
  const session = openVote(board);
  if (!session || !canEdit()) return;
  if (live) send({ t: "vote:cast", id: session.id, obj: objId, dots });
  else {
    const result = castVote(board, SID, { id: session.id, obj: objId, dots });
    if (!result.ok) lastReject = result.error;
    persist();
    render();
  }
}

function syncEditingText(): void {
  if (!editingId) return;
  const el = world.querySelector(`[data-obj-id="${editingId}"] .obj-text`) as HTMLElement | null;
  const obj = findObject(board, editingId);
  if (el && obj && (obj.type === "sticky" || obj.type === "shape" || obj.type === "text")) {
    obj.text = el.textContent || "";
  }
}

function applyTextEdit(): void {
  syncEditingText();
  if (editingId && canEdit()) {
    const obj = findObject(board, editingId);
    if (obj && (obj.type === "sticky" || obj.type === "shape" || obj.type === "text")) {
      emitOp({ t: "text:update", id: editingId, text: obj.text });
    }
  }
  editingId = null;
}

function startEdit(id: string): void {
  if (!canEdit()) return;
  const obj = findObject(board, id);
  if (!obj || obj.locked) return;
  if (obj.type !== "sticky" && obj.type !== "shape" && obj.type !== "text") return;
  editingId = id;
  lastObjectClick = null;
  render();
  const el = world.querySelector(`[data-obj-id="${id}"] .obj-text`) as HTMLElement | null;
  if (!el) return;
  el.focus();
  placeCaretAtEnd(el);
  queueMicrotask(() => {
    el.focus();
    placeCaretAtEnd(el);
  });
}

function placeCaretAtEnd(el: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

function noteObjectClick(id: string): void {
  const now = Date.now();
  if (lastObjectClick && lastObjectClick.id === id && now - lastObjectClick.at < 450) {
    lastObjectClick = null;
    startEdit(id);
    return;
  }
  lastObjectClick = { id, at: now };
}

async function addImageFile(file: File): Promise<void> {
  if (!canEdit()) return;
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image"));
    image.src = src;
  });
  commit();
  const max = 320;
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const obj = makeImage(80, 80, Math.max(40, img.width * scale), Math.max(40, img.height * scale), nextZ(board), src, file.name);
  emitOp({ t: "obj:add", object: obj });
  selection = [obj.id];
  persist();
  render();
}

function fileTitle(ext: string): string {
  return (board.title || "Untitled board").replace(/[\\/]/g, " ") + ext;
}

async function runExport(kind: string): Promise<void> {
  applyTextEdit();
  rerouteConnectors(board);
  if (kind === "json") downloadBlob(exportJson({ ...board, camera }), fileTitle(BOARD_EXT), BOARD_MIME);
  if (kind === "svg") downloadBlob(exportSvg(board), fileTitle(".svg"), "image/svg+xml");
  if (kind === "pdf") downloadBlob(exportPdf(board) as BlobPart, fileTitle(".pdf"), "application/pdf");
  if (kind === "png") {
    const blob = await exportPngBlob(board);
    downloadBlob(blob, fileTitle(".png"), "image/png");
  }
  $("#export-pop").hidden = true;
  $("#export-sheet").hidden = true;
}

async function openBoardFile(file: File): Promise<void> {
  const raw = await file.text();
  commit();
  board = importBoard(raw);
  lww = emptyLww(board, localRev);
  board = lww.board;
  camera = { ...board.camera };
  selection = [];
  persist();
  render();
  announce("Opened board");
}

function onPointerDown(event: PointerEvent): void {
  lastPointer = worldPoint(event);
  sendSel();
  if (tool === "laser") {
    laserDown = true;
    drag = { kind: "laser" };
    viewport().setPointerCapture(event.pointerId);
    sendLaser(lastPointer, true);
    return;
  }
  if (tool === "comment") {
    if (!canComment()) return;
    const hit = hitObject(board, lastPointer);
    pendingAnchor = {
      x: lastPointer.x,
      y: lastPointer.y,
      ...(hit ? { obj: hit.id } : {}),
      ...(hit?.type === "frame" ? { frame: hit.id } : hit?.frameId ? { frame: hit.frameId } : {}),
    };
    openComments();
    ($("#comment-input") as HTMLTextAreaElement).focus();
    return;
  }
  if (event.button === 1 || tool === "hand" || spaceDown || (phone() && tool === "select" && pointers.size === 0 && event.pointerType === "touch" && !hitObject(board, worldPoint(event)))) {
    follow?.onLocalNavigate();
    drag = { kind: "pan", x: event.clientX, y: event.clientY, cx: camera.x, cy: camera.y };
    viewport().setPointerCapture(event.pointerId);
    return;
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 2) {
    const pts = [...pointers.values()];
    pinch = {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      zoom: camera.zoom,
      cx: (pts[0].x + pts[1].x) / 2,
      cy: (pts[0].y + pts[1].y) / 2,
    };
    drag = null;
    return;
  }
  const voteBtn = (event.target as HTMLElement).closest("[data-vote-obj]") as HTMLElement | null;
  if (voteBtn?.dataset.voteObj) {
    event.preventDefault();
    event.stopPropagation();
    const session = openVote(board);
    if (session && canEdit()) {
      const obj = findObject(board, voteBtn.dataset.voteObj);
      if (obj) {
        const mine = voterDotsOn(obj, session.id, SID);
        const delta = Number(voteBtn.dataset.voteDelta) || 0;
        sendVoteCast(obj.id, Math.max(0, mine + delta));
      }
    }
    return;
  }
  const point = worldPoint(event);
  applyTextEdit();
  if (!canEdit()) {
    const host = (event.target as HTMLElement).closest("[data-obj-id]") as HTMLElement | null;
    const hit = host?.dataset.objId ? findObject(board, host.dataset.objId) : hitObject(board, point);
    selection = hit ? [hit.id] : [];
    sendSel(true);
    render();
    return;
  }
  if (tool === "sticky") {
    commit();
    const obj = placeSticky(board, point, displayName());
    board.objects = board.objects.filter((item) => item.id !== obj.id);
    emitOp({ t: "obj:add", object: obj });
    selection = [obj.id];
    persist();
    setTool("select");
    startEdit(obj.id);
    return;
  }
  if (isShapeTool(tool)) {
    commit();
    const obj = placeShape(board, tool, point);
    board.objects = board.objects.filter((item) => item.id !== obj.id);
    emitOp({ t: "obj:add", object: obj });
    selection = [obj.id];
    persist();
    setTool("select");
    return;
  }
  if (tool === "text") {
    commit();
    const obj = placeText(board, point);
    board.objects = board.objects.filter((item) => item.id !== obj.id);
    emitOp({ t: "obj:add", object: obj });
    selection = [obj.id];
    persist();
    setTool("select");
    startEdit(obj.id);
    return;
  }
  if (tool === "pen" || tool === "marker") {
    drag = { kind: "stroke", points: [point] };
    viewport().setPointerCapture(event.pointerId);
    return;
  }
  if (tool === "connector") {
    const snap = nearestAnchor(board, point);
    drag = { kind: "connector", from: snap ? snap.point : point, to: point };
    viewport().setPointerCapture(event.pointerId);
    render();
    return;
  }
  if (tool === "frame") {
    drag = { kind: "frame", from: point, to: point };
    viewport().setPointerCapture(event.pointerId);
    return;
  }
  if (tool === "image") {
    ($("#file-image") as HTMLInputElement).click();
    return;
  }
  const handle = (event.target as HTMLElement).dataset.handle;
  const host = (event.target as HTMLElement).closest("[data-obj-id]") as HTMLElement | null;
  if (handle && host?.dataset.objId) {
    commit();
    drag = { kind: "resize", id: host.dataset.objId, handle, start: cloneBoard(board) };
    viewport().setPointerCapture(event.pointerId);
    return;
  }
  const hit = host?.dataset.objId ? findObject(board, host.dataset.objId) : hitObject(board, point);
  if (hit) {
    if (!selection.includes(hit.id)) selection = event.shiftKey ? [...selection, hit.id] : [hit.id];
    sendSel(true);
    if (!hit.locked) {
      commit();
      drag = { kind: "move", ids: [...selection], x: point.x, y: point.y, start: cloneBoard(board) };
      viewport().setPointerCapture(event.pointerId);
    }
    render();
    return;
  }
  selection = [];
  sendSel(true);
  if (phone()) {
    follow?.onLocalNavigate();
    drag = { kind: "pan", x: event.clientX, y: event.clientY, cx: camera.x, cy: camera.y };
    viewport().setPointerCapture(event.pointerId);
  }
  render();
}

function sendLaser(point: Point, active: boolean): void {
  let trail = lasers.find((item) => item.sid === SID);
  if (!trail) {
    trail = { sid: SID, color: selfColor, points: [], active };
    lasers.push(trail);
  }
  pushLaser(trail, point, active);
  if (live) send({ t: "laser", x: point.x, y: point.y, active });
  render();
}

function onPointerMove(event: PointerEvent): void {
  lastPointer = worldPoint(event);
  lastClientX = event.clientX;
  lastClientY = event.clientY;
  sendSel();
  if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pinch && pointers.size === 2) {
    const pts = [...pointers.values()];
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (pinch.dist > 0) {
      follow?.onLocalNavigate();
      zoomAt(pinch.cx, pinch.cy, pinch.zoom * (dist / pinch.dist));
    }
    return;
  }
  if (tool === "laser" && laserDown && lastPointer) {
    sendLaser(lastPointer, true);
    return;
  }
  if (!drag) return;
  if (drag.kind === "pan") {
    follow?.onLocalNavigate();
    camera.x = drag.cx + (event.clientX - drag.x);
    camera.y = drag.cy + (event.clientY - drag.y);
    render();
    return;
  }
  const point = worldPoint(event);
  if (drag.kind === "move") {
    board = cloneBoard(drag.start);
    lww.board = board;
    moveObjects(board, drag.ids, point.x - drag.x, point.y - drag.y);
    rerouteConnectors(board);
    sendPreview("drag", drag.ids, { dx: point.x - drag.x, dy: point.y - drag.y });
    render();
    return;
  }
  if (drag.kind === "resize") {
    board = cloneBoard(drag.start);
    lww.board = board;
    const obj = findObject(board, drag.id);
    if (obj) resizeObject(obj, drag.handle, point);
    rerouteConnectors(board);
    if (obj) sendPreview("resize", [obj.id], { x: obj.x, y: obj.y, w: obj.w, h: obj.h });
    render();
    return;
  }
  if (drag.kind === "stroke") {
    drag.points.push(point);
    sendPreview("stroke", [], { points: drag.points, width: tool === "marker" ? 16 : 3 });
    render();
    return;
  }
  if (drag.kind === "connector") {
    const snap = nearestAnchor(board, point);
    drag.to = snap ? snap.point : point;
    sendPreview("connector", [], { from: drag.from, to: drag.to });
    render();
    return;
  }
  if (drag.kind === "frame") {
    drag.to = point;
  }
}

function onPointerUp(event: PointerEvent): void {
  pointers.delete(event.pointerId);
  if (pointers.size < 2) pinch = null;
  if (drag?.kind === "laser" || laserDown) {
    laserDown = false;
    if (lastPointer) sendLaser(lastPointer, false);
    drag = null;
    return;
  }
  if (drag) {
    if (drag.kind === "stroke") {
      commit();
      const before = new Set(board.objects.map((obj) => obj.id));
      finishStroke(board, tool === "marker" ? "marker" : "pen", drag.points, tool === "marker" ? "#fbbc04" : "#202124");
      const added = board.objects.find((obj) => !before.has(obj.id));
      if (added) {
        board.objects = board.objects.filter((obj) => obj.id !== added.id);
        emitOp({ t: "obj:add", object: added });
      }
      persist();
    } else if (drag.kind === "connector") {
      commit();
      const obj = finishConnector(board, drag.from, drag.to);
      board.objects = board.objects.filter((item) => item.id !== obj.id);
      emitOp({ t: "conn:add", object: obj });
      rerouteConnectors(board);
      selection = [obj.id];
      persist();
      setTool("select");
    } else if (drag.kind === "frame") {
      commit();
      const frame = finishFrame(board, drag.from, drag.to);
      board.objects = board.objects.filter((item) => item.id !== frame.id);
      emitOp({ t: "obj:add", object: frame });
      if (frame.type === "frame") {
        assignFrameContainment(board, frame);
        const kids = board.objects.filter((obj) => obj.frameId === frame.id).map((obj) => obj.id);
        if (kids.length) emitOp({ t: "obj:reparent", ids: kids, frame: frame.id });
      }
      selection = [frame.id];
      persist();
      setTool("select");
    } else if (drag.kind === "move") {
      const point = worldPoint(event);
      const dx = point.x - drag.x;
      const dy = point.y - drag.y;
      board = cloneBoard(drag.start);
      lww.board = board;
      emitOp({ t: "obj:move", ids: drag.ids, dx, dy });
      persist();
      if (Math.hypot(dx, dy) < 4 && drag.ids.length === 1) noteObjectClick(drag.ids[0]);
      else lastObjectClick = null;
    } else if (drag.kind === "resize") {
      const obj = findObject(board, drag.id);
      if (obj) emitOp({ t: "obj:update", id: obj.id, patch: { x: obj.x, y: obj.y, w: obj.w, h: obj.h } });
      persist();
    }
    drag = null;
    sendSel(true);
    render();
  }
  if (editingId) {
    const el = world.querySelector(`[data-obj-id="${editingId}"] .obj-text`) as HTMLElement | null;
    el?.focus();
    queueMicrotask(() => el?.focus());
  }
}

function bindViewport(): void {
  const view = viewport();
  world = document.createElement("div");
  world.className = "world";
  world.id = "world";
  view.append(world);
  view.addEventListener("pointerdown", onPointerDown);
  view.addEventListener("pointermove", onPointerMove);
  view.addEventListener("pointerup", onPointerUp);
  view.addEventListener("pointercancel", onPointerUp);
  view.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
      zoomAt(event.clientX, event.clientY, camera.zoom * factor);
    },
    { passive: false },
  );
  view.addEventListener("dblclick", (event) => {
    const hit = hitObject(board, worldPoint(event));
    if (hit) startEdit(hit.id);
    else if (canEdit()) placeCapturedSticky(worldPoint(event));
  });
  view.addEventListener("pointermove", (event) => {
    lastPointer = worldPoint(event);
    lastClientX = event.clientX;
    lastClientY = event.clientY;
    sendSel();
  });
}

async function openShare(): Promise<void> {
  const p2p = (window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__;
  if (p2p && !boardId) {
    const created = (await fetch("/api/boards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ board: { ...board, camera }, title: board.title }),
    }).then((res) => res.json())) as { id: string };
    const secret = localStorage.getItem("felarumi-secret:board:" + created.id) || "";
    const parts = splitRoomFragment(location.hash);
    const hash = joinRoomFragment({ secret: secret || parts.secret, token: "", fp: parts.fp });
    location.href = (hostBase() || "/provenboard") + "/d/" + created.id + location.search + (hash ? "#" + hash : "");
    return;
  }
  const dialog = $("#share-dialog");
  const rows = $("#role-links");
  rows.innerHTML = "";
  if (p2p) appendRoleShareRows(rows, shareLink(location.href));
  const fp = splitPrivateFragment(location.hash).fp;
  if (fp) {
    const priv = document.createElement("button");
    priv.type = "button";
    priv.id = "copy-private-link";
    priv.textContent = "Copy private link";
    priv.addEventListener("click", () => {
      const url = liveShareLink(shareLink(location.href));
      void navigator.clipboard.writeText(url).then(() => {
        priv.textContent = "Copied";
        window.setTimeout(() => {
          priv.textContent = "Copy private link";
        }, 1500);
      }).catch(() => announce(url));
    });
    rows.append(priv);
  }
  dialog.hidden = false;
  ($("#share-close") as HTMLButtonElement).focus();
}

function bindUi(): void {
  $("#title").addEventListener("focus", () => {
    applyTextEdit();
    persist();
  });
  $("#title").addEventListener("change", () => {
    if (!canEdit()) return;
    const title = ($("#title") as HTMLInputElement).value || "Untitled board";
    emitOp({ t: "title", title });
    persist();
    render();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => setTool((btn.dataset.tool || "select") as Tool));
  });
  document.querySelectorAll<HTMLButtonElement>("[data-phone-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.phoneTool;
      if (kind === "shape") setTool("rect");
      else setTool((kind || "select") as Tool);
    });
  });
  $("#more-btn").addEventListener("click", () => {
    $("#more-sheet").hidden = false;
    $("#more-btn").setAttribute("aria-expanded", "true");
    ($("#more-close") as HTMLButtonElement).focus();
  });
  $("#more-close").addEventListener("click", () => {
    $("#more-sheet").hidden = true;
    $("#more-btn").setAttribute("aria-expanded", "false");
    $("#more-btn").focus();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-more]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.more || "";
      $("#more-sheet").hidden = true;
      $("#more-btn").setAttribute("aria-expanded", "false");
      if (kind === "frames") $("#frames-sheet").hidden = false;
      else if (kind === "export") $("#export-sheet").hidden = false;
      else if (kind === "open") ($("#file-board") as HTMLInputElement).click();
      else if (kind === "image") ($("#file-image") as HTMLInputElement).click();
      else if (kind === "comments") openComments();
      else if (kind === "people") openParticipants();
      else if (kind === "vote") $("#vote-btn").click();
      else if (kind === "freeze") openFreeze();
      else if (kind === "freeze-history") openFreezePanel();
      else if (kind === "timer") $("#timer-btn").click();
      else if (kind === "react") $("#react-btn").click();
      else if (kind === "share") void openShare();
      else setTool(kind as Tool);
    });
  });
  $("#frames-sheet-close").addEventListener("click", () => {
    $("#frames-sheet").hidden = true;
  });
  $("#export-sheet-close").addEventListener("click", () => {
    $("#export-sheet").hidden = true;
  });
  const jump = (event: Event) => {
    const btn = (event.target as HTMLElement).closest("[data-frame-id]") as HTMLElement | null;
    if (btn?.dataset.frameId) jumpToFrame(btn.dataset.frameId);
  };
  $("#frames-list").addEventListener("click", jump);
  $("#frames-sheet-list").addEventListener("click", jump);
  $("#open-btn").addEventListener("click", () => ($("#file-board") as HTMLInputElement).click());
  $("#export-btn").addEventListener("click", () => {
    const pop = $("#export-pop");
    pop.hidden = !pop.hidden;
    const rect = $("#export-btn").getBoundingClientRect();
    pop.style.top = rect.bottom + 4 + "px";
    pop.style.right = "12px";
    pop.style.left = "auto";
  });
  document.querySelectorAll<HTMLButtonElement>("[data-export]").forEach((btn) => {
    btn.addEventListener("click", () => void runExport(btn.dataset.export || ""));
  });
  ($("#file-board") as HTMLInputElement).addEventListener("change", (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) void openBoardFile(file);
    (event.target as HTMLInputElement).value = "";
  });
  ($("#file-image") as HTMLInputElement).addEventListener("change", (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) void addImageFile(file);
    (event.target as HTMLInputElement).value = "";
  });
  $("#zoom-in").addEventListener("click", () => {
    const rect = viewport().getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, camera.zoom * 1.15);
  });
  $("#zoom-out").addEventListener("click", () => {
    const rect = viewport().getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, camera.zoom / 1.15);
  });
  $("#zoom-fit").addEventListener("click", () => zoomToFit());
  $("#minimap-toggle").addEventListener("click", () => {
    minimapOn = !minimapOn;
    $("#minimap-toggle").setAttribute("aria-pressed", minimapOn ? "true" : "false");
    render();
  });
  $("#sel-color").addEventListener("input", () => {
    if (!canEdit()) return;
    const value = ($("#sel-color") as HTMLInputElement).value;
    commit();
    for (const id of selection) {
      const obj = findObject(board, id);
      if (!obj || obj.locked) continue;
      if (obj.type === "sticky" || obj.type === "shape") emitOp({ t: "obj:update", id, patch: { fill: value } });
      if (obj.type === "text") emitOp({ t: "obj:update", id, patch: { color: value } });
      if (obj.type === "stroke") emitOp({ t: "obj:update", id, patch: { color: value } });
      if (obj.type === "connector") emitOp({ t: "conn:update", id, patch: { stroke: value } });
    }
    persist();
    render();
  });
  $("#sel-size").addEventListener("change", () => {
    if (!canEdit()) return;
    const size = Number(($("#sel-size") as HTMLInputElement).value) || 16;
    commit();
    for (const id of selection) {
      const obj = findObject(board, id);
      if (obj && (obj.type === "sticky" || obj.type === "shape" || obj.type === "text")) emitOp({ t: "obj:update", id, patch: { textSize: size } });
    }
    persist();
    render();
  });
  $("#sel-lock").addEventListener("click", () => {
    if (!canEdit()) return;
    commit();
    const locked = selection.some((id) => findObject(board, id)?.locked);
    setLocked(board, selection, !locked);
    for (const id of selection) emitOp({ t: "obj:update", id, patch: { locked: !locked } });
    persist();
    render();
  });
  $("#sel-front").addEventListener("click", () => {
    if (!canEdit()) return;
    commit();
    bringToFront(board, selection);
    emitOp({ t: "obj:order", ids: selection, where: "front" });
    persist();
    render();
  });
  $("#sel-back").addEventListener("click", () => {
    if (!canEdit()) return;
    commit();
    sendToBack(board, selection);
    emitOp({ t: "obj:order", ids: selection, where: "back" });
    persist();
    render();
  });
  $("#sel-cluster").addEventListener("click", () => {
    if (!canEdit()) return;
    commit();
    const ids = selection.filter((id) => findObject(board, id)?.type === "sticky");
    const before = cloneBoard(board);
    const frame = clusterStickies(board, ids, "Cluster");
    if (!frame) {
      board = before;
      lww.board = board;
      return;
    }
    const moved = board.objects.filter((obj) => ids.includes(obj.id));
    board = before;
    lww.board = board;
    for (const obj of moved) {
      emitOp({ t: "obj:update", id: obj.id, patch: { x: obj.x, y: obj.y, w: obj.w, h: obj.h } });
    }
    emitOp({ t: "obj:add", object: frame });
    emitOp({ t: "obj:reparent", ids, frame: frame.id });
    selection = [frame.id];
    persist();
    render();
  });
  $("#sel-frame").addEventListener("click", () => {
    if (!canEdit()) return;
    commit();
    const before = new Set(board.objects.map((obj) => obj.id));
    const frame = groupIntoFrame(board, selection);
    if (frame) {
      board.objects = board.objects.filter((obj) => obj.id !== frame.id);
      emitOp({ t: "obj:add", object: frame });
      emitOp({ t: "obj:reparent", ids: selection.filter((id) => findObject(board, id)?.type !== "frame"), frame: frame.id });
      selection = [frame.id];
    }
    void before;
    persist();
    render();
  });
  $("#sel-delete").addEventListener("click", () => {
    if (!canEdit() || !selection.length) return;
    commit();
    emitOp({ t: "obj:delete", ids: [...selection] });
    selection = [];
    persist();
    render();
  });
  $("#share").addEventListener("click", () => void openShare());
  $("#share-close").addEventListener("click", () => {
    $("#share-dialog").hidden = true;
  });
  $("#copy-link").addEventListener("click", () => {
    const url = liveShareLink(shareLink(location.href));
    void navigator.clipboard.writeText(url).then(() => {
      $("#copy-link").textContent = "Copied";
      window.setTimeout(() => {
        $("#copy-link").textContent = "Copy Link";
      }, 1500);
    });
  });
  $("#comments-btn").addEventListener("click", () => openComments());
  $("#comments-close").addEventListener("click", () => {
    $("#comments").hidden = true;
  });
  $("#people-btn").addEventListener("click", () => {
    const panel = $("#participants");
    panel.hidden = !panel.hidden;
    if (!panel.hidden) paintParticipants();
  });
  $("#vote-btn").addEventListener("click", () => {
    votePanelOpen = !votePanelOpen;
    paintVotePanel();
  });
  $("#vote-close").addEventListener("click", () => {
    votePanelOpen = false;
    paintVotePanel();
  });
  $("#vote-start-btn").addEventListener("click", () => {
    if (!canEdit()) return;
    const budget = Number(($("#vote-budget") as HTMLInputElement).value) || DEFAULT_VOTE_BUDGET;
    const scope = ($("#vote-scope") as HTMLSelectElement).value;
    const anonymous = ($("#vote-anonymous") as HTMLInputElement).checked;
    const payload = { t: "vote:start", budget, anonymous, ...(scope ? { scope } : {}) };
    if (live) send(payload);
    else {
      const result = startVote(board, { by: SID, budget, scope: scope || undefined, anonymous });
      if (!result.ok) lastReject = result.error;
      persist();
      render();
    }
  });
  $("#vote-end-btn").addEventListener("click", () => {
    if (!canEdit()) return;
    const session = openVote(board);
    if (!session) return;
    if (live) send({ t: "vote:end", id: session.id });
    else {
      const result = endVote(board, session.id);
      if (!result.ok) lastReject = result.error;
      persist();
      render();
    }
  });
  $("#participants-close").addEventListener("click", () => {
    $("#participants").hidden = true;
  });
  $("#freeze-btn").addEventListener("click", () => openFreeze());
  $("#freeze-badge").addEventListener("click", () => openFreezePanel());
  $("#freeze-close").addEventListener("click", () => {
    $("#freeze-dialog").hidden = true;
  });
  $("#freeze-wallet").addEventListener("click", () => void finishFreeze("wallet"));
  $("#freeze-passkey").addEventListener("click", () => void finishFreeze("passkey"));
  $("#freeze-panel-close").addEventListener("click", () => closeFreezePanel());
  $("#freeze-lock-btn").addEventListener("click", () => toggleOwnerLock());
  $("#follow-stop").addEventListener("click", () => follow?.stop(true));
  $("#spotlight-btn").addEventListener("click", () => follow?.bringEveryone());
  $("#timer-btn").addEventListener("click", () => {
    const pop = $("#timer-pop");
    pop.hidden = !pop.hidden;
    if (phone()) {
      pop.style.top = "auto";
      pop.style.left = "0";
      pop.style.right = "0";
      pop.style.bottom = "0";
    } else {
      const rect = $("#timer-btn").getBoundingClientRect();
      pop.style.top = rect.bottom + 4 + "px";
      pop.style.left = Math.max(8, rect.left) + "px";
      pop.style.right = "auto";
      pop.style.bottom = "auto";
    }
    paintTimer();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-timer-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!canEdit()) return;
      const seconds = Number(btn.dataset.timerPreset) || 60;
      ($("#timer-seconds") as HTMLInputElement).value = String(seconds);
      send({ t: "timer:start", seconds });
    });
  });
  $("#timer-start").addEventListener("click", () => {
    if (!canEdit()) return;
    const seconds = Math.max(1, Number(($("#timer-seconds") as HTMLInputElement).value) || 60);
    send({ t: "timer:start", seconds });
  });
  $("#timer-pause").addEventListener("click", () => {
    if (!canEdit()) return;
    if (timer.running) send({ t: "timer:pause" });
    else {
      const left = liveRemainingMs(timer, Date.now());
      const seconds = left > 0 ? left / 1000 : Math.max(1, Number(($("#timer-seconds") as HTMLInputElement).value) || 60);
      send({ t: "timer:start", seconds });
    }
  });
  $("#timer-add").addEventListener("click", () => {
    if (!canEdit()) return;
    send({ t: "timer:add", seconds: 60 });
  });
  $("#timer-reset").addEventListener("click", () => {
    if (!canEdit()) return;
    send({ t: "timer:reset" });
  });
  $("#react-btn").addEventListener("click", () => {
    const pop = $("#react-pop");
    pop.hidden = !pop.hidden;
    const rect = $("#react-btn").getBoundingClientRect();
    pop.style.top = rect.bottom + 4 + "px";
    pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 240)) + "px";
    pop.style.right = "auto";
  });
  document.querySelectorAll<HTMLButtonElement>("[data-react]").forEach((btn) => {
    btn.addEventListener("click", () => sendReact(btn.dataset.react || ""));
  });
  $("#cursor-chat").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("#cursor-chat-input") as HTMLInputElement;
    sendCursorChat(input.value);
    input.value = "";
    $("#cursor-chat").hidden = true;
  });
  ($("#cursor-chat-input") as HTMLInputElement).addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      $("#cursor-chat").hidden = true;
      viewport().focus();
    }
  });
  $("#comment-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!canComment()) return;
    const input = $("#comment-input") as HTMLTextAreaElement;
    const text = input.value.trim();
    if (!text) return;
    const anchor = pendingAnchor || {
      x: (selection[0] && findObject(board, selection[0])?.x) || 40,
      y: (selection[0] && findObject(board, selection[0])?.y) || 40,
      ...(selection[0] ? { obj: selection[0] } : {}),
    };
    const payload = { t: "comment:add", id: commentId(), text, anchor, x: anchor.x, y: anchor.y, obj: anchor.obj, frame: anchor.frame };
    if (live) send(payload);
    else {
      const local = sanitizeBoardThread({
        id: payload.id,
        sid: SID,
        name: selfName,
        color: selfColor,
        text,
        ts: Date.now(),
        quote: "",
        resolved: false,
        replies: [],
        anchor,
      });
      if (local) threads = threads.concat(local);
    }
    input.value = "";
    pendingAnchor = null;
    paintComments();
    render();
  });
  $("#presence-overlay").addEventListener("click", (event) => {
    const pin = (event.target as HTMLElement).closest("[data-thread-id]") as HTMLElement | null;
    if (pin?.dataset.threadId) openComments();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closePhoneSheets();
    }
    const target = event.target as HTMLElement;
    const typing = !!(editingId || target.closest("input, textarea, [contenteditable=true]") || (target as HTMLElement).isContentEditable);
    if (event.code === "Space" && !typing) {
      spaceDown = true;
      event.preventDefault();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      applyTextEdit();
      const next = event.shiftKey ? history.redo(board) : history.undo(board);
      if (next) {
        board = next;
        lww = emptyLww(board, localRev);
        board = lww.board;
        persist();
        render();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
      event.preventDefault();
      const next = history.redo(board);
      if (next) {
        board = next;
        lww = emptyLww(board, localRev);
        board = lww.board;
        persist();
        render();
      }
      return;
    }
    if (typing) {
      if (event.key === "Tab" && editingId && findObject(board, editingId)?.type === "sticky") {
        event.preventDefault();
        commitStickyAndNext();
      }
      return;
    }
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      openCursorChat();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && canEdit()) {
      if (!selection.length) return;
      commit();
      emitOp({ t: "obj:delete", ids: [...selection] });
      selection = [];
      persist();
      render();
      return;
    }
    if (event.shiftKey && (event.code === "Digit1" || event.key === "1" || event.key === "!")) {
      event.preventDefault();
      zoomToFit();
      return;
    }
    if (event.shiftKey && (event.code === "Digit2" || event.key === "2" || event.key === "@")) {
      event.preventDefault();
      zoomToSelection();
      return;
    }
    if (event.key.toLowerCase() === "s" && !event.ctrlKey && !event.metaKey && !event.altKey && canEdit()) {
      event.preventDefault();
      placeCapturedSticky(capturePoint());
      return;
    }
    const mapped = TOOL_KEYS[event.key.toLowerCase()];
    if (mapped && !event.ctrlKey && !event.metaKey) setTool(mapped);
  });
  window.addEventListener("keyup", (event) => {
    if (event.code === "Space") spaceDown = false;
  });
}

function connectLive(id: string): void {
  live = true;
  boardId = id;
  owner = localStorage.getItem("felarumi-owner:board:" + id) === "1";
  selfName = displayName();
  if (ws) {
    ws.onclose = null;
    ws.close();
  }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/board?board=${encodeURIComponent(id)}`);
  ws.onopen = () => {
    hubUp = true;
    send({ t: "hello", sid: SID, name: selfName, token: roleTokenFromHash() || undefined });
    paintOfflineChip();
  };
  ws.onclose = () => {
    hubUp = false;
    paintOfflineChip();
    window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(() => {
      if (navigator.onLine === false) return;
      connectLive(id);
    }, 800);
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
    if (msg.t === "init") {
        board = importBoard(JSON.stringify(msg.board));
        camera = { ...board.camera };
        lww = emptyLww(board, Number(msg.rev) || 0);
        board = lww.board;
      localRev = Number(msg.rev) || 0;
      role = msg.role === "comment" || msg.role === "view" ? msg.role : "edit";
      ownerAway = false;
      const self = msg.self as { name?: string; color?: string };
      selfName = self?.name || selfName;
      selfColor = self?.color || selfColor;
      threads = ((msg.threads as unknown[]) || []).map((item) => sanitizeBoardThread(item)).filter((item): item is BoardThread => !!item);
      remotes = ((msg.presence as PeerPresence[]) || []).filter((person) => person.sid && person.sid !== SID);
      timer = parseTimer(msg.timer);
      if (msg.owner === true) owner = true;
      if (msg.lockedByOwner === true) board.lockedByOwner = true;
      liveReady = true;
      hubUp = true;
      if (!canEdit()) setTool("select");
      render();
      sendSel(true);
      paintOfflineChip();
    } else if (msg.t === "vote") {
      if (msg.board) {
        board = importBoard(JSON.stringify(msg.board));
        lww.board = board;
        lww.rev = Number(msg.rev) || lww.rev;
      }
      localRev = Number(msg.rev) || localRev;
      persist();
      render();
    } else if (msg.t === "freeze" || msg.t === "freeze:restore" || msg.t === "board:lock") {
      applyBoardMessage(msg);
    } else if (typeof msg.t === "string" && (msg.t.startsWith("obj:") || msg.t.startsWith("conn:") || msg.t === "text:update" || msg.t === "title")) {
      if (msg.board) {
        board = importBoard(JSON.stringify(msg.board));
        lww.board = board;
        lww.rev = Number(msg.rev) || lww.rev;
      } else {
        applyBoardOp(lww, msg, Number(msg.rev) || localRev + 1);
        board = lww.board;
      }
      localRev = Number(msg.rev) || localRev;
      if (typeof msg.sid === "string") previews = previews.filter((item) => item.sid !== msg.sid);
      persist();
      render();
    } else if (msg.t === "sel" || msg.t === "join") {
      const sid = typeof msg.sid === "string" ? msg.sid : "";
      if (!sid || sid === SID) return;
      remotes = remotes.filter((person) => person.sid !== sid);
      remotes.push({
        sid,
        name: String(msg.name || "Guest"),
        color: String(msg.color || "#1a73e8"),
        x: Number(msg.x) || 0,
        y: Number(msg.y) || 0,
        view: (msg.view as PeerPresence["view"]) || { x: 80, y: 80, zoom: 1 },
        tool: String(msg.tool || "select"),
        selection: Array.isArray(msg.selection) ? (msg.selection as string[]) : [],
        editing: typeof msg.editing === "string" ? msg.editing : null,
        role: typeof msg.role === "string" ? msg.role : "edit",
        follow: typeof msg.follow === "string" ? msg.follow : null,
      });
      follow?.onPeerView(sid, (msg.view as Camera) || { x: 80, y: 80, zoom: 1 });
      render();
    } else if (msg.t === "preview") {
      const sid = String(msg.sid || "");
      previews = previews.filter((item) => item.sid !== sid);
      previews.push({
        sid,
        name: String(msg.name || "Guest"),
        color: String(msg.color || "#1a73e8"),
        kind: msg.kind === "resize" || msg.kind === "stroke" || msg.kind === "connector" ? msg.kind : "drag",
        ids: Array.isArray(msg.ids) ? (msg.ids as string[]) : [],
        data: msg.data,
      });
      render();
    } else if (msg.t === "laser") {
      const sid = String(msg.sid || "");
      let trail = lasers.find((item) => item.sid === sid);
      if (!trail) {
        trail = { sid, color: String(msg.color || "#f44336"), points: [], active: false };
        lasers.push(trail);
      }
      pushLaser(trail, { x: Number(msg.x) || 0, y: Number(msg.y) || 0 }, msg.active === true);
      render();
    } else if (msg.t === "bye") {
      remotes = remotes.filter((person) => person.sid !== msg.sid);
      previews = previews.filter((item) => item.sid !== msg.sid);
      lasers = lasers.filter((item) => item.sid !== msg.sid);
      chats = chats.filter((item) => item.sid !== msg.sid);
      follow?.onPeerGone(String(msg.sid || ""));
      render();
    } else if (msg.t === "follow") {
      const sid = String(msg.sid || "");
      const target = typeof msg.follow === "string" ? msg.follow : null;
      if (sid === SID) selfFollow = target;
      remotes = remotes.map((person) => (person.sid === sid ? { ...person, follow: target } : person));
      render();
    } else if (msg.t === "spotlight") {
      follow?.onSpotlight({
        sid: String(msg.sid || ""),
        name: String(msg.name || ""),
        view: (msg.view as Camera) || { x: 80, y: 80, zoom: 1 },
        frame: typeof msg.frame === "string" ? msg.frame : undefined,
      });
    } else if (msg.t === "timer") {
      timer = parseTimer(msg);
      paintTimer();
      render();
    } else if (msg.t === "chat") {
      const sid = String(msg.sid || "");
      const text = clampChat(String(msg.text || "")).trim();
      if (!text) return;
      chats = chats.filter((item) => item.sid !== sid);
      chats.push({
        sid,
        name: String(msg.name || "Guest"),
        color: String(msg.color || "#1a73e8"),
        text,
        x: Number(msg.x) || 0,
        y: Number(msg.y) || 0,
        until: Date.now() + 5000,
      });
      if (sid === SID) selfChat = chats[chats.length - 1]!;
      render();
    } else if (msg.t === "react") {
      const emoji = String(msg.emoji || "");
      if (!isReactEmoji(emoji)) return;
      reacts.push({
        id: String(msg.sid || "") + ":" + Date.now() + ":" + Math.random().toString(16).slice(2),
        sid: String(msg.sid || ""),
        emoji,
        x: Number(msg.x) || 0,
        y: Number(msg.y) || 0,
        until: Date.now() + 2400,
      });
      render();
    } else if (msg.t === "thread") {
      const thread = sanitizeBoardThread(msg.thread);
      if (!thread) return;
      threads = threads.filter((item) => item.id !== thread.id).concat(thread);
      paintComments();
      render();
    } else if (msg.t === "access") {
      role = msg.role === "comment" || msg.role === "view" ? msg.role : "edit";
      ownerAway = typeof msg.banner === "string" && /away|read-only/i.test(msg.banner);
      if (ownerAway) role = "view";
      if (!canEdit()) setTool(canComment() ? tool : "select");
      paintRole();
      render();
      const wait = document.querySelector("#p2p-wait") as HTMLElement | null;
      if (wait && ownerAway) {
        wait.hidden = false;
        wait.textContent = AWAY_BANNER;
      }
    } else if (msg.t === "reject") {
      lastReject = String(msg.reason || msg.error || "rejected");
    }
  };
}

async function loadPrivateBoard(): Promise<boolean> {
  const injected = (window as unknown as { __p2pPrivateBoard?: { board: Board; title: string } }).__p2pPrivateBoard;
  if (injected?.board) {
    board = importBoard(serializeBoard(injected.board));
    if (injected.title) board.title = injected.title;
    camera = { ...board.camera };
    lww = emptyLww(board);
    board = lww.board;
    privateOpen = true;
    return true;
  }
  if (!splitPrivateFragment(location.hash).fp) return false;
  if (roomId()) return false;
  try {
    const bytes = await readPrivateVersion();
    if (!bytes) return false;
    board = importBoard(new TextDecoder().decode(bytes));
    const name = new URLSearchParams(location.search).get("name") || "";
    if (name) board.title = name.replace(/\.psboard$/i, "") || board.title;
    camera = { ...board.camera };
    lww = emptyLww(board);
    board = lww.board;
    privateOpen = true;
    return true;
  } catch {
    announce("Could not open this private board");
    return false;
  }
}

function closePhoneSheets(): void {
  const sheets = ["#more-sheet", "#frames-sheet", "#export-sheet", "#comment-sheet", "#freeze-sheet", "#timer-pop", "#react-pop", "#export-pop"];
  for (const sel of sheets) {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (el) el.hidden = true;
  }
  $("#more-btn")?.setAttribute("aria-expanded", "false");
  if (!$("#comments").hidden) $("#comments").hidden = true;
  if (!$("#participants").hidden) $("#participants").hidden = true;
  if (votePanelOpen) {
    votePanelOpen = false;
    paintVotePanel();
  }
  if (freezePanelOpen) closeFreezePanel();
  if (!$("#share-dialog").hidden) $("#share-dialog").hidden = true;
  if (!$("#freeze-dialog").hidden) $("#freeze-dialog").hidden = true;
}

function bindConnectivity(): void {
  window.addEventListener("offline", () => paintOfflineChip());
  window.addEventListener("online", () => {
    paintOfflineChip();
    if (live && boardId && (!ws || ws.readyState !== WebSocket.OPEN)) connectLive(boardId);
    paintOfflineChip();
  });
  window.addEventListener("resize", () => document.body.classList.toggle("phone", phone()));
  paintOfflineChip();
}

async function boot(): Promise<void> {
  document.body.classList.toggle("phone", phone());
  const id = roomId();
  const p2p = (window as unknown as { __FELARUMI_P2P__?: boolean }).__FELARUMI_P2P__;
  bindConnectivity();
  window.addEventListener("provenboard-private", () => {
    void loadPrivateBoard().then((ok) => {
      if (ok) render();
    });
  });
  if (!(p2p && id)) {
    const openedPrivate = await loadPrivateBoard();
    if (!openedPrivate) loadLocal();
  }
  follow = new FollowSession({
    selfSid: () => SID,
    camera: () => ({ ...camera }),
    applyView: applyRemoteView,
    jumpFrame: (frameId) => {
      const frame = findObject(board, frameId);
      if (!frame) return;
      const { w, h } = viewSize();
      camera = fitCamera(frame, w, h);
    },
    send,
    peer: (sid) => {
      const person = peerOf(sid);
      return person ? { sid: person.sid, name: person.name, view: person.view } : undefined;
    },
    nameOf,
    canSpotlight: () => canEdit() && live,
    selectedFrame: () => {
      const first = selection[0] ? findObject(board, selection[0]) : undefined;
      return first?.type === "frame" ? first.id : undefined;
    },
    paint: () => render(),
  });
  bindViewport();
  bindUi();
  setTool("select");
  startTimerLoop();
  if (p2p && id) connectLive(id);
  render();
}

boot();
