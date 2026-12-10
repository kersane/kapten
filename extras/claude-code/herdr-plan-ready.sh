#!/bin/sh
# Kapten plan review: a Claude Code PreToolUse hook for ExitPlanMode (install as
# ~/.claude/hooks/herdr-plan-ready.sh on each machine where agents run). When Claude asks to leave plan mode inside a Herdr
# terminal, it labels that terminal `herdr.plan=<epoch>:<plan file>`, and the Herdr window opens
# the plan in its editor with approve / feedback buttons. It never decides anything: it prints
# nothing and exits 0, so Claude's own approval menu comes up as usual (also outside Herdr).
[ -n "$HC_TERMINAL_ID" ] || exit 0
plan=$(python3 -c '
import json, os, sys
d = json.load(sys.stdin)
ti = d.get("tool_input") or {}
p = ti.get("planFilePath")
if p:
    p = os.path.expanduser(p)
elif ti.get("plan"):
    folder = os.path.join(os.path.expanduser("~"), ".local", "state", "herdr-plan-review")
    os.makedirs(folder, exist_ok=True)
    p = os.path.join(folder, (d.get("session_id") or "plan") + ".md")
    with open(p, "w", encoding="utf-8") as fh:
        fh.write(ti["plan"])
print(p or "")
' 2>/dev/null) || exit 0
[ -n "$plan" ] || exit 0
hc=$(command -v hc 2>/dev/null || echo "$HOME/.local/bin/hc")
"$hc" label "$HC_TERMINAL_ID" "herdr.plan=$(date +%s):$plan" >/dev/null 2>&1 || true
exit 0
