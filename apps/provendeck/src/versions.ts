import { type Deck, type DeckVersion, cloneDeck, newId } from "./model.ts";
import { deckContentHash } from "./sign.ts";

export function contentSnapshot(deck: Deck): Deck {
  const copy = cloneDeck(deck);
  delete copy.versions;
  delete copy.signatures;
  return copy;
}

export function makeCheckpoint(deck: Deck, author: string, name?: string, at = Date.now()): DeckVersion {
  const snapshot = contentSnapshot(deck);
  return {
    id: newId("ver"),
    ...(name ? { name } : {}),
    at,
    author,
    deckHash: deckContentHash(snapshot),
    snapshot,
  };
}

export function nameVersion(deck: Deck, name: string, author: string, at = Date.now()): { deck: Deck; version: DeckVersion } {
  const version = makeCheckpoint(deck, author, name.trim().slice(0, 80) || "Named version", at);
  const next = cloneDeck(deck);
  next.versions = [...(next.versions || []), version];
  return { deck: next, version };
}

export function previewVersion(deck: Deck, id: string): Deck | null {
  const row = deck.versions?.find((item) => item.id === id);
  if (!row?.snapshot) return null;
  const preview = cloneDeck(row.snapshot);
  preview.versions = deck.versions ? cloneDeck(deck).versions : undefined;
  preview.signatures = deck.signatures ? cloneDeck(deck).signatures : undefined;
  return preview;
}

/**
 * Restore a named snapshot. History stays intact: a checkpoint of the current
 * deck is saved first, then the snapshot content is applied, then a restore
 * checkpoint is recorded.
 */
export function restoreVersion(deck: Deck, id: string, author: string, at = Date.now()): { deck: Deck; before: DeckVersion; restored: DeckVersion } | null {
  const row = deck.versions?.find((item) => item.id === id);
  if (!row?.snapshot) return null;
  const before = makeCheckpoint(deck, author, "Before restore", at);
  const next = cloneDeck(row.snapshot);
  next.versions = [...(deck.versions || []), before];
  if (deck.signatures) next.signatures = cloneDeck(deck).signatures;
  const restored = makeCheckpoint(next, author, "Restored " + (row.name || "version"), at + 1);
  next.versions = [...(next.versions || []), restored];
  return { deck: next, before, restored };
}

export function listVersions(deck: Deck): DeckVersion[] {
  return [...(deck.versions || [])].sort((a, b) => b.at - a.at);
}
