# Google Drive vs ProvenStorage: feature-by-feature parity

Exhaustive walk of Google Drive menus, toolbar, context menus, keyboard shortcuts, collaboration, versions, sharing, import/export, offline, mobile web and accessibility, checked against ProvenStorage (filecoin-folders apps/provenstorage/src: view.ts, drive-app.ts, versions-dialog.ts, private/share-link.ts, preview/).

Audited 2026-12-17 against p2p a30a78f (live COLLAB_REF 2b1552e) and filecoin-folders main 124d20d. Google shortcut source: https://support.google.com/drive/answer/2563044.

Legend: **Status** Have / Partial / Missing. **Impact** H/M/L = how much a Google user would notice. **Effort** S (under 1h), M (1-4h), L (more than 4h or needs design); `-` when we already have it. **Owner** collab-edit or filecoin-folders/Gelato.

Items marked "in progress (top six)" are being built now (see docs/parity-ranked.md). Per-person sharing roles are a separate design and are not queued.

## Summary

| Section | Have | Partial | Missing |
|---|---:|---:|---:|
| Navigation and views | 8 | 2 | 6 |
| Search and filters | 1 | 0 | 3 |
| New menu | 3 | 2 | 1 |
| Item actions (context menu) | 10 | 5 | 9 |
| Selection and drag | 2 | 2 | 1 |
| Keyboard shortcuts (Google help 2563044) | 5 | 2 | 14 |
| Import, export, offline | 2 | 4 | 0 |
| Mobile web and accessibility | 2 | 3 | 0 |
| **Total (87 rows)** | **33** | **20** | **34** |

## Navigation and views

| Google Drive feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| My Drive (home) | Have | My Folders (view.ts:620) | H | - | filecoin-folders/Gelato |
| Recent | Have | Recent (view.ts:620-624) | M | - | filecoin-folders/Gelato |
| Starred | Have | Starred | M | - | filecoin-folders/Gelato |
| Trash | Have | Trash with Restore / Delete forever (view.ts:936-946) | H | - | filecoin-folders/Gelato |
| Shared with me | Missing | No shared-with-me view; private share links open directly | H | L | filecoin-folders/Gelato |
| Shared drives | Missing | Not offered (datasets are per wallet) | M | L | filecoin-folders/Gelato |
| Computers / Spam / Home suggestions | Missing | Not offered | L | M | filecoin-folders/Gelato |
| Storage (usage view) | Partial | storageUsed in the view model; costs and funds view instead of a quota page | M | S | filecoin-folders/Gelato |
| Loose pieces | Have | Extra beyond Drive: pieces outside folders | L | - | filecoin-folders/Gelato |
| Breadcrumbs | Have | data-testid breadcrumbs (view.ts:737) | H | - | filecoin-folders/Gelato |
| List / grid layout toggle | Have | view-list / view-grid buttons (view.ts:745-746) | M | - | filecoin-folders/Gelato |
| Sort by name / last modified / size, ascending / descending | Have | Sort select and sortable column heads (view.ts:739-780) | M | - | filecoin-folders/Gelato |
| Sort by "last modified by me" / "last opened by me" | Missing | Not offered | L | S | filecoin-folders/Gelato |
| Folders on top option | Missing | Not offered | L | S | filecoin-folders/Gelato |
| Details pane (type, size, location, owner, modified, created) | Partial | Piece CID, version, IPFS root, copies, providers, indexing, share link, QR, gateway, history; no owner or created fields | M | S | filecoin-folders/Gelato |
| Activity pane (who did what) | Missing | Activity list is transaction status (view.ts:503-512), not file activity | M | M | filecoin-folders/Gelato |

## Search and filters

| Google Drive feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Search box | Have | "Search in ProvenStorage" (view.ts:575) | H | - | filecoin-folders/Gelato |
| Search chips: type, people, modified, location | Missing | Not offered | M | M | filecoin-folders/Gelato |
| Advanced search (owner, has words, item name, date, shared to) | Missing | Not offered | L | M | filecoin-folders/Gelato |
| Full-text search inside documents | Missing | Name search only | M | L | filecoin-folders/Gelato |

