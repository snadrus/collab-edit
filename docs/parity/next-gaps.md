# Next gaps: ranked queue after the top six

This is the queue for one sequential coding agent once the six in-progress gaps land: Pen mode control, .odt import, Grid find and replace, Grid comment reply and resolve, Grid version restore, and Grid delete sheet plus Ctrl+I. Every item below is owned by collab-edit, and none needs a filecoin-folders change. Per-person sharing roles are left out on purpose because they need a separate design.

The source rows are in docs/parity/docs-vs-provenpen.md, docs/parity/sheets-vs-provengrid.md and docs/parity/drive-vs-provenstorage.md. Items are ranked by impact (what a Google user hits first), then by effort. Each batch is about 2-3 hours.

How to work each batch:
- Land it as one small PR into p2p.
- Run tsc, npm test, root e2e and p2p e2e (`P2P_PORT=8811`).
- Put unit tests for formulas and ops in apps/felanumio/tests/*.test.ts or tests/*.test.ts. Put browser tests in e2e/*.spec.ts, or p2p/e2e for p2p-only behavior.
- Rebase before merging, and squash-merge on green.

## Batch 1: Grid editing keys and cell context menu (about 3h)

Done. Ctrl+X cuts a range in one undoable step, Ctrl+A / Ctrl+Space / Shift+Space / Home / End select, F2 edits in place, Insert has row below and column right, Ctrl+Alt+= and Ctrl+Alt+- insert and delete, and a cell context menu (bottom sheet on a phone) has cut, copy, paste, insert, delete, and comment. `p2p/e2e/grid-edit-keys.spec.ts`.

1. **Grid Ctrl+X cut.** Cut copies the range, like Copy does, then clears the source cells in one undoable op.
   - Acceptance (e2e): type `a` in A1 and `b` in A2, select A1:A2, press Ctrl+X, select C1, press Ctrl+V. C1:C2 = a, b and A1:A2 are empty. Ctrl+Z restores A1:A2.
2. **Grid selection keys.** Ctrl+A selects the used range, then the whole sheet on a second press. Ctrl+Space selects the column and Shift+Space selects the row. Home and End jump to the row start or end when not editing.
   - Acceptance (e2e): in a 3x3 filled block, Ctrl+A then Delete empties all 9 cells. With B2 active, Shift+Space then Delete clears row 2 only, and Ctrl+Space then Delete clears column B only.
3. **Grid F2 to edit.** F2 enters edit mode on the active cell with the caret at the end, without clearing the value.
   - Acceptance (e2e): A1 = `hello`, press F2, type `!`, press Enter. A1 reads `hello!`.
4. **Grid insert below/right and the insert/delete shortcuts.** Add Insert > Row below and Insert > Column right. Ctrl+Alt+= inserts rows above (or columns, when whole columns are selected), and Ctrl+Alt+- deletes the selected rows or columns.
   - Acceptance (e2e): A1=1 and A2=2. With A1 selected, Insert > Row below makes A2 empty and A3=2. Select row 2 and press Ctrl+Alt+-, and A2=2 again. Formula refs shift (B1 `=A2` follows the moved cell).
5. **Grid cell context menu.** Right-click on a cell, or Shift+F10 / the context-menu key, opens a menu with Cut, Copy, Paste, Insert row above/below, Insert column left/right, Delete row, Delete column and Comment. It reuses the phone bottom-sheet style on touch.
   - Acceptance (e2e): right-click B2 and pick "Insert row above". The old B2 value is now in B3. Shift+F10 opens the same menu. Escape closes it and focus returns to the grid.

## Batch 2: Grid function pack (about 2.5h) — done

1. **Conditional aggregates.** SUMIFS, COUNTIFS, AVERAGEIF, AVERAGEIFS, MAXIFS and MINIFS, using the existing COUNTIF/SUMIF criteria parser (`">5"`, `"<>x"`, wildcards).
   - Acceptance (unit, apps/felanumio/tests/grid.test.ts): A1:A4 = 1,2,3,4 and B1:B4 = x,y,x,y. `=SUMIFS(A1:A4,B1:B4,"x",A1:A4,">1")` = 3, `=COUNTIFS(B1:B4,"y")` = 2, `=AVERAGEIF(B1:B4,"x",A1:A4)` = 2, `=MAXIFS(A1:A4,B1:B4,"y")` = 4.
2. **Logic and info.** IFS, SWITCH, IFNA, XOR, ISBLANK, ISNUMBER, ISTEXT, ISERROR, ISNA.
   - Acceptance (unit): `=IFS(A1>3,"big",A1>0,"small")` with A1=2 gives `small`. `=SWITCH(2,1,"a",2,"b","z")` gives `b`. `=IFNA(MATCH(9,A1:A4,0),"none")` gives `none`. `=ISBLANK(Z99)` is TRUE.
3. **Rounding.** ROUNDUP, ROUNDDOWN, CEILING, FLOOR, TRUNC.
   - Acceptance (unit): `=ROUNDUP(1.21,1)` = 1.3, `=ROUNDDOWN(-1.29,1)` = -1.2, `=CEILING(7,5)` = 10, `=FLOOR(7,5)` = 5.
4. **Text.** PROPER, SUBSTITUTE, REPLACE, FIND, SEARCH, VALUE, REPT, EXACT, TEXTJOIN.
   - Acceptance (unit): `=PROPER("ann lee")` = `Ann Lee`. `=SUBSTITUTE("a-b-c","-","+")` = `a+b+c`. `=FIND("b","abc")` = 2. `=SEARCH("B","abc")` = 2. `=TEXTJOIN(",",TRUE,A1:A3)` = `1,2,3`. `=VALUE("12")+1` = 13.
5. **Dates.** YEAR, MONTH, DAY, WEEKDAY, HOUR, MINUTE, SECOND, EDATE, EOMONTH.
   - Acceptance (unit): `=YEAR(DATE(2026,12,17))` = 2026 and `=WEEKDAY(DATE(2026,12,17))` = 5. `=EOMONTH(DATE(2026,2,10),0)` formatted as a date shows 2026-02-28.
6. **Lookup.** XLOOKUP (exact match with if_not_found), HLOOKUP, CHOOSE.
   - Acceptance (unit): `=XLOOKUP("y",B1:B4,A1:A4,"none")` = 2, `=XLOOKUP("q",B1:B4,A1:A4,"none")` = `none`, `=CHOOSE(2,"a","b")` = `b`.
   - Also: every new name round-trips through xlsx export and import (formula text is kept).

## Batch 3: Grid formatting basics (about 3h)

Done. Underline and strikethrough round-trip through xlsx and ods (the stored key stays `strike`). Ctrl+Shift+L/E/R align, Ctrl+Shift+1/4/5 set number, currency and percent, and Ctrl+\ clears formatting. Increase and decrease decimal buttons, a wrap/overflow/clip menu that grows an unfixed row, and a paint-format brush are in the toolbar, including on a phone. `p2p/e2e/grid-format-basics.spec.ts`.

1. **Underline and strikethrough.** Add `u` and `s` to CellStyle (ot.ts), with Ctrl+U, Alt+Shift+5, toolbar buttons, and xlsx/ods import and export.
   - Acceptance (unit + e2e): Ctrl+U on A1 sets style.u, the canvas draws an underline, and an exported then re-imported .xlsx keeps the underline and strikethrough.
2. **Alignment and number-format keys.** Ctrl+Shift+L/E/R alignment, Ctrl+Shift+1 (number), 4 (currency) and 5 (percent), plus Ctrl+\ to clear formatting.
   - Acceptance (e2e): A1=0.5, press Ctrl+Shift+5, and A1 shows `50%`. Ctrl+\ resets it to `0.5` with no bold, color or fill.
3. **Decimal places.** Add increase/decrease decimal buttons in the toolbar.
   - Acceptance (e2e): A1=1.5, click "increase decimal" twice, and A1 shows `1.500`.
4. **Wrap text.** Add an overflow/wrap/clip choice to CellStyle and a toolbar menu. Wrapped cells grow the row height when it was not set by hand.
   - Acceptance (e2e): with a long text in A1, choosing Wrap makes the row taller than the default 21px, and the text stays inside column A.
5. **Paint format in Grid.** Add a toolbar brush that copies the style from one range to the next one clicked.
   - Acceptance (e2e): A1 bold+red, click the brush, click C3. C3 is bold+red, and the value in C3 is unchanged.

## Batch 4: Grid merge, freeze presets, insert link and notes (about 2.5h)

Done. Format can merge all, horizontally, or vertically and unmerge, in one undoable op, and the merge exports as an xlsx mergeCell. View freezes no rows, 1 row, 2 rows, no columns, 1 column, or 2 columns. Ctrl+K and Insert > Link edit cell.link, and Insert > Note (Shift+F2) stores a note with a corner marker and a hover popup. Links and notes round-trip through xlsx. `p2p/e2e/grid-merge-link.spec.ts`.

1. **Merge and unmerge.** Add Format > Merge cells (all, horizontally, vertically) and Unmerge, using a new op on Sheet.merges with undo.
   - Acceptance (e2e): select A1:B2, Merge all, and one cell is drawn over A1:B2. Typing writes to A1. Unmerge restores four cells. The result exports to xlsx `<mergeCell ref="A1:B2">`.
2. **Freeze presets.** Add View > Freeze > No rows / 1 row / 2 rows / No columns / 1 column / 2 columns.
   - Acceptance (e2e): "1 row" sets freezeR=1, and row 1 stays visible after scrolling 200 rows. "No rows" clears it.
3. **Insert link.** Add Ctrl+K and Insert > Link, using the existing cell.link plus a dialog with text and URL.
   - Acceptance (e2e): select A1, Ctrl+K, enter `https://example.com`. A1 draws in link blue, and Ctrl+click (or the link popup) opens it. The link round-trips through xlsx.
4. **Notes.** Add Insert > Note (Shift+F2), a corner marker for comments and notes, and a hover popup.
   - Acceptance (e2e): add a note on B2. A black corner triangle is drawn on B2, and hovering shows the note text. The note round-trips through xlsx.

## Batch 5: Grid sort and data validation editor (about 3h)

Done. Data > Sort range A to Z / Z to A sorts the selection by the active column, keeps a header row when that box is checked, and moves whole rows in one undo step. Whole-sheet sort from the earlier pass is unchanged. Data validation can be a list of items, a list from a range, or a checkbox, and invalid input is rejected or warned. Format > Conditional formatting adds, edits, and deletes single-color and color-scale rules, and those rules export to xlsx. `p2p/e2e/grid-sort-validate.spec.ts`.

1. **Sort range.** Add Data > Sort range A-Z / Z-A by the active column, with a "has header row" option, as one undoable op that moves whole rows.
   - Acceptance (e2e): A1:B4 = header, then (c,3), (a,1), (b,2). Select A1:B4, sort A-Z with a header, and the rows read header, a, b, c. B follows A. Ctrl+Z restores the order.
2. **Data validation editor.** Add Data > Data validation with list-of-items criteria, list from a range, and a checkbox, plus a "reject input" or "show warning" choice. Write to Sheet.validations.
   - Acceptance (e2e): set A1:A3 to the list `yes,no`. The dropdown shows both. Typing `maybe` with "reject" shows an error and keeps the old value. A checkbox rule renders a box that toggles TRUE/FALSE.
3. **Conditional formatting sidebar (single color).** Add Format > Conditional formatting to add, edit and delete CfRule kind "cell" rules (gt/lt/eq/gte/lte) and color scales.
   - Acceptance (e2e): add the rule "A1:A5 greater than 3, fill green". Cells with 4 and 5 are green. Delete the rule, and the fill is gone. The rule exports to xlsx `<conditionalFormatting>`.

## Batch 6: Pen editing keys and comment actions (about 2.5h) — done

1. **Ctrl+Backspace / Ctrl+Delete delete a word** (Alt on Mac), and Ctrl+Alt+Enter inserts a checklist item or toggles it.
   - Acceptance (e2e): type `hello world`, press Ctrl+Backspace, and the text is `hello `. In a checklist item, Ctrl+Alt+Enter toggles checked.
2. **Alt+Enter opens the link at the caret.** Ctrl+Alt+Shift+H opens version history, and Ctrl+Shift+Y opens the dictionary on the selected word.
   - Acceptance (e2e): with the caret inside a link, Alt+Enter calls window.open with the href (stubbed). Ctrl+Alt+Shift+H shows the history panel.
3. **Edit and delete your own comment** on the card menu, with the U key to resolve on a focused card.
   - Acceptance (e2e): add a comment, choose Edit, change the text, and the card shows the new text for a second peer. Delete removes the card for both peers. U on a focused card resolves it.
4. **Accept all / Reject all suggestions** (Tools > Review suggested edits).
   - Acceptance (e2e): make two suggestions, click Accept all, and both become plain text with no cards left.
5. **Find "Match case" toggle.**
   - Acceptance (e2e): text `Foo foo`, find `foo` with Match case on, and the count shows 1. With it off, the count shows 2.

## Batch 7: Help, menu search and keyboard menus for Grid (about 2h)

Done. Help has keyboard shortcuts (Ctrl+/ lists the bound keys, including Ctrl+B), Search the menus (Alt+/), and a function list. View can show or hide gridlines and formulas (Ctrl+`). Arrow keys move through the open Grid menu and through ProvenPen menus (Right/Left open and close a submenu, Enter runs the item, Escape closes). Alt+F/E/V/I/O/T/N/H open the ProvenPen menus. Ctrl+Shift+PageDown/PageUp switch sheets and Shift+F11 inserts one. `p2p/e2e/grid-help-menus.spec.ts`, `p2p/e2e/pen-menu-keys.spec.ts`, `p2p/e2e/pen-menu-access.spec.ts`.

1. **Add a Grid Help menu** with Keyboard shortcuts (Ctrl+/), Search the menus (Alt+/) and Function list. The shortcuts dialog lists every bound key.
   - Acceptance (e2e): Ctrl+/ opens a dialog containing "Ctrl+B". Alt+/ then typing `freeze` and pressing Enter runs Freeze up to here.
2. **Add a Grid View menu** with Show gridlines and Show formulas (Ctrl+`).
   - Acceptance (e2e): Ctrl+` makes B1 show `=A1*2` instead of its value, and pressing it again restores the value.
3. **Arrow-key navigation in the menus of both apps.** Down/Up move between items, Right/Left open and close submenus, Enter runs the item, and Escape closes the menu.
   - Acceptance (e2e): open Pen Format with a click, press Down three times and Enter, and the third item runs. The same works in Grid File.
4. **Sheet navigation keys.** Ctrl+Shift+PageDown/PageUp move between sheets, and Shift+F11 inserts a sheet.
   - Acceptance (e2e): with 2 sheets, Ctrl+Shift+PageDown activates sheet 2. Shift+F11 adds a third tab.

## Batch 8: Accessibility pass (about 3h)

1. **Grid live region.** An aria-live="polite" region announces "B2, 42" (or the formula) when the active cell changes. The grid container gets role="grid" and an aria-label.
   - Acceptance (e2e): press ArrowRight from A1, and the live region text becomes `B1` followed by the value. The canvas host has role=grid.
2. **Pen screen-reader mirror.** Keep an offscreen, aria-readable copy of the current paragraph and the selection text in #input. Format changes such as "Bold on" are announced in a live region.
   - Acceptance (e2e): type `hi` and press Ctrl+B. The live region contains `Bold`, and the offscreen mirror contains `hi`.
   - Done. The mirror is `#sr-mirror` (the IME field `#input` stays the typing target). Ctrl+Alt+Z and Tools > Accessibility settings toggle it, the caret is marked in the mirror, and Bold / Heading 2 are announced. Adding a comment says "Comment added" in `#sr-live`. `p2p/e2e/pen-screen-reader.spec.ts`, `p2p/e2e/pen-comment-announce.spec.ts`.
3. **Pen line numbers and word-count-while-typing** (Tools items).
   - Acceptance (e2e): turn on Tools > Word count > Display while typing, and a floating counter updates from 0 to 2 after typing `a b`.
   - Done. Tools > Word count has "Display word count while typing", and `#word-count-live` updates as the document changes. Tools > Line numbers paints a number beside each line. `p2p/e2e/pen-word-count.spec.ts`, `p2p/e2e/pen-line-numbers.spec.ts`.

## Batch 9: Grid paste special, fill keys and dates (about 2.5h)

Done. Edit > Paste special writes values only, format only, formulas only, or transposed. Ctrl+Shift+V pastes values and Ctrl+Alt+V pastes format. Ctrl+D fills down, Ctrl+R fills right, and Ctrl+Enter fills the selection, shifting formulas. Ctrl+; inserts today's date and Ctrl+Shift+; inserts the time. `p2p/e2e/grid-paste-fill.spec.ts`.

1. **Paste special and fill keys.** Ctrl+Shift+V pastes values only and Ctrl+Alt+V pastes format only. Add Edit > Paste special (values, format, formula, transposed).
   - Acceptance (e2e): copy B1 `=A1*2` (bold), then Ctrl+Shift+V into C1. C1 holds the number with no formula and no bold. Transposed paste of A1:C1 into E1 fills E1:E3.
2. **Ctrl+D / Ctrl+R / Ctrl+Enter.** Ctrl+D fills down, Ctrl+R fills right, and Ctrl+Enter fills the selection, reusing shiftFormula.
   - Acceptance (e2e): A1:A3 = 1,2,3 and B1 `=A1*2`. Select B1:B3 and press Ctrl+D, and B2 = `=A2*2` (4) and B3 = `=A3*2` (6). With A1:B2 selected, type `x` and press Ctrl+Enter, and all four cells are `x`.
3. **Date and time keys.** Ctrl+; inserts today's date and Ctrl+Shift+; inserts the time.
   - Acceptance (e2e): Ctrl+; on A1 gives today's date in the date format.

## Batch 10: Exports and print (about 2.5h)

Done. File > Print (Ctrl+P) shows the used range in a print frame, with a gridlines option and frozen rows repeated in the table header. Download as TSV writes the used range as tab-separated values. `p2p/e2e/grid-print.spec.ts`.

1. **Grid print and PDF.** Add File > Print (Ctrl+P), which renders the current sheet's used range as an HTML table in a print iframe, with a gridlines option and repeated frozen rows.
   - Acceptance (e2e): File > Print opens a print frame whose table has the used range's rows and columns (window.print stubbed).
2. **Grid TSV download.**
   - Acceptance (unit): exporting a 2x2 sheet gives `a\tb\nc\td`.
3. **Pen .rtf and .epub download.** — done. File > Download offers Rich text (.rtf) and EPUB (.epub). `tests/export-rtf-epub.test.ts`.
   - Acceptance (unit): the .rtf export of `Hi **bold**` contains `{\b bold}`. The .epub is a zip with mimetype `application/epub+zip` and one XHTML chapter holding the text.

## Later (L-effort or design first)

These are not batched yet:
- Grid basic filter and filter views
- Pivot tables
- Chart editor with floating, multiple charts
- Array/spill functions (FILTER, SORT, UNIQUE, ARRAYFORMULA, SPLIT, QUERY)
- Hide and group rows/columns
- Protected and named ranges
- Font family and size in Grid
- Pen image wrap modes — done for inline, wrap text, and break text. Behind text and in front of text are not offered. `p2p/e2e/pen-image-wrap.spec.ts`
- Pen indentation options (left, right, first line, hanging) — done. Format > Indentation options. `p2p/e2e/pen-indent-dialog.spec.ts`
- Table properties and cell merge in Pen — done. Format > Table properties sets border, padding, vertical alignment, and cell color. Merge cells, Merge down, and Unmerge cells keep colspan and rowspan on the row. `p2p/e2e/pen-table-props.spec.ts`, `p2p/e2e/pen-cell-merge.spec.ts`
- Pen grammar check
- Document tabs — done. The outline sidebar adds, renames, reorders, and deletes tabs, including on a phone. `p2p/e2e/tabs.spec.ts`
- Comment assignment — done. A comment card can assign a person. Notifications are still missing. `p2p/e2e/pen-assign-comment.spec.ts`
- Service-worker offline first load for both apps
