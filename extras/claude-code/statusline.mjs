// Kapten's Claude Code statusline (install as ~/.claude/statusline/limits.mjs on each machine where
// agents run, and name it in ~/.claude/settings.json `statusLine`). Two jobs:
// - Usage: writes the account's 5-hour and weekly limits to ~/.claude/statusline/.usage-cache.json,
//   where the sidebar's usage meter (kapten-usage) reads them.
// - Where the agent works now: Claude's process stays in the folder it started in, but its shell
//   can `cd` (into a/b). The statusline is told that folder (workspace.current_dir), so it labels
//   its Herdr terminal `herdr.cwd=<folder>` (empty again back at the project's folder). The
//   sidebar's agent rows show it and the Files panel follows it. Only when the folder changed.
// It shows the week's reading as the statusline.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const { five_hour: five, seven_day: week } = input.rate_limits ?? {};
const dir = join(homedir(), ".claude", "statusline");
const put = (file, text) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${file}.${process.pid}`, text);
  renameSync(`${file}.${process.pid}`, file);
};

if (five || week) {
  const reading = {};
  // Claude Code gives a percentage from 0 to 100 and the reset in seconds; the file wants milliseconds.
  if (week) Object.assign(reading, { sevenDay: Math.round(week.used_percentage), sevenDayResets: week.resets_at * 1000 });
  if (five) Object.assign(reading, { fiveHour: Math.round(five.used_percentage), fiveHourResets: five.resets_at * 1000 });
  try { put(join(dir, ".usage-cache.json"), JSON.stringify(reading)); } catch {}
}

const terminal = process.env.HC_TERMINAL_ID;
const now = input.workspace?.current_dir ?? input.cwd;
if (terminal && now && /^[\w-]+$/.test(terminal)) {
  const value = now === (input.workspace?.project_dir ?? now) ? "" : now;
  // What this terminal was last labelled, by which session: a new session labels once anyway.
  const file = join(dir, `.cwd-${terminal}`), mark = `${input.session_id ?? ""}\t${value}`;
  let last = null;
  try { last = readFileSync(file, "utf8"); } catch {}
  if (last !== mark) {
    try { put(file, mark); } catch {}
    const local = join(homedir(), ".local", "bin", "hc");
    try {
      spawn(existsSync(local) ? local : "hc", ["label", terminal, `herdr.cwd=${value}`], { detached: true, stdio: "ignore" })
        .on("error", () => {}).unref();
    } catch {}
  }
}
console.log(week ? `week ${Math.round(week.used_percentage)}%` : "");
