/**
 * Private ProvenPen / ProvenGrid / ProvenDeck / ProvenSign / ProvenBoard links. A file saved in a private ProvenStorage folder is shared as
 * `…/?…#<room secret>&fp=<private share fragment>` (or `#fp=…` with no room). Everything after `fp=` is the
 * fil-folders private share fragment: the file key, a throwaway signer and its delivery. It stays in the URL
 * fragment, so it never reaches a server; the encrypted piece is fetched from the storage provider's gated
 * `/download/` and decrypted here.
 */
const MARK = "fp=";

/** Split the fragment into the room secret (everything before `fp=`) and the private share part. */
export function splitPrivateFragment(hash: string): { secret: string; fp: string } {
  const h = hash.replace(/^#/, "");
  const at = h.startsWith(MARK) ? 0 : h.indexOf("&" + MARK);
  if (at < 0) return { secret: h, fp: "" };
  const secret = at === 0 ? "" : h.slice(0, at);
  const raw = h.slice(at === 0 ? MARK.length : at + 1 + MARK.length);
  let fp = "";
  try {
    fp = decodeURIComponent(raw);
  } catch {
    fp = "";
  }
  return { secret, fp };
}

/** Add a private share fragment to a ProvenPen/ProvenGrid URL, keeping any room secret. */
export function withPrivateFragment(url: string, shareFragment: string): string {
  const u = new URL(url);
  const { secret } = splitPrivateFragment(u.hash);
  u.hash = (secret ? secret + "&" : "") + MARK + encodeURIComponent(shareFragment);
  return u.href;
}

/** The saved document bytes a private link points at, or null when the fragment has none. */
export async function readPrivateVersion(hash: string = location.hash, fetchImpl?: typeof fetch): Promise<Uint8Array | null> {
  const { fp } = splitPrivateFragment(hash);
  if (!fp) return null;
  const { openFileShare, parseShareFragment } = await import("fil-folders/private");
  const share = parseShareFragment(fp);
  if (!share || share.kind !== "file") return null;
  return openFileShare(share, fetchImpl ? { fetchImpl } : {});
}
