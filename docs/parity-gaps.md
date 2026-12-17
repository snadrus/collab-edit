# Felarumi parity with Google Docs

Compared with the Docs help center: [keyboard shortcuts](https://support.google.com/docs/answer/179738), [outline, rulers, and non-printing characters](https://support.google.com/docs/answer/6367684), [spelling](https://support.google.com/docs/answer/57859), [headers, footers, page numbers, and footnotes](https://support.google.com/docs/answer/86629), and [tool finder](https://support.google.com/docs/answer/13466905). Menu names below match that surface. Ranks are by how often the missing behavior blocks ordinary writing and review.

## Shipped earlier

Page setup and the horizontal ruler, the heading outline, spelling, autocorrect, the right-click menu, paste without formatting, non-printing characters, full screen, hide the menus, menu search, the Extensions stub, paragraph move and drag-and-drop, suggesting mode, headers and footers, footnotes, pageless format, table of contents, spacing, headings 4–6, comment keys, and image resize with alt text.

## Shipped after columns

Dictionary lookup (local glossary, with a free dictionary request when the network answers), watermarks, a bar chart, a stroke drawing, basic citations and a bibliography, word-level spellcheck that skips URLs, acronyms, contractions, and short hyphen parts, and a word diff of two saved versions.

## Shipped in this pass

1. **Columns and section breaks.** Format > Columns sets one, two, or three columns on the current section. Insert > Break adds a page break or a section break (next page or continuous). Column count is a paragraph attribute, so it travels through OT. Table column counts are left alone. Short sections are balanced by estimated height; longer ones fill down the page.
2. **Vertical ruler.** Shown with the horizontal ruler. Drag the top or bottom marker to change the margins. The markers use the same blue margin band as the horizontal ruler.
3. **Image rotation.** A round handle above a selected image rotates it, snapping to 15 degrees. The right-click menu rotates 90 degrees. The angle is an attribute on the image.
4. **Document tabs.** A tab bar under the page lists the tabs in the file. Add a tab, double-click to rename, and click to switch. Extra tabs are documents under the same file and stay out of the home list.
5. **Capitalization and small caps.** Format > Text has lowercase, UPPERCASE, and Title Case. Small caps is Ctrl+Shift+K. Case changes are ordinary undoable edits. Small caps is a character attribute.
6. **Special characters.** Insert > Special characters opens a searchable grid.
7. **Equations.** Insert > Equation takes a short formula: `^` and `_`, `\frac{a}{b}`, `\sqrt{x}`, and names such as `\pi`. The formula is stored on an embed, so edits converge. Double-click to edit it.
8. **Regex find.** The find bar has a Regex checkbox. Replacement supports groups such as `$1`. A bad pattern shows Invalid.
9. **Paginated print preview.** File > Print opens a preview of the pages, with Print sending them to the browser.
10. **Share roles and trash.** Share sets general access to editor, commenter, or viewer, and copies a document link plus an editor, commenter, or viewer link. Viewers are read-only. Commenters can suggest. Editors can accept suggestions. File > Move to trash, with Restore and Delete forever on the home screen.
11. **Chrome polish.** Hover is `#f1f3f4`, pressed is `#e8eaed`, the share button is `#0b57d0`, menu rows are 32px, and the page shadow is lighter.

## Still open, highest impact first

1. **Grammar.** Blue underlines and accept/ignore, beyond the spelling dictionary. [Help](https://support.google.com/docs/answer/57859).
2. **Building blocks and the rest of smart chips.** Place, calendar event, file, and task chips, plus meeting notes and email drafts. Person, date, dropdown, and voting chips are in. File chips need a drive.
3. **Add-ons and Apps Script.** The Extensions menu is a stub. Running third-party add-ons is a platform, not an editor command.
4. **Voice typing and translate.** Tools that call out to other services. Dictionary lookup, compare, and basic citations are in.
5. **Email from the share dialog.** The role links are in. Docs can also email collaborators.

## Release-readiness audit (Dec 17, 2026)

Compared the current `p2p` tip (`2b1552e`) with Google's public help pages. Scope is ProvenPen vs [Google Docs](https://support.google.com/docs/answer/179738), ProvenGrid vs [Google Sheets](https://support.google.com/docs/answer/181110), and ProvenStorage vs [Google Drive](https://support.google.com/drive/answer/2563044). The live editors at `https://provenstorage.scionbase.ai/provenpen/` and `/provengrid/` (and the same paths on `cal.scionbase.ai`) returned 200 and served the same menus as this tip. filecoin-folders `main` was read only (`124d20d`); its Pages pin `COLLAB_REF` is already `2b1552e`. Nothing was deployed.

The ranked list is [parity-ranked.md](parity-ranked.md). The go/no-go list is [release-checklist.md](release-checklist.md).

The earlier sections of this file are a ProvenPen-only record. Two claims there need a correction for the product path:

- **Share roles.** Editor, commenter, and viewer links exist on the Node server (`src/server`). The deployed editors run the p2p host. That host answers `/api/docs/:id/share` with `{ ok: true, access: "edit" }`, and the Share dialog only copies the current link (`openShare` in `src/client/main.ts`). A guest who has the link can edit once the owner is online. Guests are read-only only while the owner is away.
- **Suggesting mode** is implemented (insertions and deletions stay marked; editors can accept or reject) and the shortcut Ctrl+Alt+Shift+X cycles modes, but there is no visible Editing / Suggesting / Viewing control. The mode banner only appears after the mode has already changed.

### Menus

ProvenPen has the Docs menu bar: File, Edit, View, Insert, Format, Tools, Extensions, Help. File covers New, Rename, Make a copy, version history, Download (.pspen, .docx, .odt, .pdf, .html, .md, .txt), Open / Import, Page setup, Print, and Move to trash. Insert covers breaks, header, footer, page numbers, footnotes, table of contents, bookmarks, tables, images, equations, charts, drawings, citations, watermark, special characters, link, voting chip, person, date, dropdown, signature, and comment. Extensions > Add-ons is a stub. There is no File > Share, File > Email, or Download as EPUB.

ProvenGrid has File, Edit, Insert, and Format only. File is Import, Open, Download as CSV / XLSX / ODS, Version history, and Name current version. There is no View, Data, Tools, Extensions, or Help menu, no Print, and no Download as PDF. Insert is row above, column left, delete row, delete column, comment, and chart. Format is bold, italic, and freeze. Sheet tabs can be added and renamed (double-click) but not deleted or duplicated, even though the book model has a `delsheet` operation.

ProvenStorage has My Folders, Recent, Starred, Loose pieces, and Trash; New folder, upload file, upload folder, ProvenPen document, and ProvenGrid spreadsheet; list and grid views; sort; and search ("Search in ProvenStorage"). The item menu has Open, Download, Rename, Move to, Make a copy, Star, Move to trash, Manage versions, and Details. Trash offers Restore and Delete forever. Share is not on that menu; the share link is in Details.

### Keyboard shortcuts

ProvenPen matches the common Docs shortcuts: Ctrl+B/I/U, Alt+Shift+5, Ctrl+. / Ctrl+, Ctrl+K, Ctrl+F / Ctrl+H / Ctrl+G, Ctrl+Alt+M, Ctrl+\, Ctrl+Alt+C / Ctrl+Alt+V, Ctrl+] / Ctrl+[, Ctrl+Alt+0…6, Ctrl+Shift+7/8/9, Ctrl+Shift+L/E/R/J, Ctrl+Enter, Ctrl+Shift+C, Ctrl+/, Alt+/, Ctrl+Shift+V, Ctrl+O, Ctrl+P, and comment J/K and R/E. Missing Docs navigation chords (Ctrl+Alt+N then H for the next heading, and the table-navigation chords) and Ctrl+Alt+Shift+H for version history. Help > Keyboard shortcuts lists the ones that are implemented.

ProvenGrid handles arrows, Shift+arrows, Ctrl+arrows to the edge of a data block, Ctrl+Home / Ctrl+End, Enter, Tab, Delete, Ctrl+Z / Ctrl+Y, and Ctrl+B. It does not handle Ctrl+I, Ctrl+U, Ctrl+F, Ctrl+H, Ctrl+A, Ctrl+D (fill down), Ctrl+Space / Shift+Space (select column / row), or Ctrl+/. There is no shortcut list.

ProvenStorage handles ↑/↓, Shift to extend, Enter to open, F2 to rename, Ctrl+A, Delete to trash, and Escape. It does not handle `/` to search, Ctrl+F, Ctrl+/ for a shortcut list, or Ctrl+Alt+A to share. Those are Drive shortcuts.

### Formatting

ProvenPen has bold, italic, underline, strikethrough, superscript, subscript, font, size, text and highlight color, alignment, lists, indent, spacing, headings 1–6, clear formatting, paint format, columns, capitalization, and small caps. This is close to Docs for ordinary writing.

ProvenGrid has bold, italic, number formats (general, number, percent, currency, date), alignment, text color, fill, and borders. It has no underline, strikethrough, font, or font size. Merges and dropdown validations exist in the model and can arrive from an imported workbook, but there is no menu to create them. There is no sort or filter.

### Comments and suggestions

ProvenPen comments support replies, resolve, and @-mentions. On the p2p host, only the owner resolves a comment. Suggesting mode works from the shortcut, as noted above.

ProvenGrid comments are created from Insert > Comment through a `window.prompt`. The side panel lists the text. There are no replies, no resolve, and no mentions. Sheets comments have replies and resolve.

### Version history

ProvenPen has See version history, Name current version, a preview with changed text highlighted, Restore this version, and Tools > Compare versions.

ProvenGrid lists versions and previews one ("Previewing version N"). There is no Restore control, so a preview cannot be made current from the history panel.

ProvenStorage Manage versions lists committed versions, downloads any of them, and restores an older one as a new version. That matches Drive's Manage versions for stored files. It is not the editor's revision history.

### Sharing

ProvenPen and ProvenGrid Share copies a link with the owner's ProvenStorage parameters removed. There is no general-access choice and no editor / commenter / viewer link on the deployed p2p path. Docs and Sheets let the owner choose who can edit, comment, or view, and can email the link.

ProvenStorage share links are in Details. A private file share opens ProvenPen or ProvenGrid, including `.pspen` and `.psgrid`. There are no per-person roles like Drive's Viewer / Commenter / Editor, and no Share item on the file menu. Drive also emails collaborators.

### File import and export

ProvenPen downloads .pspen, .docx, .odt, .pdf, .html, .md, and .txt. Import accepts .pspen, .trepen, .fipen, .felarumi, .json, .docx, .odt, .html, .md, and .txt. `.odt` is in the picker, but `importFile` has no OpenDocument reader, so an `.odt` file is read as plain text. Older native extensions still open.

ProvenGrid imports and exports CSV, XLSX, and ODS, and accepts a dropped file. It does not export PDF, and it has no native `.psgrid` download in the File menu (the folder save writes the native file). Sheets downloads .xlsx, .ods, .pdf, .csv, and .tsv.

### Mobile

ProvenPen phones have a More menu that reaches every menu, a toolbar overflow, reflow, and touch selection (double-tap, long-press, handles, Copy/Cut/Paste). The self name is hidden on phones to save space.

ProvenGrid phones have menu bottom sheets and a toolbar overflow. There is no find, and comments stay a prompt.

ProvenStorage phones use a compact bar and a navigation drawer, with a row menu. That is the same shape as the Drive mobile web layout, without Drive's share sheet.
