# Kapten

A Herdr window for running coding agents on several machines. On the left, one sidebar
stacks a usage meter and four sections that fold to their headings: Spaces, Agents
(with past sessions and the folder each agent works in now), Files (the focused agent's
folder) and Changes (that folder's Git status, VS Code style). On the right, the active tab's
terminals sit on a rounded sheet; one Diff panel and one Editor column open beside them when
needed, and Claude Code plans open in the editor with a review section under it.

![Kapten](preview.png)

## What you see

Left to right: the sidebar (268 px, `chrome` background), then the work column.

**Sidebar**, top to bottom:
- Top bar, 46 px (shipped `sheet-side`, part `top`): search or run, the sidebar button. Drags the window.
- Usage meter, 62 px: Claude's weekly limit as a bar with its percentage and when it was read.
- Four sections in one column with 1 px `border` dividers that turn `accent` on hover. Each
  heading has a chevron; a click folds the section to its heading (32 px, Agents 37 px).
  - **Spaces** (weight 1): spaces grouped by machine, each with its mark (dot or letter).
  - **Agents** (weight 1, count in the heading): each agent with its status, title, time and,
    when its shell moved into a subfolder, a dim `› sub/folder` chip (11.5 px, up to 110 px).
    Below, the space's past Claude sessions, with archive and delete.
  - **Files** (weight 1): the folder tree of the focused agent's folder, with file-type icons
    and Git marks; the header names the folder.
  - **Changes** (weight 0.7): "Changes N", the repo's name and a refresh button; then
    "Staged Changes" and "Changes" groups. Each row: file icon, name, dim folder, and its mark
    at the right: M (`blocked` color), A or U (`ansi2`), D or ! (`ansi1`).
- Footer, 32 px (`kapten-side`, part `foot`, its copy of the shipped one): machine and settings.

**Work column**:
- Tab bar, 46 px: the space's tabs, + menu, Editor and Git buttons, window buttons
  (the layout hides the system title bar). Drags the window.
- The sheet: a row with 11 px rounded corners (`background`), 8 px from the window's right and
  bottom edges. In it, left to right:
  - The active tab's panes, each with a 32 px header (`sheet-pane`); the focused pane has a
    1 px `accent` border.
  - **Diff** (hidden until used, weight 1, min 360): a header with "Uncommitted changes", the
    repo, "N / M viewed", Unified/Split, Whole file and ×; the file list on the left; the diff
    on the right.
  - **Editor** column (hidden until used, weight 1, min 320): file tabs, Edit/Find/Save, the
    text or its Markdown preview. Under it, the plan review section (240 px, hidden unless a
    plan waits).
  - Git panel (hidden, 368 px).

## How it behaves

- **Agents**: an agent's status (working, blocked, done, idle) shows as in Herdr's sidebar:
  the theme's `working`, `blocked`, `done` and `idle` colors; blocked and done ones need you.
  Clicking an agent focuses it.
- **Where an agent works**: Claude Code's statusline labels its terminal `herdr.cwd=<folder>`
  when its shell `cd`s away from the project folder, and "" when it comes back. The agent row
  shows the chip, Files shows that folder.
- **Files follows focus**: the focused terminal's folder, its agent's working folder if it has
  one. While a program runs in the terminal (a build), Files keeps the folder the shell had,
  so a build that changes folders doesn't make the tree jump.
- **Changes**: read with `git status --porcelain=v1 -z --no-renames` every 3 s (15 s while
  folded), only while the window is active. Click a row: its diff opens in the Diff panel.
  Hover a row: open the file in the editor, stage (`git add`) or unstage
  (`git restore --staged`). Hover a group: stage all (`git add -A`) or unstage all (`git reset`).
- **Diff panel**: every diff request (Changes, the Git panel, the Files menu, the editor's
  History) opens here instead of splitting the tab. × hides it.
- **Editor**: one for the whole window; it hides itself when its last file closes. Long lines
  scroll sideways by default. The preview's font, size and width come from the layout's options.
- **Plan review**: when Claude asks to leave plan mode, a hook labels its terminal
  `herdr.plan=<time>:<file>`. The plan opens in the editor and the review section shows
  under it. Selecting text asks for a comment (a popup by the pointer); comments are lit in
  the preview. Buttons: Feedback (types the comments into Claude), Approve - manual and
  Approve - auto (answer Claude's menu).
- **Keys**: Ctrl+P Go to File, Alt+E editor, Alt+G Git panel, Alt+Shift+U usage,
  Alt+Shift+Z undo in Files; the editor has VS Code-like keys.
- **Settings → Look**: Pane gaps (off/4/8/12), Sidebar button (rail/hide), Space marks
  (color/letter), Helpers (show/folded), Editor preview font (Interface, Segoe UI, Georgia,
  Geist Mono, JetBrains Mono), text size (13–18) and width (820/1000/1200/full).

## Built from

- `layouts/kapten.json`: root row (`titlebar: none`, `terminal_padding: [6, 18]`,
  `link_handlers: ["kapten-links"]`) → `sidebar` column (top, `usage-side`, `sidebar-lists`
  column with `spaces`, `agents`, `files`, `scm`, footer) and `work` column (`tabs`,
  `work-body` row → `sheet` row with `main` (tab block), `diff`, `editor` column
  (`editor-body`, `kapten-plan-review`), `panel` column).
- Mods: `kapten-side` (props `part`: `spaces` | `agents`), `kapten-files` (props `bare`),
  `kapten-changes`, `kapten-usage` (props `role: side`), `kapten-tabs`, `kapten-diff` and
  `kapten-editor` (props `global: true`: one for the window), `kapten-plan-review`,
  `kapten-git`, `kapten-go-to-file`, `kapten-search`, `kapten-links`. Shipped: `sheet-side`,
  `sheet-pane`, `workspace-chrome` icons.
- Shared state: `<mod>.open` requests (`kapten-editor.open`, `kapten-diff.open`: the
  requester sets them with the focused tab and shows the block with `layout.show`),
  `sidebar.sections` (folded sections' sizes), `kapten-plan-review.pending` and `.comments`.
- Commands: `layout.show`, `layout.hide`, `layout.resize` (folding), `pane.focus`,
  `agent.focus`, `mod.open`.
- Programs: `git`, `rg`, `sh`, `python3` (sessions), `hc label | keys | send | read`, `gh`.
- `extras/claude-code`: `statusline.mjs` (usage cache, `herdr.cwd` label) and
  `herdr-plan-ready.sh` (PreToolUse hook on ExitPlanMode).

## Watch out

- Mods can't import across folders: `section.js`, `icons.js` and `icon-map.js` are copies.
- A terminal's `cwd` is its foreground program's; a build can switch it many
  times a second. Only take a new folder while the shell is in front.
- A section folds by `layout.resize` to its heading's px; a `min` above the heading height
  stops it, so each section's `min` is its heading height.
- `svg()` tints icons; file-type icons need `image()`.
- `herdr-app check` writes `gpui-kit.d.ts` and `jsconfig.json` into each mod folder.
- Herdr adds a mod with link rules (`kapten-links`) to every personal layout.
- Layout options take two to six fixed choices, so preview fonts and sizes are a short list.
