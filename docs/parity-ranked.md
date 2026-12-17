# Ranked parity gaps

Audit of collab-edit `p2p` at `2b1552e` and filecoin-folders `main` at `124d20d`, Dec 17, 2026. Google behavior is from the public help pages linked in [parity-gaps.md](parity-gaps.md). Rank is by how often the gap blocks ordinary writing, spreadsheet work, review, or finding a file. Effort is S (under an hour), M (about one to three hours), or L (more than a day, or a protocol change).

Owner is **collab-edit**, or **filecoin-folders/Gelato** for ProvenStorage hosting and storage.

| Rank | Area | Product | Google behavior | Our behavior | User impact | Effort | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Sharing | ProvenPen, ProvenGrid | Share sets general access and copies editor, commenter, or viewer links. | Share only copies the link. On the p2p host every holder of the link can edit once the owner is online. Role links exist only on the Node server. | High. A shared link cannot be limited to comment or view. | L | collab-edit |
| 2 | Comments and suggestions | ProvenPen | The toolbar has an Editing / Suggesting / Viewing menu. | Suggesting works, and Ctrl+Alt+Shift+X cycles modes, but there is no visible control. | High for review. People who do not know the shortcut cannot suggest. | S | collab-edit |
| 3 | File import and export | ProvenPen | File > Open imports .docx and .odt with formatting. | The picker lists `.odt`, but import has no OpenDocument reader, so the file is read as plain text. | High when someone opens an OpenDocument file. The menu promises a format the importer does not read. | M | collab-edit |
| 4 | Keyboard shortcuts | ProvenGrid | Ctrl+F finds, Ctrl+H finds and replaces, and matching cells are selected. | No find or replace. | High. Finding a value in a sheet is a daily action. | M | collab-edit |
| 5 | Comments and suggestions | ProvenGrid | A cell comment has replies, resolve, and mentions. | Insert > Comment uses a prompt. The side list shows the text only. | High for review of a spreadsheet. | M | collab-edit |
| 6 | Version history | ProvenGrid | Version history can restore a previewed version. | History previews a version. There is no Restore control. | High when a sheet must be rolled back. | S | collab-edit |
| 7 | Menus | ProvenGrid | Sheets can delete or duplicate a sheet from the sheet tab. | A tab can be added or renamed. `delsheet` exists in the model, but there is no delete or duplicate control. | Medium. An extra sheet cannot be removed. | S | collab-edit |
| 8 | Formatting | ProvenGrid | Ctrl+I and Ctrl+U toggle italic and underline. Underline and strikethrough are toolbar actions. | Italic is a button only. There is no underline or strikethrough. | Medium. Common formatting is missing or undiscoverable. | S | collab-edit |
| 9 | Menus | ProvenGrid | Sheets has View, Data, Tools, and Help, including sort, filter, and a shortcut list. | Menus are File, Edit, Insert, and Format. No sort, filter, or shortcut list. | Medium. Data cleanup and shortcut discovery are missing. | L | collab-edit |
| 10 | Sharing | ProvenStorage | The file menu has Share, with Viewer, Commenter, and Editor. | Share is only in Details. Links are capability links or public piece links, not per-person roles. | High for folders sharing, but it is a storage design, not an editor change. | L | filecoin-folders/Gelato |
| 11 | Keyboard shortcuts | ProvenStorage | `/` focuses search, Ctrl+F finds, Ctrl+/ shows shortcuts, Ctrl+Alt+A shares. | Arrows, Enter, F2, Ctrl+A, Delete, and Escape work. Search is a visible field. | Medium for keyboard users. | M | filecoin-folders/Gelato |
| 12 | Menus | ProvenStorage | The file menu includes Share. | The item menu has Open, Download, Rename, Move to, Make a copy, Star, Move to trash, Manage versions, and Details. | Medium. Share is easy to miss. | S | filecoin-folders/Gelato |
| 13 | File import and export | ProvenGrid | Download includes PDF. | Download is CSV, XLSX, and ODS. | Low to medium. | M | collab-edit |
| 14 | Keyboard shortcuts | ProvenPen | Ctrl+Alt+Shift+H opens version history. Ctrl+Alt+N then H moves to the next heading. | History is a menu item. Heading navigation chords are not bound. | Low. The features are reachable from menus. | S | collab-edit |
| 15 | Mobile | ProvenPen, ProvenGrid, ProvenStorage | The mobile apps keep comments, sharing, and find reachable. | Phone menus and toolbars reach the desktop commands that exist. Grid still has no find, and editor Share is still copy-link only. | Medium, and it follows the desktop gaps above. | M | collab-edit for the editors; filecoin-folders/Gelato for ProvenStorage |
| 16 | Comments and suggestions | ProvenPen | Grammar suggestions, voice typing, and translate. | Spelling, dictionary, and lookup are in. Grammar, voice, and translate are not. | Low for a first release if spelling works. | L | collab-edit |
| 17 | Menus | ProvenPen | Extensions runs add-ons. | Extensions > Add-ons is a stub. | Low. Not required for release. | L | collab-edit |

## Top gaps for the fix pass

Highest-impact collab-edit-owned gaps that one coding agent can do sequentially in about 3–4 hours. Sharing roles (rank 1) is left out of this pass because it is L and needs a p2p permission design. Do these in order.

