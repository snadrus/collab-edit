# Google Sheets vs ProvenGrid: feature-by-feature parity

Exhaustive walk of Google Sheets menus, toolbar, context menus, keyboard shortcuts, collaboration, versions, sharing, import/export, offline, mobile web and accessibility, checked against ProvenGrid (apps/felanumio/src/client.ts, ot.ts, formula.ts, import.ts; apps/felanumio/public/index.html).

Audited 2026-12-17 against p2p a30a78f (live COLLAB_REF 2b1552e) and filecoin-folders main 124d20d. Google shortcut source: https://support.google.com/docs/answer/181110.

Legend: **Status** Have / Partial / Missing. **Impact** H/M/L = how much a Google user would notice. **Effort** S (under 1h), M (1-4h), L (more than 4h or needs design); `-` when we already have it. **Owner** collab-edit or filecoin-folders/Gelato.

Items marked "in progress (top six)" are being built now (see docs/parity-ranked.md). Per-person sharing roles are a separate design and are not queued.

## Summary

| Section | Have | Partial | Missing |
|---|---:|---:|---:|
| File menu | 10 | 6 | 5 |
| Edit menu | 6 | 1 | 1 |
| View menu | 3 | 2 | 1 |
| Insert menu | 5 | 7 | 5 |
| Format menu | 11 | 3 | 6 |
| Data menu | 9 | 0 | 4 |
| Tools, Extensions, Help | 5 | 0 | 5 |
| Toolbar | 10 | 3 | 0 |
| Context menu (right click on cells, row/column headers, tabs) | 6 | 2 | 0 |
| Keyboard shortcuts (Google help 181110) | 44 | 1 | 2 |
| Functions (Google Sheets function list) | 25 | 1 | 4 |
| Conditional formatting, validation, filters, sort, freeze, merge, charts, pivot | 15 | 2 | 2 |
| Comments, notes, version history, sharing | 5 | 2 | 5 |
| Import and export | 4 | 1 | 1 |
| Offline, mobile web, accessibility | 4 | 2 | 2 |
| **Total (238 rows)** | **162** | **33** | **43** |

## File menu

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| New spreadsheet | Have | Created from ProvenStorage New menu and the p2p home | H | - | collab-edit |
| Open | Partial | File > Open opens a local file; browsing other books is in ProvenStorage | M | S | filecoin-folders/Gelato |
| Import (csv, tsv, xlsx, ods; insert/replace sheet options) | Partial | File > Import and drag-drop (import.ts); replaces the book, no "insert new sheet" or "append" options | H | M | collab-edit |
| Make a copy | Have | File > Make a copy opens a new spreadsheet named Copy of the current title, with the same sheets and values | M | - | collab-edit |
| Share > Share with others | Partial | Copies shareLink(location.href) (client.ts ~1609); per-person roles are a separate design | H | L | collab-edit |
| Share > Publish to web | Missing | Not offered | L | M | filecoin-folders/Gelato |
| Email (email file / collaborators) | Missing | Not offered | L | M | collab-edit |
| Download .xlsx | Have | File > Download as XLSX | H | - | collab-edit |
| Download .ods | Have | File > Download as ODS | M | - | collab-edit |
| Download .csv (current sheet) | Have | File > Download as CSV | H | - | collab-edit |
| Download .tsv | Have | File > Download as TSV | L | - | collab-edit |
| Download .pdf | Have | File > Download as PDF | M | - | collab-edit |
| Download .html (zipped) | Missing | Not offered | L | S | collab-edit |
| Rename | Have | Title field | H | - | collab-edit |
| Move / Add shortcut / Move to trash | Partial | Done in ProvenStorage item menu | M | M | filecoin-folders/Gelato |
| Version history > Name current version | Have | File > Name current version | M | - | collab-edit |
| Version history > See version history | Partial | List and preview with "Previewing version N" banner; restore in progress (top six) | H | - | collab-edit |
| Make available offline | Partial | p2p IndexedDB (p2p/src/idb.ts); no explicit toggle | M | M | collab-edit |
| Details | Missing | Not offered | L | S | collab-edit |
| Settings (locale, time zone, calculation, iterative calc) | Missing | Not offered; locale fixed | M | M | collab-edit |
| Print (Ctrl+P, print settings, gridlines, repeat frozen rows) | Have | File > Print and Ctrl+P, with gridlines and frozen rows repeated | M | - | collab-edit |

