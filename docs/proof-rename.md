The later Proof → Proven rename (ProvenPen, ProvenGrid, ProvenStorage) is in [proven-rename.md](proven-rename.md).
The `/proofpen` and `/proofgrid` prefixes added here were later removed; editors are served at
`/provenpen/` and `/provengrid/` (filecoin-folders 301s the old Proof paths).

# Tre → Proof rename (collab-edit)

TrePen → ProofPen, TreGrid → ProofGrid, TrePerson → ProofPerson, TreFolders → ProofSilo.
Imports now use `proofperson` and `@proofsilo/sponsored-client`. The pinned `filecoin-folders`
commit in `package.json` is `2d672b0` (or later), which landed the counterpart rename.

`p2p/src/host-base.ts` accepts `/proofpen` and `/proofgrid` (and still accepts `/trepen`,
`/tregrid`, `/fipen`, `/figrid`, `/felarumi`, `/felanumio`). The local p2p static host serves
those prefixes too. `apps/felanumio/src/client.ts` treats `/proofgrid` as a grid base, and
`p2p/src/boot.ts` detects `/proofgrid` when naming a stale-build message.

Kept so live files, links and other tabs keep working:

- Folder names `/TrePen` and `/TreGrid` (and the older `/FiPen`, `/FiGrid`, `/Felarumi`,
  `/Felanumio`). New saves still write `.trepen` / `.tregrid` there.
- File extensions `.trepen` / `.tregrid` (and the older `.fipen`, `.figrid`, `.felarumi`,
  `.felanumio`).
- Clipboard attributes `data-tregrid-origin` / `data-tregrid-raw`.
- CSS hooks `treperson-pixel` (and the other `treperson-*` avatar classes).
- Editor assets `trepen.svg` / `tregrid.svg`.
- All storage keys (`fifolders:*`, `fipen:*`, `fiperson:*`, and keys first written under
  Tre names such as `trefolders:*` / `treperson:*`).
- Passkey RP ID `scionbase.ai`. `createPasskey("ProofSilo")` only changes the visible
  relying-party name.

Editor behavior is unchanged. The earlier Fi → Tre record is in [tre-rename.md](tre-rename.md).
