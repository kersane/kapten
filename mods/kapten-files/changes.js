// kapten-files' Changes view (props { part: "changes" }): the Git changes of the folder the Files
// panel shows, VS Code style. Bundled with Files so the two always show the same place; main.js
// hands a copy opened with that part to this class.
//
// Source control in the sidebar, as VS Code's: what the repository of the focused pane's folder
// has changed, in "Staged Changes" and "Changes" (untracked files with them, marked U). A click on
// a file shows its diff in the tab's `kapten-diff` pane, beside the terminals (as the Git panel's
// list does); on hover a row can open the file in the editor, and stage or unstage it. The
// heading stages or unstages everything, reads again, and folds the section (section.js).
//
// The folder is the one Files shows: the focused pane's, held while a mod pane (the editor, the
// diff) has the focus, the shell's while a program runs in front of it, and where a Claude agent
// works now when it reported a folder (`herdr.cwd`). Reads `git status` every few seconds while
// the window is active, and right after each of its own changes.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, terminals, agents, focused, exec, theme, settings, run, shared, setShared, layout, checking, window as app } from "herdr";
import { fileIcon } from "./icons.js";
import { sectionOf, foldTitle, isFolded } from "./section.js";

const MOD = "kapten-files", HEAD = 32, EVERY = 3000, FOLDED_EVERY = 15000, MOST = 500;
const ICON = (name) => `mods/${MOD}/${name}.svg`;

// ---- which folder (as Files picks it; see kapten-files's location())
const held = new Map(), steady = new Map();
function workFolder(address) {
  if (!address || !agents().some(a => a.address === address)) return null;
  return terminals().find(t => t.address === address)?.labels?.["herdr.cwd"] || null;
}
function paneFolder(pane) {
  if (!pane?.cwd) return null;
  if (pane.program?.shell || !steady.has(pane.pane)) steady.set(pane.pane, pane.cwd);
  return steady.get(pane.pane);
}
function terminalFolder(space, tab) {
  const all = panes().filter(p => p.terminal && p.cwd), tabs = new Set((space?.tabs ?? []).map(t => t.id));
  return (all.find(p => p.tab === tab) ?? all.find(p => tabs.has(p.tab)))?.cwd ?? null;
}
function location() {
  // Bundled with Files: the folder the Files panel shows, which it publishes as it moves. The
  // rest is the same choice made here, for a layout with no Files panel.
  const files = shared("kapten-files.where");
  if (files?.cwd) return { cwd: files.cwd, on: files.on ?? null };
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  if (pane?.mod && held.has(pane.tab)) { const h = held.get(pane.tab); return { ...h.at, cwd: workFolder(h.terminal) || h.at.cwd }; }
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  const terminal = pane?.terminal ?? f?.terminal ?? null;
  const at = { cwd: paneFolder(pane) || f?.cwd || terminalFolder(space, pane?.tab ?? f?.tab) || space?.folder || null, on };
  if (pane && !pane.mod) held.set(pane.tab, { at, terminal });
  return { ...at, cwd: workFolder(terminal) || at.cwd };
}

// The window-wide editor block (kapten), if the layout has one: files open there.
function editorDock() {
  const find = (n, up) => (n?.content?.mod === "kapten-editor" && n.content.props?.global ? (up ?? n.id) : (n?.children ?? []).reduce((id, c) => id ?? find(c, n?.id === "editor" ? n.id : up), null));
  return find(layout());
}

// The window-wide Diff block (kapten), if the layout has one: diffs open there.
function diffDock() {
  // The block, or the column around it with id "diff" (a card of its own when the panes have gaps).
  const find = (n, up) => (n?.content?.mod === "kapten-diff" && n.content.props?.global ? (up ?? n.id) : (n?.children ?? []).reduce((id, c) => id ?? find(c, n?.id === "diff" ? n.id : up), null));
  return find(layout());
}

