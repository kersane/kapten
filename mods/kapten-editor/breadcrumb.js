// kapten breadcrumb: a bar above the text, as VS Code's: the file's path, then the symbols the
// cursor is in (namespace › class › member). A click on the path reveals the file in Files; a
// click on a symbol drops down its siblings (the other members of its class, the other
// classes), a click on the file's name the whole outline, and the `›` after the last symbol what
// is inside it; choosing one puts the cursor on its name.
//
// The symbols are the file's outline, read on its own machine by SCRIPT when the file opens and
// again once it was saved (`d.base`, the saved text, changed): `cs-symbols` for C# (Roslyn's
// parser; it gives where each symbol ends), universal-ctags for the rest (it doesn't: a symbol
// there runs until the next one as deep or less begins). The reply is small, the reading off
// the keyboard's way. Between, the bar only finds the cursor's line again when the cursor moved
// (`moved()`, after keys and clicks in the text, once they pause) and the symbols around it.
//
// main.js calls bar(view, t, d, cx) where the text is drawn, moved(view, d, cx) from the
// text's key and mouse handlers, and menu(view) to draw a dropdown: a popup copy of this mod
// opened with props { crumbMenu: { path, on, tab, items, at } }.
import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { exec, focused, shared, setShared, openOverlay, closeOverlay, props, theme } from "herdr";
import * as edit from "./edit.js";

// How long the cursor rests before the bar follows it, ms; the biggest file outlined, chars.
const SETTLE = 120, LARGEST = 2_000_000;
// A dropdown's rows, and how many show before it scrolls.
const ROW = 26, TALL = 16;

// `sh -c SCRIPT crumbs FILE`: FILE's symbols, tab-separated: path, line, col, kind, name,
// container, signature, endLine (empty from ctags). Import lines are no symbols.
const SCRIPT = String.raw`PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH
file=$1 T=$(printf '\t')
case "$file" in
  *.cs) command -v cs-symbols >/dev/null 2>&1 && exec cs-symbols --tsv "$file" ;;
  *) command -v ctags >/dev/null 2>&1 || exit 0
     ctags --sort=no --map-TypeScript=+.tsx -x --_xformat="%F$T%n$T%K$T%N$T%{scopeKind}$T%s$T%P" -o - "$file" 2>/dev/null |
     awk -F'\t' '$7 ~ /^\/\^[ \t]*(import[ \t{]|export[ \t]+(type[ \t]+)?\{)/ { next } { print $1 "\t" $2 "\t1\t" $3 "\t" $4 "\t" $6 "\t\t" }' ;;
esac
exit 0`;

// What a crumb can be: what holds code or text, not a field or a local value.
const KEEP = new Set(["namespace", "module", "package", "class", "record", "record struct", "struct", "interface", "enum",
  "delegate", "method", "function", "constructor", "destructor", "property", "indexer", "operator", "event", "getter",
  "setter", "generator", "chapter", "section", "subsection", "subsubsection", "l4subsection", "l5subsection"]);
const TYPES = new Set(["class", "record", "record struct", "struct", "interface", "enum", "delegate"]);
const CALLS = new Set(["method", "function", "constructor", "destructor", "operator", "indexer", "getter", "setter", "generator"]);
// A kind's short word in a dropdown, as Go to File's symbol modes write it.
const SHORT = { namespace: "ns", module: "module", package: "pkg", "record struct": "record", interface: "iface",
  "enum member": "member", method: "fn", function: "fn", generator: "fn", constructor: "ctor", destructor: "dtor",
  getter: "get", setter: "set", property: "prop", indexer: "index", operator: "op", delegate: "delegate",
  chapter: "h1", section: "h2", subsection: "h3", subsubsection: "h4", l4subsection: "h5", l5subsection: "h6" };
const color = (t, kind) => (TYPES.has(kind) ? t.ansi3 : CALLS.has(kind) ? t.ansi5 : t.muted);

function parse(out) {
  const list = [];
  for (const line of String(out ?? "").split("\n")) {
    const [, ln, col, kind, name, container = "", , end = ""] = line.split("\t");
    if (!name || !kind) continue;
    // A value at the top (`export const Page = () => …`) holds code; one inside something doesn't.
    if (!KEEP.has(kind) && !((kind === "constant" || kind === "variable") && !container)) continue;
    list.push({ line: Number(ln) || 1, col: Number(col) || 1, kind, name, container, end: Number(end) || 0 });
  }
  return list;
}

