# Release checklist

Go/no-go for a Collab-Edit release of ProvenPen, ProvenGrid, and ProvenStorage. Check against collab-edit `p2p` and the deployed editors. ProvenStorage items are for filecoin-folders/Gelato; do not change that repo or `COLLAB_REF` from here.

A **no-go** blocks release. A **later** item can ship after release if it is written down.

## Go / no-go

- [ ] **No-go.** Live ProvenPen and ProvenGrid load at `/provenpen/` and `/provengrid/` on the production host and on calibration, without `?wire=test`. The default transport is the product path.
- [ ] **No-go.** A new ProvenPen download is `.pspen`, and a new ProvenGrid folder save is `.psgrid`. Existing `.trepen`, `.tregrid`, `.fipen`, `.figrid`, `.felarumi`, and `.felanumio` files still open.
- [ ] **No-go.** ProvenStorage opens `.pspen` and `.psgrid` in the matching editor and shows the ProvenPen or ProvenGrid icon. Older extensions still open.
- [ ] **No-go.** Two browsers editing the same ProvenPen document, and the same ProvenGrid sheet, see each other's edits. The owner's self name and avatar show on desktop; phones show the compact self chip.
- [ ] **No-go.** ProvenPen comments can be added, replied to, and resolved by the owner.
- [ ] **No-go.** ProvenPen version history can preview a version and restore it.
- [ ] **No-go.** ProvenPen File > Download produces .pspen, .docx, .pdf, .html, .md, and .txt. Import of .docx, .md, .html, .txt, and the native extensions replaces the document with readable content.
- [ ] **No-go.** Phone ProvenPen reaches every menu through More, and the phone toolbar does not clip its controls. Phone ProvenGrid menus open as sheets and the toolbar overflow reaches the hidden tools.
- [ ] **No-go.** Save from an embedded editor writes back to the same ProvenStorage path it was opened with, including an older `.trepen` path.
- [ ] **No-go.** `tsc`, `npm test`, and root e2e pass. p2p e2e passes except the known Comment-button failures, if those are still open; record them.

## Should be fixed before calling the editors highly similar to Google

These are the top gaps in [parity-ranked.md](parity-ranked.md). They are not automatic no-gos if the release notes say what is missing, but each one is a visible difference from Docs or Sheets.

- [x] ProvenPen has a visible Editing / Suggesting / Viewing control.
- [x] ProvenPen imports `.odt` as a document.
- [x] ProvenGrid has find and replace.
- [x] ProvenGrid comments have reply and resolve.
- [x] ProvenGrid can restore a previewed version.
- [x] ProvenGrid can delete an extra sheet, and Ctrl+I toggles italic.
- [ ] Share can issue a commenter or viewer link, or the release notes say a shared link can edit. Owner: collab-edit.

## ProvenStorage, for Gelato

- [ ] **Later.** Share is on the file menu, not only in Details.
- [ ] **Later.** `/` or Ctrl+F focuses search, and Ctrl+/ shows the shortcut list, matching Drive.
- [ ] **Later.** If per-person Viewer / Commenter / Editor access is required for release, that is a storage and sharing design. Otherwise document that a share link is a capability link.
- [ ] **No-go** if a saved `.pspen` or `.psgrid` does not open from the folders list.

## Later, not release blockers

- [ ] Grammar, voice typing, translate, and add-ons.
- [x] ProvenGrid sort, filter, underline, strikethrough, and PDF download.
- [x] ProvenGrid View, Data, and Help menus. View freezes one row and one column. Data sorts by the current column and filters from the header row. Help lists keyboard shortcuts (Ctrl+/).
- [ ] ProvenGrid Tools menu.
- [x] ProvenPen Ctrl+Alt+Shift+H opens version history, and Ctrl+/ lists keyboard shortcuts.
- [ ] Docs heading-navigation chords (Ctrl+Alt+N, then H).
