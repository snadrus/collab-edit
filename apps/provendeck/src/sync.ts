import { type Deck, blankDeck, cloneDeck } from "./model.ts";
import { type DeckDelta, type DeckOp, apply, transform } from "./ot.ts";

export class DeckClient {
  rev = 0;
  deck: Deck = blankDeck();
  inflight: { reqId: number; delta: DeckDelta } | null = null;
  pending: DeckDelta | null = null;
  sid: string;
  private req = 1;

  constructor(sid: string) {
    this.sid = sid;
  }

  load(deck: Deck, rev: number): void {
    this.deck = cloneDeck(deck);
    this.rev = rev;
    this.inflight = null;
    this.pending = null;
  }

  view(): Deck {
    let deck = this.deck;
    if (this.inflight) deck = apply(deck, this.inflight.delta);
    if (this.pending) deck = apply(deck, this.pending);
    return deck;
  }

  push(ops: DeckOp[]): { reqId: number; baseRev: number; delta: DeckDelta } | null {
    if (!ops.length) return null;
    const delta: DeckDelta = { ops, sid: this.sid };
    if (this.inflight) {
      this.pending = this.pending ? { ops: [...this.pending.ops, ...ops], sid: this.sid } : delta;
      return null;
    }
    const reqId = this.req++;
    this.inflight = { reqId, delta };
    return { reqId, baseRev: this.rev, delta };
  }

  ack(reqId: number, assigned: number | null, serverRev: number, delta: DeckDelta | null): { reqId: number; baseRev: number; delta: DeckDelta } | null {
    if (!this.inflight || this.inflight.reqId !== reqId) return null;
    if (delta && assigned != null) this.deck = apply(this.deck, delta);
    this.rev = serverRev;
    this.inflight = null;
    const next = this.pending;
    this.pending = null;
    return next ? this.push(next.ops) : null;
  }

  remote(sid: string, delta: DeckDelta, rev: number): void {
    if (sid === this.sid) return;
    this.deck = apply(this.deck, delta);
    this.rev = rev;
    if (this.inflight) this.inflight = { reqId: this.inflight.reqId, delta: transform(this.inflight.delta, delta, this.sid < sid) };
    if (this.pending) this.pending = transform(this.pending, delta, this.sid < sid);
  }
}