// Each symbol's last line. From the parser when it says (C#); else nesting by container (a
// symbol is inside the nearest one before it that its container names), and a symbol runs to
// the line before the next one at its depth or less.
function ranges(list, lines) {
  const depth = [], stack = [];
  list.forEach((s, i) => {
    while (stack.length) {
      const top = list[stack[stack.length - 1]];
      const own = top.container ? `${top.container}.${top.name}` : top.name;
      if (s.container && (s.container === own || s.container === top.name || s.container.endsWith(`.${top.name}`) || s.container.endsWith(`""${top.name}`))) break;
      stack.pop();
    }
    depth[i] = stack.length;
    stack.push(i);
  });
  return list.map((s, i) => {
    let end = s.end;
    if (!end) {
      end = lines;
      for (let j = i + 1; j < list.length; j++) if (depth[j] <= depth[i]) { end = Math.max(s.line, list[j].line - 1); break; }
    }
    return { ...s, end, depth: depth[i] };
  });
}

// Reads the file's outline: once a saved text.
function load(view, d, cx) {
  const c = d.crumbs;
  if (!d.path || (c && (c.base === d.base || c.loading)) || (d.text?.length ?? 0) > LARGEST) return;
  const base = d.base;
  d.crumbs = { base, list: c?.list ?? [], loading: true };
  cx.spawn(async (cx) => {
    await cx.sleep(0);
    let list = [];
    try {
      const r = await exec("sh", ["-c", SCRIPT, "crumbs", d.path], { on: d.on ?? null, timeout: 30_000 });
      list = parse(r.stdout);
    } catch { /* no sh, ctags or cs-symbols there: the path alone */ }
    const lines = (d.text ?? "").split("\n").length;
    d.crumbs = { base, list: ranges(list, lines), loading: false };
    d.crumbLine = null;
    cx.notify();
  });
}

// The cursor moved (a key, a click): the bar follows once it rests.
export function moved(view, d, cx) {
  const turn = (d.crumbTurn = (d.crumbTurn ?? 0) + 1);
  cx.timer.after(SETTLE, (cx) => {
    if (turn !== d.crumbTurn || !d.state) return;
    if (d.state.selected_range().start !== d.crumbAt) cx.notify();
  });
}

// The symbols around `line`, outermost first.
function around(d, line) {
  if (d.crumbLine === line && d.crumbChain) return d.crumbChain;
  const chain = (d.crumbs?.list ?? []).filter((s) => s.line <= line && line <= s.end).sort((a, b) => a.depth - b.depth || a.line - b.line);
  d.crumbLine = line; d.crumbChain = chain;
  return chain;
}

// The path from the folder Files shows, else the last few folders.
function pathParts(d) {
  const files = shared("kapten-files.where"), path = d.path ?? "";
  const root = files?.cwd && (files.on ?? null) === (d.on ?? null) ? files.cwd.replace(/\/+$/, "") + "/" : null;
  const rel = root && path.startsWith(root) ? path.slice(root.length) : null;
  const parts = (rel ?? path).split("/").filter(Boolean);
  return rel ? parts : parts.slice(-4);
}

const tabOf = (view) => (view.global ? focused()?.tab ?? null : view.tab);
const open = (tab, path, on, s) => setShared("kapten-editor.open", { tab, path, on: on ?? null, at: Date.now(), select: { line: s.line, start: s.col - 1, end: s.col - 1 + s.name.length } });

// The symbols directly inside `parent` (null: the file's outermost ones).
function inside(list, parent) {
  if (!parent) { const top = Math.min(...list.map((s) => s.depth)); return list.filter((s) => s.depth === top); }
  return list.filter((s) => s.depth === parent.depth + 1 && s.line >= parent.line && s.line <= parent.end && s !== parent);
}

// A dropdown at the pointer: `items` with `current` lit (it opens there).
function dropdown(view, d, items, current) {
  if (!items.length) return;
  const top = Math.min(...items.map((s) => s.depth));
  const rows = items.map((s) => ({ name: s.name, kind: s.kind, line: s.line, col: s.col, indent: s.depth - top }));
  const at = Math.max(0, items.indexOf(current));
  openOverlay({ mod: "kapten-editor", kind: "popup", at: "pointer", width: 380, height: Math.min(rows.length, TALL) * ROW + 12,
    props: { crumbMenu: { path: d.path, on: d.on ?? null, tab: tabOf(view), items: rows, at } } });
}

