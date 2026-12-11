#!/bin/sh
# Sets up the programs Kapten's code navigation runs, on a machine where your spaces live (this
# computer, a server you added with `hc machine add`, a WSL distro). Everything goes in your home
# (~/.local), no sudo. What is already there is left alone.
#
#   sh extras/install-tools.sh           install what is missing
#   sh extras/install-tools.sh --check   only say what is there and what is missing
#
# What uses what:
#   Go to File (Ctrl+P), Search          rg (ripgrep)
#   Go to Symbol "@" / "#" (TypeScript…) ctags (universal-ctags)
#   Go to Symbol "@" / "#" (C#)          cs-symbols (built here from extras/tools/cs-symbols; needs the .NET SDK)
#   F12, Shift+F12, Ctrl+click           lsp-bridge (extras/tools/lsp-bridge; needs Node) and the language servers:
#                                        csharp-ls (needs the .NET SDK), typescript-language-server (needs npm)
#   Agents' past sessions                python3 (usually there already)
#
# Downloads come from the projects' own GitHub releases and are checked against their SHA-256.
# Prebuilt downloads: Linux x86_64 and ARM64, macOS Apple silicon and Intel (Homebrew first, when
# it is there). Elsewhere the script says what to install yourself. Windows: install-tools.ps1.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin="$HOME/.local/bin"
check=false; [ "${1:-}" = "--check" ] && check=true
# Homebrew's folders too: a non-login shell (a remote command) may not have them.
export PATH="$bin:$HOME/.dotnet/tools:/opt/homebrew/bin:/usr/local/bin:$PATH"
# .NET's first run: no banner, and no HTTPS development certificate made on the side.
export DOTNET_NOLOGO=1 DOTNET_GENERATE_ASPNET_CERTIFICATE=false
os=$(uname -s); arch=$(uname -m)
# This machine's builds: ripgrep's and ctags' release names for it (empty: none prebuilt).
case "$os-$arch" in
  Linux-x86_64)          rg_build='x86_64-unknown-linux-musl\.tar\.gz$';  ctags_build='linux-x86_64\.release\.tar\.gz$' ;;
  Linux-aarch64|Linux-arm64) rg_build='aarch64-unknown-linux-musl\.tar\.gz$'; ctags_build='linux-aarch64\.release\.tar\.gz$' ;;
  Darwin-arm64)          rg_build='aarch64-apple-darwin\.tar\.gz$';       ctags_build='macos-[0-9.]+-arm64\.release\.tar\.gz$' ;;
  Darwin-x86_64)         rg_build='x86_64-apple-darwin\.tar\.gz$';        ctags_build='macos-[0-9.]+-x86_64\.release\.tar\.gz$' ;;
  *)                     rg_build=''; ctags_build='' ;;
esac

has() { command -v "$1" >/dev/null 2>&1; }
say() { printf '%-28s %s\n' "$1" "$2"; }
fetch() { curl -fsSL --retry 2 "$@"; }

# The URL and SHA-256 of a release asset whose name matches $2, from GitHub's API.
asset() {
  fetch "https://api.github.com/repos/$1/releases/latest" | python3 -c '
import json, re, sys
d = json.load(sys.stdin)
for a in d["assets"]:
    if re.search(sys.argv[1], a["name"]):
        print(a["browser_download_url"], (a.get("digest") or "").replace("sha256:", "")); break' "$2"
}

