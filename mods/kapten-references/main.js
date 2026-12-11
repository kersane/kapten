// References: where the symbol at the editor's cursor is used (Shift+F12), or where it is
// defined (F12), as a language server answers. A popup the editor opens with shared
// `references.ask` = { op: "references" | "definition", path, on, line, col, dirty, at }.
//
// The answer comes from `lsp-bridge` on the file's machine (extras/tools/lsp-bridge): a helper that
// keeps csharp-ls / typescript-language-server running per project, started on the first
// question about it, so that question waits while the project loads (C#: up to a minute).
// A definition with one place opens it at once; otherwise the places are listed, by file.
// Up/Down choose, Enter or a click opens in the editor, Esc closes.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { layout, focused, theme, props, shared, setShared, run, closeOverlay, nextCommand, notify, checking } from "herdr";

// sh.js: `exec("sh")` that also finds Git's sh on Windows (a local Windows space).
import { sh } from "./sh.js";

const EDITOR = "kapten-editor";
const ROW = 26, HEAD = 28, TALL = 18;
const FRESH = 5_000, WAIT = 420_000;
// Asks the bridge on the file's machine, finding it where the shell's PATH may not.
const ASK = 'PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; command -v lsp-bridge >/dev/null 2>&1 || { echo \'{"ok":false,"error":"lsp-bridge is not installed on this machine"}\'; exit 0; }; exec lsp-bridge query "$1"';

// The window-wide editor block (kapten), if the layout has one.
function editorDock() {
  const find = (n, up) => (n?.content?.mod === EDITOR && n.content.props?.global ? (up ?? n.id) : (n?.children ?? []).reduce((id, c) => id ?? find(c, n?.id === "editor" ? n.id : up), null));
  return find(layout());
}
const base = (p) => p.slice(p.lastIndexOf("/") + 1);
const dirOf = (p, root) => { const d = p.slice(0, p.lastIndexOf("/")); return root && d.startsWith(root) ? d.slice(root.length + 1) : d; };
const LANG = { csharp: "C#", typescript: "TypeScript" };