## Edit menu

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Undo / Redo | Have | Edit menu, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z | H | - | collab-edit |
| Cut | Partial | Copy works; no cut handler clears the source cells | H | S | collab-edit |
| Copy | Have | TSV + HTML with data-tregrid-origin/raw | H | - | collab-edit |
| Paste | Have | TSV and HTML table paste; formula refs shift | H | - | collab-edit |
| Paste special > Values only / Format only / Formula only / Transposed | Have | Edit menu, Ctrl+Shift+V for values, Ctrl+Alt+V for format | M | - | collab-edit |
| Move (row/column up/down/left/right) | Missing | Not offered | L | M | collab-edit |
| Delete > Values / Row / Column / Cells and shift | Have | Delete and Backspace clear values. Delete row and Delete column remove the selection. Shift cells left and Shift cells up close the gap | M | - | collab-edit |
| Find and replace | Have | Ctrl+F and Ctrl+H find and replace. Match case and regular expression apply to both | H | - | collab-edit |

## View menu

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Show > Gridlines / Formula bar / Formulas (Ctrl+`) / Protected ranges | Partial | View toggles gridlines and formulas (Ctrl+`). The formula bar stays on. Protected ranges are edited from Data > Protect range | L | S | collab-edit |
| Freeze > No rows / 1 row / 2 rows / Up to row N (and columns) | Partial | Format > Freeze up to here; no presets or unfreeze item | M | S | collab-edit |
| Group / ungroup rows and columns | Missing | Not offered | L | L | collab-edit |
| Hidden sheets | Have | The sheet menu hides a sheet, and View > Unhide sheet brings it back with its cells | L | - | collab-edit |
| Zoom | Have | View menu sets 50%, 100%, or 150%. Cells, headers, and text scale, and a click still hits the same cell | M | - | collab-edit |
| Full screen | Have | View > Full screen enters and leaves full screen | L | - | collab-edit |

## Insert menu

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Cells and shift right / down | Have | Insert and the cell menu shift the selected cells right or down. Formulas follow the cells that move | L | - | collab-edit |
| Rows above / below | Partial | Row above only | H | S | collab-edit |
| Columns left / right | Partial | Column left only | H | S | collab-edit |
| Sheet (Shift+F11) | Have | Insert > Sheet, Shift+F11, and the + tab add a sheet and switch to it | M | - | collab-edit |
| Chart | Partial | Insert > Chart makes a bar chart in the side panel. Edit chart sets the title, type, range, series, axes, and color | M | L | collab-edit |
| Pivot table | Have | Insert > Pivot table groups the selection by a row field and an optional column field, sums a value column, and can keep only rows whose filter column equals a value | M | - | collab-edit |
| Image (in cell / over cells) | Missing | Not offered | L | M | collab-edit |
| Drawing | Missing | Not offered | L | M | collab-edit |
| Function (menu of functions) | Have | Insert > Function writes SUM, AVERAGE, COUNT, MAX, or MIN over the cells above the cursor, the cells to its left, or the selection | L | - | collab-edit |
| Link (Ctrl+K) | Partial | Imported links render blue and open (client.ts:1013); no way to add one | M | S | collab-edit |
| Checkbox | Have | Insert > Checkbox marks the selection as checkboxes. A click toggles TRUE and FALSE | M | - | collab-edit |
| Dropdown | Partial | Imported list validations render as a select (client.ts ~610-634); no UI to create | M | M | collab-edit |
| Smart chips (people, file, date, place, finance) | Missing | Not offered | L | M | collab-edit |
| Comment (Ctrl+Alt+M) | Partial | Insert > Comment uses window.prompt (client.ts:1435); reply/resolve in progress | H | - | collab-edit |
| Note (Shift+F2) | Partial | Imported xlsx notes show in the panel; no way to add one | L | S | collab-edit |
| Tables (convert to table) | Missing | Not offered | L | L | collab-edit |
| Timeline / dropdown chips / building blocks | Missing | Not offered | L | L | collab-edit |

