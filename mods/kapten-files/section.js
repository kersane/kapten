// Sidebar sections fold to their heading and back, as VS Code's views do. A section is a block in
// the sidebar's `sidebar-lists` column; folded, it is resized to its heading's height (the layout
// keeps that across restarts), and unfolding gives back the size it had, kept in shared
// `sidebar.sections`. Dragging a folded section's edge open unfolds it too: folded is only ever
// "as short as its heading". The same few lines are in kapten-files (section.js, for Changes) and in the Files
// panel (patch marker `kapten fold`).
import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, shared, setShared } from "herdr";

const LIST = "sidebar-lists", KEPT = "sidebar.sections";
const findNode = (n, id) => (n?.id === id ? n : (n?.children ?? []).reduce((f, c) => f ?? findNode(c, id), null));

// The section block whose content passes `match`, or null when it isn't in the sidebar's list.
export function sectionOf(match) {
  return (findNode(layout(), LIST)?.children ?? []).find(n => n.content?.mod && match(n.content)) ?? null;
}

export const isFolded = (node, head) => node?.size?.px != null && node.size.px <= head + 2;

export function toggleSection(node, head) {
  if (!node) return;
  const kept = { ...(shared(KEPT) ?? {}) };
  if (isFolded(node, head)) return void run("layout.resize", { id: node.id, ...(kept[node.id] ?? { weight: 1 }) });
  kept[node.id] = node.size?.px != null ? { px: node.size.px } : { weight: node.size?.weight ?? 1 };
  setShared(KEPT, kept);
  run("layout.resize", { id: node.id, px: head });
}

// The heading's title with a chevron before it; a click on either folds or unfolds the section.
export function foldTitle(t, node, head, title, id) {
  if (!node) return title;
  const folded = isFolded(node, head);
  return h_flex().id(id).gap(3).min_w(0).items_center().cursor_pointer().hover(s => s.text_color(t.foreground))
    .tooltip(folded ? "Expand" : "Collapse")
    .on_click(() => toggleSection(node, head))
    .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none())
    .child(title);
}