## New menu

| Google Drive feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| New folder | Have | view.ts:697 | H | - | filecoin-folders/Gelato |
| File upload | Have | view.ts:698 | H | - | filecoin-folders/Gelato |
| Folder upload | Have | view.ts:699 | H | - | filecoin-folders/Gelato |
| New Google Docs (blank / template) | Partial | New ProvenPen document (blank only) | H | - | filecoin-folders/Gelato |
| New Google Sheets (blank / template) | Partial | New ProvenGrid spreadsheet (blank only) | H | - | filecoin-folders/Gelato |
| New Slides / Forms / Drawings / Sites / More | Missing | No equivalents | L | L | collab-edit |

## Item actions (context menu)

| Google Drive feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Open | Have | Item menu (view.ts:936) | H | - | filecoin-folders/Gelato |
| Open with (choose app) | Partial | .pspen/.psgrid open in the editors (felKind); other types open in the previewer | L | M | filecoin-folders/Gelato |
| Open in new tab (Ctrl+Enter) | Missing | Not offered | L | S | filecoin-folders/Gelato |
| Download (file) | Have | Item menu | H | - | filecoin-folders/Gelato |
| Download folder / multiple items as zip | Missing | Not offered | M | M | filecoin-folders/Gelato |
| Rename | Have | Item menu, F2 | H | - | filecoin-folders/Gelato |
| Make a copy | Have | Item menu | M | - | filecoin-folders/Gelato |
| Share > Share (people and groups, roles) | Missing | Excluded: per-person roles are a separate design | H | L | filecoin-folders/Gelato |
| Share > Copy link | Have | Details pane share link and QR; private share links (private/share-link.ts:46) | H | - | filecoin-folders/Gelato |
| General access (restricted / anyone with link) | Partial | Private vs public dataset visibility, not per-item | H | M | filecoin-folders/Gelato |
| Organize > Move | Have | Move to, plus drag and drop | H | - | filecoin-folders/Gelato |
| Organize > Add shortcut | Missing | Not offered | L | M | filecoin-folders/Gelato |
| Organize > Add to starred | Have | Star / Unstar | M | - | filecoin-folders/Gelato |
| Organize > Folder color | Missing | Not offered | L | S | filecoin-folders/Gelato |
| File information > Details / Activity | Partial | Details yes; no file activity | M | M | filecoin-folders/Gelato |
| Manage versions (upload new version, download, delete) | Partial | Download any version, restore older as a new version (versions-dialog.ts); no delete of a single version | M | S | filecoin-folders/Gelato |
| Same-name upload: replace or keep both | Have | drive-app.ts:1280 | M | - | filecoin-folders/Gelato |
| Make available offline | Missing | Not offered; only browse what's loaded while offline | M | L | filecoin-folders/Gelato |
| Move to trash (with Undo toast) | Have | drive-app.ts:1494-1497 | H | - | filecoin-folders/Gelato |
| Trash: Restore / Delete forever / Empty trash | Partial | Restore and Delete forever; no Empty trash | M | S | filecoin-folders/Gelato |
| Preview (images, PDF, video, audio, text, tables, 3D) | Have | preview/ (build.ts, table-viewer.ts, model-viewer.ts) | H | - | filecoin-folders/Gelato |
| Lock file / approvals / labels | Missing | Not offered | L | L | filecoin-folders/Gelato |
| Comments on files (in preview) | Missing | Not offered | L | L | filecoin-folders/Gelato |
| Request a file / file request | Missing | Not offered | L | L | filecoin-folders/Gelato |

## Selection and drag

| Google Drive feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Click / Shift+click / Ctrl+click multi-select | Partial | Shift+arrows and Ctrl+A; mouse multi-select partial | M | S | filecoin-folders/Gelato |
| Bulk actions on a selection (trash, move, download) | Partial | Bulk trash ("N items moved to trash"); no bulk download | M | M | filecoin-folders/Gelato |
| Drag and drop to move | Have | drive-app.ts drop handling | H | - | filecoin-folders/Gelato |
| Drag files from desktop to upload | Have | drive-app.ts drop handling | H | - | filecoin-folders/Gelato |
| Rubber-band (marquee) selection | Missing | Not offered | L | M | filecoin-folders/Gelato |