## Format menu

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Theme | Missing | Not offered | L | M | collab-edit |
| Number > Automatic / Number / Percent / Currency / Date | Have | Toolbar number format (ot.ts CellStyle.format) | H | - | collab-edit |
| Number > Scientific / Accounting / Financial / Time / Date time / Duration | Have | Format menu and the toolbar number format. Scientific is 1.23E+03, accounting is $ 1,234.50 or $ (1,234.50), financial uses ($1,234.50) for negatives, time is hh:mm:ss, date time is yyyy-mm-dd hh:mm, and duration counts hours past 24 | M | - | collab-edit |
| Number > Custom number format / custom date and time / custom currency | Have | Format > Custom number format applies a pattern such as #,##0.00, €#,##0.00, dd/mm/yyyy, or a negative section in parentheses | M | - | collab-edit |
| Increase / decrease decimal places | Missing | Not offered | M | S | collab-edit |
| Text > Bold / Italic | Have | Format menu, toolbar; Ctrl+B (Ctrl+I in progress) | H | - | collab-edit |
| Text > Underline / Strikethrough | Missing | CellStyle has no u or s fields (ot.ts) | M | S | collab-edit |
| Font family / font size | Have | Format menu and the toolbar set Roboto, Georgia, or Courier New, and size 10, 13, 18, or 24 | M | - | collab-edit |
| Text color / fill color | Have | Toolbar color pickers | H | - | collab-edit |
| Alignment > Horizontal left / center / right | Have | Toolbar align | H | - | collab-edit |
| Alignment > Vertical top / middle / bottom | Have | Format menu and the toolbar place the text at the top, middle, or bottom of the cell | L | - | collab-edit |
| Wrapping > Overflow / Wrap / Clip | Missing | Text overflows only | M | M | collab-edit |
| Rotation | Missing | Not offered | L | M | collab-edit |
| Borders (all, inner, outer, each side, style, color) | Partial | Format and the toolbar border menu set all borders, inner borders, the outer border, or one side of the selection. Line style and color stay a solid black line | M | M | collab-edit |
| Merge cells > Merge all / horizontally / vertically / unmerge | Partial | Imported merges render (mergeOf); no UI to merge or unmerge | M | M | collab-edit |
| Conditional formatting | Partial | CfRule cell (gt/lt/eq/gte/lte) and color scale render (client.ts ~292-319); rules come only from xlsx import, no editor | H | M | collab-edit |
| Alternating colors | Have | Format > Alternating colors paints a header and two band colors across the selection | L | - | collab-edit |
| Clear formatting (Ctrl+\) | Have | Format > Clear formatting and Ctrl+\ remove styles from the selection. Values stay | M | - | collab-edit |
| Paint format | Missing | Not offered | M | S | collab-edit |
| Row height / column width (drag and dialog) | Have | Headers still drag. Format > Row height and Column width set pixels or fit the selection to its data | M | - | collab-edit |

## Data menu

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Sort sheet A-Z / Z-A | Have | Data > Sort sheet A to Z / Z to A | H | - | collab-edit |
| Sort range (advanced, header row, multiple columns) | Have | Data > Sort range... sorts by up to three columns, each A to Z or Z to A, and can keep a header row. The one-column items remain | H | - | collab-edit |
| Create a filter / filter views | Have | Data > Create a filter and the toolbar filter button turn on header dropdowns for values and conditions. Data > Filter views saves that filter under a name and applies it on this client | H | - | collab-edit |
| Slicer | Missing | Not offered | L | L | collab-edit |
| Protect sheets and ranges | Have | Data > Protect range locks the selection. Edits to those cells are rejected, a lock is drawn on them, and Remove unlocks the range | M | - | collab-edit |
| Named ranges | Have | Data > Named ranges names the selection. SUM(Total) and a one-cell name both use it, and inserting a row moves the name with the cells | M | - | collab-edit |
| Named functions | Missing | Not offered | L | L | collab-edit |
| Randomize range | Have | Data > Randomize range shuffles the selection. A checked header row stays put | L | - | collab-edit |
| Column stats | Missing | Not offered | L | M | collab-edit |
| Data validation (list, list from range, number, text, date, checkbox, custom formula; reject or warn) | Have | Data > Data validation edits a list, a list from a range, a checkbox, a number, a date, text, or a custom formula, and can reject or warn | H | - | collab-edit |
| Data cleanup (remove duplicates, trim whitespace, suggestions) | Have | Data menu removes duplicate rows, trims extra spaces, and Cleanup suggestions offers whichever of those it finds. One undo puts the cells back | M | - | collab-edit |
| Split text to columns | Have | Data > Split text to columns splits the selection on a comma, semicolon, tab, space, a custom separator, or the one it detects. One undo puts the text back | M | - | collab-edit |
| Data extraction / data connectors | Missing | Not offered | L | L | collab-edit |

