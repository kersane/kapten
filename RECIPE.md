# Kapten

A Herdr window for running coding agents on several machines. On the left, one sidebar
stacks a usage meter and four sections that fold to their headings: Spaces, Agents
(with past sessions and the folder each agent works in now), Files (the focused agent's
folder) and Changes (that folder's Git status, VS Code style). On the right, the active tab's
terminals sit on a rounded sheet; one Diff panel and one Editor column open beside them when
needed, and Claude Code plans open in the editor with a review section under it. A second,
static Files panel on the right shows the space's own folder.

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
    A click resumes one (`claude --resume`) in a new tab. A session whose folder is gone (a removed
    worktree, or a transcript copied from another machine) resumes in an existing folder whose
    Claude project folder is the transcript's (worktrees sharing one session folder by a link),
    the one used last; with none, a warning says so instead of starting a shell in a missing folder.
  - **Files** (weight 1): the folder tree of the focused agent's folder, with file-type icons
    and Git marks; the header names the folder.
  - **Changes** (weight 0.7): "Changes N", the repo's name and a refresh button; then
    "Staged Changes", "Changes" and "Committed since origin/main" (the branch's base) groups.
    Each row: file icon, name, dim folder, and its mark at the right: M (`blocked` color),
    A or U (`ansi2`), D or ! (`ansi1`).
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
  - Right panel (hidden, 368 px), a stack: Project Files (the tab bar's Files button) or the
    Git panel (Git button). Project Files has the Files header (32 px, "Files", the folder's
    name, reveal and search buttons) and the same tree.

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
- **Project Files**: the folder the active space's first terminal was in when first seen, else
  the space's `folder` until a terminal shows up; the terminal's folder is kept until the mod
  reloads, so agents, focus and the editor never move it. A click opens the file in the editor; it doesn't reveal the editor's file and
  doesn't tell Go to File where it is.
- **Changes**: the folder Files shows (shared `kapten-files.where`), read with `git status --porcelain=v2 --branch -z --no-renames` every 3 s (15 s while
  folded), only while the window is active. Click a row: its diff opens in the Diff panel.
  Hover a row: open the file in the editor, stage (`git add`) or unstage
  (`git restore --staged`). Hover a group: stage all (`git add -A`) or unstage all (`git reset`).
  **Committed** lists what the branch has committed since it left the default branch
  (`git merge-base <base> HEAD`, then `git diff --name-status -z --no-renames`; base:
  `origin/HEAD`, else origin/main, origin/master, main, master). A stacked branch is measured
  from the branch it was built on instead: the local or origin branch nearest HEAD on HEAD's
  first-parent line since that merge-base (`git rev-list --first-parent`, `git for-each-ref
  --merged HEAD`), skipping its own branch, its upstream and `*/HEAD`; first-parent only, so a
  branch merged into this one is never taken for its start. It is read again when HEAD moves
  (the status's `branch.oid`), on Refresh and once a minute. A click opens the file in the
  editor, to read it or preview it; a deleted file opens its diff. Hover: Open Changes shows the
  file's diff over the whole branch (`kapten-diff` source `compare`, base → HEAD). It stays empty
  on the default branch itself.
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
- **Symbols**: in Go to File, `@` lists the editor's file's symbols (nested, in file order) and
  `#` searches the project's. Ranked once
  typing pauses for 300 ms. Rows: kind, name with the matched letters lit, signature, class,
  file:line; Enter opens the editor at the symbol.
- **Go to File's list**: `rg --files --hidden` (no `.git`), merged with a second
  `rg --no-ignore-vcs` that skips build and dependency folders (node_modules, bin, obj, dist,
  build, out, target, vendor, .vs, TestResults, caches, venvs, ...), so folders a repo keeps out of
  git on purpose (local specs, notes) are listed while build output isn't. A Refresh button in
  the popup's header, and Ctrl+R / F5 in its field, lists the files again (or reads the
  symbols again in `@` / `#`), keeping what is typed.
- **References and definitions**: Shift+F12 in the editor opens a popup of every reference to
  the name at the cursor, grouped by file, each line's text with the name lit; F12 or
  Ctrl+click goes to the definition (one: opened at once; several: the popup). While a
  project's language server loads, the popup says so and counts seconds.
- **Files follows the editor**: the file made active is opened up to in the tree, lit and
  scrolled to, without taking the keyboard.
- **Breadcrumb**: a 24 px bar above the text, 11.5 px: path › namespace › class › member at the
  cursor (types `ansi3`, callables `ansi5`). Dropdowns at the pointer: siblings of a symbol,
  the file's whole outline from its name, the inside of the last symbol from a trailing `›`.
- **Split**: split right / down buttons (the `pane` mod's icons) after Save; with one side they
  show the file on a second side in a twin tab with its own buffer, kept the same as the file's
  tab both ways; with two, they turn the sides. Closing the file's tab while its twin shows it
  moves the file's tab (text, unsaved edits) into the twin's place and the twin goes, with no
  prompt: the file stays open on the other side, as in VS Code.
- **Refresh**: a button after Save (the `refresh` icon) reads the file again from its machine;
  nothing watches files. No unsaved edits: the disk's text is taken. Edits: the "changed on
  disk" notice. The preview's images are read again and failed diagrams retried.
- **Mermaid**: in the Markdown preview each ```` ```mermaid ```` fence is a block of its own: a
  Diagram | Code switch (20 px buttons, 11.5 px), then the diagram as a PNG at most the
  preview's width, or its code. A diagram being typed keeps its last picture at half opacity
  with "Drawing the diagram…" until it is redrawn, 700 ms after the text stops changing. An
  error shows "Mermaid: <the parser's message>" and the code; with no browser and no `mmdc`, a
  note naming both and the code.
- **Settings → Look**: Pane gaps (off/4/8/12), Sidebar button (rail/hide), Space marks
  (color/letter), Helpers (show/folded), Editor preview font (Interface, Segoe UI, Georgia,
  Geist Mono, JetBrains Mono), text size (13–18) and width (820/1000/1200/full).

## Built from

- `layouts/kapten.json`: root row (`titlebar: none`, `terminal_padding: [6, 18]`,
  `link_handlers: ["kapten-links"]`) → `sidebar` column (top, `usage-side`, `sidebar-lists`
  column with `spaces`, `agents`, `kapten-files`, `scm`, footer) and `work` column (`tabs`,
  `work-body` row → `sheet` row with `main` (tab block), `diff`, `editor` column
  (`editor-body`, `kapten-plan-review`), `panel` column → `panel-body` stack with `files`
  (`kapten-project-files`) and `changes` (`kapten-git`)).
- Mods: `kapten-side` (props `part`: `spaces` | `agents` | `foot`), `kapten-files` (props
  `bare`; with `part: "changes"` the Changes view, `changes.js`), `kapten-project-files`,
  `kapten-usage` (props `role: side`), `kapten-tabs`, `kapten-diff` and
  `kapten-editor` (props `global: true`: one for the window), `kapten-plan-review`,
  `kapten-git`, `kapten-go-to-file` (with `symbols.js`), `kapten-search`, `kapten-links`,
  `kapten-references` (popup). Shipped: `sheet-side`, `sheet-pane`, `workspace-chrome` icons.
- Shared state: `<mod>.open` requests (`kapten-editor.open`, `kapten-diff.open`: the
  requester sets them with the focused tab and shows the block with `layout.show`),
  `sidebar.sections` (folded sections' sizes), `kapten-plan-review.pending` and `.comments`.
- Commands: `layout.show`, `layout.hide`, `layout.resize` (folding), `pane.focus`,
  `agent.focus`, `mod.open`.
- Programs: `git`, `rg`, `sh`, `python3` (sessions), `hc label | keys | send | read`, `gh`;
  for code navigation `ctags`, `cs-symbols`, `lsp-bridge` (`extras/tools`; set up by
  `extras/install-tools.sh` on each machine with code).
- `lsp-bridge`: `lsp-bridge query '<json>'` asks; the first question starts the bridge with
  `hc run --bg --no-parent --rm --name lsp-bridge` and the bridge starts `csharp-ls` (nearest
  .slnx/.sln) or `typescript-language-server` (nearest tsconfig.json) per project.
- `extras/install-tools.sh` (Linux x86_64/ARM64, macOS: Homebrew first) and
  `extras/install-tools.ps1` (Windows: ripgrep, ctags-win32 6.2, cs-symbols win-x64/arm64 with
  launchers for PowerShell and for Git's sh; lsp-bridge with the same two launchers, csharp-ls,
  typescript-language-server).
- `setup.sh`: the one setup: Herdr parts into the Herdr home (`HERDR_APP_HOME`), keys merged
  without replacing the person's, `extras/install-tools.sh` and the Claude Code extras here and,
  with `--on`, on other machines through `hc exec` (the parts packed into one argument).
- Mermaid: `kapten-editor/mermaid.js` splits the preview's blocks at mermaid fences and keeps
  the pictures (`data/file-editor-preview/mermaid/<hash>-<d|l>.png` in the Herdr home).
  `mermaid-render.mjs` (`node`, on the computer running Herdr) draws a batch: one headless run
  of a Chromium-family browser on a page that loads the bundled `mermaid.min.js` (Mermaid 12.3.0),
  renders each diagram to SVG, paints it on a canvas at 2× and hands the PNGs back through
  `--dump-dom`; else `mmdc` ($MERMAID_CLI, `~/.local/share/mermaid-cli`, PATH) one diagram at a
  time. `$MERMAID_BROWSER` picks the browser.
- `extras/claude-code`: `statusline.mjs` (usage cache, `herdr.cwd` label) and
  `herdr-plan-ready.sh` (PreToolUse hook on ExitPlanMode).

## Watch out

- Mods can't import across folders: `section.js`, `icons.js` and `icon-map.js` are copies.
  `kapten-project-files` is a copy of `kapten-files` with its own `location()`: keep the two
  in step.
- A space's `folder` is where it was made, not its project: a space made while another
  project's terminal had the focus keeps that project's folder. Project Files takes the first
  terminal's folder first, as Herdr's own mods take a space's repo.
- Layout ids are unique: the tab bar's Files button selects the `panel-body` child `files`, so
  the sidebar's Files block is `kapten-files`. A second node with the same id breaks the first.
- Never bring a big reply back from another machine: its answers share one connection, and a
  reply of a few MB holds every other command on that machine up until timeouts stop them.
  So a project's symbol index stays there and a search brings back at most 1,000 candidates.
- A remote `exec` ends everything its command started, even detached processes: a helper
  that must stay up is started with `hc run`.
- lsp-bridge on Windows: a named pipe (`\\.\pipe\lsp-bridge-<user>`) instead of a Unix socket;
  typescript-language-server started as `node cli.mjs` (Node won't start npm's .cmd launchers);
  paths handed back as `C:/…`; outside a git checkout the .sln search stops at the project.
- typescript-language-server answers from half a project until it has loaded: the first
  question waits for the opened file's diagnostics (it sends them only to a client that
  declares `publishDiagnostics`).
- The breadcrumb's outline: cs-symbols gives each C# symbol's end line; ctags' TypeScript
  parser gives none, so a symbol runs until the next one as deep or less begins. A
  ScrollHandle can't be made while drawing: a dropdown makes its own in init.
- A twin tab copies edits by replacing only the part that differs (common prefix and
  suffix), so the other view's cursor stays; the file's own tab saves.
- ctags' C# parser misses records and primary constructors: C# symbols come from Roslyn's
  parser (`cs-symbols`). A folder holding a bare repository answers `git rev-parse
  --is-inside-work-tree` with "false" and exit 0: test the word, not the exit.
- A terminal's `cwd` is its foreground program's; a build can switch it many
  times a second. Only take a new folder while the shell is in front.
- A section folds by `layout.resize` to its heading's px; a `min` above the heading height
  stops it, so each section's `min` is its heading height.
- `svg()` tints icons; file-type icons need `image()`.
- Mermaid's default HTML labels are `foreignObject`s, which taint the canvas: the page turns them
  off (`htmlLabels: false`), so labels are SVG text. The browser runs with its own profile
  (`--user-data-dir`), so it never joins the person's open browser. Ubuntu's snap Chromium can't
  read hidden folders: its page goes under `~/snap/chromium/common`.
- `herdr-app check` writes `gpui-kit.d.ts` and `jsconfig.json` into each mod folder.
- Herdr adds a mod with link rules (`kapten-links`) to every personal layout.
- Layout options take two to six fixed choices, so preview fonts and sizes are a short list.