// `git status --porcelain=v2 --branch -z` (no renames). "# branch.oid <sha>" names HEAD, and
// "# branch.head" / "# branch.upstream" its branch and upstream (for the Committed group); "1 XY sub mH mI mW hH hI path" is a change, X the index's and Y the working
// tree's ("." = none); "u ..." (10 fields, then the path) is a conflict; "? path" is untracked.
const after = (s, n) => { let i = 0; for (let k = 0; k < n; k++) i = s.indexOf(" ", i) + 1; return s.slice(i); };
const byPath = (a, b) => a.path.localeCompare(b.path);
function parse(out) {
  const staged = [], changes = []; let head = null, branch = null, upstream = null;
  for (const entry of out.split("\0")) {
    if (entry.startsWith("# branch.oid ")) { const v = entry.slice(13).trim(); head = /^[0-9a-f]{40,64}$/.test(v) ? v : null; continue; }
    if (entry.startsWith("# branch.head ")) { const v = entry.slice(14).trim(); branch = v === "(detached)" ? null : v; continue; }
    if (entry.startsWith("# branch.upstream ")) { upstream = entry.slice(18).trim() || null; continue; }
    if (entry.length < 3 || entry[0] === "#" || entry[0] === "!") continue;
    if (entry[0] === "?") { changes.push({ path: entry.slice(2), mark: "U" }); continue; }
    if (entry[0] === "u") { changes.push({ path: after(entry, 10), mark: "!" }); continue; }
    if (entry[0] !== "1") continue; // "2" is a rename, and renames are off
    const x = entry[2], y = entry[3], path = after(entry, 8);
    if (x !== ".") staged.push({ path, mark: x === "T" ? "M" : x });
    if (y !== ".") changes.push({ path, mark: y === "T" ? "M" : y });
  }
  return { staged: staged.sort(byPath), changes: changes.sort(byPath), head, branch, upstream };
}

// `git diff --name-status -z --no-renames`: "M\0path\0A\0path\0...".
function parseNames(out) {
  const files = [], parts = out.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const mark = parts[i][0], path = parts[i + 1];
    if (mark && path) files.push({ path, mark: mark === "T" ? "M" : mark });
  }
  return files.sort(byPath);
}

export class Changes extends View {
  init(_props, cx) {
    this.key = null; this.root = null; this.on = null; this.cwd = null;
    this.staged = []; this.changes = []; this.error = null; this.loaded = false;
    // kapten committed: what this branch committed since it left the default branch.
    this.committed = null; // { base, from, to, files } or null
    this.committedKey = null; this.committedAt = 0; this.baseRef = null;
    this.closed = { staged: false, changes: false, committed: false }; // the groups folded by hand
    this.hovered = null; this.selected = null; this.busy = false; this.nextAt = 0;
    if (checking()) return;
    cx.timer.every(700, (cx) => this.tick(cx));
    this.tick(cx);
  }

  section() { return sectionOf(c => c.mod === MOD && c.props?.part === "changes"); }

  tick(cx) {
    if (this.busy) return;
    const at = location(), key = JSON.stringify(at), now = Date.now();
    const moved = key !== this.key;
    if (!moved && (app()?.active === false || now < this.nextAt)) return;
    if (moved) {
      this.key = key; this.cwd = at.cwd; this.on = at.on ?? null; this.root = null;
      this.staged = []; this.changes = []; this.error = null; this.loaded = false; this.selected = null;
      this.committed = null; this.committedKey = null; this.baseRef = null;
      cx.notify();
    }
    this.load(cx);
  }