## Tools, Extensions, Help

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Create a form | Missing | Not offered | L | L | collab-edit |
| Spelling | Missing | Not offered | L | M | collab-edit |
| Autocomplete (enable autocomplete) | Have | Typing a prefix offers other values from that column, nearest first. Enter fills the highlighted one | M | - | collab-edit |
| Formula suggestions / function help tooltip | Have | Typing `=su` offers SUM, SUMIF, and SUMIFS. Inside a call, the signature marks the argument at the caret, including a nested call | H | - | collab-edit |
| Notification settings | Missing | Not offered | L | M | collab-edit |
| Accessibility settings | Missing | Not offered | M | M | collab-edit |
| Extensions > Add-ons / Apps Script / Macros | Missing | Not offered | L | L | collab-edit |
| Help > Search the menus (Alt+/) | Have | Alt+/ searches menu actions and runs the first match | M | - | collab-edit |
| Help > Function list | Have | Help > Function list | M | - | collab-edit |
| Help > Keyboard shortcuts (Ctrl+/) | Have | Ctrl+/ lists the bound keys, including Ctrl+B | M | - | collab-edit |

## Toolbar

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Search the menus | Have | Alt+/ and Help > Search the menus | L | - | collab-edit |
| Undo / Redo / Print / Paint format | Have | Toolbar Undo, Redo, Print, and Paint format. Ctrl+Z, Ctrl+Y, and Ctrl+P do the same | M | - | collab-edit |
| Zoom | Have | Toolbar zoom select from 50% to 200% | M | - | collab-edit |
| Currency / percent / decimal -/+ / more formats (123) | Partial | One number-format select; no decimal buttons | M | S | collab-edit |
| Font / size | Have | Toolbar font and size selects. The cell text uses that face and size | M | - | collab-edit |
| Bold / Italic | Have | Toolbar | H | - | collab-edit |
| Strikethrough / text color | Partial | Text color yes; no strikethrough | M | S | collab-edit |
| Fill color / borders / merge | Have | Fill, borders, and Merge cells are toolbar buttons. Merge joins the selection. Clicking it again on that merge splits the cells | M | - | collab-edit |
| Horizontal align / vertical align / wrapping / rotation | Partial | Horizontal and vertical align, and overflow / wrap / clip. No rotation | M | M | collab-edit |
| Insert link / comment / chart | Have | The toolbar Insert link button opens the link dialog, the Chart button adds a bar chart for the selection, and the comments button opens the comments panel | M | - | collab-edit |
| Filter / filter views | Have | The toolbar filter button turns the filter on and off. Named views are saved from Data > Filter views | H | - | collab-edit |
| Functions (sigma) | Have | The toolbar Functions button writes SUM, AVERAGE, COUNT, MAX, or MIN over the cells above the cursor, the cells to its left, or the selection | L | - | collab-edit |
| Phone toolbar overflow | Have | ... overflow on phones | M | - | collab-edit |

## Context menu (right click on cells, row/column headers, tabs)

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Cell context menu exists | Have | Right-click on a cell opens the cell menu. On a phone it is a bottom sheet | H | - | collab-edit |
| Cut / Copy / Paste / Paste special | Have | The cell menu cuts, copies, pastes, and pastes values or format only | H | - | collab-edit |
| Insert row above / below, column left / right | Have | The cell menu inserts a row above or below and a column to the left or right | H | - | collab-edit |
| Delete row / column / cells | Have | The cell menu deletes the selected row or column, and shifts the remaining cells left, up, right, or down | H | - | collab-edit |
| Comment / Insert note / Insert link | Have | The cell menu adds a comment, a note, or a link on the active cell | M | - | collab-edit |
| Sort range / randomize / conditional formatting / data validation | Have | The cell menu sorts the range, randomizes it, and opens conditional formatting and data validation | M | - | collab-edit |
| Row/column header: hide, resize, freeze, group | Partial | Right-click a row or column header to resize it, freeze up to it, or hide it. View unhides rows or columns. Grouping is not offered | M | M | collab-edit |
| Sheet tab: delete, duplicate, copy to, rename, change color, hide, protect, move left/right | Partial | The sheet menu renames, deletes, duplicates, hides, moves the tab left or right, and sets a tab color. Copy to and protect are still missing | M | M | collab-edit |

