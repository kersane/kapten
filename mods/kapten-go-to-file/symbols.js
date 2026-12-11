// kapten symbols: Go to File's symbol modes, as VS Code's. A field starting with "@" lists the
// symbols of the file the editor shows (its outline, nested); one starting with "#" looks for a
// symbol in the whole project. Enter opens the editor at the symbol.
//
// The symbols are read on the project's own machine by SCRIPT: `cs-symbols` (Roslyn's C# parser
// only, see extras/tools/cs-symbols) for .cs files, universal-ctags for TypeScript, JavaScript and
// other languages. Neither keeps anything running.
//
// A project's symbols never come here whole. Another machine's answers share one connection, and
// a reply of megabytes holds every other answer from that machine up (the Changes panel's git,
// Files…) until timeouts stop them all. So the project's index stays on its machine
// (~/.cache/symbol-index) and each search, once typing
// pauses, brings back at most LIMIT candidates: names containing what is typed first, then
// those with its letters in order. They are ranked here; typing on narrows them here too.
//
// The index has the checkout's tracked files and its new ones git doesn't ignore (an agent's
// work before it is committed). Each search first reads again the files written since the index
// was (their old lines dropped), so what an agent just wrote is found; every ten minutes the
// index is made again whole, which also drops deleted files.
//
// main.js calls: active(view), ensure(view, cx) from render, show(view) from show(),
// typed(view, cx) from typed(), status(view), row(view, t, r, i), target(view, r), title(view),
// hint(view).
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { sh } from "./sh.js";
import * as ops from "./ops.js";

const ROW = 30;
// The most rows a search shows; an outline shows a file's symbols up to OUTLINE.
const SHOWN = 100, OUTLINE = 600;
// How long typing must pause before the list is ranked (and the project asked) again, ms.
const WAIT = { project: 300, file: 300 };
// The most candidates a project search brings back: about 100 KB.
const LIMIT = 1000;

// Runs on the project's machine: `sh -c SCRIPT symbols ROOT MODE FILE QUERY LIMIT`.
//   MODE "file":  FILE's symbols.
//   MODE "query": the project's symbols whose name has QUERY (lower case letters, digits, _)
//                 in it or its letters in order, at most LIMIT, after a line "#<TAB>all<TAB>matching".
// Symbols are tab-separated lines: path, line, col, kind, name, container, signature. A missing
// program is said on stderr as "missing<TAB>name". ctags' noise is dropped here: import lines,
// and in a project the constants, variables and object properties inside functions (an outline
// keeps them, as VS Code's does).
const SCRIPT = String.raw`PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH
root=$1 mode=$2 file=$3 q=$4 limit=$5 T=$(printf '\t')
[ -n "$limit" ] || limit=1000
langs=TypeScript,JavaScript,Python,Go,Rust,Java,Kotlin,C,C++,Ruby,PHP,Sh,Lua,Scala,Swift,PowerShell
have() { command -v "$1" >/dev/null 2>&1 || { printf 'missing\t%s\n' "$1" >&2; return 1; }; }
tags() {
  ctags --sort=no --map-TypeScript=+.tsx --languages=$langs -x --_xformat="%F$T%n$T%K$T%N$T%{scopeKind}$T%s$T%P" -o - "$@" 2>/dev/null |
  awk -F'\t' -v all="$all" '
    $7 ~ /^\/\^[ \t]*(import[ \t{]|export[ \t]+(type[ \t]+)?\{)/ { next }
    $3 == "alias" && $7 !~ /=/ { next }
    all == "" && ($3 == "constant" || $3 == "variable" || $3 == "property" || $3 == "local") && $5 != "" && $5 != "class" && $5 != "interface" && $5 != "enum" && $5 != "namespace" && $5 != "module" { next }
    { print $1 "\t" $2 "\t1\t" $3 "\t" $4 "\t" $6 "\t" }'
}
# A bare repository's folder answers "false" and still succeeds: only "true" is a checkout.
checkout() { [ "$(git rev-parse --is-inside-work-tree 2>/dev/null)" = true ]; }
# The checkout's files: tracked, and new ones git doesn't ignore.
files() { git ls-files --cached --others --exclude-standard; }
# The symbols of the files listed in $1 (paths under the root, one a line) that are there.
index_list() {
  if grep -q '\.cs$' "$1"; then
    have cs-symbols && grep '\.cs$' "$1" | while IFS= read -r f; do [ -f "$f" ] && printf '%s\0' "$f"; done | xargs -0 cs-symbols --tsv 2>/dev/null
  fi
  have ctags && grep -vE '\.(cs|d\.ts)$' "$1" | tags -L -
}
build() {
  all=
  if checkout; then
    files > "$idx.files.$$"
    index_list "$idx.files.$$"
    rm -f "$idx.files.$$"
  else
    have cs-symbols && cs-symbols --tsv --dir .
    have ctags && tags -R --exclude=node_modules --exclude=bin --exclude=obj --exclude=.git .
  fi
}
if [ "$mode" = file ]; then
  case "$file" in
    *.cs) have cs-symbols && cs-symbols --tsv "$file" ;;
    *) all=1 langs=all; have ctags && tags "$file" ;;
  esac
  exit 0
fi
cd "$root" || exit 3
dir="$HOME/.cache/symbol-index"; mkdir -p "$dir"
# v2: an index with the checkout's new files too (an older one lacks them: made again).
idx="$dir/$(printf %s "$root" | cksum | cut -d' ' -f1).v2.tsv"
if [ ! -s "$idx" ] || [ -n "$(find "$idx" -mmin +10 2>/dev/null)" ]; then
  build > "$idx.$$" 2> "$idx.err" && mv -f "$idx.$$" "$idx"
elif checkout; then
  # Written since the index was: read again, in place of their old lines.
  files > "$idx.files.$$"
  find . \( -name node_modules -o -name .git -o -name bin -o -name obj \) -prune -o -type f -newer "$idx" -print 2>/dev/null |
    sed 's|^\./||' | grep -Fxf "$idx.files.$$" > "$idx.changed.$$"
  if [ -s "$idx.changed.$$" ]; then
    { awk -F'	' 'NR == FNR { gone[$0] = 1; next } !($1 in gone)' "$idx.changed.$$" "$idx"; index_list "$idx.changed.$$"; } > "$idx.$$" 2>/dev/null &&
      mv -f "$idx.$$" "$idx"
  fi
  rm -f "$idx.files.$$" "$idx.changed.$$"
fi
cat "$idx.err" >&2 2>/dev/null
awk -F'\t' -v q="$q" -v lim="$limit" '
  # The counts start at 0: unset, they are "" and the first match would be kept under another key.
  BEGIN { a = 0; b = 0; for (i = 1; i <= length(q); i++) re = re (i > 1 ? ".*" : "") substr(q, i, 1) }
  q == "" { next }
  { n = tolower($5) }
  index(n, q) { if (a < lim) A[a] = $0; a++; next }
  n ~ re { if (b < lim) B[b] = $0; b++ }
  END {
    printf "#\t%d\t%d\n", NR, a + b
    for (i = 0; i < a && i < lim; i++) print A[i]
    for (i = 0; i < b && a + i < lim; i++) print B[i]
  }' "$idx"
exit 0`;

