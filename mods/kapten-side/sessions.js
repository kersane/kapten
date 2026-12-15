// Past Claude Code sessions, under the running agents in the sidebar (kapten-side only).
// The list is of the shown space's machine; ./scan.py runs there with python3 through
// herdr-core. Sessions running in a Herdr terminal are left out: the agent rows above
// show them. Click resumes (claude --resume) in a new tab; hover for fork / archive /
// delete. Claude Code has no archive flag for local sessions, so archive marks live in
// ~/.local/state/herdr-claude-sessions/archived.json on that machine.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, readTextFile, appHome, spaces, panes, agents, terminals, focused, run, notify, window, shared } from "herdr";
// names: while shared `names.hidden` is on (Power Tools' hide-names, Ctrl+Shift+H), names are made
// up (alias.js, the same copy as Power Tools' mods), for screenshots. Actions use the real ones.
import * as alias from "./alias.js";
const hidden = () => shared("names.hidden") === true;


const REFRESH_MS = 15_000;
const DAY = 86_400_000;
const CLAUDE = "#d97757";

function ago(ms) {
  const m = Math.floor(Math.max(0, Date.now() - ms) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function dateGroup(ms) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t = today.getTime();
  if (ms >= t) return "Today";
  if (ms >= t - DAY) return "Yesterday";
  if (ms >= t - 6 * DAY) return "This week";
  if (ms >= t - 29 * DAY) return "This month";
  return "Older";
}

const tilde = (p, home) => (p && home && (p === home || p.startsWith(home + "/")) ? "~" + p.slice(home.length) : p ?? "");
const under = (p, root) => !!p && !!root && (p === root || p.startsWith(root.endsWith("/") ? root : root + "/"));
const oneLine = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const icon = (path, size) => svg(path.includes("/") ? path : `mods/workspace-chrome/${path}.svg`).size(size).flex_none();
const read = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch {} };

export class SessionList {
  constructor(cx, persist) {
    this.persist = persist;
    this.data = {};             // machine key ("" = this computer) -> { home, sessions }
    this.error = "";
    this.loading = false;
    this.hovered = null;        // session id under the pointer: its actions show
    this.confirmDelete = null;  // session id whose delete was clicked once
    this.busy = new Set();      // session ids with an action running
    this.open = read("sessions.open", "true") === "true";
    this.archivedOpen = read("sessions.archived.open", "false") === "true";
    this.scope = read("sessions.scope", "all") === "space" ? "space" : "all";
    if (!persist) return;
    this.refresh(cx);
    let since = Date.now();
    cx.timer.every(1000, (cx) => {
      if (!window()?.visible) return;
      if (this.machineKey() !== this.lastKey || Date.now() - since >= REFRESH_MS) { since = Date.now(); this.refresh(cx); }
    });
  }

  machine() { return spaces().find((s) => s.active)?.machine ?? null; }
  machineKey() { return this.machine() ?? ""; }

  async scan(m, args) {
    if (!this.script) this.script = await readTextFile(`${appHome()}/mods/kapten-side/scan.py`);
    let r;
    try { r = await exec("python3", ["-c", this.script, ...args], { on: m, timeout: 60_000 }); } catch (e) { r = { code: -1, stderr: String(e) }; }
    if (r.code !== 0 && /not found|No such file|cannot find|not recognized/i.test(r.stderr ?? "")) {
      r = await exec("python", ["-c", this.script, ...args], { on: m, timeout: 60_000 });
    }
    if (r.code !== 0) throw new Error((r.stderr || "").trim().split("\n").pop() || `python exited ${r.code}`);
    return JSON.parse(r.stdout);
  }