## Keyboard shortcuts (Google help 181110)

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Arrow keys / Tab / Shift+Tab / Enter / Shift+Enter move | Have | client.ts ~1157 | H | - | collab-edit |
| Shift+arrows extend selection | Have | client.ts | H | - | collab-edit |
| Ctrl+arrows jump to data edge, Ctrl+Shift+arrows extend | Have | client.ts:1176 | H | - | collab-edit |
| Ctrl+Home / Ctrl+End | Have | client.ts:1172 | M | - | collab-edit |
| Home / End (row start / end) | Have | Home moves to column A. End moves to the last filled cell in the row | L | - | collab-edit |
| PageUp / PageDown | Have | PageDown and PageUp move the cursor by one screen of rows. Shift extends the selection | L | - | collab-edit |
| Ctrl+A select all | Have | Ctrl+A selects the data region, then the whole sheet | H | - | collab-edit |
| Ctrl+Space select column / Shift+Space select row | Have | Ctrl+Space selects the column. Shift+Space selects the row | M | - | collab-edit |
| Ctrl+Backspace show active cell | Have | Ctrl+Backspace scrolls the active cell into view and keeps the selection | L | - | collab-edit |
| Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z | Have | client.ts:1165 | H | - | collab-edit |
| Ctrl+C / Ctrl+V | Have | Native clipboard events | H | - | collab-edit |
| Ctrl+X cut | Have | Ctrl+X cuts the selection and clears the source cells | H | - | collab-edit |
| Ctrl+Shift+V paste values only | Have | Ctrl+Shift+V pastes values only | M | - | collab-edit |
| Ctrl+Alt+V paste format only | Have | Ctrl+Alt+V pastes format only | L | - | collab-edit |
| Delete / Backspace clear range | Have | client.ts | H | - | collab-edit |
| F2 edit active cell | Have | F2 edits the active cell in the formula bar | H | - | collab-edit |
| Escape cancel edit | Have | client.ts | H | - | collab-edit |
| Type to replace cell | Have | client.ts | H | - | collab-edit |
| Ctrl+Enter fill range with entry | Have | Fills every cell in the selection | M | - | collab-edit |
| Ctrl+D fill down / Ctrl+R fill right | Have | Copies the edge cell and shifts formulas. The fill handle still drags | M | - | collab-edit |
| Alt+Enter newline in cell | Have | Alt+Enter inserts a line break. The row grows to show each line, and the formula bar keeps the breaks | M | - | collab-edit |
| Ctrl+B bold | Have | client.ts | H | - | collab-edit |
| Ctrl+I italic | Have | Ctrl+I toggles italic | H | - | collab-edit |
| Ctrl+U underline | Have | Ctrl+U toggles underline | M | - | collab-edit |
| Alt+Shift+5 strikethrough | Have | Alt+Shift+5 toggles strikethrough | L | - | collab-edit |
| Ctrl+Shift+E / L / R align | Have | Ctrl+Shift+L, E, and R align left, center, and right | M | - | collab-edit |
| Alt+Shift+1-7 borders | Have | Alt+Shift+1 adds the top border, 2 the right, 3 the bottom, and 4 the left. Alt+Shift+7 adds the outer border. Alt+Shift+6 clears borders. Alt+Shift+5 stays strikethrough | L | - | collab-edit |
| Ctrl+Shift+1-6 number formats | Have | Ctrl+Shift+1 number, 2 time, 3 date, 4 currency, 5 percent, and 6 scientific | M | - | collab-edit |
| Ctrl+\ clear formatting | Have | Clears formatting on the selection. Values stay | M | - | collab-edit |
| Ctrl+; insert date / Ctrl+Shift+; insert time / Ctrl+Alt+Shift+; date time | Have | Ctrl+; inserts the date, Ctrl+Shift+; inserts the time, and Ctrl+Alt+Shift+; inserts the date and time | M | - | collab-edit |
| Ctrl+K insert link | Have | Ctrl+K opens the link dialog | M | - | collab-edit |
| Ctrl+Alt+M insert comment / Shift+F2 insert note | Have | Ctrl+Alt+M opens a comment on the active cell. Shift+F2 opens the note dialog | M | - | collab-edit |
| Ctrl+Alt+= insert rows/columns / Ctrl+Alt+- delete | Have | Ctrl+Alt+= inserts rows or columns. Ctrl+Alt+- deletes them | M | - | collab-edit |
| Ctrl+Alt+9 / 0 hide row / column, Ctrl+Shift+9 / 0 unhide | Have | Ctrl+Alt+9 hides rows and Ctrl+Alt+0 hides columns. Ctrl+Shift+9 and Ctrl+Shift+0 bring them back. The cells stay in the book | L | - | collab-edit |
| Alt+Shift+Right / Left group rows/columns | Missing | Not handled | L | L | collab-edit |
| Shift+F11 insert sheet | Have | Shift+F11 adds a sheet | M | - | collab-edit |
| Ctrl+Shift+PageDown / PageUp next / previous sheet | Have | Moves between sheet tabs | M | - | collab-edit |
| Ctrl+F find / Ctrl+H replace | Have | Ctrl+F finds and Ctrl+H replaces | H | - | collab-edit |
| Ctrl+/ show shortcuts | Have | Opens the keyboard-shortcut list | M | - | collab-edit |
| Alt+/ search menus | Have | Opens menu search | M | - | collab-edit |
| Ctrl+P print / Ctrl+O open / Ctrl+S save | Have | Ctrl+P prints, Ctrl+O opens a file, and Ctrl+S saves on p2p | M | - | collab-edit |
| Ctrl+` show formulas | Have | Toggles formula text in the cells | L | - | collab-edit |
| F4 toggle absolute/relative refs while editing | Have | F4 cycles the reference at the caret: A1, $A$1, A$1, $A1. A sheet prefix stays put | M | - | collab-edit |
| Ctrl+Shift+Enter array formula | Missing | No array formulas | L | L | collab-edit |
| Ctrl+Alt+Shift+H version history | Have | Ctrl+Alt+Shift+H opens version history | L | - | collab-edit |
| Ctrl+Shift+F compact mode | Have | Ctrl+Shift+F hides the menu bar and shows it again. View > Compact controls does the same | L | - | collab-edit |
| Alt+F / E / V / I / O / D / T / H open menus | Partial | Alt+F, E, V, I, O, D, and H open File, Edit, View, Insert, Format, Data, and Help. A second press closes the menu | M | - | collab-edit |

## Functions (Google Sheets function list)

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Math basics: SUM, PRODUCT, ABS, INT, MOD, POWER, SQRT, ROUND | Have | formula.ts registry (41 names) | H | - | collab-edit |
| ROUNDUP, ROUNDDOWN, CEILING, FLOOR, TRUNC, SIGN, EXP, LN, LOG, PI | Have | formula.ts | M | - | collab-edit |
| RAND, RANDBETWEEN | Have | formula.ts. A new book revision draws again. Repainting the same revision keeps the same numbers | L | - | collab-edit |
| SUMPRODUCT, SUMSQ | Have | formula.ts | M | - | collab-edit |
| Statistics basics: AVERAGE, COUNT, COUNTA, MAX, MIN, MEDIAN | Have | formula.ts | H | - | collab-edit |
| Conditional aggregates: COUNTIF, SUMIF | Have | formula.ts | H | - | collab-edit |
| SUMIFS, COUNTIFS, AVERAGEIF, AVERAGEIFS, MAXIFS, MINIFS | Have | formula.ts | H | - | collab-edit |
| COUNTBLANK, COUNTUNIQUE | Have | formula.ts | M | - | collab-edit |
| STDEV, STDEVP, VAR, VARP, MODE, LARGE, SMALL, RANK, PERCENTILE, QUARTILE | Have | formula.ts. PERCENTILE and QUARTILE use the inclusive interpolation. MODE returns the first most frequent number | M | - | collab-edit |
| Logical: IF, AND, OR, NOT, TRUE, FALSE, IFERROR | Have | formula.ts | H | - | collab-edit |
| IFS, SWITCH, IFNA, XOR | Have | formula.ts | H | - | collab-edit |
| Info: ISBLANK, ISNUMBER, ISTEXT, ISERROR, ISNA, ISLOGICAL, NA | Have | formula.ts | M | - | collab-edit |
| Lookup: VLOOKUP, INDEX, MATCH | Have | formula.ts | H | - | collab-edit |
| XLOOKUP, HLOOKUP, LOOKUP, XMATCH, CHOOSE | Have | formula.ts. LOOKUP uses an approximate match on a sorted row or column | H | - | collab-edit |
| ROW, COLUMN, ROWS, COLUMNS, OFFSET, INDIRECT, ADDRESS | Have | formula.ts. OFFSET and INDIRECT are references, so SUM can use the whole range. A range used as one value returns its top-left cell. ADDRESS writes A1 or R1C1 text | M | - | collab-edit |
| Text basics: CONCAT, CONCATENATE, LEFT, RIGHT, MID, LEN, LOWER, UPPER, TRIM, TEXT | Have | formula.ts | H | - | collab-edit |
| PROPER, SUBSTITUTE, REPLACE, FIND, SEARCH, REPT, EXACT, VALUE, CHAR, CODE | Have | formula.ts | H | - | collab-edit |
| TEXTJOIN, JOIN, SPLIT | Partial | TEXTJOIN and JOIN are in formula.ts. JOIN keeps empty cells and rejects a block that is both multiple rows and multiple columns. SPLIT is not, because it needs spill | H | M | collab-edit |
| REGEXMATCH, REGEXEXTRACT, REGEXREPLACE | Have | formula.ts (JavaScript regular expressions) | M | - | collab-edit |
| Date basics: DATE, TODAY, NOW | Have | formula.ts | H | - | collab-edit |
| YEAR, MONTH, DAY, WEEKDAY, HOUR, MINUTE, SECOND, TIME, DATEVALUE | Have | formula.ts | H | - | collab-edit |
| EDATE, EOMONTH, DATEDIF, NETWORKDAYS, WORKDAY, WEEKNUM, DAYS | Have | formula.ts. WEEKNUM supports Sunday and Monday week starts | M | - | collab-edit |
| Array / dynamic: FILTER, SORT, UNIQUE, SEQUENCE, ARRAYFORMULA, TRANSPOSE, FLATTEN | Missing | No spill ranges in the engine | H | L | collab-edit |
| QUERY | Missing | Not in formula.ts | M | L | collab-edit |
| LET, LAMBDA, MAP, REDUCE, BYROW | Missing | Not in formula.ts | L | L | collab-edit |
| Finance: PMT, FV, PV, NPV, IRR, RATE | Have | formula.ts. NPV discounts the first cash flow by one period. IRR treats the first cash flow as time zero | M | - | collab-edit |
| Web / Google: IMPORTRANGE, IMPORTHTML, IMPORTXML, GOOGLEFINANCE, GOOGLETRANSLATE | Missing | Not in formula.ts; IMPORTRANGE could map to another ProvenGrid book | L | L | collab-edit |
| HYPERLINK, IMAGE, SPARKLINE | Have | HYPERLINK shows its label in link blue, and a second click opens the address. SPARKLINE draws a line or a bar chart from a range. IMAGE fits an http, https, or data-image URL in the cell, with Sheets modes 1 to 4 | M | - | collab-edit |
| Cross-sheet references (Sheet2!A1) | Have | formula.ts | H | - | collab-edit |
| Error values (#REF!, #DIV/0!, #N/A, #NAME?, #VALUE!) | Have | The cell shows the error, and hovering it explains #DIV/0!, #N/A, #NAME?, #VALUE!, #REF!, #NUM!, and #CYCLE! | M | - | collab-edit |

## Conditional formatting, validation, filters, sort, freeze, merge, charts, pivot

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Conditional formatting: single color, greater/less/equal | Have | Format > Conditional formatting writes CfRule kind "cell" and exports it | H | - | collab-edit |
| Conditional formatting: text contains / is empty / date / custom formula | Have | Text contains, is empty, a custom formula, and date is / before / after are in the sidebar and round-trip through xlsx | M | - | collab-edit |
| Conditional formatting: color scale | Have | The same sidebar adds a color-scale rule | M | - | collab-edit |
| Conditional formatting: rules sidebar (add, edit, delete, order) | Have | Format > Conditional formatting adds and deletes rules | H | - | collab-edit |
| Data validation: dropdown list | Have | Data > Data validation writes a list, and the cell dropdown picks from it | H | - | collab-edit |
| Data validation: list from range, number, date, text, checkbox, custom formula | Have | The editor writes a list from a range, a checkbox, a number (greater, less, equal, between), a date (before, after, on), text (contains or equals), or a custom formula | M | - | collab-edit |
| Data validation: invalid-data warning / reject | Have | The editor chooses reject or warning | M | - | collab-edit |
| Basic filter (header dropdowns, filter by value / condition) | Have | Data > Create a filter adds header dropdowns. Each column can hide values or keep rows greater than, less than, or containing a phrase | H | - | collab-edit |
| Filter views (per-user) | Have | Data > Filter views saves the current value and condition filters. Applying a view filters this client. The criteria stay on the sheet | M | - | collab-edit |
| Sort range A-Z / Z-A | Have | Data > Sort range, one undo step, header row optional | H | - | collab-edit |
| Freeze rows / columns | Have | Format > Freeze up to here; freezeR/freezeC render (ot.ts) | H | - | collab-edit |
| Unfreeze | Partial | Freeze at A1 to clear; no explicit item | L | S | collab-edit |
| Merge cells (render) | Have | mergeOf in client.ts; imported from xlsx | M | - | collab-edit |
| Merge / unmerge (create) | Missing | No UI or op to create merges | M | M | collab-edit |
| Charts: bar / line / pie rendering | Have | paintChart (client.ts:676) | M | - | collab-edit |
| Charts: column, area, scatter, combo, histogram, table, gauge, geo | Missing | Not offered | L | M | collab-edit |
| Charts: chart editor (data range, series, axis, titles, colors) | Have | Edit chart sets the title, bar/line/pie type, data range, series name with labels in the first column, axis titles, and series color | M | - | collab-edit |
| Charts: floating over the grid, move and resize, multiple charts | Partial | One chart at a time in the side panel | M | L | collab-edit |
| Pivot tables (create, rows, columns, values, filters) | Have | Insert > Pivot table writes a new sheet from a row field, an optional column field, a summed value, and an optional equals filter | M | - | collab-edit |

## Comments, notes, version history, sharing

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Add comment on a cell | Partial | window.prompt (client.ts:1435) | H | - | collab-edit |
| Reply / resolve / reopen | Missing | In progress (top six) | H | - | collab-edit |
| @mention in comments | Missing | Not offered | M | M | collab-edit |
| Comment indicator triangle on cell | Have | An open comment paints an orange triangle in the cell's top-right corner. Resolving the comment removes it | M | - | collab-edit |
| Notes on cells (hover to show) | Partial | Imported notes listed; no hover | L | S | collab-edit |
| Version list / preview | Have | History panel and preview banner | H | - | collab-edit |
| Restore version | Missing | In progress (top six) | H | - | collab-edit |
| Named versions | Have | File > Name current version | M | - | collab-edit |
| Cell edit history (right click > show edit history) | Missing | Not offered | L | M | collab-edit |
| Share link copy | Have | client.ts ~1609 | H | - | collab-edit |
| Viewer / Commenter / Editor roles | Missing | Excluded: separate per-person roles design | H | L | collab-edit |
| Presence (avatars, colored selection of others) | Have | Remote selections and avatars (self chip #56) | H | - | collab-edit |

## Import and export

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Import .xlsx (values, formulas, styles, merges, validations, CF rules, notes, freeze, links, charts) | Have | import.ts | H | - | collab-edit |
| Import .ods | Have | import.ts | M | - | collab-edit |
| Import .csv / .tsv | Have | import.ts | H | - | collab-edit |
| Import options (replace sheet, append, insert new sheet, separator) | Missing | Always replaces | M | M | collab-edit |
| Export .xlsx / .ods / .csv | Have | File > Download | H | - | collab-edit |
| Export .pdf / .tsv / .html | Partial | PDF and TSV download. No HTML zip | M | M | collab-edit |

## Offline, mobile web, accessibility

| Google Sheets feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Edit offline, sync on reconnect | Partial | p2p IndexedDB; no service worker for first load | M | M | collab-edit |
| Mobile web: tap to select, edit with keyboard | Have | Touch tap selection, keyboard-aware cell lift (client.ts ~865-886) | H | - | collab-edit |
| Mobile web: menus | Have | Bottom-sheet menus, toolbar overflow | M | - | collab-edit |
| Mobile web: drag to select a range / fill handle by touch | Missing | Touch pointer is treated as tap or scroll (client.ts:1023-1099); no range drag | M | M | collab-edit |
| Mobile web: pinch zoom | Missing | No zoom | L | M | collab-edit |
| Screen reader: grid role, cell announcements | Partial | The grid stage has role=grid and a live region names the active cell. Canvas cells are not exposed one by one | H | L | collab-edit |
| Live region for active cell address and value | Have | aria-live polite region says the address and the value, such as B1, 7 | H | - | collab-edit |
| Keyboard-only use of menus | Have | Arrow keys move through an open menu, Enter runs the item, Escape closes it | M | - | collab-edit |