// The short word drawn before a symbol, and its color.
const KIND = {
  namespace: "ns", module: "module", package: "pkg", class: "class", record: "record", "record struct": "record",
  struct: "struct", interface: "iface", enum: "enum", "enum member": "member", enumerator: "member", delegate: "delegate",
  method: "fn", function: "fn", constructor: "ctor", destructor: "dtor", generator: "fn", getter: "get", setter: "set",
  property: "prop", field: "field", member: "member", constant: "const", variable: "var", local: "var", event: "event",
  indexer: "index", operator: "op", alias: "type", typedef: "type",
};
const TYPES = new Set(["class", "record", "record struct", "struct", "interface", "enum", "delegate", "alias", "typedef"]);
const CALLS = new Set(["method", "function", "constructor", "destructor", "generator", "getter", "setter", "operator", "indexer"]);
const kindColor = (t, kind) => TYPES.has(kind) ? t.ansi3 : CALLS.has(kind) ? t.ansi5 : kind === "namespace" || kind === "module" ? t.dim : t.ansi4;

export const modeOf = (text) => (text.startsWith("@") ? "file" : text.startsWith("#") ? "project" : null);
const typedOf = (view) => view.input.value().slice(1).trim().toLowerCase().replace(/\s+/g, "");
// What a project is asked for: the name part ("Type.member" asks for the member), in the
// characters the machine's search is given (no regex characters).
const wordOf = (q) => { const dot = q.lastIndexOf("."); return (dot >= 0 ? q.slice(dot + 1) : q).replace(/[^a-z0-9_]/g, ""); };
const base = (p) => p.slice(p.lastIndexOf("/") + 1);
const tail = (container) => container.split(".").pop() ?? "";
const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

