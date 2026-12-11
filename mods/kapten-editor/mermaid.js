// kapten mermaid: Mermaid diagrams in the Markdown preview. A ```mermaid fence is a block of its
// own, shown as a PNG that mermaid-render.mjs draws on this computer, whatever machine the file is
// on: the bundled mermaid.min.js in a headless Chromium-family browser, else Mermaid's command
// line (`mmdc`) when someone installed it. A diagram is drawn once for its text and the light
// or dark look and kept in data/file-editor-preview/mermaid/; one being typed is drawn after a
// pause, with the last picture of it shown meanwhile.
import { div, image } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { appHome, exec, settings, checking } from "herdr";
import { mkdir, writeFile } from "fs/promises";

const DIR = "data/file-editor-preview/mermaid";
// How long the text of a diagram stays the same before it is drawn.
const WAIT = 700;
const OPEN = /^ {0,3}(`{3,}|~{3,})[ \t]*mermaid[ \t]*$/i;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

// key (text and look) -> { state: "wait" | "busy" | "ok" | "error" | "missing", code, at, asset, width, height, error }
const entries = new Map();
// A diagram's place (document and which diagram in it) -> the key it shows now, and the last
// one drawn there: shown while the new text waits.
const slots = new Map(), drawn = new Map();
// The places switched to show the diagram's text (its Code button), until switched back.
const showCode = new Set();
let running = false;

function hash(s) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}
const keyOf = code => `${hash(code)}-${settings().dark !== false ? "d" : "l"}`;

// The ```mermaid fences between `from` and `to` of `source`, skipping other fenced code.
function fences(source, from, to) {
  const found = [];
  let at = from, open = null;
  while (at < to) {
    const nl = source.indexOf("\n", at), end = nl < 0 || nl >= to ? to : nl + 1;
    const line = source.slice(at, end).replace(/\r?\n$/, "");
    if (open) {
      const close = line.match(FENCE);
      if (close && close[1][0] === open.mark[0] && close[1].length >= open.mark.length && !line.slice(close[0].length).trim()) {
        if (open.mermaid) found.push({ start: open.start, end, code: source.slice(open.body, at).replace(/\r?\n$/, "") });
        open = null;
      }
    } else {
      const m = line.match(FENCE);
      if (m) open = { mark: m[1], start: at, body: end, mermaid: OPEN.test(line) };
    }
    at = end;
  }
  if (open?.mermaid) found.push({ start: open.start, end: to, code: source.slice(open.body, to).replace(/\r?\n$/, "") });
  return found;
}

// The preview's blocks with each mermaid fence as a block of its own. `blocks`: the image scan's,
// or null (one text block). Blocks with a prefix (a list's or quote's) are left whole.
export function split(source, blocks) {
  if (!/(`{3,}|~{3,})[ \t]*mermaid/i.test(source)) return blocks;
  const out = [];
  for (const b of blocks ?? [{ type: "text", start: 0, end: source.length, text: source }]) {
    if (b.type !== "text" || b.prefixLength) { out.push(b); continue; }
    let at = b.start;
    const text = (s, e) => { if (source.slice(s, e).trim()) out.push({ type: "text", start: s, end: e, text: source.slice(s, e) }); };
    for (const f of fences(source, b.start, b.end)) {
      text(at, f.start);
      out.push({ type: "mermaid", start: f.start, end: f.end, code: f.code });
      at = f.end;
    }
    if (at === b.start) out.push(b);
    else text(at, b.end);
  }
  return out;
}

function want(slot, code) {
  const key = keyOf(code);
  slots.set(slot, key);
  if (!entries.has(key)) entries.set(key, { state: "wait", code, at: Date.now() });
  return [key, entries.get(key)];
}

// Starts the drawing of diagrams that wait, from the editor's render. One runner at a time; it
// waits for the text to settle, draws what is still shown, and goes again while more wait.
export function kick(cx) {
  if (running || checking()) return;
  const waiting = () => [...new Set(slots.values())].map(k => [k, entries.get(k)]).filter(([, e]) => e?.state === "wait");
  if (!waiting().length) return;
  running = true;
  cx.spawn(async cx => {
    try {
      for (;;) {
        await cx.sleep(WAIT);
        const all = waiting();
        if (!all.length) break;
        const now = Date.now(), ready = all.filter(([, e]) => now - e.at >= WAIT);
        if (!ready.length) continue;
        // Texts typed past and no longer shown anywhere are not drawn.
        const shown = new Set(slots.values());
        for (const [k, e] of entries) if (e.state === "wait" && !shown.has(k)) entries.delete(k);
        await draw(ready);
        cx.notify();
      }
    } finally { running = false; }
  });
}

async function draw(batch) {
  const dir = `${appHome()}/${DIR}`, job = `${dir}/job.json`;
  for (const [, e] of batch) e.state = "busy";
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(job, JSON.stringify({ dark: settings().dark !== false, items: batch.map(([k, e]) => ({ code: e.code, out: `${dir}/${k}.png` })) }));
    const r = await exec("node", [`${appHome()}/mods/kapten-editor/mermaid-render.mjs`, job], { timeout: 60000 * Math.min(10, batch.length + 1) });
    let result = null;
    try { result = JSON.parse(r.stdout || "null"); } catch { /* said below */ }
    if (!result || (!Array.isArray(result) && !result.missing)) throw new Error((r.stderr || "The diagram helper failed").trim());
    if (result.missing) {
      for (const [, e] of batch) Object.assign(e, { state: "missing" });
      return;
    }
    batch.forEach(([k, e], i) => {
      const got = result[i];
      if (got?.width) Object.assign(e, { state: "ok", asset: `${DIR}/${k}.png`, width: got.width, height: got.height });
      else Object.assign(e, { state: "error", error: got?.error ?? "No picture" });
    });
  } catch (err) {
    const text = String(err?.message ?? err);
    for (const [, e] of batch) Object.assign(e, { state: "error", error: /not found|cannot find|ENOENT|No such file/i.test(text) ? "Node isn't on this computer's PATH: the diagrams are drawn with it." : text.slice(0, 600) });
  }
}

// Refresh: diagrams that failed, or found no mmdc, are tried again.
export function retry() {
  for (const [k, e] of entries) if (e.state === "error" || e.state === "missing") entries.delete(k);
}

// The block in the preview. `n`: which diagram of the document it is.
export function view(t, d, tab, block, n) {
  const slot = `${d.n}:${n}`, [key, e] = want(slot, block.code);
  if (e.state === "ok") drawn.set(slot, key);
  const pic = e.state === "ok" ? e : entries.get(drawn.get(slot));
  const width = tab.markdownWidth || 600;
  const box = v_flex().id(`fe-mermaid-${tab.n}-${block.start}`).w_full().min_w(0).flex_none().gap(6);
  const note = text => div().text_size(12).text_color(t.muted).child(text);
  const code = () => TextView.markdown(`fe-mermaid-code-${tab.n}-${block.start}`, "```mermaid\n" + block.code + "\n```").scrollable(false);
  if (e.state === "error") return box.child(note("Mermaid: " + e.error)).child(code());
  if (e.state === "missing") return box.child(note("Mermaid diagrams need a Chromium browser (Edge, Chrome, Chromium, Brave) or Mermaid's command line (mmdc); neither is on this computer.")).child(code());
  // Diagram | Code above it: the diagram's text instead of its picture (still drawn meanwhile).
  const asText = showCode.has(slot);
  const pick = (name, label, on, text) => div().id(`fe-mermaid-${name}-${tab.n}-${block.start}`).h(20).px(7).flex().items_center()
    .rounded(5).text_size(11.5).cursor_pointer().text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.selected))
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => { if (text) showCode.add(slot); else showCode.delete(slot); cx.notify(); })
    .child(label);
  const top = box.child(h_flex().gap(2).items_center().child(pick("diagram", "Diagram", !asText, false)).child(pick("code", "Code", asText, true)));
  if (asText) return top.child(code());
  if (pic?.state === "ok") {
    const w = Math.min(width, pic.width);
    return top.child(image(pic.asset).w(w).h(w * pic.height / pic.width).when(e.state !== "ok", el => el.opacity(0.5)))
      .when(e.state !== "ok", el => el.child(note("Drawing the diagram…")));
  }
  return top.child(h_flex().h(48).items_center().child(note("Drawing the diagram…")));
}