## Keyboard shortcuts (Google help 2563044)

| Google Drive feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Up / Down move, Shift+Up / Down extend | Have | drive-app.ts onKey (2478) | H | - | filecoin-folders/Gelato |
| Enter open | Have | onKey | H | - | filecoin-folders/Gelato |
| Escape clear selection | Have | onKey | M | - | filecoin-folders/Gelato |
| Ctrl+A select all | Have | onKey | M | - | filecoin-folders/Gelato |
| F2 rename | Have | onKey | M | - | filecoin-folders/Gelato |
| Delete / # move to trash | Partial | Delete only; # not bound | M | S | filecoin-folders/Gelato |
| Left / Right in grid view | Missing | Grid view uses Up/Down only | L | S | filecoin-folders/Gelato |
| Shift+Space / Space toggle selection | Missing | Not handled | L | S | filecoin-folders/Gelato |
| Shift+Z add to multiple folders, S star | Missing | Not handled | L | S | filecoin-folders/Gelato |
| / search | Missing | Not handled | M | S | filecoin-folders/Gelato |
| Ctrl+/ or Shift+/ shortcuts dialog | Missing | Not handled | M | S | filecoin-folders/Gelato |
| Ctrl+Alt+A or . share | Missing | Not handled | L | S | filecoin-folders/Gelato |
| Ctrl+Alt+M move / Z (move to) | Missing | Not handled | L | S | filecoin-folders/Gelato |
| P or Ctrl+Alt+P preview | Missing | Not handled | M | S | filecoin-folders/Gelato |
| Ctrl+Enter open in new tab | Missing | Not handled | L | S | filecoin-folders/Gelato |
| Alt+C then F / T / S / P / D create folder / doc / sheet | Missing | Not handled | M | S | filecoin-folders/Gelato |
| Shift+U / Shift+I upload | Missing | Not handled | L | S | filecoin-folders/Gelato |
| Alt+N / G+N navigation chords (go to My Drive, Recent, Starred, Trash) | Missing | Not handled | L | S | filecoin-folders/Gelato |
| V toggle list / grid | Missing | Not handled | L | S | filecoin-folders/Gelato |
| I or Alt+V then D details | Missing | Not handled | L | S | filecoin-folders/Gelato |
| Ctrl+Z undo last action | Partial | Undo exists on the trash toast only | M | S | filecoin-folders/Gelato |

## Import, export, offline

| Google Drive feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Upload any file type | Have | Upload file / folder | H | - | filecoin-folders/Gelato |
| Convert uploads to Docs / Sheets editor formats | Partial | Open in the editor imports .docx/.xlsx on demand; no "convert uploads" setting | M | M | filecoin-folders/Gelato |
| Download in original format | Have | Download | H | - | filecoin-folders/Gelato |
| Google Takeout (bulk export) | Partial | Export key file plus per-file download; no bulk archive | L | M | filecoin-folders/Gelato |
| Offline browsing | Partial | Offline chip; browse what's loaded (view.ts:290) | M | M | filecoin-folders/Gelato |
| Offline editing of documents | Partial | Editor-side queue (collab-edit src/client/offline.ts) | M | M | collab-edit |

## Mobile web and accessibility

| Google Drive feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Mobile layout (compact bar, drawer, row menu) | Have | styles.css:321 max-width 800px | H | - | filecoin-folders/Gelato |
| Mobile upload from camera / photos | Partial | File input; no camera shortcut | L | S | filecoin-folders/Gelato |
| Screen reader roles (grid/rows/columnheaders, aria-sort) | Partial | role=columnheader, aria-sort, about 94 aria/role uses in view.ts; full grid pattern not verified | M | M | filecoin-folders/Gelato |
| Status announcements (role=status toasts, offline chip) | Have | view.ts:290, 495 | M | - | filecoin-folders/Gelato |
| Keyboard focus visible and reachable for every action | Partial | Item menu via mouse and ⋮ button; no keyboard shortcut set | M | S | filecoin-folders/Gelato |
