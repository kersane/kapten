// Plans waiting for review (kapten-side only, runs with the sidebar's agents part).
// A Claude Code hook on the agent's machine (~/.claude/hooks/herdr-plan-ready.sh) labels its
// terminal `herdr.plan=<epoch>:<plan file>` when Claude asks to leave plan mode. While that agent
// is blocked on Claude's approval menu the plan is pending: it opens in the window-wide editor,
// and the `kapten-plan-review` bar floating over the editor offers the menu's answers. Once the agent
// stops being blocked (answered from the bar or in the terminal), the label is cleared.
import { agents, terminals, layout, run, setShared, shared, notify, hc } from "herdr";

const LABEL = "herdr.plan";
const PENDING = "kapten-plan-review.pending";

const findNode = (n, id) => (n?.id === id ? n : (n?.children ?? []).reduce((f, c) => f ?? findNode(c, id), null));

// The window-wide editor block (kapten-editor with props { global: true }), if the layout has one.
function dockId() {
  // The block, or the column around it with id "editor" (the editor with the plan review under it).
  const find = (n, up) => (n?.content?.mod === "kapten-editor" && n.content.props?.global ? (up ?? n.id) : (n?.children ?? []).reduce((id, c) => id ?? find(c, n?.id === "editor" ? n.id : up), null));
  return find(layout());
}

export class PlanWatch {
  constructor(cx, persist) {
    this.opened = new Map(); // terminal -> label value already opened in the editor
    this.waiting = new Map(); // terminal -> { value, since }: seen blocked on that plan
    if (persist) cx.timer.every(1000, (cx) => this.tick(cx));
  }

  tick(cx) {
    const byAddress = new Map(agents().map((a) => [a.address, a]));
    const pending = [];
    for (const t of terminals()) {
      const value = t.labels?.[LABEL];
      if (!value || t.state !== "live") continue;
      const colon = value.indexOf(":");
      const path = colon > 0 ? value.slice(colon + 1) : "";
      if (!path) continue;
      const a = byAddress.get(t.address);
      const seen = this.waiting.get(t.address);
      const blocked = a?.status === "blocked";
      // Blocked again on something else (a later permission prompt) counts as answered too.
      const sameWait = blocked && (!seen || seen.value !== value || seen.since === (a.since ?? seen.since));
      if (sameWait) {
        if (!seen || seen.value !== value) this.waiting.set(t.address, { value, since: a.since ?? null });
        const p = {
          terminal: t.address, value, path, at: Number(value.slice(0, colon)) || 0,
          machine: t.address.includes("/") ? t.address.split("/")[0] : null,
          tab: a.tab, space: a.space_name, title: a.tab_name,
        };
        pending.push(p);
        if (this.opened.get(t.address) !== value) { this.opened.set(t.address, value); this.present(p, cx); }
      } else if (seen) {
        this.waiting.delete(t.address);
        this.opened.delete(t.address);
        hc(["label", t.address, `${LABEL}=`]).catch(() => {});
      }
    }
    if (JSON.stringify(pending) !== JSON.stringify(shared(PENDING) ?? [])) setShared(PENDING, pending);
    // The review section under the editor shows while a plan waits.
    const any = pending.length > 0;
    if (any !== this.reviewShown && findNode(layout(), "kapten-plan-review")) {
      this.reviewShown = any;
      run(any ? "layout.show" : "layout.hide", { id: "kapten-plan-review" });
    }
  }

  present(p, cx) {
    // A new version of the plan: comments on the old one would point at the wrong text.
    const comments = shared("kapten-plan-review.comments") ?? [];
    if (comments.some((c) => c.path === p.path)) setShared("kapten-plan-review.comments", comments.filter((c) => c.path !== p.path));
    const dock = dockId();
    const ask = () => setShared("kapten-editor.open", { tab: p.tab, path: p.path, on: p.machine, at: Date.now() });
    // A hidden editor block starts (or wakes) when shown, and its own restore of the files it had
    // open would replace a file asked for at that moment: show it first, then ask.
    const hidden = dock && findNode(layout(), dock)?.hidden;
    if (dock) run("layout.show", { id: dock });
    // Asked twice when it was hidden: the first wakes it, the second re-reads the file once its
    // text is up (a revised plan in a file it already had open would otherwise show stale).
    if (hidden) { cx.timer.after(1500, () => ask()); cx.timer.after(4000, () => ask()); } else ask();
    notify({ title: "Plan ready for review", body: [p.space, p.title].filter(Boolean).join(" · "), level: "info",
      ...(dock ? { action: { name: "layout.show", args: { id: dock } } } : {}) });
  }
}
