#!/bin/sh
# Builds cs-symbols with the .NET 10 SDK and installs it for this user: the app in
# ~/.local/share/cs-symbols/app, the launcher in ~/.local/bin/cs-symbols. Linux (x64, ARM64) and
# macOS (Apple silicon, Intel) build ReadyToRun (compiled ahead: a one-file run takes about 180 ms
# instead of 370); anything else builds portable. Windows: install-tools.ps1 builds it.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out="$HOME/.local/share/cs-symbols/app"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) rid=linux-x64 ;;
  Linux-aarch64|Linux-arm64) rid=linux-arm64 ;;
  Darwin-arm64) rid=osx-arm64 ;;
  Darwin-x86_64) rid=osx-x64 ;;
  *) rid= ;;
esac
if [ -n "$rid" ]; then
  dotnet publish "$here" -c Release -r "$rid" --self-contained false -p:PublishReadyToRun=true -o "$out" --nologo -v q
else
  dotnet publish "$here" -c Release -o "$out" --nologo -v q
fi
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\nexec dotnet "$HOME/.local/share/cs-symbols/app/cs-symbols.dll" "$@"\n' > "$HOME/.local/bin/cs-symbols"
chmod 755 "$HOME/.local/bin/cs-symbols"
echo "installed: $HOME/.local/bin/cs-symbols"
