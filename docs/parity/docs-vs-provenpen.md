# Google Docs vs ProvenPen: feature-by-feature parity

Exhaustive walk of Google Docs menus, toolbar, context menus, keyboard shortcuts, collaboration, versions, sharing, import/export, offline, mobile web and accessibility, checked against ProvenPen (src/client/main.ts, editor.ts, chrome.ts; public/index.html).

Audited 2026-12-17 against p2p a30a78f (live COLLAB_REF 2b1552e) and filecoin-folders main 124d20d. Google shortcut source: https://support.google.com/docs/answer/179738.

Legend: **Status** Have / Partial / Missing. **Impact** H/M/L = how much a Google user would notice. **Effort** S (under 1h), M (1-4h), L (more than 4h or needs design); `-` when we already have it. **Owner** collab-edit or filecoin-folders/Gelato.

Items marked "in progress (top six)" are being built now (see docs/parity-ranked.md). Per-person sharing roles are a separate design and are not queued.

## Summary

| Section | Have | Partial | Missing |
|---|---:|---:|---:|
| File menu | 16 | 6 | 6 |
| Edit menu | 7 | 0 | 0 |
| View menu | 9 | 1 | 0 |
| Insert menu | 25 | 1 | 4 |
| Format menu | 26 | 1 | 5 |
| Tools menu | 6 | 4 | 4 |
| Extensions and Help | 1 | 2 | 1 |
| Toolbar | 7 | 2 | 0 |
| Context menu (right click) | 10 | 0 | 2 |
| Keyboard shortcuts (Google help 179738) | 44 | 1 | 1 |
| Comments, suggestions, mentions | 10 | 2 | 1 |
| Version history and sharing | 8 | 1 | 2 |
| Import and export | 3 | 1 | 1 |
| Offline, mobile web, accessibility | 7 | 2 | 0 |
| **Total (230 rows)** | **179** | **24** | **27** |