  refresh(cx) {
    if (this.loading) return;
    const m = this.machine(), key = this.machineKey();
    this.lastKey = key;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        this.data[key] = await this.scan(m, ["list"]);
        this.error = "";
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  address(s) {
    const t = s.live?.terminal;
    if (!t) return null;
    const m = this.machine();
    return m ? `${m}/${t}` : t;
  }

  // Folders the shown space works in (not home: that would match everything).
  spaceRoots(home) {
    const sp = spaces().find((s) => s.active);
    if (!sp) return [];
    const tabs = new Set(sp.tabs.map((t) => t.id));
    const roots = new Set(panes().filter((p) => tabs.has(p.tab) && p.cwd).map((p) => p.cwd));
    if (sp.folder) roots.add(sp.folder);
    roots.delete(home);
    return [...roots];
  }

  // The space to resume in: one already working in the session's folder, else the shown
  // one if it is on the same machine; null means a new space there.
  targetSpace(s, folder = s.cwd) {
    const m = this.machine();
    const all = spaces().filter((sp) => (sp.machine ?? null) === m);
    const home = this.data[this.machineKey()]?.home;
    const spaceOfTab = new Map();
    for (const sp of all) for (const t of sp.tabs) spaceOfTab.set(t.id, sp);
    const matches = new Set();
    for (const p of panes()) {
      const sp = spaceOfTab.get(p.tab);
      if (sp && p.cwd && p.cwd !== home && (under(p.cwd, folder) || under(folder, p.cwd))) matches.add(sp);
    }
    const shown = all.find((sp) => sp.active);
    if (shown && matches.has(shown)) return shown;
    if (matches.size) return [...matches][0];
    return shown ?? null;
  }

  resume(s, fork, cx) {
    if (s.live && !fork) {
      const addr = this.address(s);
      if (addr && terminals().some((t) => t.address === addr)) return run("terminal.peek", { terminal: addr });
      return notify({ title: "Already running", body: `${oneLine(s.title)} is open outside Herdr (pid ${s.live.pid}). Fork it to continue here.`, level: "warning" });
    }
    // Its folder is gone (a removed worktree): it resumes in a folder that shares its Claude
    // session folder (scan.py's `resume`), as Claude finds a session only through the folder it
    // starts in. With none, a shell couldn't start there and Claude wouldn't find it: say so.
    const folder = s.gone ? s.resume : s.cwd;
    if (s.gone && !folder) {
      return notify({ title: "Its folder is gone", body: `${s.cwd} no longer exists, and no other folder here shares its Claude sessions. Recreate the folder (or its worktree) to resume it.`, level: "warning" });
    }
    if (s.archived && !fork) this.act(s, "unarchive", cx);
    const argv = ["claude", "--resume", s.id, ...(fork ? ["--fork-session"] : [])];
    const sp = this.targetSpace(s, folder);
    if (sp) run("tab.new", { space: sp.id, folder: folder ?? undefined, argv });
    else run("space.new", { machine: this.machine() ?? "", folder: folder ?? undefined, argv });
  }

  // archive | unarchive | delete. Archiving shows at once; a delete waits for the machine.
  act(s, action, cx) {
    if (this.busy.has(s.id)) return;
    const m = this.machine(), key = this.machineKey();
    if (action === "archive") s.archived = Date.now();
    if (action === "unarchive") s.archived = null;
    this.busy.add(s.id);
    this.confirmDelete = null;
    cx.spawn(async (cx) => {
      try {
        const r = await this.scan(m, [action, s.id]);
        if (r.error) throw new Error(r.error);
        if (action === "delete" && this.data[key]) this.data[key].sessions = this.data[key].sessions.filter((x) => x.id !== s.id);
      } catch (e) {
        notify({ title: `Couldn't ${action} the session`, body: `${oneLine(s.title)}: ${String(e?.message ?? e)}`, level: "error" });
        if (action === "archive") s.archived = null;
      }
      this.busy.delete(s.id);
      cx.notify();
      this.refresh(cx);
    });
  }

  // Sessions not already shown as agent rows, grouped: dates, then Archived.
  groups(d) {
    const inHerdr = new Set(agents().map((a) => a.address));
    const roots = this.scope === "space" ? this.spaceRoots(d.home) : null;
    const rows = d.sessions.filter((s) => !(s.live && inHerdr.has(this.address(s)))
      // A session whose folder is gone (a removed worktree, or one copied from another machine)
      // counts where it resumes.
      && (!roots || roots.some((r) => { const f = s.gone && s.resume ? s.resume : s.cwd; return under(f, r) || under(r, f); })));
    const out = [];
    for (const s of rows.filter((s) => !s.archived || s.live)) {
      const g = s.live ? "Running elsewhere" : dateGroup(s.mtime);
      if (out.at(-1)?.label !== g) out.push({ label: g, members: [] });
      out.at(-1).members.push(s);
    }
    const archived = rows.filter((s) => s.archived && !s.live);
    if (archived.length) out.push({ label: "Archived", members: archived, archived: true });
    return { out, count: rows.length };
  }

  button(t, id, glyph, label, onClick, color) {
    return h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(5)
      .text_color(color ?? t.dim).hover((s) => s.bg(t.hover).text_color(color ?? t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); cx.notify(); })
      .child(icon(glyph, 13));
  }

