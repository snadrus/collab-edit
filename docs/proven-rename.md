# Proof → Proven rename (collab-edit)

ProofPen → ProvenPen, ProofGrid → ProvenGrid, ProofPerson → ProvenPerson, ProofSilo → ProvenStorage.
Imports now use `provenperson` and `@provenstorage/sponsored-client`. The pinned `filecoin-folders`
commit in `package.json` is `68d8111`, which landed the counterpart rename.

`p2p/src/host-base.ts` and the local p2p host accept `/provenpen` and `/provengrid`, and still accept
`/trepen`, `/tregrid`, `/fipen`, `/figrid`, `/felarumi`, `/felanumio`. The temporary `/proofpen` and
`/proofgrid` prefixes were dropped once filecoin-folders (from `33f8793`) began serving the editors
at `/provenpen/` and `/provengrid/` and 301ing the old Proof paths. `apps/felanumio/src/client.ts`
treats `/provengrid` as a grid base, and `p2p/src/boot.ts` detects `/provengrid` when naming a
stale-build message.

Kept so live files, links and other tabs keep working:

- Folder names `/TrePen` and `/TreGrid` (and the older `/FiPen`, `/FiGrid`, `/Felarumi`,
  `/Felanumio`). New saves write `.pspen` / `.psgrid` there.
- File extensions: new saves use `.pspen` / `.psgrid`. Older `.trepen`, `.tregrid`, `.fipen`,
  `.figrid`, `.felarumi`, and `.felanumio` still open; existing files keep their name and path
  when re-saved in place.
- Clipboard attributes `data-tregrid-origin` / `data-tregrid-raw`.
- CSS hooks `treperson-pixel` (and the other `treperson-*` avatar classes).
- Editor assets `trepen.svg` / `tregrid.svg`.
- All storage keys (`fifolders:*`, `fipen:*`, `fiperson:*`, and keys first written under
  Tre names such as `trefolders:*` / `treperson:*`).
- Passkey RP ID `scionbase.ai`. `createPasskey("ProvenStorage")` only changes the visible
  relying-party name.
- Key-derivation and salt labels (including `trefolders/private-owner/v1` and TreClub HKDF
  labels).

Editor behavior is unchanged. Earlier records: [proof-rename.md](proof-rename.md),
[tre-rename.md](tre-rename.md).