1. **ProvenPen mode control.** Area: comments and suggestions. Add a visible Editing / Suggesting / Viewing control, the way Docs does, without removing Ctrl+Alt+Shift+X.
   Acceptance test: open a blank ProvenPen document on desktop. A control labeled with the current mode is visible. Choosing Suggesting shows the suggesting banner, and typing marks the insertion as a suggestion. Choosing Viewing makes the document read-only. Choosing Editing returns to normal edits. Ctrl+Alt+Shift+X still cycles the three modes. On a phone the control is reachable from the menus or the toolbar overflow.

2. **ProvenPen OpenDocument import.** Area: file import and export. Read `.odt` as a document instead of plain text.
   Acceptance test: File > Open / Import a small `.odt` whose body is the sentence `OpenDocument import works` and whose first word is bold. The document shows that sentence, the first word is bold, and the page does not show zip or XML markup. Importing `.docx` and `.trepen` still works.

3. **ProvenGrid find and replace.** Area: keyboard shortcuts. Add find (Ctrl+F) and find and replace (Ctrl+H).
   Acceptance test: in a blank ProvenGrid sheet, put `alpha` in A1 and `beta` in B1. Ctrl+F opens a find box. Searching `beta` selects B1. Ctrl+H opens replace. Replacing `beta` with `gamma` changes B1 to `gamma`. Escape closes the box and returns focus to the grid.

4. **ProvenGrid comment replies and resolve.** Area: comments and suggestions. Comments should support a reply and resolve, instead of a prompt and a plain list.
   Acceptance test: select A1, add the comment `Check this`. The comments panel shows that text with Reply and Resolve. A reply `Done` appears under the comment. Resolve removes it from the open comments. The comment is tied to A1.

5. **ProvenGrid restore a version.** Area: version history. A previewed version can be restored.
   Acceptance test: put `one` in A1, name or save a version, change A1 to `two`. Open Version history, preview the earlier version, and click Restore this version. A1 shows `one`, and the preview banner is gone.

6. **ProvenGrid delete a sheet, and Ctrl+I.** Area: menus and formatting.
   Acceptance test: add a second sheet. Delete that sheet from its tab menu or a sheet action. Only the remaining sheet is listed, and the last sheet cannot be deleted. Select a cell, press Ctrl+I, and the cell text is italic; Ctrl+I again clears italic. Ctrl+B still toggles bold.

Estimated fix-pass time: about 3.5 hours.

## Fix pass status

Closed in the parity fix pass. The table above is the audit at `2b1552e`. These six items now behave as the acceptance tests describe. Playwright coverage is under `p2p/e2e/`.

1. **Closed.** ProvenPen shows Editing / Suggesting / Viewing in the toolbar on desktop and in More tools on a phone. View has the same three modes. Ctrl+Alt+Shift+X still cycles them. `pen-mode.spec.ts`.
2. **Closed.** `.odt` import keeps paragraphs and bold, italic, underline, and strike. `.docx` and `.trepen` import are unchanged. `pen-odt.spec.ts`.
3. **Closed.** ProvenGrid Ctrl+F finds a cell and Ctrl+H replaces it. Escape closes the box and returns focus to the grid. On a phone, Find is in the Edit menu. `grid-find.spec.ts`.
4. **Closed.** A ProvenGrid comment is tied to its cell and has Reply and Resolve. Mentions are still not supported. `grid-comments.spec.ts`.
5. **Closed.** Version history can restore the previewed snapshot, and the preview banner goes away. `grid-restore.spec.ts`.
6. **Closed.** A sheet tab menu can delete that sheet, and the last sheet cannot be deleted. Ctrl+I toggles italic, and Ctrl+B still toggles bold. `grid-sheet-italic.spec.ts`.

## Second pass status

Closed after the first pass, in order. The table above stays the audit at `2b1552e`.

7. **Closed.** The sheet tab menu can duplicate the current sheet. The copy is named Copy of the original, includes the cells, and becomes the active sheet. The last sheet still cannot be deleted. `grid-duplicate.spec.ts`.
8. **Closed.** Ctrl+U toggles underline. Underline and strikethrough are toolbar buttons, and Alt+Shift+5 toggles strikethrough. Ctrl+B and Ctrl+I still toggle bold and italic. `grid-format.spec.ts`.
9. **Partial.** ProvenGrid has View, Data, and Help. Data sorts the whole sheet A to Z or Z to A by the current column, and Create a filter puts a filter on the header row (row 1 stays visible; the filter is view state and is not written into the file). View freezes the first row and the first column. Help and Ctrl+/ open the keyboard shortcuts list. Tools is still absent. `grid-data.spec.ts`.
13. **Closed.** File > Download as PDF writes the used cells to a `.pdf`. Native saves stay `.psgrid`. `grid-pdf.spec.ts`.
14. **Partial.** Ctrl+Alt+Shift+H opens ProvenPen version history. Ctrl+/ opens the keyboard shortcuts list, and that list includes the history chord. Heading navigation (Ctrl+Alt+N, then H) is still not bound. `pen-shortcuts.spec.ts`.

Still open from the ranked list: sharing roles (rank 1), the Tools menu (the rest of rank 9), ProvenStorage items (ranks 10–12), heading navigation (the rest of rank 14), grammar and add-ons (ranks 16 and 17). Phone layouts still use the 640px sheet and overflow. The new menus fold into More menus on a phone.
