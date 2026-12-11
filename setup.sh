#!/bin/sh
# Kapten setup: every part, one command. Safe to run again (an update does the same).
#
#   sh setup.sh                 this computer: the Herdr layout, mods and keys, the code tools,
#                               and the Claude Code extras
#   sh setup.sh --on devbox     also another machine your spaces are on (`hc machine ls`), set up
#                               from here through herdr-core: its code tools and Claude Code extras
#   sh setup.sh --app           only the Herdr parts (layout, mods, keys)
#   sh setup.sh --machine       only the code tools and Claude Code extras, here
#   sh setup.sh --check         say what is there and what would change; change nothing
#   --switch                    switch the Herdr window to Kapten at the end
#   --no-claude                 leave Claude Code alone
#
# What it never does: replace a key you already use (it says which), replace your own
# statusLine in Claude Code's settings (it says how to chain it), or delete anything. What it
# replaces (an older Kapten file) is kept in <herdr home>/.kapten-backup/<time>/ or beside it.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app=true machine=true check=false switch=false claude=true ons=""
usage() { sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; }
while [ $# -gt 0 ]; do
  case "$1" in
    --app) machine=false ;;
    --machine) app=false ;;
    --check) check=true ;;
    --switch) switch=true ;;
    --no-claude) claude=false ;;
    --on) shift; [ $# -gt 0 ] || { echo "--on needs a machine name" >&2; exit 2; }; ons="$ons $1" ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done
stamp=$(date +%Y%m%d-%H%M%S)
say() { printf '%-26s %s\n' "$1" "$2"; }
has() { command -v "$1" >/dev/null 2>&1; }
$check && act=false || act=true

# A Python for the JSON merges (keys.json, Claude Code's settings.json).
py=""
for c in python3 python "py -3"; do
  if $c -c 'import json' >/dev/null 2>&1; then py=$c; break; fi
done

# ---- the Herdr app: layout, mods, keys ----------------------------------------------------
herdr_app() {
  home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
  if [ ! -d "$home" ]; then say "Herdr" "no home at $home (is the Herdr app installed here? set HERDR_APP_HOME): skipped"; return 0; fi
  back="$home/.kapten-backup/$stamp"
  # One file or folder put in place; an older, different one is kept in $back first.
  place() { # $1: path under the package, $2: path under the home
    src="$here/$1" dst="$home/$2"
    # The files `herdr-app check` writes into a mod folder are not Kapten's: they don't count.
    if [ -e "$dst" ] && diff -rq -x gpui-kit.d.ts -x herdr.d.ts -x jsconfig.json -x "*.error" "$src" "$dst" >/dev/null 2>&1; then say "$2" "up to date"; return 0; fi
    if ! $act; then say "$2" "$([ -e "$dst" ] && echo "would be updated" || echo "would be added")"; return 0; fi
    if [ -e "$dst" ]; then mkdir -p "$back/$(dirname "$2")"; mv "$dst" "$back/$2"; fi
    mkdir -p "$(dirname "$dst")"
    cp -R "$src" "$dst"
    say "$2" "$([ -e "$back/$2" ] && echo "updated (the old one is in .kapten-backup/$stamp)" || echo added)"
  }
  place layouts/kapten.json layouts/kapten.json
  place layouts/kapten.svg layouts/kapten.svg
  for m in "$here"/mods/kapten-*; do place "mods/$(basename "$m")" "mods/$(basename "$m")"; done

  # keys.json: Kapten's sections and keys added; a key already bound to something else stays.
  if [ -z "$py" ]; then say keys.json "no Python here: merge keys.json by hand"; else
    $py - "$here/keys.json" "$home/keys.json" "$act" "$back" <<'PY'
import json, os, shutil, sys
ours_path, theirs_path, act, back = sys.argv[1], sys.argv[2], sys.argv[3] == "true", sys.argv[4]
ours = json.load(open(ours_path, encoding="utf-8"))
theirs = json.load(open(theirs_path, encoding="utf-8")) if os.path.exists(theirs_path) else {}
added, clashes = 0, []
for section, binds in ours.items():
    mine = theirs.setdefault(section, {})
    for key, action in binds.items():
        if key not in mine:
            mine[key] = action; added += 1
        elif mine[key] != action:
            clashes.append(f"{section} {key}: yours is {mine[key]}, Kapten's is {action}")
if added and act:
    if os.path.exists(theirs_path):
        os.makedirs(back, exist_ok=True); shutil.copy2(theirs_path, os.path.join(back, "keys.json"))
    with open(theirs_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(theirs, indent=2, ensure_ascii=False) + "\n")
verb = "added" if act else "would be added"
print(f"{'keys.json':<26} {added} key{'s' if added != 1 else ''} {verb}" + (f"; {len(clashes)} left as yours:" if clashes else ""))
for c in clashes:
    print(f"{'':<26}   {c}")
PY
  fi

  # Each mod loads, and the layout switches when asked.
  if has herdr-app; then
    if $act; then
      bad=0
      for m in "$home"/mods/kapten-*; do herdr-app check "$m" >/dev/null 2>&1 || { bad=1; say "$(basename "$m")" "check failed: run herdr-app check $m"; }; done
      [ $bad = 0 ] && say "mods" "all pass herdr-app check"
      if $switch; then herdr-app do layout.switch --name kapten >/dev/null && say layout "switched to Kapten (Ctrl+Shift+L switches back)"; fi
    fi
  else
    say herdr-app "not on PATH here: check the mods and switch from the Herdr window"
  fi
}

# ---- Claude Code extras: usage, the agent's folder, plan review --------------------------
claude_code() {
  dir="$HOME/.claude"
  if [ ! -d "$dir" ]; then say "Claude Code" "no ~/.claude here: skipped"; return 0; fi
  put() { # $1: file under extras/claude-code, $2: where
    src="$here/extras/claude-code/$1" dst="$2"
    if [ -e "$dst" ] && cmp -s "$src" "$dst"; then say "$(basename "$dst")" "up to date"; return 0; fi
    if ! $act; then say "$(basename "$dst")" "$([ -e "$dst" ] && echo "would be updated" || echo "would be added")"; return 0; fi
    mkdir -p "$(dirname "$dst")"
    [ -e "$dst" ] && mv "$dst" "$dst.kapten-bak-$stamp"
    cp "$src" "$dst"
    say "$(basename "$dst")" "$([ -e "$dst.kapten-bak-$stamp" ] && echo "updated (old: $(basename "$dst").kapten-bak-$stamp)" || echo added)"
  }
  put statusline.mjs "$dir/statusline/limits.mjs"
  put herdr-plan-ready.sh "$dir/hooks/herdr-plan-ready.sh"
  if [ -z "$py" ]; then say settings.json "no Python here: merge extras/claude-code/settings.snippet.json by hand"; return 0; fi
  $py - "$here/extras/claude-code/settings.snippet.json" "$dir/settings.json" "$act" "$stamp" <<'PY'
import json, os, shutil, sys
snippet_path, path, act, stamp = sys.argv[1], sys.argv[2], sys.argv[3] == "true", sys.argv[4]
snippet = json.load(open(snippet_path, encoding="utf-8"))
settings = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
changes, notes = [], []
ours = snippet["statusLine"]
if "statusLine" not in settings:
    settings["statusLine"] = ours; changes.append("statusLine")
elif settings["statusLine"].get("command") != ours["command"]:
    notes.append(f"your own statusLine stays ({settings['statusLine'].get('command')}); to keep Kapten's usage meter and agent folder, have it also run: {ours['command']} with the same input")
hooks = settings.setdefault("hooks", {}).setdefault("PreToolUse", [])
want = snippet["hooks"]["PreToolUse"][0]
command = want["hooks"][0]["command"]
if not any(h.get("command") == command for entry in hooks for h in entry.get("hooks", [])):
    hooks.append(want); changes.append("plan-review hook")
if not settings["hooks"]["PreToolUse"]:
    del settings["hooks"]["PreToolUse"]
if not settings["hooks"]:
    del settings["hooks"]
if changes and act:
    if os.path.exists(path):
        shutil.copy2(path, f"{path}.kapten-bak-{stamp}")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(settings, indent=2, ensure_ascii=False) + "\n")
state = ("added: " if act else "would add: ") + ", ".join(changes) if changes else "up to date"
print(f"{'settings.json':<26} {state}")
for n in notes:
    print(f"{'':<26}   {n}")
PY
}