export default class References extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.overlay = p.overlay;
    const ask = p.ask ?? shared("kapten-references.ask");
    this.ask = ask && (p.ask || Date.now() - (ask.at ?? 0) < FRESH) ? ask : null;
    this.items = []; this.at = 0; this.answer = null; this.error = null; this.started = Date.now();
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    if (!p.ask) setShared("kapten-references.ask", null);
    cx.timer.after(300, () => this.handle.focus());
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.handle.focus();
        cx.notify();
      }
    });
    if (!this.ask) { this.error = "Nothing to look up: put the cursor on a name in the editor."; return; }
    // Seconds waited, while a project loads: the text says so, once a second (a data timer).
    cx.timer.every(1000, (cx) => { if (!this.answer && !this.error) cx.notify(); });
    cx.spawn(async (cx) => {
      const q = { op: this.ask.op, file: this.ask.path, line: this.ask.line, col: this.ask.col };
      let a;
      try {
        const r = await sh(["-c", ASK, "ask", JSON.stringify(q)], { on: this.ask.on ?? null, timeout: WAIT });
        a = JSON.parse(String(r.stdout ?? "").trim().split("\n").pop() || "{}");
        if (!r.stdout && r.stderr) a = { ok: false, error: String(r.stderr).trim().split("\n").pop() };
      } catch (e) { a = { ok: false, error: String(e?.message ?? e) }; }
      if (!a.ok) { this.error = a.error || "The language server gave no answer"; this.install = a.install ?? null; cx.notify(); return; }
      this.answer = a; this.items = a.items ?? [];
      if (this.ask.op === "definition" && this.items.length === 1) { this.open(this.items[0]); return; }
      cx.notify();
    });
  }

  // The rows: a heading per file, then its places. `at` counts places only.
  rows() {
    const out = [];
    let file = null, n = 0;
    for (const it of this.items) {
      if (it.path !== file) {
        file = it.path;
        out.push({ head: true, path: it.path, count: this.items.filter((x) => x.path === it.path).length });
      }
      out.push({ item: it, index: n++ });
    }
    return out;
  }

  move(by) {
    const n = this.items.length;
    if (!n) return;
    this.at = (this.at + by + n) % n;
    const at = this.rows().findIndex((r) => r.item && r.index === this.at);
    this.scroll.scroll_to_item(at);
  }

  close() { closeOverlay(this.overlay); }

  // In the editor, the name selected at its place.
  open(it) {
    if (!it || this.gone) return;
    this.gone = true;
    const tab = focused()?.tab ?? null;
    const end = it.endLine === it.line ? it.endCol - 1 : it.col - 1;
    setShared(`${EDITOR}.open`, { tab, path: it.path, on: this.ask?.on ?? null, at: Date.now(), select: { line: it.line, start: it.col - 1, end } });
    const dock = editorDock();
    if (dock) run("layout.show", { id: dock });
    this.close();
  }

  status(t) {
    const what = this.ask?.op === "definition" ? "definition" : "references";
    if (this.error) return this.error + (this.install ? `. Install it there with: ${this.install}` : "");
    if (!this.answer) {
      const s = Math.round((Date.now() - this.started) / 1000);
      return s < 3 ? `Asking the language server for ${what}…` : `Asking the language server for ${what}… ${s}s (the first question in a project loads it: C# can take a minute)`;
    }
    const a = this.answer, n = this.items.length, files = new Set(this.items.map((i) => i.path)).size;
    if (!n) return what === "definition" ? "No definition found (it may be in a library)" : "No references found";
    const lang = LANG[a.lang] ?? a.lang;
    return `${n} ${n === 1 ? "place" : "places"} in ${files} ${files === 1 ? "file" : "files"} · ${lang} · ${a.ms < 1000 ? `${a.ms} ms` : `${(a.ms / 1000).toFixed(1)} s`}`
      + (this.ask?.dirty ? " · the file has unsaved changes: lines are as saved" : "");
  }

  line(t, it, i) {
    const text = it.text ?? "", lead = text.length - text.trimStart().length;
    const a = Math.max(0, it.col - 1 - lead), b = it.endLine === it.line ? Math.max(a, it.endCol - 1 - lead) : a;
    const shown = text.trim();
    return h_flex().id(`ref-${i}`).flex_none().h(ROW).mx(4).pl(22).pr(10).gap(10).items_center().rounded(6).cursor_pointer()
      .when(i === this.at, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
      .on_click(() => this.open(it))
      .child(div().flex_none().w(40).text_size(11).text_color(t.dim).child(String(it.line)))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().text_size(12.5).text_color(t.muted)
        .child(div().flex_none().whitespace_nowrap().child(shown.slice(0, a).replace(/ /g, " ")))
        .child(div().flex_none().whitespace_nowrap().text_color(t.accent).font_semibold().child(shown.slice(a, b).replace(/ /g, " ")))
        .child(div().flex_1().min_w(0).truncate().child(shown.slice(b).replace(/ /g, " "))));
  }

  render() {
    const t = theme(), rows = this.rows(), root = this.answer?.root ?? null;
    const name = this.answer?.name || (this.ask ? base(this.ask.path) : "");
    const title = this.ask?.op === "definition" ? "Definition" : "References";
    return v_flex().id("references").track_focus(this.handle).w_full().min_h(0).p(18).gap(10).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return this.close();
        if (e.key === "down") this.move(1);
        else if (e.key === "up") this.move(-1);
        else if (e.key === "enter") return this.open(this.items[this.at]);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().items_center().gap(8)
        .child(div().flex_none().text_size(15).font_semibold().text_color(t.foreground).child(title))
        .child(div().flex_none().text_size(13).font_semibold().text_color(t.accent).child(name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(root ? base(root) : ""))
        .child(div().id("refs-esc").flex_none().px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.close()).child("Esc")))
      .when(rows.length > 0, (el) => el.child(v_flex().id("refs-list").flex_none().h(Math.min(rows.length, TALL) * ROW).overflow_y_scrollbar().track_scroll(this.scroll)
        .children(rows.map((r, i) => r.head
          ? h_flex().id(`refs-file-${i}`).flex_none().h(HEAD).mx(4).px(8).gap(8).items_end().pb(4)
            .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child(base(r.path)))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(dirOf(r.path, root)))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(String(r.count)))
          : this.line(t, r.item, r.index)))))
      .child(h_flex().flex_none().px(4).gap(8).items_center().text_size(11).text_color(this.error ? t.blocked : t.dim)
        .when(!this.answer && !this.error, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().spin(900)))
        .child(div().flex_1().min_w(0).truncate().child(this.status(t)))
        .child(div().flex_none().text_color(t.dim).child("↑↓ choose · Enter opens")));
  }
}
