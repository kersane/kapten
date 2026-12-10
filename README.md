# Kapten

A Herdr layout for running coding agents across machines. Its sidebar holds your spaces, your
agents (with their past sessions and where each one works now), the files of the agent you
look at, and that folder's Git changes, VS Code style. A click on a change shows its diff in
one Diff panel beside the terminals; files open in one editor for the whole window. Claude
Code plans open there for review: comment on lines, then approve or send feedback.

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

## What it does on your machines

The mods are trusted code, like every Herdr mod. They:

- run `git` (status, diff, stage, unstage, commit and the Git panel's other actions), `rg`,
  `sh`, `find`, `stat`, `python3` and `gh` on the space's machine;
- open files and folders in other apps when you ask (`open`, `xdg-open`, PowerShell);
- read `~/.claude` on the space's machine (past Claude sessions, the usage the statusline
  writes) and can archive or delete a past session when you ask;
- label terminals and type into an agent's terminal with `hc` (plan review's Approve and
  Feedback buttons answer Claude's plan prompt);
- read and write files anywhere you browse to in Files and the editor.

No mod fetches anything from the network.

## Install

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

The editor, Files, Search and Go to File have their own keys in `keys.json`
(`mod:kapten-*` sections): Ctrl+S, Ctrl+F, Ctrl+W and the rest, as in VS Code.

## Settings

Settings → Look shows Kapten's options while it is the layout shown: pane gaps, the sidebar
button (rail or hide), space marks, helpers, and the editor preview's font, text size and width.

## License

Apache License 2.0 (LICENSE). Kapten includes modified copies of Herdr and Herdr Power Tools
files (Apache 2.0) and the Material Icon Theme icons (MIT); see NOTICE.
