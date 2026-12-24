import { type Deck, type DeckObject, type Slide, cellKey, textPlain } from "./model.ts";

export interface QaItem {
  id: string;
  sid: string;
  name: string;
  text: string;
  ts: number;
  votes: number;
  voters: string[];
  dismissed?: boolean;
}

export interface PresentHost {
  deck: () => Deck;
  slideIndex: () => number;
  setSlideIndex: (index: number) => void;
  live: () => boolean;
  sid: () => string;
  send: (msg: unknown) => void;
  announce: (text: string) => void;
  phone: () => boolean;
  renderEditor: () => void;
  flushNotes: () => void;
}

export interface PresentApi {
  active: () => boolean;
  presenting: () => boolean;
  following: () => boolean;
  exploring: () => boolean;
  slideId: () => string;
  laser: () => { x: number; y: number; active: boolean };
  qaOpen: () => boolean;
  questions: () => QaItem[];
  pinned: () => { qid: string; text: string } | null;
  start: () => void;
  handleMessage: (msg: Record<string, unknown>) => boolean;
  refresh: () => void;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function visibleSlides(deck: Deck): Slide[] {
  const shown = deck.slides.filter((slide) => !slide.hidden);
  return shown.length ? shown : deck.slides;
}

function slideById(deck: Deck, id: string): Slide | undefined {
  return deck.slides.find((slide) => slide.id === id);
}

function objText(obj: DeckObject): string {
  if (obj.type === "text") return textPlain(obj.text);
  if (obj.type === "shape") return textPlain(obj.text);
  return "";
}

export function mountPresent(host: PresentHost): PresentApi {
  let presenting = false;
  let following = false;
  let exploring = false;
  let presenterSid = "";
  let presentSlideId = "";
  let laserOn = false;
  let laser = { x: 0.5, y: 0.5, active: false };
  let blank: "black" | "white" | null = null;
  let presenterView = false;
  let notesSize = 20;
  let timerMs = 0;
  let timerRunning = false;
  let timerTick = 0;
  let timerStarted = 0;
  let qaOpen = false;
  let questions: QaItem[] = [];
  let pinned: { qid: string; text: string } | null = null;
  let qaError = "";
  let laserSendAt = 0;
  let swipeX = 0;

  function currentSlide(): Slide {
    const deck = host.deck();
    return slideById(deck, presentSlideId) || deck.slides[host.slideIndex()] || deck.slides[0];
  }

  function nextSlide(): Slide | null {
    const list = visibleSlides(host.deck());
    const i = list.findIndex((slide) => slide.id === currentSlide().id);
    return i >= 0 && i < list.length - 1 ? list[i + 1] : null;
  }

  function slideNumber(): { n: number; total: number } {
    const list = visibleSlides(host.deck());
    const i = Math.max(0, list.findIndex((slide) => slide.id === currentSlide().id));
    return { n: i + 1, total: list.length };
  }

  function paintSlide(root: HTMLElement, slide: Slide | null, withLaser: boolean): void {
    const deck = host.deck();
    root.innerHTML = "";
    root.style.width = deck.size.w + "px";
    root.style.height = deck.size.h + "px";
    if (!slide) {
      root.style.background = "#111";
      return;
    }
    if (slide.bg?.startsWith("data:")) root.style.background = `${deck.theme.bg} url("${slide.bg}") center / cover no-repeat`;
    else root.style.background = slide.bg || deck.theme.bg;
    const objects = [...slide.objects].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
    for (const obj of objects) {
      const el = document.createElement("div");
      el.className = "obj " + obj.type;
      el.style.left = obj.x + "px";
      el.style.top = obj.y + "px";
      el.style.width = obj.w + "px";
      el.style.height = obj.h + "px";
      el.style.zIndex = String(obj.z);
      if (obj.type === "text" || obj.type === "shape") {
        if (obj.type === "shape") {
          el.style.background = obj.shape === "line" || obj.shape === "arrow" ? "transparent" : obj.fill || "#fbbc04";
          el.style.border = `${obj.strokeW || 2}px solid ${obj.stroke || "#202124"}`;
          if (obj.shape === "ellipse") el.style.borderRadius = "50%";
          if (obj.shape === "line" || obj.shape === "arrow") {
            el.style.border = "0";
            el.style.background = `linear-gradient(${obj.stroke || "#202124"}, ${obj.stroke || "#202124"}) center / 100% ${obj.strokeW || 3}px no-repeat`;
          }
        } else {
          if (obj.fill) el.style.background = obj.fill;
          el.style.fontFamily = obj.font || deck.theme.font;
          el.style.fontSize = (obj.size || 22) + "px";
          el.style.color = obj.color || deck.theme.color;
        }
        const edit = document.createElement("div");
        edit.className = "edit";
        edit.textContent = objText(obj);
        el.append(edit);
      } else if (obj.type === "image") {
        const img = document.createElement("img");
        img.src = obj.src;
        img.alt = obj.alt;
        el.append(img);
      } else if (obj.type === "table") {
        const table = document.createElement("table");
        for (let r = 0; r < obj.rows; r++) {
          const tr = document.createElement("tr");
          for (let c = 0; c < obj.cols; c++) {
            const td = document.createElement("td");
            td.textContent = textPlain(obj.cells[cellKey(r, c)]);
            tr.append(td);
          }
          table.append(tr);
        }
        el.append(table);
      } else if (obj.type === "grid-embed") {
        const table = document.createElement("table");
        const head = document.createElement("tr");
        for (const header of obj.snapshot.headers) {
          const th = document.createElement("th");
          th.textContent = header;
          head.append(th);
        }
        table.append(head);
        for (const row of obj.snapshot.rows) {
          const tr = document.createElement("tr");
          for (const cell of row) {
            const td = document.createElement("td");
            td.textContent = cell;
            tr.append(td);
          }
          table.append(tr);
        }
        el.append(table);
      }
      root.append(el);
    }
    if (withLaser && laser.active) {
      const dot = document.createElement("div");
      dot.id = root.id === "present-canvas" ? "laser-dot" : "laser-dot-" + root.id;
      dot.className = "laser-dot";
      dot.dataset.x = String(laser.x);
      dot.dataset.y = String(laser.y);
      dot.style.left = laser.x * 100 + "%";
      dot.style.top = laser.y * 100 + "%";
      root.append(dot);
    }
  }

  function fitStage(wrap: HTMLElement, canvas: HTMLElement): void {
    const deck = host.deck();
    const scale = Math.min((wrap.clientWidth - 8) / deck.size.w, (wrap.clientHeight - 8) / deck.size.h, 1);
    canvas.style.transform = `translate(-50%, -50%) scale(${Math.max(0.1, scale)})`;
  }

  function formatTimer(): string {
    const total = Math.floor(elapsed() / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  function elapsed(): number {
    return timerMs + (timerRunning ? Date.now() - timerStarted : 0);
  }

  function startTimer(): void {
    if (timerRunning) return;
    timerRunning = true;
    timerStarted = Date.now();
    window.clearInterval(timerTick);
    timerTick = window.setInterval(() => paintTimer(), 250);
  }

  function pauseTimer(): void {
    if (!timerRunning) return;
    timerMs = elapsed();
    timerRunning = false;
    window.clearInterval(timerTick);
    paintTimer();
  }

  function resetTimer(): void {
    timerMs = 0;
    timerRunning = false;
    window.clearInterval(timerTick);
    paintTimer();
  }

  function paintTimer(): void {
    const text = formatTimer();
    const a = $("#present-timer");
    const b = $("#remote-timer");
    const c = $("#pv-timer");
    if (a) a.textContent = text;
    if (b) b.textContent = text;
    if (c) c.textContent = text;
  }

  function paintPin(): void {
    for (const id of ["#pin-banner", "#audience-pin-banner", "#remote-pin-banner"]) {
      const el = document.querySelector(id) as HTMLElement | null;
      if (!el) continue;
      el.hidden = !pinned;
      el.textContent = pinned ? pinned.text : "";
    }
  }

  function paintQaList(root: HTMLElement, moderate: boolean): void {
    root.innerHTML = "";
    const open = questions.filter((item) => !item.dismissed).sort((a, b) => b.votes - a.votes || a.ts - b.ts);
    for (const item of open) {
      const card = document.createElement("article");
      card.className = "qa-card";
      card.dataset.qid = item.id;
      const who = document.createElement("div");
      who.className = "who";
      who.textContent = item.name;
      const text = document.createElement("p");
      text.className = "qa-text";
      text.textContent = item.text;
      const votes = document.createElement("div");
      votes.className = "qa-votes";
      votes.textContent = item.votes + (item.votes === 1 ? " vote" : " votes");
      card.append(who, text, votes);
      const vote = document.createElement("button");
      vote.type = "button";
      vote.className = "qa-vote";
      vote.dataset.qid = item.id;
      vote.textContent = item.voters.includes(host.sid()) ? "Upvoted" : "Upvote";
      vote.addEventListener("click", () => host.send({ t: "qa:vote", qid: item.id }));
      card.append(vote);
      if (moderate) {
        const pin = document.createElement("button");
        pin.type = "button";
        pin.className = "qa-pin";
        pin.dataset.qid = item.id;
        pin.textContent = pinned?.qid === item.id ? "Unpin" : "Pin";
        pin.addEventListener("click", () => {
          if (pinned?.qid === item.id) host.send({ t: "qa:unpin" });
          else host.send({ t: "qa:pin", qid: item.id });
        });
        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.className = "qa-dismiss";
        dismiss.dataset.qid = item.id;
        dismiss.textContent = "Dismiss";
        dismiss.addEventListener("click", () => host.send({ t: "qa:dismiss", qid: item.id }));
        card.append(pin, dismiss);
      }
      root.append(card);
    }
  }

  function paintQa(): void {
    const err = $("#qa-error");
    if (err) {
      err.hidden = !qaError;
      err.textContent = qaError;
    }
    const remoteErr = $("#remote-qa-error");
    if (remoteErr) {
      remoteErr.hidden = !qaError;
      remoteErr.textContent = qaError;
    }
    const audienceErr = $("#audience-qa-error");
    if (audienceErr) {
      audienceErr.hidden = !qaError;
      audienceErr.textContent = qaError;
    }
    const state = $("#qa-state");
    if (state) state.textContent = qaOpen ? "Q&A open" : "Q&A closed";
    const toggle = $("#qa-toggle");
    if (toggle) toggle.textContent = qaOpen ? "Close Q&A" : "Open Q&A";
    const form = $("#qa-form");
    if (form) form.hidden = !qaOpen || presenting;
    const audienceForm = $("#audience-qa-form");
    if (audienceForm) audienceForm.hidden = !qaOpen;
    const remoteForm = $("#remote-qa-form");
    if (remoteForm) remoteForm.hidden = !qaOpen || !presenting;
    const remoteState = $("#remote-qa-state");
    if (remoteState) remoteState.textContent = qaOpen ? "Q&A open" : "Q&A closed";
    const remoteToggle = $("#remote-qa-toggle");
    if (remoteToggle) {
      remoteToggle.hidden = !presenting;
      remoteToggle.textContent = qaOpen ? "Close Q&A" : "Open Q&A";
    }
    paintQaList($("#qa-list"), presenting);
    paintQaList($("#audience-qa-list"), false);
    paintQaList($("#remote-qa-list"), presenting);
    paintPin();
  }

  function paintNotes(): void {
    const notes = textPlain(currentSlide().notes) || "No speaker notes";
    const pv = $("#pv-notes");
    if (pv) {
      pv.textContent = notes;
      pv.style.fontSize = notesSize + "px";
    }
    const remote = $("#remote-notes");
    if (remote) remote.textContent = notes;
  }

  function paintFollow(): void {
    const banner = $("#follow-banner");
    const explore = $("#explore-own") as HTMLButtonElement | null;
    const rejoin = $("#rejoin-presenter") as HTMLButtonElement | null;
    if (!banner) return;
    const show = following || exploring;
    banner.hidden = !show;
    document.body.classList.toggle("following-live", show);
    if (explore) explore.hidden = !following;
    if (rejoin) rejoin.hidden = !exploring;
    const label = $("#follow-label");
    if (label) label.textContent = following ? "Following presenter" : exploring ? "Exploring on my own" : "";
  }

  function showRoot(on: boolean): void {
    const root = $("#present-root");
    root.hidden = !on;
    document.body.classList.toggle("presenting", on);
    $("#app").hidden = on && !exploring;
    if (on && presenting && !host.phone()) {
      void root.requestFullscreen?.().catch(() => undefined);
    }
    if (!on && document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  }

  function paint(): void {
    const root = $("#present-root");
    if (!presenting && !following) {
      root.hidden = true;
      document.body.classList.remove("presenting");
      $("#app").hidden = false;
      paintFollow();
      return;
    }
    if (exploring) {
      root.hidden = true;
      document.body.classList.remove("presenting");
      $("#app").hidden = false;
      paintFollow();
      return;
    }
    showRoot(true);
    const phone = host.phone();
    $("#phone-remote").hidden = !(phone && presenting);
    $("#present-desktop").hidden = !presenting || phone;
    $("#present-stage").hidden = presenterView;
    $("#audience-stage").hidden = presenting;
    $("#presenter-view").hidden = !presenterView || phone || !presenting;
    $("#present-blank").hidden = !blank;
    $("#present-blank").className = blank || "";
    const slide = currentSlide();
    presentSlideId = slide.id;
    const { n, total } = slideNumber();
    $("#present-counter").textContent = n + " / " + total;
    $("#remote-counter").textContent = n + " / " + total;
    $("#audience-counter").textContent = n + " / " + total;
    paintSlide($("#present-canvas"), slide, true);
    paintSlide($("#audience-canvas"), slide, true);
    const nxt = nextSlide();
    paintSlide($("#pv-current"), slide, false);
    paintSlide($("#pv-next"), nxt, false);
    $("#pv-next-label").textContent = nxt ? "Next slide" : "End of deck";
    const fitAll = () => {
      fitStage($("#present-stage"), $("#present-canvas"));
      fitStage($("#audience-stage-wrap"), $("#audience-canvas"));
      fitStage($("#pv-current-wrap"), $("#pv-current"));
      fitStage($("#pv-next-wrap"), $("#pv-next"));
    };
    fitAll();
    requestAnimationFrame(fitAll);
    paintNotes();
    paintTimer();
    paintQa();
    paintFollow();
    const laserBtn = $("#present-laser-btn");
    if (laserBtn) laserBtn.setAttribute("aria-pressed", laserOn ? "true" : "false");
    $("#present-root").dataset.slideId = slide.id;
    $("#present-root").dataset.mode = presenting ? (phone ? "remote" : presenterView ? "presenter" : "stage") : "audience";
    $("#present-root").classList.toggle("pv-on", presenterView && presenting && !phone);
  }

  function go(delta: number): void {
    if (following && !presenting) return;
    const list = visibleSlides(host.deck());
    const i = list.findIndex((slide) => slide.id === currentSlide().id);
    const next = list[Math.min(list.length - 1, Math.max(0, i + delta))];
    if (!next || next.id === currentSlide().id) return;
    presentSlideId = next.id;
    const idx = host.deck().slides.findIndex((slide) => slide.id === next.id);
    if (idx >= 0) host.setSlideIndex(idx);
    if (host.live() && presenting) host.send({ t: "present:slide", slideId: next.id });
    blank = null;
    paint();
  }

  function startPresent(): void {
    host.flushNotes();
    presenting = true;
    following = false;
    exploring = false;
    presenterSid = host.sid();
    presentSlideId = host.deck().slides[host.slideIndex()]?.id || host.deck().slides[0].id;
    laserOn = false;
    laser = { x: 0.5, y: 0.5, active: false };
    blank = null;
    presenterView = false;
    qaError = "";
    resetTimer();
    startTimer();
    if (host.live()) host.send({ t: "present:start", slideId: presentSlideId, presenterSid: host.sid() });
    paint();
    host.announce("Presentation started");
  }

  function endPresent(): void {
    if (presenting && host.live()) host.send({ t: "present:end" });
    presenting = false;
    following = false;
    exploring = false;
    presenterSid = "";
    laserOn = false;
    laser.active = false;
    blank = null;
    presenterView = false;
    qaOpen = false;
    pinned = null;
    pauseTimer();
    showRoot(false);
    host.renderEditor();
    host.announce("Presentation ended");
  }

  function enterFollow(slideId: string, sid: string): void {
    if (sid === host.sid()) return;
    presenting = false;
    following = true;
    exploring = false;
    presenterSid = sid;
    presentSlideId = slideId;
    const idx = host.deck().slides.findIndex((slide) => slide.id === slideId);
    if (idx >= 0) host.setSlideIndex(idx);
    paint();
  }

  function sendLaser(event: PointerEvent, canvas: HTMLElement): void {
    if (!presenting || !laserOn) return;
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    laser = {
      x: clamp01((event.clientX - box.left) / box.width),
      y: clamp01((event.clientY - box.top) / box.height),
      active: true,
    };
    paintSlide($("#present-canvas"), currentSlide(), true);
    const now = Date.now();
    if (host.live() && now - laserSendAt > 30) {
      laserSendAt = now;
      host.send({ t: "present:laser", x: laser.x, y: laser.y, active: true });
    }
  }

  function bind(): void {
    $("#present").addEventListener("click", () => startPresent());
    $("#present-end").addEventListener("click", () => endPresent());
    $("#pv-end").addEventListener("click", () => endPresent());
    $("#remote-end").addEventListener("click", () => endPresent());
    $("#present-next").addEventListener("click", () => go(1));
    $("#present-prev").addEventListener("click", () => go(-1));
    $("#remote-next").addEventListener("click", () => go(1));
    $("#remote-prev").addEventListener("click", () => go(-1));
    $("#present-view-btn").addEventListener("click", () => {
      presenterView = !presenterView;
      paint();
    });
    $("#present-laser-btn").addEventListener("click", () => {
      laserOn = !laserOn;
      if (!laserOn) {
        laser.active = false;
        if (host.live()) host.send({ t: "present:laser", x: laser.x, y: laser.y, active: false });
      }
      paint();
    });
    const toggleQa = () => {
      if (!presenting) return;
      const open = !qaOpen;
      if (host.live()) host.send({ t: "qa:state", open });
      else {
        qaOpen = open;
        paintQa();
      }
    };
    $("#qa-toggle").addEventListener("click", toggleQa);
    $("#remote-qa-toggle").addEventListener("click", toggleQa);
    $("#timer-start").addEventListener("click", () => startTimer());
    $("#timer-pause").addEventListener("click", () => pauseTimer());
    $("#timer-reset").addEventListener("click", () => resetTimer());
    $("#notes-smaller").addEventListener("click", () => {
      notesSize = Math.max(14, notesSize - 2);
      paintNotes();
    });
    $("#notes-larger").addEventListener("click", () => {
      notesSize = Math.min(36, notesSize + 2);
      paintNotes();
    });
    const explore = () => {
      following = false;
      exploring = true;
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
      paint();
      host.renderEditor();
    };
    $("#explore-own").addEventListener("click", explore);
    $("#audience-explore").addEventListener("click", explore);
    $("#rejoin-presenter").addEventListener("click", () => {
      exploring = false;
      following = true;
      const idx = host.deck().slides.findIndex((slide) => slide.id === presentSlideId);
      if (idx >= 0) host.setSlideIndex(idx);
      paint();
    });
    const ask = (input: HTMLTextAreaElement) => {
      const text = input.value.trim();
      if (!text) return;
      qaError = "";
      if (host.live()) host.send({ t: "qa:ask", text });
      input.value = "";
    };
    $("#qa-form").addEventListener("submit", (event) => {
      event.preventDefault();
      ask($("#qa-input") as HTMLTextAreaElement);
    });
    $("#audience-qa-form").addEventListener("submit", (event) => {
      event.preventDefault();
      ask($("#audience-qa-input") as HTMLTextAreaElement);
    });
    $("#remote-qa-form").addEventListener("submit", (event) => {
      event.preventDefault();
      ask($("#remote-qa-input") as HTMLTextAreaElement);
    });
    $("#remote-qa-btn").addEventListener("click", () => {
      const drawer = $("#remote-qa");
      drawer.hidden = !drawer.hidden;
    });
    $("#present-canvas").addEventListener("pointermove", (event) => sendLaser(event, $("#present-canvas")));
    $("#present-canvas").addEventListener("click", () => {
      if (laserOn) return;
      go(1);
    });
    const remote = $("#phone-remote");
    remote.addEventListener("touchstart", (event) => {
      swipeX = event.changedTouches[0]?.clientX || 0;
    }, { passive: true });
    remote.addEventListener("touchend", (event) => {
      const x = event.changedTouches[0]?.clientX || 0;
      const dx = x - swipeX;
      if (Math.abs(dx) < 40) return;
      go(dx < 0 ? 1 : -1);
    }, { passive: true });
    document.addEventListener("keydown", (event) => {
      if (!presenting && !following) return;
      if ((event.target as HTMLElement).closest("input, textarea, [contenteditable=true]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        const remoteQa = $("#remote-qa");
        if (remoteQa && !remoteQa.hidden) {
          remoteQa.hidden = true;
          return;
        }
        if (blank) {
          blank = null;
          paint();
          return;
        }
        if (presenting) endPresent();
        return;
      }
      if (!presenting) return;
      if (event.key === "ArrowRight" || event.key === "ArrowDown" || event.key === " " || event.key === "PageDown") {
        event.preventDefault();
        go(1);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        go(-1);
      } else if (event.key === "b" || event.key === "B") {
        blank = blank === "black" ? null : "black";
        paint();
      } else if (event.key === "w" || event.key === "W") {
        blank = blank === "white" ? null : "white";
        paint();
      } else if (event.key === "l" || event.key === "L") {
        laserOn = !laserOn;
        if (!laserOn) {
          laser.active = false;
          if (host.live()) host.send({ t: "present:laser", x: laser.x, y: laser.y, active: false });
        }
        paint();
      }
    });
    window.addEventListener("resize", () => {
      if (presenting || following) paint();
    });
  }

  function handleMessage(msg: Record<string, unknown>): boolean {
    const t = typeof msg.t === "string" ? msg.t : "";
    if (t === "present:start") {
      const slideId = String(msg.slideId || "");
      const sid = String(msg.presenterSid || "");
      presenterSid = sid;
      presentSlideId = slideId;
      if (sid === host.sid()) {
        presenting = true;
        following = false;
      } else enterFollow(slideId, sid);
      paint();
      return true;
    }
    if (t === "present:slide") {
      presentSlideId = String(msg.slideId || presentSlideId);
      if (following && !exploring) {
        const idx = host.deck().slides.findIndex((slide) => slide.id === presentSlideId);
        if (idx >= 0) host.setSlideIndex(idx);
        paint();
      } else if (presenting) paint();
      return true;
    }
    if (t === "present:end") {
      presenting = false;
      following = false;
      exploring = false;
      laser.active = false;
      pinned = null;
      qaOpen = false;
      showRoot(false);
      host.renderEditor();
      paintFollow();
      return true;
    }
    if (t === "present:laser") {
      laser = { x: clamp01(Number(msg.x)), y: clamp01(Number(msg.y)), active: msg.active === true };
      if (presenting || (following && !exploring)) paint();
      return true;
    }
    if (t === "qa:state") {
      qaOpen = msg.open === true;
      if (!qaOpen) pinned = null;
      paintQa();
      return true;
    }
    if (t === "qa:ask") {
      const question = msg.question as QaItem | undefined;
      if (question?.id) questions = questions.filter((item) => item.id !== question.id).concat(question);
      qaError = "";
      paintQa();
      return true;
    }
    if (t === "qa:vote") {
      const qid = String(msg.qid || "");
      const item = questions.find((q) => q.id === qid);
      if (item) {
        item.votes = Number(msg.votes) || 0;
        item.voters = Array.isArray(msg.voters) ? (msg.voters as string[]) : item.voters;
      }
      paintQa();
      return true;
    }
    if (t === "qa:pin") {
      pinned = { qid: String(msg.qid || ""), text: String(msg.text || "") };
      paintPin();
      paintQa();
      return true;
    }
    if (t === "qa:unpin") {
      pinned = null;
      paintPin();
      paintQa();
      return true;
    }
    if (t === "qa:dismiss") {
      const qid = String(msg.qid || "");
      questions = questions.map((item) => (item.id === qid ? { ...item, dismissed: true } : item));
      if (pinned?.qid === qid) pinned = null;
      paintQa();
      return true;
    }
    if (t === "reject" && (msg.reason === "rate limit" || msg.reason === "Q&A closed" || msg.reason === "invalid question")) {
      qaError = msg.reason === "rate limit" ? "Rate limit: at most 3 questions per minute" : String(msg.reason);
      paintQa();
      host.announce(qaError);
      return true;
    }
    if (t === "init") {
      const present = msg.present as { active?: boolean; slideId?: string; presenterSid?: string; laser?: { x: number; y: number; active: boolean } } | undefined;
      const qa = msg.qa as { open?: boolean; pinnedQid?: string | null; questions?: QaItem[] } | undefined;
      if (qa) {
        qaOpen = !!qa.open;
        questions = qa.questions || [];
        const pin = questions.find((item) => item.id === qa.pinnedQid);
        pinned = pin ? { qid: pin.id, text: pin.text } : null;
      }
      if (present?.active && present.slideId && present.presenterSid) {
        laser = present.laser || laser;
        if (present.presenterSid === host.sid()) {
          presenting = true;
          presentSlideId = present.slideId;
        } else enterFollow(present.slideId, present.presenterSid);
      }
      return false;
    }
    return false;
  }

  bind();

  return {
    active: () => presenting || following,
    presenting: () => presenting,
    following: () => following,
    exploring: () => exploring,
    slideId: () => presentSlideId,
    laser: () => laser,
    qaOpen: () => qaOpen,
    questions: () => questions.filter((item) => !item.dismissed),
    pinned: () => pinned,
    start: startPresent,
    handleMessage,
    refresh: () => {
      if (presenting || following) paint();
    },
  };
}