# ---- another machine, from here -----------------------------------------------------------
remote() { # $1: machine
  has hc || { say "$1" "no hc here to reach it: run setup.sh --machine on that machine"; return 0; }
  flags="--machine"; $check && flags="$flags --check"; $claude || flags="$flags --no-claude"
  echo "== $1"
  # The package's machine parts, packed as one argument (well under the 128 KB an argument may be).
  payload=$(cd "$here" && tar czf - setup.sh extras | base64 | tr -d '\n')
  MSYS_NO_PATHCONV=1 hc exec --on "$1" -- sh -c '
    d=$(mktemp -d) || exit 1
    # Older macOS spells base64 decoding -D.
    if printf "" | base64 -d >/dev/null 2>&1; then dec="base64 -d"; else dec="base64 -D"; fi
    printf %s "$1" | $dec | tar xzf - -C "$d" && sh "$d/setup.sh" $2
    r=$?
    t=${TMPDIR:-/tmp}; t=${t%/}
    case "$d" in /tmp/*|"$t"/*) rm -r "$d" ;; esac
    exit $r' kapten-setup "$payload" "$flags" || say "$1" "setup there failed (above)"
}

if $app; then echo "== Herdr app"; herdr_app; fi
if $machine; then
  echo "== code tools"
  case "$(uname -s)" in
    # Windows (Git Bash): the PowerShell one, which knows Windows builds and the user PATH.
    MINGW*|MSYS*|CYGWIN*)
      ps=$(command -v pwsh || command -v powershell || true)
      if [ -n "$ps" ]; then "$ps" -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$here/extras/install-tools.ps1" 2>/dev/null || echo "$here/extras/install-tools.ps1")" $($check && echo -Check) || true
      else say "code tools" "no PowerShell found: run extras\install-tools.ps1"; fi ;;
    *) sh "$here/extras/install-tools.sh" $($check && echo --check) || true ;;
  esac
  if $claude; then echo "== Claude Code"; claude_code; fi
fi
for m in $ons; do remote "$m"; done
$check && echo "(--check: nothing was changed)"
exit 0
