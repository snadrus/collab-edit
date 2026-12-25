/** Synchronized workshop timer, cursor chat, and floating emoji reactions. Ephemeral only. */

export const REACT_EMOJIS = ["👍", "❤️", "👏", "🎉", "👀", "❓"] as const;
export type ReactEmoji = (typeof REACT_EMOJIS)[number];

export interface TimerView {
  running: boolean;
  endsAt: number | null;
  remainingMs: number;
  startedBy: string | null;
}

export interface ChatBubble {
  sid: string;
  name: string;
  color: string;
  text: string;
  x: number;
  y: number;
  until: number;
}

export interface FloatReact {
  id: string;
  sid: string;
  emoji: string;
  x: number;
  y: number;
  until: number;
}

export function emptyTimerView(): TimerView {
  return { running: false, endsAt: null, remainingMs: 0, startedBy: null };
}

export function parseTimer(raw: unknown): TimerView {
  const msg = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    running: msg.running === true,
    endsAt: typeof msg.endsAt === "number" && Number.isFinite(msg.endsAt) ? msg.endsAt : null,
    remainingMs: typeof msg.remainingMs === "number" && Number.isFinite(msg.remainingMs) ? Math.max(0, msg.remainingMs) : 0,
    startedBy: typeof msg.startedBy === "string" ? msg.startedBy : null,
  };
}

/** Client-side remaining time. Uses hub `endsAt` while running so late joiners match. */
export function liveRemainingMs(timer: TimerView, now: number): number {
  if (timer.running && typeof timer.endsAt === "number") return Math.max(0, timer.endsAt - now);
  return Math.max(0, timer.remainingMs);
}

export function formatTimer(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function clampChat(text: string): string {
  return text.replace(/\u0000/g, "").slice(0, 80);
}

export function isReactEmoji(value: string): value is ReactEmoji {
  return (REACT_EMOJIS as readonly string[]).includes(value);
}

/** Gentle chime. Safe when AudioContext is missing (headless / autoplay policies). */
export function playChime(): void {
  try {
    const Ctor = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
      || (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    osc.start(now);
    osc.stop(now + 0.5);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 700);
  } catch {
    // Headless browsers may block audio; the visual badge still appears.
  }
}

export function pruneChat(list: ChatBubble[], now: number): ChatBubble[] {
  return list.filter((item) => item.until > now);
}

export function pruneReacts(list: FloatReact[], now: number): FloatReact[] {
  return list.filter((item) => item.until > now);
}
