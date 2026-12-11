#!/bin/sh
# Launcher for lsp-bridge.mjs: finds Node also where the login shell's PATH isn't set (fnm).
node=$(command -v node 2>/dev/null)
[ -n "$node" ] || node="$HOME/.local/share/fnm/aliases/default/bin/node"
exec "$node" "$HOME/.local/share/lsp-bridge/lsp-bridge.mjs" "$@"