export function bar(view, t, d, cx) {
  load(view, d, cx);
  // A jump (a search, a symbol, a crumb: the editor's `d.goal`) moves the cursor with no key or
  // click: the bar looks again once the jump's moves are made.
  if (d.goal && d.goal.at !== d.crumbGoal) {
    d.crumbGoal = d.goal.at;
    cx.spawn(async (cx) => { await cx.sleep(450); cx.notify(); });
  }
  let line = d.crumbLine ?? 1;
  if (d.state) {
    const at = d.state.selected_range().start;
    if (at !== d.crumbAt || d.crumbLine == null) { d.crumbAt = at; line = edit.position(d.state.value(), at).line; }
  }
  const chain = around(d, line), parts = pathParts(d);
  const sep = () => div().flex_none().text_color(t.dim).child("›");
  const row = h_flex().id(`fe-crumbs-${d.n}`).flex_none().h(24).px(12).gap(5).items_center().overflow_hidden()
    .text_size(11.5).text_color(t.muted).border_b(1).border_color(t.border);
  const list = d.crumbs?.list ?? [];
  const folders = parts.slice(0, -1), file = parts[parts.length - 1] ?? "";
  const path = h_flex().id(`fe-crumb-path-${d.n}`).flex_shrink_1().min_w(0).gap(5).items_center().cursor_pointer()
    .hover((s) => s.text_color(t.foreground)).tooltip("Reveal in Files")
    .on_click((_e, cx) => view.command("reveal", cx))
    .children(folders.flatMap((p, i) => [...(i ? [sep()] : []), div().flex_shrink_1().min_w(0).truncate().child(p)]));
  // The file's name: its whole outline.
  const name = div().id(`fe-crumb-file-${d.n}`).flex_shrink_1().min_w(0).truncate().text_color(t.foreground)
    .when(list.length > 0, (e) => e.cursor_pointer().hover((st) => st.text_color(t.accent)).tooltip("The file's symbols")
      .on_click(() => dropdown(view, d, list, chain[chain.length - 1])))
    .child(file);
  // After the last symbol, what is inside it.
  const last = chain[chain.length - 1], within = last ? inside(list, last) : [];
  return row.when(folders.length > 0, (e) => e.child(path).child(sep())).child(name)
    .children(chain.flatMap((s, i) => [
      sep(),
      div().id(`fe-crumb-${d.n}-${i}`).flex_shrink_1().min_w(0).truncate().cursor_pointer().text_color(color(t, s.kind))
        .hover((st) => st.text_color(t.foreground)).tooltip(`${s.kind} · line ${s.line}: its siblings`)
        .on_click(() => dropdown(view, d, inside(list, chain[i - 1] ?? null), s))
        .child(s.name),
    ]))
    .when(within.length > 0, (e) => e.child(div().id(`fe-crumb-in-${d.n}`).flex_none().px(3).rounded(4).cursor_pointer()
      .text_color(t.dim).hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip(`Inside ${last.name}`)
      .on_click(() => dropdown(view, d, within, null)).child("›")));
}

// A dropdown's state, from init(): a scroll handle can't be made while drawing. It opens
// scrolled to the symbol the cursor is in.
export function menuInit(view) {
  view.crumbScroll = ScrollHandle.new();
  view.crumbScroll.scroll_to_item(view.menuAt);
}

// A dropdown's own drawing (a popup copy of this mod): Up/Down choose, Enter or a click puts the
// cursor there, Esc closes.
export function menu(view) {
  const t = theme(), m = view.crumbMenu, items = m.items;
  const choose = (i) => {
    const s = items[i];
    if (!s) return;
    closeOverlay(props().overlay);
    open(m.tab, m.path, m.on, s);
  };
  return v_flex().id("fe-crumb-menu").w_full().h_full().p(6).bg(t.popover).text_size(12.5).track_focus(view.handle)
    .on_key_down((e, cx) => {
      if (e.key === "enter") return choose(view.menuAt);
      if (e.key === "escape") return closeOverlay(props().overlay);
      if (e.key !== "up" && e.key !== "down") return;
      view.menuAt = (view.menuAt + (e.key === "up" ? -1 : 1) + items.length) % items.length;
      view.crumbScroll.scroll_to_item(view.menuAt);
      cx.stop_propagation();
      cx.notify();
    })
    .child(v_flex().id("fe-crumb-menu-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(view.crumbScroll)
      .children(items.map((s, i) => h_flex().id(`fe-crumb-item-${i}`).flex_none().h(ROW).pl(8 + Math.min(s.indent, 6) * 14).pr(8).gap(8)
        .items_center().rounded(5).cursor_pointer()
        .when(i === view.menuAt, (e) => e.bg(t.selected)).hover((st) => st.bg(t.hover))
        .on_click(() => choose(i))
        .child(div().flex_none().w(44).text_size(10.5).text_color(color(t, s.kind)).child(SHORT[s.kind] ?? s.kind))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(s.name))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(String(s.line))))));
}