function parse(out) {
  const list = [];
  for (const line of String(out ?? "").split("\n")) {
    if (!line || line.startsWith("#\t")) continue;
    const [path, ln, col, kind, name, container = "", signature = ""] = line.split("\t");
    if (!name || !kind) continue;
    list.push({ path, line: Number(ln) || 1, col: Number(col) || 1, kind, name, container, signature, low: name.toLowerCase() });
  }
  return list;
}

async function run(args, on) {
  const r = await sh(["-c", SCRIPT, "symbols", ...args], { on: on ?? null, timeout: 120_000 });
  const missing = [...new Set([...String(r.stderr ?? "").matchAll(/^missing\t(\S+)/gm)].map((m) => m[1]))];
  if (r.code !== 0 && !r.stdout) throw new Error(String(r.stderr ?? "").trim().split("\n").pop() || `the symbol reader stopped (${r.code})`);
  return { out: String(r.stdout ?? ""), missing };
}

async function readFile(file, on) {
  const { out, missing } = await run(["", "file", file], on);
  return { list: parse(out), missing };
}

async function search(root, word, on) {
  const { out, missing } = await run([root, "query", "", word, String(LIMIT)], on);
  const head = out.slice(0, out.indexOf("\n")).split("\t");
  return { total: Number(head[1]) || 0, matches: Number(head[2]) || 0, list: parse(out), missing };
}

// Where a name starts a word: its first letter, after _ . - $ or a space, a capital after a small
// letter (camelCase), a digit after a letter.
function wordStart(name, i) {
  if (i === 0) return true;
  const c = name[i], p = name[i - 1];
  if ("_.-$ ".includes(p)) return true;
  if (c >= "A" && c <= "Z" && !(p >= "A" && p <= "Z")) return true;
  return c >= "0" && c <= "9" && !(p >= "0" && p <= "9");
}

// How well `q` (lower case, no spaces) matches a name: the name containing it scores most (at
// its start, at a word start), then its letters in order, by word starts first ("lb" finds
// ListBerths). Null when it doesn't match. `hits`: the matched ranges of the name, to light.
function score(name, low, q) {
  const at = low.indexOf(q);
  if (at >= 0) {
    let sc = 1000 - at * 3 - (low.length - q.length);
    if (at === 0) sc += 600; else if (wordStart(name, at)) sc += 300;
    if (low.length === q.length) sc += 400;
    return { sc, hits: [[at, at + q.length]] };
  }
  let i = 0, sc = 0, prev = -2;
  const hits = [];
  for (const ch of q) {
    let j = -1;
    if (prev >= 0 && low[prev + 1] === ch) j = prev + 1;
    else {
      for (let k = i; k < low.length; k++) if (low[k] === ch && wordStart(name, k)) { j = k; break; }
      if (j < 0) j = low.indexOf(ch, i);
    }
    if (j < 0) return null;
    sc += wordStart(name, j) ? 30 : j === prev + 1 ? 15 : 1;
    sc -= Math.min(j - i, 10);
    if (hits.length && hits[hits.length - 1][1] === j) hits[hits.length - 1][1] = j + 1;
    else hits.push([j, j + 1]);
    prev = j; i = j + 1;
  }
  return { sc: sc - (low.length - q.length) * 0.5, hits };
}

// "Type.member": the part before the last dot must be in the symbol's container.
function match(s, q) {
  const dot = q.lastIndexOf(".");
  if (dot > 0 && dot < q.length - 1) {
    if (!s.container.toLowerCase().includes(q.slice(0, dot))) return null;
    return score(s.name, s.low, q.slice(dot + 1));
  }
  return score(s.name, s.low, q);
}

// Nesting in an outline: a symbol is one deeper than the symbol its container names.
function depths(list) {
  const seen = new Map(), out = [];
  for (const s of list) {
    const d = s.container && seen.has(s.container) ? seen.get(s.container) + 1 : 0;
    out.push(d);
    const own = s.container ? `${s.container}.${s.name}` : s.name;
    if (!seen.has(own)) seen.set(own, d);
  }
  return out;
}

// The matches of `q` in `list`, best first.
function rank(list, q) {
  const word = wordOf(q);
  if (!word) return [];
  // The letters in order, tested by the native regex engine first: scoring is slow here.
  const sieve = new RegExp(word.split("").join(".*"));
  const found = [];
  for (const s of list) {
    if (!sieve.test(s.low)) continue;
    const m = match(s, q);
    if (m) found.push({ symbol: s, hits: m.hits, sc: m.sc, depth: 0 });
  }
  return found.sort((a, b) => b.sc - a.sc || a.symbol.name.length - b.symbol.name.length || a.symbol.path.localeCompare(b.symbol.path) || a.symbol.line - b.symbol.line);
}