  // The default branch a branch is measured against: origin's HEAD, else origin/main or master,
  // else a local main or master.
  async findBase(root, on) {
    const git = (args) => exec("git", args, { cwd: root, on }).catch(() => ({ code: 1, stdout: "" }));
    const head = await git(["rev-parse", "--abbrev-ref", "origin/HEAD"]);
    if (head.code === 0 && head.stdout.trim() && head.stdout.trim() !== "origin/HEAD") return head.stdout.trim();
    for (const ref of ["origin/main", "origin/master", "main", "master"])
      if ((await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])).code === 0) return ref;
    return null;
  }

  // A branch built on another feature branch (stacked) is measured from that branch, not from the
  // default one: the local or origin branch nearest HEAD on HEAD's first-parent line since it left
  // the default branch. Only that line counts, so a branch merged in (a PR into this branch) isn't
  // taken for where it started. Its own branch, its upstream and any branch at HEAD don't count.
  // Returns { name, oid } or null.
  async nearest(git, from, head, own) {
    const line = await git(["rev-list", "--first-parent", `${from}..${head}`]);
    if (line.code !== 0) return null;
    const at = new Map(line.stdout.split("\n").filter(Boolean).map((oid, i) => [oid, i]));
    const r = await git(["for-each-ref", "--merged", head, "--format=%(objectname) %(refname)", "refs/heads", "refs/remotes"]);
    if (r.code !== 0) return null;
    let best = null;
    for (const l of r.stdout.split("\n")) {
      const [oid, ref] = l.trim().split(" ");
      if (!oid || !ref || oid === head || !at.has(oid) || /^refs\/remotes\/[^/]+\/HEAD$/.test(ref)) continue;
      const name = ref.replace(/^refs\/(heads|remotes)\//, "");
      if (own.has(name)) continue;
      if (!best || at.get(oid) < best.i || (at.get(oid) === best.i && ref.startsWith("refs/heads/") && !best.local))
        best = { name, oid, i: at.get(oid), local: ref.startsWith("refs/heads/") };
    }
    return best;
  }

  // Read again when HEAD moves, on Refresh, and once a minute (a fetch moves the base).
  async loadCommitted(key, root, on, head, force, branch, upstream) {
    const at = `${root}|${head}`;
    if (!force && at === this.committedKey && Date.now() - this.committedAt < 60000) return;
    this.committedKey = at; this.committedAt = Date.now();
    if (!head) { this.committed = null; return; }
    const git = (args) => exec("git", args, { cwd: root, on }).catch(() => ({ code: 1, stdout: "" }));
    if (!this.baseRef || force) this.baseRef = await this.findBase(root, on);
    if (key !== this.key) return;
    if (!this.baseRef) { this.committed = null; return; }
    const mb = await git(["merge-base", this.baseRef, head]);
    if (key !== this.key) return;
    let from = mb.code === 0 ? mb.stdout.trim() : null, base = this.baseRef;
    if (!from || from === head) { this.committed = { base, from, to: head, files: [] }; return; }
    const own = new Set([branch, upstream, branch && `origin/${branch}`].filter(Boolean));
    const near = await this.nearest(git, from, head, own);
    if (key !== this.key) return;
    if (near && near.oid !== from) { base = near.name; from = near.oid; }
    const names = await git(["-c", "core.quotepath=false", "diff", "--name-status", "-z", "--no-renames", from, head]);
    if (key !== this.key) return;
    this.committed = { base, from, to: head, files: names.code === 0 ? parseNames(names.stdout) : [] };
  }

  load(cx, force = false) {
    const key = this.key, cwd = this.cwd, on = this.on;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        if (!cwd) { this.error = "No folder"; return; }
        if (!this.root) {
          const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
          if (key !== this.key) return;
          if (top.code !== 0) { this.error = "Not in a git repository"; this.loaded = true; return; }
          this.root = top.stdout.trim();
        }
        const st = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false",
          "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--no-renames"], { cwd: this.root, on });
        if (key !== this.key) return;
        if (st.code !== 0) { this.error = st.stderr.trim() || "git status failed"; return; }
        const { staged, changes, head, branch, upstream } = parse(st.stdout);
        Object.assign(this, { staged, changes, error: null, loaded: true });
        await this.loadCommitted(key, this.root, on, head, force, branch, upstream);
      } catch (e) {
        if (key === this.key) this.error = String(e?.message ?? e);
      } finally {
        this.busy = false;
        this.nextAt = Date.now() + (isFolded(this.section(), HEAD) ? FOLDED_EVERY : EVERY);
        cx.notify();
      }
    });
  }

  // Runs git in the repository, then reads it again.
  git(args, cx) {
    if (!this.root) return;
    const root = this.root, on = this.on;
    cx.spawn(async (cx) => {
      const r = await exec("git", args, { cwd: root, on }).catch(e => ({ code: 1, stderr: String(e) }));
      if (r.code !== 0) this.error = r.stderr.trim() || `git ${args[0]} failed`;
      this.nextAt = 0;
      if (!this.busy) this.load(cx);
    });
  }

  // The diff pane of the focused tab shows it: focused when there is one, else split beside.
  diff(f, group) {
    const at = focused(), tab = at?.tab;
    if (!tab || !this.root) return;
    this.selected = `${group}:${f.path}`;
    const here = panes().filter(p => p.tab === tab), there = here.find(p => p.mod === "kapten-diff");
    const beside = here.find(p => p.pane === at.pane && !p.mod) ?? here.find(p => p.terminal) ?? here[0];
    if (!there && !beside) return;
    setShared("kapten-diff.open", { tab, on: this.on, at: Date.now(), root: this.root, source: { kind: "work" }, path: f.path, group: group === "staged" ? "staged" : "unstaged" });
    // The window's Diff block (kapten), when the layout has one; else the tab's diff pane.
    const dock = diffDock();
    if (dock) run("layout.show", { id: dock });
    else if (there) run("pane.focus", { pane: there.pane });
    else run("pane.split", { pane: beside.pane, direction: "right", mod: "kapten-diff", props: { tab } });
  }

  // A committed file's change over the whole branch: base (where it left) → HEAD.
  diffCommitted(f) {
    const c = this.committed, at = focused(), tab = at?.tab;
    if (!c?.from || !tab || !this.root) return;
    this.selected = `committed:${f.path}`;
    const here = panes().filter(p => p.tab === tab), there = here.find(p => p.mod === "kapten-diff");
    const beside = here.find(p => p.pane === at.pane && !p.mod) ?? here.find(p => p.terminal) ?? here[0];
    if (!there && !beside) return;
    setShared("kapten-diff.open", { tab, on: this.on, at: Date.now(), root: this.root, path: f.path,
      source: { kind: "compare", from: c.from, to: c.to, title: `Committed since ${c.base}`, sub: `${c.from.slice(0, 7)} → ${c.to.slice(0, 7)}` } });
    const dock = diffDock();
    if (dock) run("layout.show", { id: dock });
    else if (there) run("pane.focus", { pane: there.pane });
    else run("pane.split", { pane: beside.pane, direction: "right", mod: "kapten-diff", props: { tab } });
  }

  edit(f) {
    const tab = focused()?.tab;
    if (!tab || !this.root) return;
    setShared("kapten-editor.open", { tab, path: `${this.root}/${f.path}`, on: this.on, at: Date.now() });
    const dock = editorDock();
    if (dock) run("layout.show", { id: dock });
  }

  button(t, id, icon, tip, act) {
    return h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(5).cursor_pointer()
      .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx); })
      .child(svg(ICON(icon)).size(14));
  }

  markColor(t, mark) {
    return mark === "D" || mark === "!" ? t.ansi1 : mark === "M" ? t.ansi3 : t.ansi2;
  }

  row(t, f, group, dark) {
    const id = `${group}:${f.path}`, over = this.hovered === id, committed = group === "committed", gone = f.mark === "D";
    const slash = f.path.lastIndexOf("/"), name = f.path.slice(slash + 1), dir = slash > 0 ? f.path.slice(0, slash) : "";
    // A committed file opens in the editor (to read it, or its preview); a deleted one has only its diff.
    const click = committed ? (gone ? () => this.diffCommitted(f) : () => { this.selected = id; this.edit(f); }) : () => this.diff(f, group);
    return h_flex().id(`row-${id}`).h(24).flex_none().pl(22).pr(8).gap(6).items_center().rounded(5).cursor_pointer()
      .when(this.selected === id, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover))
      .tooltip(`${f.path} · ${{ M: "Modified", A: "Added", D: "Deleted", U: "Untracked", "!": "Conflict", R: "Renamed", C: "Copied" }[f.mark] ?? f.mark}${committed ? (gone ? " · click for its diff" : " · click to open") : ""}`)
      .on_hover((h, cx) => { if (h) this.hovered = id; else if (this.hovered === id) this.hovered = null; cx.notify(); })
      .on_click((_e, cx) => { click(); cx.notify(); })
      .child(image(fileIcon(name, null, dark)).size(15).flex_none())
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().flex_none().max_w(160).truncate().text_color(gone ? t.muted : t.foreground).when(gone, el => el.line_through()).child(name))
        .when(Boolean(dir), el => el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(dir))))
      .when(over && committed, el => el
        .child(this.button(t, `diff-${id}`, "diff", `Open Changes (since ${this.committed?.base ?? "the base"})`, () => this.diffCommitted(f))))
      .when(over && !committed, el => el
        .child(this.button(t, `open-${id}`, "file-text", "Open File", () => this.edit(f)))
        .child(group === "staged"
          ? this.button(t, `unstage-${id}`, "minus", "Unstage Changes", (cx) => this.git(["restore", "--staged", "--", f.path], cx))
          : this.button(t, `stage-${id}`, "plus", "Stage Changes", (cx) => this.git(["add", "--", f.path], cx))))
      .child(div().w(12).flex_none().text_size(11.5).font_medium().text_color(this.markColor(t, f.mark)).child(f.mark));
  }

  committedGroup(t, dark) {
    const c = this.committed, files = c?.files ?? [];
    if (!files.length) return [];
    const closed = this.closed.committed;
    const head = h_flex().id("group-committed").h(24).flex_none().px(6).gap(4).items_center().rounded(5).cursor_pointer()
      .text_size(11.5).font_medium().text_color(t.muted).hover(s => s.bg(t.hover))
      .tooltip(`Files this branch changed since it left ${c.base} (${c.from.slice(0, 7)} → ${c.to.slice(0, 7)}). Click a file to open it.`)
      .on_click((_e, cx) => { this.closed.committed = !closed; cx.notify(); })
      .child(svg(`mods/workspace-chrome/chevron-${closed ? "right" : "down"}.svg`).size(12).flex_none())
      .child(h_flex().flex_1().min_w(0).gap(6).items_center().child(div().flex_none().child("Committed"))
        .child(div().min_w(0).truncate().font_normal().text_color(t.dim).child(`since ${c.base}`)))
      .child(h_flex().h(16).min_w(16).px(4).rounded(8).bg(t.raised).text_size(10.5).text_color(t.muted).items_center().justify_center().child(String(files.length)));
    return [head, ...(closed ? [] : files.slice(0, MOST).map(f => this.row(t, f, "committed", dark)))];
  }

  group(t, id, label, files, dark) {
    if (!files.length) return [];
    const closed = this.closed[id];
    const head = h_flex().id(`group-${id}`).h(24).flex_none().px(6).gap(4).items_center().rounded(5).cursor_pointer()
      .text_size(11.5).font_medium().text_color(t.muted).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { this.closed[id] = !closed; cx.notify(); })
      .child(svg(`mods/workspace-chrome/chevron-${closed ? "right" : "down"}.svg`).size(12).flex_none())
      .child(div().flex_1().child(label))
      .when(this.hovered === `group-${id}`, el => el.child(id === "staged"
        ? this.button(t, "unstage-all", "minus", "Unstage All Changes", (cx) => this.git(["reset", "-q"], cx))
        : this.button(t, "stage-all", "plus", "Stage All Changes", (cx) => this.git(["add", "-A"], cx))))
      .on_hover((h, cx) => { if (h) this.hovered = `group-${id}`; else if (this.hovered === `group-${id}`) this.hovered = null; cx.notify(); })
      .child(h_flex().h(16).min_w(16).px(4).rounded(8).bg(t.raised).text_size(10.5).text_color(t.muted).items_center().justify_center().child(String(files.length)));
    return [head, ...(closed ? [] : files.slice(0, MOST).map(f => this.row(t, f, id, settings()?.dark !== false)))];
  }

  render() {
    const t = theme(), dark = settings()?.dark !== false;
    const node = this.section(), count = this.staged.length + this.changes.length;
    const repo = this.root?.split("/").pop() ?? "";
    const title = h_flex().gap(6).items_center().child(div().font_medium().text_color(t.foreground).child("Changes"))
      .when(count > 0, el => el.child(div().text_color(t.dim).child(String(count))));
    const committed = this.committed?.files?.length ?? 0;
    const empty = !this.loaded ? (this.error ?? (this.cwd ? "Reading…" : "No folder"))
      : this.error ?? (count === 0 ? (committed ? "No uncommitted changes" : "No changes") : null);
    return v_flex().size_full().min_h(0).text_size(12.5)
      .child(h_flex().id("changes-head").h(HEAD).flex_none().pl(10).pr(8).gap(6).items_center().text_size(12.5).text_color(t.muted)
        .child(foldTitle(t, node, HEAD, title, "fold-changes"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).child(repo))
        .child(this.button(t, "changes-refresh", "refresh", "Refresh", (cx) => { this.nextAt = 0; if (!this.busy) this.load(cx, true); })))
      .child(v_flex().id("changes-list").flex_1().min_h(0).px(5).pb(6).overflow_y_scrollbar()
        .when(Boolean(empty), el => el.child(div().px(10).py(4).text_size(12).text_color(t.dim).child(empty)))
        .children(this.group(t, "staged", "Staged Changes", this.staged, dark))
        .children(this.group(t, "changes", "Changes", this.changes, dark))
        .children(this.committedGroup(t, dark))
        .when(count > MOST || committed > MOST, el => el.child(div().px(10).py(4).text_size(11).text_color(t.dim).child(`Showing the first ${MOST} of each group`))));
  }
}
