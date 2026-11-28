# Fi → Tre rename (collab-edit)

FiPen → TrePen, FiGrid → TreGrid, FiPerson → TrePerson, FiFolders → TreFolders. Imports now use `treperson` and
`@trefolders/sponsored-client`; the pinned `filecoin-folders` commit in `package.json` points at the rename.

Kept so old files, links and other tabs keep working: `.fipen` / `.figrid` files and the
`/FiPen`, `/FiGrid` folders (still opened and listed; new saves write `.trepen` / `.tregrid` into `/TrePen` and `/TreGrid`), `fifolders:*` / `fipen:*` / `fiperson:*`
localStorage keys, the `fifolders-ops` channel, the `?fifolders=1` embed parameter, the `data-figrid-*` clipboard
attributes, and `/fipen`, `/figrid` host path prefixes (alongside the new `/trepen`, `/tregrid`).

The new pin also needs `@filoz/keysmith` and `filecoin-encryption-envelope` (used by `fil-folders/private`), so they are now direct
dependencies here; without them the `fil-folders` build in `scripts/install-fil-folders.mjs` fails to type-check.