export class Symbols {
  constructor() {
    this.key = null; this.error = null; this.missing = []; this.file = null; this.on = null; this.root = null;
    // "@": the file's symbols. `loading`: they are being read.
    this.list = null; this.loading = false;
    // "#": the project's answer to the last search { key, word, list, total, matches }, how many
    // symbols the project has, and whether a search is out (`asking`, by turn).
    this.found = null; this.total = null; this.asking = false; this.askTurn = 0;
    this.matches = 0; this.turn = 0; this.lastMode = null;
  }

  active(view) { return modeOf(view.input.value()) != null; }
  kind(view) { return modeOf(view.input.value()); }

  // What to read for the mode the field is in: { key, mode, root, file, on } or { wait } / { error }.
  source(view) {
    const mode = this.kind(view);
    if (mode === "file") {
      const file = view.from?.file;
      if (!file) return { error: "Open a file in the editor to list its symbols" };
      return { key: `file\n${view.from.on ?? ""}\n${file}`, mode, root: null, file, on: view.from.on ?? null };
    }
    if (!view.root) return view.error ? { error: view.error } : { wait: true };
    return { key: `${view.on ?? ""}\n${view.root}`, mode, root: view.root, file: null, on: view.on ?? null };
  }

  // The last search's candidates still hold every match of `word`: the same word, or a longer
  // one when nothing was left out of the answer.
  covers(word) {
    const f = this.found;
    if (!f || f.key !== this.key) return false;
    return f.word === word || (word.startsWith(f.word) && f.word !== "" && f.matches <= f.list.length);
  }

  // From the field's change: the rows follow once the typing pauses. Switching between files
  // and a symbol mode shows at once, so a row of the other kind is never picked.
  typed(view, cx) {
    const mode = this.kind(view), turn = ++this.turn;
    if (mode !== this.lastMode) { this.lastMode = mode; this.show(view); return; }
    cx.timer.after(WAIT[mode] ?? 80, (cx) => {
      if (turn !== this.turn || this.kind(view) !== mode) return;
      view.at = 0;
      this.show(view);
      if (mode === "project") this.askFor(view, cx);
      cx.notify();
    });
  }