# Downloads a .tar.gz release asset, checks it and installs the program named $3 from it.
install_release() {
  repo=$1 pattern=$2 prog=$3
  set -- $(asset "$repo" "$pattern")
  [ -n "${1:-}" ] || { say "$prog" "no release found for this machine: install it yourself"; return 0; }
  url=$1 sum=${2:-}
  dir=$(mktemp -d)
  fetch -o "$dir/a.tgz" "$url"
  if [ -n "$sum" ]; then
    got=$( (sha256sum "$dir/a.tgz" 2>/dev/null || shasum -a 256 "$dir/a.tgz") | cut -d' ' -f1)
    [ "$got" = "$sum" ] || { say "$prog" "checksum mismatch: not installed"; return 1; }
  fi
  tar xzf "$dir/a.tgz" -C "$dir"
  mkdir -p "$bin"
  install -m 755 "$(find "$dir" -type f -name "$prog" -perm -u+x | head -1)" "$bin/$prog"
  [ "$prog" = ctags ] && r=$(find "$dir" -type f -name readtags | head -1) && [ -n "$r" ] && install -m 755 "$r" "$bin/readtags"
  # Only what this function made: the temporary folder.
  t=${TMPDIR:-/tmp}; t=${t%/}
  case "$dir" in /tmp/*|"$t"/*) rm -r "$dir" ;; esac
  say "$prog" "installed in $bin"
}

# On macOS, Homebrew when it is there (its builds link what the system has).
brew_install() { [ "$os" = Darwin ] && has brew && brew install "$1" >/dev/null 2>&1; }

# ripgrep
if has rg; then say rg "ok ($(rg --version | head -1))"
elif $check; then say rg "missing"
elif brew_install ripgrep; then say rg "installed with Homebrew"
elif [ -n "$rg_build" ]; then install_release BurntSushi/ripgrep "$rg_build" rg
else say rg "missing: install ripgrep with your package manager"; fi

# universal-ctags (not Exuberant ctags, which knows no TypeScript)
if has ctags && ctags --version 2>/dev/null | grep -q Universal; then say ctags "ok ($(ctags --version | head -1 | cut -c1-40))"
elif $check; then say ctags "missing"
elif brew_install universal-ctags; then say ctags "installed with Homebrew"
elif [ -n "$ctags_build" ]; then install_release universal-ctags/ctags-nightly-build "$ctags_build" ctags
else say ctags "missing: install universal-ctags with your package manager"; fi

# cs-symbols and csharp-ls: C#, with the .NET SDK
if has dotnet && dotnet --list-sdks 2>/dev/null | grep -q .; then
  # Built from these sources: their checksum is kept beside the build, and a change rebuilds it.
  want=$(cat "$here/tools/cs-symbols/Program.cs" "$here/tools/cs-symbols/cs-symbols.csproj" "$here/tools/cs-symbols/build.sh" | cksum | cut -d' ' -f1)
  sumfile="$HOME/.local/share/cs-symbols/source.cksum"
  have_sum=$(cat "$sumfile" 2>/dev/null || true)
  if has cs-symbols && [ "$have_sum" = "$want" ]; then say cs-symbols ok
  elif $check; then has cs-symbols && say cs-symbols "older build: would be rebuilt" || say cs-symbols missing
  else sh "$here/tools/cs-symbols/build.sh" >/dev/null && mkdir -p "$(dirname "$sumfile")" && echo "$want" > "$sumfile" && say cs-symbols "built and installed in $bin"; fi
  if has csharp-ls; then say csharp-ls "ok ($(csharp-ls --version 2>/dev/null | head -1 | cut -c1-30))"
  elif $check; then say csharp-ls missing
  else dotnet tool install -g csharp-ls --version 0.28.0 >/dev/null && say csharp-ls "installed (0.28.0)"; fi
else
  say "cs-symbols, csharp-ls" "skipped: no .NET SDK here (only needed for C#)"
fi

# lsp-bridge: Node
if has node; then
  installed="$HOME/.local/share/lsp-bridge/lsp-bridge.mjs"
  if has lsp-bridge && cmp -s "$here/tools/lsp-bridge/lsp-bridge.mjs" "$installed"; then say lsp-bridge ok
  elif $check; then has lsp-bridge && say lsp-bridge "older version: would be updated" || say lsp-bridge missing
  else
    # A bridge already running keeps the old code: it is stopped, and the next question starts the new one.
    has lsp-bridge && lsp-bridge query '{"op":"stop"}' >/dev/null 2>&1 || true
    mkdir -p "$HOME/.local/share/lsp-bridge" "$bin"
    cp "$here/tools/lsp-bridge/lsp-bridge.mjs" "$installed"
    install -m 755 "$here/tools/lsp-bridge/lsp-bridge.sh" "$bin/lsp-bridge"
    say lsp-bridge "installed in $bin"
  fi
else
  say lsp-bridge "skipped: no Node here (F12 / Shift+F12 need it)"
fi

# typescript-language-server: npm. TypeScript 6 as the fallback (7 has no tsserver); a project's
# own node_modules/typescript is used first.
if has npm; then
  if has typescript-language-server; then say typescript-language-server ok
  elif $check; then say typescript-language-server missing
  else npm i -g typescript-language-server@6 typescript@6 >/dev/null 2>&1 && say typescript-language-server "installed (with typescript@6)"; fi
else
  say typescript-language-server "skipped: no npm here (only needed for TypeScript)"
fi

has python3 && say python3 ok || say python3 "missing: the agents' past sessions need it"
has hc && say hc ok || say hc "missing: herdr-core; lsp-bridge needs it to stay up between questions"
