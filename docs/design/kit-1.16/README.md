# Files that come with DESIGN.md 1.16

Copy them over the files of the same name in the repository. Made from the branch last-round at 2eaee39. Changed: tokens.css, theme.css, motion.css, check-design.mjs. Unchanged and not here: states.css, index.css, print.css.

- New per hospital colour: `side` (dark menu). New for all: `online`, `badge`, `badge-ink`, `chart-cash`, `chart-mtn`, `chart-orange`, `text-xs`, `text-input`, `h-header`, `h-menu-item`, `w-queue`, `w-notes`, `w-toast`, `animate-notes`, `animate-toast`.
- Removed: `h-strip`, `min-h-strip` and `w-menu-sm`. Search the code for them, because Tailwind stays silent about a class that does not exist.
- Checked: `node scripts/check-design.mjs` finds no problem on that branch, so every text colour is readable in all six hospital colours. The app itself was not run with these files.
