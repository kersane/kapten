// kapten preview-find: in the Markdown preview the find bar shows its match there, lit and
// scrolled into sight, instead of going back to the text. (The Edit button still goes to the
// text, at the match.)
//
// The preview gives no way to scroll to a piece of its text, nor says where a piece is drawn. So
// the match's place is measured: a hidden copy of its block's Markdown up to the match's line,
// laid out once as wide as the page, is as tall as the line is far down that block. An unseen
// marker around that height is then put in the scroll area and brought into sight with the
// area's ScrollHandle (scroll_to_item: the least scroll that shows it). Blocks before it (text
// cut by images or diagrams) add their drawn heights, reported by the page (`block`).
import { div } from "gpui-kit";
import { TextView, ScrollHandle, v_flex } from "gpui-base";
import { settings } from "herdr";

const PAD = 20, GAP = 8; // the preview area's py(20) and the page's gap(8) between blocks
const LINE = 28; // about a line: a match this far inside the view's edges is in sight

const zoom = () => settings()?.zoom || 1;

// Gives a new doc its preview's scroll handle (handles can't be made while drawing, and one
// attached later would move the page to the top).
export function prepare(d) {
  if (d.previewScroll) return;
  try { d.previewScroll = ScrollHandle.new(); } catch { /* while drawing: made by seek() */ }
}

export function release(d) {
  d.previewScroll?.release();
  d.previewScroll = null;
}

// Shows the find bar's current match in `d`'s preview. After a step, a search or Go to match.
export function seek(d) {
  if (!d?.preview || !d.markdown || !d.state) return;
  const f = d.side.find, m = f.at >= 0 ? f.matches[f.at] : null;
  if (!m) return;
  const preview = d.markdownPreview?.source === d.text ? d.markdownPreview : null;
  const links = preview?.links, source = links?.text ?? d.text;
  const blocks = preview?.blocks ?? [{ type: "text", start: 0, end: source.length, text: source }];
  const start = links?.start(m.start) ?? m.start;
  const block = blocks.findIndex(b => b.type === "text" && b.start <= start && start < b.end);
  if (block < 0) return;
  const b = blocks[block];
  const text = b.text ?? source.slice(b.start, b.end);
  const pos = (b.prefixLength ?? 0) + start - b.start;
  const cut = text.lastIndexOf("\n", pos - 1) + 1;
  prepare(d);
  if (!d.previewScroll) return;
  d.seekN = (d.seekN ?? 0) + 1;
  d.seek = { n: d.seekN, block, text: text.slice(0, cut) };
  if (!d.seek.text.trim()) { const s = d.seek; d.seek = null; place(d, s, 0); }
}

// A block of the preview's page (`el`, the i-th), wrapped to tell its drawn height (logical px),
// for the blocks above a match. Only in the file's own preview, not a page beside its text.
export function block(d, tab, i, el) {
  if (tab !== d) return el;
  return v_flex().id(`fe-blk-${d.n}-${i}`).w_full().min_w(0).flex_none()
    .on_size_change((size) => { (d.blockH ??= [])[i] = size.height / zoom(); })
    .child(el);
}

// The hidden copy being measured, laid over the page's column (as wide as its text). Draws
// nothing and is gone once measured.
export function layer(d) {
  const s = d.seek;
  if (!s || !d.preview) return null;
  // A column (as the page's blocks are) inside a box of no height: the column keeps the copy's
  // own height. A first report before the text is laid out says 0: wait for the real one.
  return div().absolute().top(0).left(0).w_full().h(0).overflow_hidden().opacity(0)
    .child(v_flex().id(`fe-seek-${d.n}-${s.n}`).w_full().min_w(0).flex_none()
      .on_size_change((size, cx) => {
        if (d.seek !== s || !(size.height > 0)) return;
        d.seek = null;
        place(d, s, size.height / zoom());
        cx.notify();
      })
      .child(TextView.markdown(`fe-seek-md-${d.n}-${s.n}`, s.text).raw_html(false).scrollable(false)));
}

// The match's line is `h` down its block: unless it is in sight already, scroll to it.
function place(d, s, h) {
  let y = PAD + h;
  for (let j = 0; j < s.block; j++) y += (d.blockH?.[j] ?? 0) + GAP;
  const sc = d.previewScroll;
  const vh = sc.viewport_size().height, top = sc.offset().y, all = sc.content_size().height;
  if (vh > 0 && y >= top + LINE && y + 2 * LINE <= top + vh) return;
  // A marker most of the view tall, the line in its middle: scrolled down to it, the line comes
  // out a little below the middle of the view; scrolled up, a little above.
  const mh = vh > 0 ? Math.round(vh * 0.8) : 400;
  let mt = Math.max(0, Math.round(y + LINE / 2 - mh / 2));
  if (all > 0) mt = Math.max(0, Math.min(mt, all - mh));
  d.seekMark = { top: mt, height: mh };
  sc.scroll_to_item(1); // the area's second child: the marker
}

// The marker, the scroll area's second child (after the page). No id: presses go through it.
export function marker(d) {
  const mk = d.seekMark;
  return mk ? div().absolute().left(0).top(mk.top).w(1).h(mk.height) : null;
}