  // "#": the project's machine is asked for what the field says, unless the last answer covers it.
  askFor(view, cx) {
    const word = wordOf(typedOf(view));
    if (!this.key || !this.root || (this.covers(word) && word !== "")) return;
    if (word === "" && this.total != null) return;
    const turn = ++this.askTurn, key = this.key, root = this.root, on = this.on;
    this.asking = true;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      let got = null, error = null;
      try { got = await search(root, word, on); } catch (e) { error = String(e?.message ?? e); }
      if (this.key !== key) return;
      if (got) { this.total = got.total; this.missing = got.missing; }
      if (turn !== this.askTurn) return;
      this.asking = false;
      if (error) this.error = error;
      else { this.error = null; this.found = { key, word, list: got.list, total: got.total, matches: got.matches }; }
      this.show(view);
      // Typed on meanwhile, past what this answer holds.
      if (this.kind(view) === "project" && !this.covers(wordOf(typedOf(view)))) this.askFor(view, cx);
      cx.notify();
    });
  }

  // From render: for "@", reads the file's symbols once a file; for "#", asks the project at once
  // (with nothing typed, that makes its index ready while the name is typed).
  ensure(view, cx) {
    if (!this.active(view)) return;
    const src = this.source(view);
    if (src.error || src.wait) { this.error = src.error ?? null; this.key = null; this.list = null; return; }
    if (src.key === this.key) return;
    this.key = src.key; this.error = null; this.missing = []; this.file = src.file; this.on = src.on; this.root = src.root;
    if (src.mode === "project") {
      this.found = null; this.total = null; this.asking = false;
      this.show(view);
      this.askFor(view, cx);
      return;
    }
    this.list = null; this.loading = true;
    this.show(view);
    const key = src.key;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      let got = null, error = null;
      try { got = await readFile(src.file, src.on); } catch (e) { error = String(e?.message ?? e); }
      if (this.key !== key) return;
      this.loading = false;
      if (error) this.error = error;
      else { this.list = got.list; this.missing = got.missing; }
      this.show(view);
      cx.notify();
    });
  }

  // The rows for what the field says (after its "@" or "#").
  show(view) {
    const mode = this.kind(view), q = typedOf(view);
    this.lastMode = mode;
    view.rows = []; view.total = 0; this.matches = 0;
    if (mode === "project") {
      // The last answer, also while a newer one is asked for: it narrows as letters are added.
      const f = this.found;
      if (!q || !f || f.key !== this.key || !wordOf(q).startsWith(f.word)) return;
      const found = rank(f.list, q);
      this.matches = found.length;
      view.rows = found.slice(0, SHOWN);
      view.total = found.length;
      return;
    }
    const list = this.list;
    if (!list) return;
    if (!q) {
      const d = depths(list);
      view.rows = list.slice(0, OUTLINE).map((s, i) => ({ symbol: s, hits: [], depth: d[i] }));
      view.total = list.length;
      return;
    }
    const found = rank(list, q);
    this.matches = found.length;
    view.rows = found.slice(0, SHOWN);
    view.total = found.length;
  }

  // Where a row opens: { path, on, line, col }.
  target(view, r) {
    const s = r.symbol;
    if (this.kind(view) === "file") return { path: this.file, on: this.on, line: s.line, col: s.col };
    return { path: ops.under(view.root, s.path), on: view.on ?? null, line: s.line, col: s.col };
  }

  title(view) { return this.kind(view) === "file" ? "Go to Symbol in File" : "Go to Symbol in Project"; }
  hint() { return "Type.member narrows · delete the @ or # for files"; }

  status(view) {
    const where = this.on ?? view.on ?? "this computer";
    const missing = this.missing.length ? `${this.missing.join(" and ")} not found on ${where}` : "";
    if (this.error) return this.error;
    const q = typedOf(view);
    if (this.kind(view) === "file") {
      if (this.loading) return "Reading the symbols…";
      if (!this.list) return "";
      const n = this.list.length;
      if (!n) return missing || "No symbols found";
      const says = q ? (this.matches ? `${num(this.matches)} of ${num(n)} symbols` : "No symbol matches") : `${num(n)} symbols in ${base(this.file ?? "")}`;
      return says + (missing ? ` · ${missing}` : "");
    }
    if (!this.key) return "Reading the project…";
    const first = this.total == null ? " (indexing the project the first time takes a few seconds)" : "";
    const tail2 = (this.asking ? " · looking…" : "") + (missing ? ` · ${missing}` : "");
    if (!wordOf(q)) return this.total == null ? `Indexing the project's symbols…${missing ? ` · ${missing}` : ""}` : `Type to search ${num(this.total)} symbols${tail2}`;
    const f = this.found;
    if (!f || !wordOf(q).startsWith(f.word)) return `Looking…${first}`;
    if (this.total === 0) return missing || "No symbols found";
    if (!this.matches) return this.asking ? `Looking…${first}` : `No symbol matches${tail2}`;
    const cut = f.matches > f.list.length;
    const of = cut ? ` of ${num(f.matches)} (type more to narrow)` : "";
    return (this.matches > SHOWN ? `The best ${SHOWN} of ${num(this.matches)} matches${of}` : `${num(this.matches)} matches${of}`) + tail2;
  }

  row(view, t, r, i) {
    const s = r.symbol, file = this.kind(view) === "file";
    const pieces = [];
    let at = 0;
    for (const [a, b] of r.hits) {
      if (a > at) pieces.push({ text: s.name.slice(at, a), hit: false });
      pieces.push({ text: s.name.slice(a, b), hit: true });
      at = b;
    }
    if (at < s.name.length) pieces.push({ text: s.name.slice(at), hit: false });
    const where = file
      ? (r.hits.length && s.container ? tail(s.container) : "")
      : `${s.container ? `${tail(s.container)} · ` : ""}${base(s.path)}:${s.line}`;
    const sig = CALLS.has(s.kind) || TYPES.has(s.kind) ? s.signature : "";
    return h_flex()
      .id(`gts-${i}`)
      .flex_none()
      .h(ROW)
      .mx(4)
      .px(10)
      .gap(8)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .when(i === view.at, (el) => el.bg(t.hover))
      .hover((st) => st.bg(t.hover))
      .on_click(() => view.pick(r))
      .when(r.depth > 0, (el) => el.child(div().flex_none().w(Math.min(r.depth, 8) * 14)))
      .child(div().flex_none().w(44).text_size(10.5).text_color(kindColor(t, s.kind)).child(KIND[s.kind] ?? s.kind))
      .child(h_flex().flex_none().max_w(300).overflow_hidden().text_color(t.foreground)
        .children(pieces.map((p) => div().flex_none().whitespace_nowrap().when(p.hit, (d) => d.text_color(t.accent).font_semibold()).child(p.text.replace(/ /g, " ")))))
      .when(Boolean(sig), (el) => el.child(div().flex_shrink_1().min_w(0).max_w(260).truncate().text_size(11.5).text_color(t.dim).child(sig)))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(where))
      .when(file && !r.hits.length, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(s.line))));
  }
}
