# Kapten

A Herdr layout for running coding agents across machines. Its sidebar holds your spaces, your
agents (with their past sessions and where each one works now), the files of the agent you
look at, and that folder's Git changes, VS Code style. A click on a change shows its diff in
one Diff panel beside the terminals; files open in one editor for the whole window. A second,
static Files panel on the right (the tab bar's Files button) keeps showing the space's own
folder wherever the agent goes. Claude
Code plans open there for review: comment on lines, then approve or send feedback. The editor
finds symbols (Ctrl+P, then `@` or `#`), references (Shift+F12) and definitions (F12, Ctrl+click)
in C# and TypeScript, with language servers kept running on the code's machine.

![Kapten](preview.png)

Built for Herdr 0.1.21. Based on Herdr's `main` layout and on
[Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools); see NOTICE.

## What it needs

- **Herdr app** 0.1.21 or newer.
- On every machine your spaces are on (this computer and any added with `hc machine`):
  `git`, `sh`, [`rg` (ripgrep)](https://github.com/BurntSushi/ripgrep) for Go to File and
  Search, and `python3` (or `python`) for the agents' past sessions.
- For the usage meter, the agent's working folder and plan review: **Claude Code** with the
  files in `extras/claude-code` (below), plus `node` and `hc` on that machine.
  Without them those parts stay empty; the rest works.
- For code navigation, on the machines where your code is: universal-ctags, `cs-symbols`
  (built from `extras/tools`, needs the .NET SDK), `lsp-bridge` (needs Node) and the language
  servers `csharp-ls` and `typescript-language-server`. `extras/install-tools.sh` sets them up
  (below). Without them the editor works; those keys say what is missing.
- For Mermaid diagrams in the Markdown preview, on the computer running Herdr: `node` and a
  Chromium-family browser (Edge, Chrome, Chromium, Brave or Vivaldi; Windows always has Edge).
  Mermaid itself is bundled. Without a browser, Mermaid's command line (`mmdc`) is used if you
  installed it; Kapten never installs it. With neither, the preview shows the diagram's code.

Installing the layout does not install any program: Herdr copies files into its own folder,
and these programs belong on the machines your spaces are on, which may be other computers.

Where code navigation runs, set up by `setup.sh`:

| The machine with the code | ripgrep, ctags | cs-symbols (C#) | F12, Shift+F12 (lsp-bridge) |
|---|---|---|---|
| Linux x86_64, ARM64 | downloaded | built (.NET SDK) | yes (Node) |
| macOS, Apple silicon or Intel | Homebrew, else downloaded | built (.NET SDK) | yes (Node) |
| Windows (`extras\install-tools.ps1`) | downloaded | built (.NET SDK) | yes (Node) |
| WSL on Windows | as Linux | as Linux | yes |

The layout itself works wherever the Herdr app does; this table is only about where your code
is. Downloads are checked against the SHA-256 GitHub records for them. Other systems: install
ripgrep and universal-ctags yourself.

## What it does on your machines

The mods are trusted code, like every Herdr mod. They:

- run `git` (status, diff, stage, unstage, commit and the Git panel's other actions), `rg`,
  `sh`, `find`, `stat`, `python3` and `gh` on the space's machine;
- open files and folders in other apps when you ask (`open`, `xdg-open`, PowerShell);
- read `~/.claude` on the space's machine (past Claude sessions, the usage the statusline
  writes) and can archive or delete a past session when you ask;
- label terminals and type into an agent's terminal with `hc` (plan review's Approve and
  Feedback buttons answer Claude's plan prompt);
- for code navigation, run `ctags` and `cs-symbols` (keeping a project's symbol index in
  `~/.cache/symbol-index`), and `lsp-bridge`, which starts itself in the background through
  `hc run` (a terminal named `lsp-bridge`, not shown in Herdr) and starts `csharp-ls` /
  `typescript-language-server` for a project on the first question about it. A C# server holds
  the whole solution in memory (about 0.7 GB for a large one); servers stop after 15 idle
  minutes, the bridge after 30. Its log is `~/.cache/lsp-bridge/bridge.log`;
- read and write files anywhere you browse to in Files and the editor.

No mod fetches anything from the network (`extras/install-tools.sh` does, when you run it).

## Install

One command sets every part up, and running it again updates them. On the computer that runs
the Herdr app (Git Bash on Windows), in this folder:

```sh
sh setup.sh --check                 # what is there and what would change; changes nothing
sh setup.sh --switch                # install, then switch the window to Kapten
sh setup.sh --on devbox --on vps    # also set up other machines your spaces are on
```

It installs the layout and the `kapten-*` mods into the Herdr home, adds Kapten's keys to
yours (a key you already use stays yours: it lists them), checks every mod, sets up the code
tools (`extras/install-tools.sh`) and the Claude Code extras (below). `--on <machine>` does the
last two on a machine added to herdr-core, from here, through `hc exec`. What it replaces is
kept: Herdr files in `.kapten-backup/<time>/` in the Herdr home, Claude Code files beside
themselves (`*.kapten-bak-<time>`). It never deletes anything, and leaves your own Claude Code
`statusLine` in place (it says how to chain Kapten's). Options: `--app` (Herdr parts only),
`--machine` (tools and Claude Code only), `--no-claude`.

### By hand

1. Copy `layouts/kapten.json` and `layouts/kapten.svg` into `~/.config/herdr-app/layouts/`,
   and every folder in `mods/` into `~/.config/herdr-app/mods/`. Don't overwrite anything:
   if a name is taken, rename the new one and every reference to it.
2. Merge `keys.json` into `~/.config/herdr-app/keys.json`: add its sections and keys. If you
   already use one of the keys, choose which one wins.
3. Check every mod:
   ```sh
   for m in ~/.config/herdr-app/mods/kapten-*; do herdr-app check "$m"; done
   ```
4. Switch to it: `herdr-app do layout.switch --name kapten` (or Ctrl+Shift+L).
   Your own layout stays as it was; Ctrl+Shift+L switches back.

Herdr adds `kapten-links` (it opens file links from terminals in Kapten's editor) to your
other personal layouts too, the first time it sees it. Remove it from their
`link_handlers` if you don't want that.

To remove Kapten, delete `layouts/kapten.json`, `layouts/kapten.svg`, the `mods/kapten-*`
folders and the `layout:kapten` and `mod:kapten-*` sections of `keys.json`.

### Code navigation tools (on each machine where your code is)

`setup.sh` runs this for you (here, and with `--on` elsewhere). By hand, copy or clone this
folder to that machine and run, there:

```sh
sh extras/install-tools.sh --check   # what is there, what is missing
sh extras/install-tools.sh           # install what is missing, in ~/.local (no sudo)
```

It installs ripgrep and universal-ctags (see the table above), builds `cs-symbols` and installs
`csharp-ls` where the .NET SDK is, installs `lsp-bridge` where Node is, and
`typescript-language-server` with TypeScript 6 where npm is. What a machine lacks the tools for
is skipped and said; `cs-symbols` and `lsp-bridge` are updated when this package has newer ones.
On Windows, `setup.sh` (in Git Bash) runs `extras\install-tools.ps1`, which can also be run on
its own: `pwsh -File extras\install-tools.ps1 [-Check] [-SkipServers]` (`-SkipServers` leaves
`csharp-ls` and `typescript-language-server`, which are global installs, alone). On a fresh machine it takes about a
minute.

### Claude Code extras (on each machine where agents run)

```sh
mkdir -p ~/.claude/statusline ~/.claude/hooks
cp extras/claude-code/statusline.mjs ~/.claude/statusline/limits.mjs
cp extras/claude-code/herdr-plan-ready.sh ~/.claude/hooks/herdr-plan-ready.sh
```

Then merge `extras/claude-code/settings.snippet.json` into `~/.claude/settings.json`. It
replaces your `statusLine`; if you already have one, keep yours and run `limits.mjs` from it
with the same input. The statusline:

- writes your 5-hour and weekly limits to `~/.claude/statusline/.usage-cache.json` for the
  usage meter, and shows "week N%";
- labels the agent's Herdr terminal `herdr.cwd=<folder>` when Claude's shell moves to another
  folder, so the sidebar and Files follow it.

The hook runs when Claude asks to leave plan mode. It labels the terminal
`herdr.plan=<time>:<plan file>` and exits without deciding anything, so Claude's own menu
still comes up (also outside Herdr).

## Keys

| Key | What it does |
|---|---|
| Ctrl+P | Go to File |
| Alt+E | Show or hide the editor |
| Alt+G | Show or hide the Git panel |
| Alt+Shift+U | Agent usage |
| Alt+Shift+Z | Undo the last move or rename in Files |
| Ctrl+P, then `@` / `#` | Go to a symbol in the open file / in the project |

In the editor:

| Key | What it does |
|---|---|
| F12, Ctrl+click | Go to the definition of the name at the cursor |
| Shift+F12 | Every reference to the name at the cursor |

The first F12 or Shift+F12 in a project waits while its language server loads the project
(C#: up to a minute; TypeScript: about ten seconds); later ones answer at once. Answers are
for the file as saved.

The editor, Files, Search and Go to File have more keys in `keys.json` (`mod:kapten-*`
sections): Ctrl+S, Ctrl+F, Ctrl+W and the rest, as in VS Code. Files follows the editor: the
file you switch to is opened up to in the tree.

Go to File also lists files git ignores (a repo's local specs or notes), but not build or
dependency output (node_modules, bin, obj, dist, ...). Its Refresh button, or Ctrl+R / F5 in
its field, lists the files again.

### Two Files panels

- **Files** in the sidebar shows where the agent you look at works now, and moves with it from
  worktree to worktree. Changes, under it, is the same mod (`kapten-files`, props
  `part: "changes"`), so the two always show the same folder. Below the uncommitted groups,
  **Committed** lists the files the branch has committed since it left the default branch (or
  the feature branch it was built on, for a stacked branch), so an agent's work stays in reach
  after it commits: a click opens the file in the editor, and
  Open Changes (on hover) shows its diff over the whole branch.
- **Project Files** (`kapten-project-files`), on the right with the Git panel, opens from the
  tab bar's Files button. It shows the space's own folder and stays there: the agent, the focus
  and the editor never move it. A click opens the file in the editor, as from Files; Go to File
  and its `#` symbols keep following the sidebar's Files.

### The editor

- **Breadcrumb** above the text: the file's path, then the namespace, class and member the
  cursor is in. A folder reveals the file in Files; the file's name drops down its whole
  outline; a symbol drops down its siblings; a `›` after the last one, what is inside it.
  Up/Down and Enter choose, Esc closes. It needs `cs-symbols` (C#) or ctags (the rest) on the
  file's machine; without them it shows the path.
- **Split**: the two buttons after Save (or Ctrl+\) show the file on a second side, to the right
  or below, in a view of its own (cursor, scroll) that follows every edit made in either. Split
  already, the buttons turn the two sides. A tab's menu also has Open to the Side, and Split
  Right / Down to move a tab across. Two sides at most; the second view of a file is not kept
  across restarts. Closing a file on one side while it is open on the other keeps it open there.
- **Refresh** (after Save) reads the file again from disk; nothing watches files. With no
  unsaved edits the editor takes what is on disk; with some, it says the file changed instead of
  replacing them. The preview's images are read again and failed diagrams drawn again.
- **Mermaid**: a ` ```mermaid ` block in Markdown shows as its diagram in the preview, with a
  Diagram | Code switch above it. Diagrams are drawn on this computer (even for files on other
  machines) and kept per text and light/dark theme; one being typed is redrawn after a short
  pause. Labels are plain text: formatting inside a label (bold, links) is not drawn. A diagram
  with a mistake shows Mermaid's error and its code.

## Settings

Settings → Look shows Kapten's options while it is the layout shown: pane gaps, the sidebar
button (rail or hide), space marks, helpers, and the editor preview's font, text size and width.

## License

Apache License 2.0 (LICENSE). Kapten includes modified copies of Herdr and Herdr Power Tools
files (Apache 2.0) and the Material Icon Theme icons (MIT); see NOTICE.