  row(t, s, home) {
    const busy = this.busy.has(s.id);
    const hovered = this.hovered === s.id && !busy;
    const confirming = this.confirmDelete === s.id;
    const tip = hidden() ? alias.title(oneLine(s.title)) : [oneLine(s.title), s.last && s.last !== s.title ? `› ${oneLine(s.last).slice(0, 160)}` : null,
      [tilde(s.cwd, home) + (s.gone ? (s.resume ? ` (gone: resumes in ${tilde(s.resume, home)})` : " (gone)") : ""), s.branch && s.branch !== "HEAD" ? `⎇ ${s.branch}` : null, s.pr?.number ? `#${s.pr.number}` : null,
        `${s.prompts} prompt${s.prompts === 1 ? "" : "s"}`].filter(Boolean).join(" · ")].filter(Boolean).join("\n");
    return h_flex().id(`session-${s.id}`).h(30).px(8).gap(7).rounded(7).flex_none().items_center()
      .when(busy, (el) => el.opacity(0.5))
      .hover((x) => x.bg(t.hover)).cursor_pointer().tooltip(tip)
      .on_hover((over, cx) => {
        if (over) this.hovered = s.id;
        else if (this.hovered === s.id) { this.hovered = null; if (this.confirmDelete === s.id) this.confirmDelete = null; }
        cx.notify();
      })
      .on_click((_e, cx) => { this.resume(s, false, cx); cx.notify(); })
      .child(icon("icons/claude.svg", 15).text_color(s.archived ? t.dim : CLAUDE))
      .child(div().flex_1().min_w(0).truncate().text_color(s.archived ? t.dim : t.muted).when(s.named, (el) => el.font_medium()).child(hidden() ? alias.title(oneLine(s.title)) : oneLine(s.title)))
      .when(hovered, (el) => el
        .child(this.button(t, `session-fork-${s.id}`, "git-branch", "Fork (resume as a new session)", (cx) => this.resume(s, true, cx)))
        .when(!s.live, (el) => el
          .child(this.button(t, `session-archive-${s.id}`, s.archived ? "mods/kapten-side/archive-restore.svg" : "archive",
            s.archived ? "Unarchive" : "Archive", (cx) => this.act(s, s.archived ? "unarchive" : "archive", cx)))
          .child(confirming
            ? h_flex().id(`session-delete-${s.id}`).h(20).px(6).flex_none().items_center().rounded(5).text_size(11).font_semibold()
              .bg(t.blocked + "26").text_color(t.blocked).cursor_pointer().tooltip("Deletes the transcript from disk")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.act(s, "delete", cx); cx.notify(); })
              .child("Delete?")
            : this.button(t, `session-delete-${s.id}`, "mods/kapten-side/trash.svg", "Delete", () => { this.confirmDelete = s.id; }))))
      .when(!hovered, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim)
        .child(busy ? "…" : s.live ? "running" : ago(s.mtime))));
  }

  rows(t) {
    const d = this.data[this.machineKey()];
    const grouped = d ? this.groups(d) : { out: [], count: 0 };
    const label = this.machine() ? (hidden() ? alias.machine(this.machine()) : this.machine()) : "This computer";
    const head = h_flex().id("sessions-head").mt(10).h(30).px(8).gap(6).flex_none().items_center().rounded(7)
      .text_size(11.5).font_medium().text_color(t.dim).cursor_pointer().hover((x) => x.bg(t.hover))
      .on_click((_e, cx) => { this.open = !this.open; write("sessions.open", String(this.open)); cx.notify(); })
      .child(div().flex_none().child("Sessions"))
      .when(!!d, (el) => el.child(div().flex_none().opacity(0.8).child(String(grouped.count))))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).child(label))
      .when(this.loading, (el) => el.child(icon("spinner", 11).spin(900)))
      .when(this.open, (el) => el
        .child(this.button(t, "sessions-scope", this.scope === "space" ? "folder" : "layers",
          this.scope === "space" ? "Showing this space's folders (click: all)" : "Showing all sessions (click: this space)",
          () => { this.scope = this.scope === "space" ? "all" : "space"; write("sessions.scope", this.scope); },
          this.scope === "space" ? t.accent : undefined))
        .child(this.button(t, "sessions-refresh", "mods/kapten-side/refresh.svg", "Refresh", (cx) => this.refresh(cx))))
      .child(icon(`chevron-${this.open ? "down" : "right"}`, 13));
    if (!this.open) return [head];
    const out = [head];
    if (this.error) out.push(div().px(8).py(4).text_size(11.5).text_color(t.blocked).child(this.error));
    else if (!d) out.push(div().px(8).py(4).text_size(12).text_color(t.dim).child("Loading…"));
    else if (!grouped.out.length) out.push(div().px(8).py(4).text_size(12).text_color(t.dim)
      .child(this.scope === "space" ? "No sessions in this space's folders." : "No past sessions."));
    for (const g of grouped.out) {
      if (g.archived) {
        out.push(h_flex().id("sessions-archived").mt(4).h(26).px(8).gap(7).flex_none().items_center().rounded(7)
          .text_size(11.5).text_color(t.dim).cursor_pointer().hover((x) => x.bg(t.hover))
          .on_click((_e, cx) => { this.archivedOpen = !this.archivedOpen; write("sessions.archived.open", String(this.archivedOpen)); cx.notify(); })
          .child(div().font_medium().child("Archived")).child(div().child(String(g.members.length))).child(div().flex_1())
          .child(icon(`chevron-${this.archivedOpen ? "down" : "right"}`, 13)));
        if (!this.archivedOpen) continue;
      } else {
        out.push(h_flex().mt(4).h(26).px(8).flex_none().items_center().text_size(11.5).text_color(t.dim).child(div().font_medium().child(g.label)));
      }
      for (const s of g.members) out.push(this.row(t, s, d.home));
    }
    return out;
  }
}