## File menu

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| New document | Have | File > New; p2p shim POST /api/docs (p2p/src/boot.ts) | H | - | collab-edit |
| New from template / template gallery | Missing | No template gallery; blank only | L | M | collab-edit |
| Open (file picker of existing docs) | Partial | File > Open / Import opens a local file; picking another doc happens in ProvenStorage | M | S | filecoin-folders/Gelato |
| Make a copy | Have | File > Make a copy opens a new document with the current text. On p2p the copy is a new room | M | - | collab-edit |
| Share > Share with others | Partial | openShare (main.ts:1257) only copies a link with owner params removed; no per-person roles (separate design) | H | L | collab-edit |
| Share > Publish to web | Missing | No public read-only render URL; a ProvenStorage public share link covers part of this | L | M | filecoin-folders/Gelato |
| Email > Email this file / Email collaborators | Missing | No email integration | L | M | collab-edit |
| Download .docx | Have | File > Download (src/client/docx.ts) | H | - | collab-edit |
| Download .odt | Have | File > Download .odt | M | - | collab-edit |
| Download .pdf | Have | Print-to-PDF path in File > Download | H | - | collab-edit |
| Download .txt | Have | File > Download .txt | L | - | collab-edit |
| Download .html (zipped web page) | Partial | Single .html file; images are inlined, not zipped | L | - | collab-edit |
| Download .md | Have | File > Download .md | L | - | collab-edit |
| Download .epub | Have | File > Download EPUB (.epub). One XHTML chapter; the mimetype entry is stored uncompressed | L | - | collab-edit |
| Download .rtf | Have | File > Download Rich text (.rtf). Bold is `{\b ...}` | L | - | collab-edit |
| Download native format (.pspen) | Have | Extra beyond Google: .pspen keeps all ops (#57) | M | - | collab-edit |
| Rename | Have | File > Rename and title field | H | - | collab-edit |
| Move (to folder) | Partial | Done in ProvenStorage (item menu > Move to), not inside the editor | M | M | filecoin-folders/Gelato |
| Add shortcut to Drive | Missing | ProvenStorage has no shortcut items | L | M | filecoin-folders/Gelato |
| Move to trash | Partial | File > Move to trash; the p2p shim returns an empty trash list (boot.ts:158), so trash lives in ProvenStorage | M | S | filecoin-folders/Gelato |
| Version history > Name current version | Have | File > Name current version | M | - | collab-edit |
| Version history > See version history | Have | Preview, restore, named versions (main.ts history panel) | H | - | collab-edit |
| Make available offline | Partial | Offline queue in src/client/offline.ts (IndexedDB "queue") plus offline chip; no explicit per-file toggle or service worker | M | M | collab-edit |
| Details (owner, created, modified, location) | Missing | No details dialog in the editor; ProvenStorage details pane shows CID and versions | L | S | collab-edit |
| Language (document language) | Missing | Spellcheck is English only | L | M | collab-edit |
| Page setup (size, orientation, margins, color, pages/pageless) | Have | File > Page setup; View > Pageless | M | - | collab-edit |
| Print | Have | File > Print, Ctrl+P | H | - | collab-edit |
| Verify from CID | Have | Extra beyond Google (File > Verify from CID) | M | - | collab-edit |

## Edit menu

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Undo / Redo | Have | Edit menu, toolbar, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z | H | - | collab-edit |
| Cut / Copy / Paste | Have | Edit menu plus native clipboard events | H | - | collab-edit |
| Paste without formatting | Have | Edit menu, Ctrl+Shift+V | M | - | collab-edit |
| Select all | Have | Ctrl+A | H | - | collab-edit |
| Select none (Ctrl+Alt+U, A) | Have | Edit > Select none, and Ctrl+Alt+U then A, collapses the selection and leaves the caret | L | - | collab-edit |
| Delete | Have | Edit > Delete | M | - | collab-edit |
| Find and replace (match case, regex, replace all) | Have | Find bar with regex, Match case, prev/next, Replace, All | H | - | collab-edit |

## View menu

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Mode: Editing / Suggesting / Viewing | Have | Mode banner, toolbar toggles, Ctrl+Alt+Shift+Z for editing, Ctrl+Alt+Shift+X for suggesting | H | - | collab-edit |
| Show print layout / Pageless | Have | View > Pageless | M | - | collab-edit |
| Show ruler | Have | View > Show ruler | L | - | collab-edit |
| Show tabs & outlines | Have | View > Show tabs & outlines | M | - | collab-edit |
| Show equation toolbar | Partial | Selecting an equation shows a wrapping bar for fractions, roots, superscript and subscript, Greek letters, operators, arrows, and inequalities. It is not the full symbol set, and it is not a separate View toggle | L | S | collab-edit |
| Show non-printing characters | Have | View > Show non-printing characters | L | - | collab-edit |
| Full screen | Have | View > Full screen | L | - | collab-edit |
| Hide the menus (compact mode) | Have | View > Hide the menus | L | - | collab-edit |
| Zoom (50-200%, fit) | Have | View zoom items and toolbar zoom | M | - | collab-edit |
| Text width (pageless narrow/medium/wide) | Have | View > Text width sets pageless to narrow, medium, or wide. Medium keeps the paper width. A phone still reflows to the screen | L | - | collab-edit |

## Insert menu

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Image > Upload from computer | Have | Insert > Image, toolbar image button | H | - | collab-edit |
| Image > By URL | Have | Image URL field (public/index.html:352) | M | - | collab-edit |
| Image > Search the web / Drive / Photos / Camera | Missing | Not offered | L | M | collab-edit |
| Table (grid picker) | Have | Insert > Table | H | - | collab-edit |
| Table templates | Missing | Not offered | L | M | collab-edit |
| Building blocks (meeting notes, email draft, etc.) | Missing | Not offered | L | M | collab-edit |
| Smart chips > Date | Have | Insert > Date | M | - | collab-edit |
| Smart chips > Dropdown | Have | Insert > Dropdown | M | - | collab-edit |
| Smart chips > People | Have | Insert > Person (ProvenPerson) | M | - | collab-edit |
| Smart chips > File / Calendar event / Place / Finance / Stopwatch / Timer / Variables | Missing | Not offered | L | M | collab-edit |
| Link | Have | Insert > Link, Ctrl+K | H | - | collab-edit |
| Drawing (new) | Have | Insert > Drawing | L | - | collab-edit |
| Chart (bar, column, line, pie; from Sheets) | Partial | Insert > Chart creates a static chart; no link to a ProvenGrid range | L | L | collab-edit |
| Symbols > Emoji | Have | Insert > Emoji opens a picker of common emoji and inserts the one you choose | L | - | collab-edit |
| Symbols > Special characters | Have | Insert > Special characters | L | - | collab-edit |
| Symbols > Equation | Have | Insert > Equation | L | - | collab-edit |
| Tabs (document tabs) | Have | The outline sidebar adds, renames, reorders, and deletes tabs, and each tab keeps its own text and headings. A phone tap closes the drawer | M | - | collab-edit |
| Horizontal line | Have | Insert > Horizontal line | L | - | collab-edit |
| Break > Page break | Have | Insert > Break, Ctrl+Enter | M | - | collab-edit |
| Break > Section break (next page / continuous) | Have | Insert > Break submenu | L | - | collab-edit |
| Bookmark | Have | Insert > Bookmark | L | - | collab-edit |
| Page elements > Header / Footer | Have | Insert > Header / Footer | M | - | collab-edit |
| Page elements > Page numbers | Have | Insert > Page number | M | - | collab-edit |
| Page elements > Footnote | Have | Insert > Footnote, Ctrl+Alt+F | M | - | collab-edit |
| Page elements > Table of contents (+ update) | Have | Insert > Table of contents, Update TOC | M | - | collab-edit |
| Comment | Have | Insert > Comment, Ctrl+Alt+M | H | - | collab-edit |
| Watermark | Have | Insert > Watermark | L | - | collab-edit |
| Citation / Bibliography | Have | Insert > Citation / Bibliography (Google puts these under Tools > Citations) | L | - | collab-edit |
| Signature | Have | Extra: Insert > Signature | M | - | collab-edit |
| Voting chip | Have | Insert > Voting chip | L | - | collab-edit |

## Format menu

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Text > Bold / Italic / Underline / Strikethrough | Have | Format menu, toolbar, Ctrl+B/I/U, Alt+Shift+5 | H | - | collab-edit |
| Text > Superscript / Subscript | Have | Format menu, Ctrl+. / Ctrl+, | L | - | collab-edit |
| Text > Size increase / decrease | Have | Ctrl+Shift+. / Ctrl+Shift+, | M | - | collab-edit |
| Text > Capitalization (lower, UPPER, Title) | Have | Format > Text submenu | L | - | collab-edit |
| Small caps | Have | Format > Text, Ctrl+Shift+K | L | - | collab-edit |
| Paragraph styles > Normal / Title / Subtitle | Have | Style menu: Normal text, Title, Subtitle | M | - | collab-edit |
| Paragraph styles > Heading 1-6 | Have | Format menu, Ctrl+Alt+1-6 | H | - | collab-edit |
| Paragraph styles > Update style to match / save as default | Missing | Styles are fixed | L | M | collab-edit |
| Align left / center / right / justified | Have | Toolbar and Ctrl+Shift+L/E/R/J | H | - | collab-edit |
| Indentation options (left/right/first line/hanging) | Have | Format > Indentation options sets a left indent in half-inch steps, a right indent, and a first-line or hanging indent | M | - | collab-edit |
| Line & paragraph spacing presets | Have | Toolbar spacing 1/1.15/1.5/2/custom | M | - | collab-edit |
| Add space before / after paragraph | Have | Format > Add space before paragraph and Add space after paragraph add 10pt, and the same items remove it. The spacing dialog still sets a custom amount | L | - | collab-edit |
| Keep with next / keep lines together / prevent single lines | Missing | Not offered | L | M | collab-edit |
| Columns (1/2/3, options) | Have | Format > Columns sets one, two, or three columns. Column options sets the spacing and can hide the line between them | L | - | collab-edit |
| Bullets & numbering (bulleted, numbered, checklist) | Have | Format menu, Ctrl+Shift+7/8/9 | H | - | collab-edit |
| List options (restart numbering, custom bullets) | Have | Format > Restart numbering, or the context menu, starts a numbered item at a chosen number. Continue numbering clears it. Format > Bullet style sets the bullet glyph, and Enter keeps it on the next item | M | - | collab-edit |
| Headers & footers options (different first page, odd/even) | Have | Header and footer dialogs set a different first page and a different even page. Page 1 stays the odd page | L | - | collab-edit |
| Page orientation | Have | Page setup | L | - | collab-edit |
| Table > Table properties (borders, cell padding, alignment, colors) | Have | Format > Table properties, the table tools bar, and the context menu set border width and color, cell padding, vertical alignment, and cell background for every row | M | - | collab-edit |
| Table > Insert/delete row and column | Have | Table tools bar Add/Remove row/column (public/index.html:301) | H | - | collab-edit |
| Table > Merge / unmerge cells | Have | Format > Merge cells joins the selection, or the cell to the right. Merge down extends the cell over the row below. Unmerge cells restores the grid. Text from covered cells moves into the origin cell | M | - | collab-edit |
| Table > Sort table / distribute rows and columns | Missing | Not offered | L | M | collab-edit |
| Image > Crop / Image options (recolor, transparency) | Missing | Resize and rotate handles only | L | M | collab-edit |
| Image > Size & rotation | Have | Resize handles, Rotate 90 in context menu | M | - | collab-edit |
| Image > Alt text | Have | Context menu > Alt text | M | - | collab-edit |
| Image > Replace / reset | Have | Right-click an image to replace its address, or to reset rotation, text wrapping, and the size from when it was inserted | L | - | collab-edit |
| Image wrap (inline / wrap text / break text / behind / in front) | Partial | Right-click an image for Inline, Wrap text, or Break text. Behind text and in front of text are not offered | M | M | collab-edit |
| Borders & lines (paragraph borders and shading) | Missing | Not offered | L | M | collab-edit |
| Clear formatting | Have | Format menu, Ctrl+\ | M | - | collab-edit |
| Font family | Have | Toolbar font menu plus More fonts (Arial, Georgia, Times New Roman, Courier New, Verdana, Tahoma, Trebuchet MS, Garamond, Comic Sans MS, Impact) | M | - | collab-edit |
| Text color / highlight color | Have | Toolbar color pickers | H | - | collab-edit |
| Paint format | Have | Toolbar, Ctrl+Alt+C / Ctrl+Alt+V | M | - | collab-edit |

## Tools menu

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Spelling and grammar check | Partial | Spelling with suggestions and personal dictionary; no grammar | M | L | collab-edit |
| Word count (+ display while typing) | Have | Tools > Word count, Ctrl+Shift+C, and Display word count while typing | M | - | collab-edit |
| Review suggested edits (accept/reject all) | Have | Tools > Review suggested edits, Accept all and Reject all | M | - | collab-edit |
| Compare documents | Have | Tools > Compare versions (word diff) | L | - | collab-edit |
| Citations sidebar | Partial | Insert > Citation exists; no sidebar | L | M | collab-edit |
| Line numbers | Have | Tools > Line numbers paints a number in the left margin of each line, restarting on every page | L | - | collab-edit |
| Linked objects | Missing | Not offered | L | L | collab-edit |
| Dictionary (Ctrl+Shift+Y) | Have | Tools > Dictionary and Ctrl+Shift+Y | L | - | collab-edit |
| Translate document | Missing | Not offered | L | M | collab-edit |
| Voice typing (Ctrl+Shift+S) | Missing | Not offered | L | M | collab-edit |
| Notification settings | Missing | Not offered | L | M | collab-edit |
| Preferences (smart quotes, auto-detect links/lists, substitutions) | Partial | Tools > Preferences exists; no substitutions table | L | M | collab-edit |
| Accessibility settings (screen reader support, braille, magnifier) | Partial | Tools > Accessibility settings and Ctrl+Alt+Z toggle an offscreen document mirror and format announcements. Braille and magnifier are not offered | H | L | collab-edit |
| Keyboard shortcuts dialog | Have | Tools / Help > Keyboard shortcuts, Ctrl+/ | M | - | collab-edit |

## Extensions and Help

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Add-ons (get / manage) | Partial | Extensions > Add-ons is a stub | L | L | collab-edit |
| Apps Script | Missing | No scripting | L | L | collab-edit |
| Help > Search the menus | Have | Help > Search the menus, Alt+/ | M | - | collab-edit |
| Help > Help / Training / Updates / Report a problem | Partial | Help > Help opens a short guide to the jumps ProvenPen has. Training, updates, and reporting a problem are not separate pages | L | S | collab-edit |

## Toolbar

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Search the menus button | Partial | Alt+/ and Help menu; no toolbar button | L | S | collab-edit |
| Undo / Redo / Print / Spell check buttons | Have | Undo, redo, and print, plus a toolbar Spelling button that opens the spelling dialog | L | - | collab-edit |
| Zoom / Style / Font / Size / B I U / color / highlight | Have | Toolbar (public/index.html) | H | - | collab-edit |
| Insert link / comment / image | Have | Toolbar buttons | H | - | collab-edit |
| Align / line spacing / checklist / bullets / numbered / indent | Have | Toolbar buttons | H | - | collab-edit |
| Clear formatting | Have | Toolbar button | M | - | collab-edit |
| Mode dropdown (Editing/Suggesting/Viewing) | Have | Toolbar mode toggles and the #mode select | H | - | collab-edit |
| Hide menus caret | Partial | View > Hide the menus; no toolbar caret | L | S | collab-edit |
| Phone toolbar overflow | Have | Toolbar ... overflow on phones | M | - | collab-edit |

## Context menu (right click)

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Cut / Copy / Paste / Paste without formatting | Have | main.ts:2476 | H | - | collab-edit |
| Delete | Have | Context menu > Delete removes the selection, or one character when the caret is collapsed | L | - | collab-edit |
| Comment | Have | Context menu > Comment | H | - | collab-edit |
| Suggest edits | Have | Right-click or Shift+F10 offers Suggest edits, which switches to suggesting mode | M | - | collab-edit |
| Insert link | Have | Context menu > Link | M | - | collab-edit |
| Spelling suggestions / Add to dictionary / Ignore | Have | Context menu on misspelled word | M | - | collab-edit |
| Clear formatting | Have | Context menu | L | - | collab-edit |
| Select all matching text | Missing | Not offered | L | S | collab-edit |
| Table: insert/delete row and column, merge cells | Have | Right-click or Shift+F10 in a table offers Add row, Remove row, Add column, Remove column, Merge cells, Merge down, and Unmerge cells | M | - | collab-edit |
| Image: alt text, rotate | Have | Context menu image items | M | - | collab-edit |
| View more actions (smart chips, define, translate) | Missing | Not offered | L | M | collab-edit |
| Open the context menu from keyboard (Shift+F10) | Have | editor.ts | M | - | collab-edit |

## Keyboard shortcuts (Google help 179738)

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Ctrl+C / X / V | Have | Native clipboard events | H | - | collab-edit |
| Ctrl+Shift+V paste without formatting | Have | editor.ts handleShortcut | M | - | collab-edit |
| Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y | Have | editor.ts | H | - | collab-edit |
| Ctrl+K insert or edit link | Have | editor.ts | M | - | collab-edit |
| Alt+Enter open link | Have | editor.ts followLink | M | - | collab-edit |
| Ctrl+/ show shortcuts | Have | editor.ts | M | - | collab-edit |
| Ctrl+S save (no-op in Google) | Have | Saves on p2p (boot.ts:1234) | L | - | collab-edit |
| Ctrl+P print | Have | editor.ts | M | - | collab-edit |
| Ctrl+O open | Have | editor.ts | L | - | collab-edit |
| Ctrl+F find / Ctrl+H replace / Ctrl+G and Ctrl+Shift+G next/previous | Have | editor.ts | H | - | collab-edit |
| Ctrl+Alt+Shift+H version history | Have | editor.ts onCommand history | M | - | collab-edit |
| Ctrl+Alt+Shift+Z / X switch to editing / suggesting | Have | Ctrl+Alt+Shift+Z switches to editing and Ctrl+Alt+Shift+X switches to suggesting | M | - | collab-edit |
| Ctrl+Shift+F compact mode | Have | Ctrl+Shift+F toggles compact mode, the same as View > Compact | L | - | collab-edit |
| Alt+/ search menus | Have | editor.ts | M | - | collab-edit |
| Ctrl+Alt+M insert comment | Have | editor.ts | H | - | collab-edit |
| Ctrl+Alt+Shift+A open discussion thread | Have | Ctrl+Alt+Shift+A scrolls to the comment at the caret and moves focus into it | L | - | collab-edit |
| Ctrl+Alt+F footnote | Have | editor.ts | L | - | collab-edit |
| Ctrl+Enter page break | Have | editor.ts | M | - | collab-edit |
| Ctrl+Shift+C word count | Have | editor.ts | L | - | collab-edit |
| Ctrl+Shift+Y dictionary | Have | editor.ts | L | - | collab-edit |
| Ctrl+Shift+S voice typing | Missing | No voice typing | L | M | collab-edit |
| Ctrl+' / Ctrl+; next/previous misspelling | Have | Ctrl+' selects the next misspelled word and Ctrl+; the previous one, wrapping around the document | L | - | collab-edit |
| Ctrl+B / I / U | Have | editor.ts | H | - | collab-edit |
| Alt+Shift+5 strikethrough | Have | editor.ts | M | - | collab-edit |
| Ctrl+. / Ctrl+, superscript / subscript | Have | editor.ts | L | - | collab-edit |
| Ctrl+Alt+C / Ctrl+Alt+V copy / paste formatting | Have | editor.ts | M | - | collab-edit |
| Ctrl+\ / Ctrl+Space clear formatting | Have | editor.ts | M | - | collab-edit |
| Ctrl+Shift+. / Ctrl+Shift+, font size | Have | editor.ts | M | - | collab-edit |
| Ctrl+Alt+0 normal text, Ctrl+Alt+1-6 headings | Have | editor.ts | H | - | collab-edit |
| Ctrl+] / Ctrl+[ indent | Have | editor.ts | M | - | collab-edit |
| Ctrl+Shift+L / E / R / J align | Have | editor.ts | M | - | collab-edit |
| Ctrl+Shift+7 / 8 / 9 lists | Have | editor.ts | H | - | collab-edit |
| Ctrl+Alt+Enter insert checkbox (toggle checked) | Have | editor.ts | L | - | collab-edit |
| Ctrl+Shift+Up / Down move paragraph | Have | editor.ts | L | - | collab-edit |
| Ctrl+Backspace / Ctrl+Delete delete word | Have | editor.ts deleteWord | H | - | collab-edit |
| Ctrl+Left / Right word jump, Ctrl+Up / Down paragraph | Have | editor.ts | H | - | collab-edit |
| Home / End / Ctrl+Home / Ctrl+End / PageUp / PageDown (+Shift) | Have | editor.ts | H | - | collab-edit |
| Ctrl+Alt+N/P then H (next/previous heading) and 1-6 | Have | Ctrl+Alt+N or P, then H or 1-6, moves the caret to the next or previous heading | M | - | collab-edit |
| Ctrl+Alt+N/P then L, I, O, K, B, M, C, G (lists, items, links, bookmarks, comments, image, misspellings) | Partial | Ctrl+Alt+N or P, then O list, I list item, L link, B bookmark, C comment, or G image. Misspellings stay on Ctrl+' and Ctrl+;. the current Google list does not use K or M for those jumps | L | - | collab-edit |
| Ctrl+Alt+Shift+T / D table navigation chords | Have | Ctrl+Alt+Shift+T, then S or D, jumps to the start or end of the table. I and K are the column, J and L the row, B and V the next and previous column, M and G the next and previous row, and E leaves the table | L | - | collab-edit |
| Tab / Shift+Tab move between table cells | Have | editor.ts | H | - | collab-edit |
| Ctrl+Alt+O, Ctrl+Alt+Shift+O header and footer move / edit | Have | Ctrl+Alt+O opens the header and Ctrl+Alt+Shift+O opens the footer | L | - | collab-edit |
| Alt+F / E / V / I / O / T / N / H open menus (Chrome) | Have | Alt+F/E/V/I/O/T/N/H open File, Edit, View, Insert, Format, Tools, Extensions, Help | M | - | collab-edit |
| Ctrl+Shift+X context menu | Have | Ctrl+Shift+X and Shift+F10 open the context menu at the caret | L | - | collab-edit |
| Comment card J / K / R / E / U | Have | J/K move, R reply, E edit, U resolve | L | - | collab-edit |
| Ctrl+Alt+Y image alt text | Have | Ctrl+Alt+Y opens Alt text for the image at the caret. The context menu still offers it | L | - | collab-edit |

## Comments, suggestions, mentions

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Add comment on a selection | Have | Insert > Comment, toolbar, Ctrl+Alt+M | H | - | collab-edit |
| Reply to a comment | Have | chrome.ts | H | - | collab-edit |
| Resolve / reopen | Partial | Present; on p2p only the owner resolves (p2p/src/docs-hub.ts:22) | M | S | collab-edit |
| Edit / delete own comment | Have | Card menu Edit and Delete, author only | M | - | collab-edit |
| @mention people in comments | Have | chrome.ts ProvenPerson suggestions | M | - | collab-edit |
| Assign comment (action item) | Have | Assign on a comment card names a person, and the card shows "Assigned to". Clearing the name removes it | M | - | collab-edit |
| Emoji reactions on comments | Have | A comment card has thumbs-up, heart, party, and eyes. Clicking one toggles that reaction for you | L | - | collab-edit |
| Comment history / show all comments panel | Have | Side list of open comments, plus Show resolved to bring resolved comments back | M | - | collab-edit |
| Notifications for comments and mentions | Missing | No email or push notifications | M | L | collab-edit |
| Suggesting mode (tracked insert/delete) | Have | Suggestion ops plus accept/reject cards | H | - | collab-edit |
| Accept / reject all suggestions | Have | Tools > Review suggested edits | M | - | collab-edit |
| Preview accept all / reject all | Have | Tools > Review suggested edits > Preview accept all or Preview reject all shows the result. Apply keeps it and Back returns to the suggestions | L | - | collab-edit |
| Suggested formatting changes | Partial | Text edits tracked; formatting suggestions limited | L | M | collab-edit |

## Version history and sharing

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Version list with authors and timestamps | Have | History panel (main.ts) | H | - | collab-edit |
| Preview a version | Have | History panel | H | - | collab-edit |
| Restore this version | Have | History panel | H | - | collab-edit |
| Named versions / "only show named versions" | Have | A version can be named, and Version history has Only show named versions | L | - | collab-edit |
| Make a copy of a version | Have | While previewing a version, Make a copy opens a new document with that version's text | L | - | collab-edit |
| Show changes highlighted in a version | Have | Previewing a version highlights text added since the previous version, on the page. Compare versions still shows the word diff | M | - | collab-edit |
| Share link with Viewer / Commenter / Editor roles | Missing | Excluded here: separate per-person roles design | H | L | collab-edit |
| General access (restricted / anyone with link) | Partial | Link sharing and private/public datasets in ProvenStorage | H | M | filecoin-folders/Gelato |
| Copy link | Have | openShare copies a clean link (main.ts:1257) | H | - | collab-edit |
| Transfer ownership / owner controls (disable download, copy, print) | Missing | Not offered | L | M | collab-edit |
| Presence (avatars, colored carets, follow user) | Have | Avatars and remote carets; no click-to-follow | H | - | collab-edit |

## Import and export

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Import .docx | Have | importFile (main.ts:1178) | H | - | collab-edit |
| Import .odt | Missing | In progress (top six) | M | - | collab-edit |
| Import .rtf / .txt / .html / .md / .pdf (OCR) | Partial | .md, .html, plain text yes; no .rtf or .pdf | L | M | collab-edit |
| Export formats | Have | pspen, docx, odt, pdf, html, md, txt, rtf, epub | H | - | collab-edit |
| Paste from Word / web with formatting | Have | HTML paste keeps bold, italic, underline, strike, color, font, size, highlight, links, headings, lists, and tables. Word `<font>` tags, heading classes, highlight, and mso-list markers are included | M | - | collab-edit |

## Offline, mobile web, accessibility

| Google Docs feature | Status | Notes | Impact | Effort | Owner |
|---|---|---|---|---|---|
| Edit offline, sync on reconnect | Partial | IndexedDB op queue (src/client/offline.ts) and offline chip; first load needs network (no service worker) | M | M | collab-edit |
| Offline indicator | Have | Offline chip (src/shared/offline.ts) | M | - | collab-edit |
| Mobile web editing (touch caret, selection handles) | Have | Touch selection, long-press, handles, selection bar | H | - | collab-edit |
| Mobile menus | Have | More overflow, toolbar overflow | M | - | collab-edit |
| Mobile phone reflow / print layout toggle | Have | Phone reflow | M | - | collab-edit |
| Screen reader reads document content | Have | Offscreen #sr-mirror stays in sync with the canvas document, caret, and selection | H | - | collab-edit |
| Live region announcements (format applied, comment added) | Have | #sr-live announces Bold, Heading 2, the screen-reader toggle, and Comment added | M | - | collab-edit |
| Keyboard-only menu navigation (arrow keys in menus) | Have | ArrowUp/Down move, Right/Left open and close submenus, Enter runs the item, Escape closes | M | - | collab-edit |
| High contrast / zoom without layout break | Partial | Zoom works; no high-contrast check | L | S | collab-edit |
