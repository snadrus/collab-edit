/** Follow-me and editor spotlight. Ephemeral viewport sync; never stored on the board. */

import type { Camera } from "./model.ts";

export interface FollowPeer {
  sid: string;
  name: string;
  view: Camera;
}

export interface FollowHost {
  selfSid: () => string;
  camera: () => Camera;
  applyView: (view: Camera) => void;
  jumpFrame: (id: string) => void;
  send: (msg: unknown) => void;
  peer: (sid: string) => FollowPeer | undefined;
  nameOf: (sid: string) => string;
  canSpotlight: () => boolean;
  selectedFrame: () => string | undefined;
  paint: () => void;
}

export class FollowSession {
  followingSid: string | null = null;
  spotlight = false;
  applying = false;
  private host: FollowHost;

  constructor(host: FollowHost) {
    this.host = host;
  }

  bannerLabel(): string {
    if (!this.followingSid) return "";
    const name = this.host.nameOf(this.followingSid) || "peer";
    return this.spotlight ? `Following ${name} (spotlight)` : `Following ${name}`;
  }

  stopLabel(): string {
    return this.spotlight ? "Stop following" : "Stop";
  }

  follow(sid: string): void {
    if (!sid || sid === this.host.selfSid()) return;
    const peer = this.host.peer(sid);
    this.followingSid = sid;
    this.spotlight = false;
    this.host.send({ t: "follow", sid });
    if (peer) this.apply(peer.view);
    this.host.paint();
  }

  stop(notify = true): void {
    if (!this.followingSid && !this.spotlight) return;
    this.followingSid = null;
    this.spotlight = false;
    if (notify) this.host.send({ t: "follow", sid: null });
    this.host.paint();
  }

  onLocalNavigate(): void {
    if (this.applying) return;
    if (this.followingSid || this.spotlight) this.stop(true);
  }

  onPeerView(sid: string, view: Camera): void {
    if (this.spotlight) return;
    if (this.followingSid !== sid) return;
    this.apply(view);
  }

  onSpotlight(msg: { sid: string; name?: string; view: Camera; frame?: string }): void {
    if (!msg.sid || msg.sid === this.host.selfSid()) return;
    this.followingSid = msg.sid;
    this.spotlight = true;
    if (msg.frame) this.host.jumpFrame(msg.frame);
    this.apply(msg.view);
    this.host.paint();
  }

  bringEveryone(): void {
    if (!this.host.canSpotlight()) return;
    const view = this.host.camera();
    const frame = this.host.selectedFrame();
    this.host.send({ t: "spotlight", view: { x: view.x, y: view.y, zoom: view.zoom }, ...(frame ? { frame } : {}) });
  }

  onPeerGone(sid: string): void {
    if (this.followingSid === sid) this.stop(true);
  }

  private apply(view: Camera): void {
    this.applying = true;
    try {
      this.host.applyView({
        x: Number(view.x) || 0,
        y: Number(view.y) || 0,
        zoom: Math.min(4, Math.max(0.1, Number(view.zoom) || 1)),
      });
    } finally {
      this.applying = false;
    }
  }
}
