// Plan review: the section under kapten's window-wide editor (layout block `kapten-plan-review`, shown
// by kapten-side/plans.js while a Claude plan waits for approval, see shared `kapten-plan-review.pending`),
// and the comment popup the editor opens (props { comment }) when a selection in that plan is
// finished, in its text or its preview (kapten-editor's `kapten plan-popup` patch).
//   - Comments: kept with their text in shared `kapten-plan-review.comments`; the editor's preview
//     lights them up. Click one in the section to change it; × removes it.
//   - Send feedback: the comments and the general feedback go to Claude as one message, through
//     its menu's "3. Tell Claude what to change" (multi-line text pastes whole).
//   - Approve - manual / Approve - auto: Claude's menu choices 2 / 1. The editor is saved first,
//     and any comments or feedback are added to the plan file as "## Review notes": Claude approves
//     the plan as it is on disk, so they become part of it.
// Before any key, the agent's screen is read to make sure the plan menu is what is showing.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, TextareaState, Textarea } from "gpui-base";
import { props, shared, setShared, hc, run, theme, exec, readTextFile, writeTextFile, openOverlay, closeOverlay } from "herdr";

const PENDING = "kapten-plan-review.pending";
const COMMENTS = "kapten-plan-review.comments";
const MENU = /Would you like to proceed\?/;
const stop = (_e, cx) => cx.stop_propagation();
const oneLine = (s) => (s ?? "").replace(/\s+/g, " ").trim();
const where = (c) => (c.lineStart === c.lineEnd ? `Line ${c.lineStart}` : `Lines ${c.lineStart}–${c.lineEnd}`);

export default class PlanReview extends View {
  init(_props, cx) {
    const p = props() ?? {};
    if (p.comment) {
      // The popup: one comment on what was just selected (or a comment being changed).
      this.popup = p.comment;
      this.note = TextareaState.new({ placeholder: "Comment on this…", value: p.comment.text ?? "" });
      this.note.set_auto_grow(2, 5);
      this.note.on("submit", (e) => { if (e.secondary) this.saveComment(); });
      this.note.focus();
      return;
    }
    this.at = 0;
    this.busy = false;
    this.error = "";
    this.feedback = TextareaState.new({ placeholder: "Feedback for Claude…   Enter: new line · Ctrl+Enter: send" });
    this.feedback.set_auto_grow(2, 6);
    this.feedback.on("submit", (e, cx) => { if (e.secondary) this.answer("feedback", cx); });
  }

  // --- the popup

  saveComment() {
    const text = this.note.value().trim();
    const c = this.popup;
    const all = shared(COMMENTS) ?? [];
    if (c.id) setShared(COMMENTS, text ? all.map((x) => (x.id === c.id ? { ...x, text } : x)) : all.filter((x) => x.id !== c.id));
    else if (text) setShared(COMMENTS, [...all, { ...c, id: `c${Date.now()}`, text }]);
    closeOverlay(props().overlay);
  }

  renderPopup(t) {
    const c = this.popup;
    const button = (id, label, onClick, primary) =>
      h_flex().id(id).h(26).px(10).flex_none().items_center().rounded(6).text_size(12).cursor_pointer()
        .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground))
        .when(!primary, (el) => el.bg(t.raised).text_color(t.foreground).border_1().border_color(t.input))
        .hover((s) => s.opacity(0.88)).on_mouse_down("left", stop).on_click(onClick).child(label);
    return v_flex().id("plan-comment-popup").size_full().p(10).gap(6).bg(t.popover).text_size(12.5)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_none().text_size(11.5).font_medium().text_color(t.accent).child(where(c)))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(`“${oneLine(c.quote)}”`)))
      .child(Textarea.new(this.note).w_full().px(8).py(5).rounded(6).border(1).border_color(t.accent).bg(t.background).text_color(t.foreground))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child("Ctrl+Enter: save · Esc: cancel"))
        .when(Boolean(c.id), (el) => el.child(button("plan-comment-delete", "Delete", () => {
          setShared(COMMENTS, (shared(COMMENTS) ?? []).filter((x) => x.id !== c.id));
          closeOverlay(props().overlay);
        }, false)))
        .child(button("plan-comment-save", c.id ? "Save" : "Comment", () => this.saveComment(), true)));
  }

  // --- the section

  current() {
    const list = Array.isArray(shared(PENDING)) ? shared(PENDING) : [];
    if (this.at >= list.length) this.at = 0;
    return { list, p: list[this.at] };
  }

  comments(p) {
    return (shared(COMMENTS) ?? []).filter((c) => c.path === p.path && (c.on ?? null) === (p.machine ?? null));
  }

  // The comments, then the general feedback: one message.
  compose(p) {
    const lines = [];
    const said = this.comments(p).filter((c) => (c.text ?? "").trim());
    if (said.length) {
      lines.push("Comments on the plan:");
      for (const c of said) {
        const q = oneLine(c.quote);
        lines.push(`- ${where(c).replace("–", "-")} ("${q.length > 160 ? q.slice(0, 157) + "..." : q}"): ${c.text.trim()}`);
      }
    }
    const general = this.feedback.value().trim();
    if (general) lines.push(...(said.length ? ["", general] : [general]));
    return lines.join("\n").trim();
  }

  clear(p) {
    setShared(COMMENTS, (shared(COMMENTS) ?? []).filter((c) => !(c.path === p.path && (c.on ?? null) === (p.machine ?? null))));
    this.feedback.set_value("");
  }

  async appendNotes(p, text) {
    const block = `\n\n## Review notes\n\n${text}\n`;
    if (p.machine) {
      const r = await exec("sh", ["-c", 'printf "%s" "$2" >> "$1"', "sh", p.path, block], { on: p.machine });
      if (r.code !== 0) throw new Error(r.stderr.trim() || "couldn't add the notes to the plan");
    } else {
      const now = await readTextFile(p.path);
      await writeTextFile(p.path, (now ?? "") + block, now);
    }
    // The editor reads the plan again, notes and all.
    setShared("kapten-editor.open", { tab: p.tab, path: p.path, on: p.machine, at: Date.now() });
  }

  answer(kind, cx) {
    const { p } = this.current();
    if (!p || this.busy) return;
    const text = this.compose(p);
    if (kind === "feedback" && !text) { this.error = "Comment on the plan or write some feedback first."; return cx.notify(); }
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const screen = await hc(["read", p.terminal, "--lines", "40"]);
        if (screen.code !== 0 || !MENU.test(screen.stdout)) throw new Error("Claude isn't showing its plan approval menu any more. Answer in its terminal.");
        const press = async (key) => {
          const r = await hc(["keys", p.terminal, key]);
          if (r.code !== 0) throw new Error(r.stderr.trim() || `couldn't press ${key}`);
        };
        if (kind === "feedback") {
          await press("3");
          await cx.sleep(300);
          // One rewrite of the plan per round, rather than an edit (an "Updated plan") per comment.
          const r = await hc(["send", "--force", p.terminal, `${text}\n\nApply all of these changes in a single edit of the plan file.`]);
          if (r.code !== 0) throw new Error(r.stderr.trim() || "couldn't send the feedback");
        } else {
          // Unsaved edits to the plan first, then the notes after them: Claude approves the file.
          if (shared("kapten-editor.shown")?.dock?.path === p.path) { run("kapten-editor.save"); await cx.sleep(1200); }
          if (text) { await this.appendNotes(p, text); await cx.sleep(300); }
          await press(kind === "auto" ? "1" : "2");
        }
        this.clear(p);
        await hc(["label", p.terminal, "herdr.plan="]).catch(() => null);
        setShared(PENDING, (shared(PENDING) ?? []).filter((x) => x.value !== p.value));
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.busy = false;
      cx.notify();
    });
  }

  button(t, id, label, onClick, primary) {
    return h_flex().id(id).h(28).px(10).flex_none().items_center().rounded(6).text_size(12.5).cursor_pointer()
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (el) => el.bg(t.raised).text_color(t.foreground).border_1().border_color(t.input))
      .when(this.busy, (el) => el.opacity(0.5))
      .hover((s) => s.opacity(0.88))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { onClick(cx); cx.notify(); })
      .child(label);
  }

  link(t, id, label, onClick) {
    return div().id(id).px(6).rounded(4).flex_none().text_size(11.5).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(); cx.notify(); }).child(label);
  }

  render(cx) {
    const t = theme();
    if (this.popup) return this.renderPopup(t);
    const { list, p } = this.current();
    const root = v_flex().id("kapten-plan-review").size_full().min_h(0).bg(t.surface).text_size(12.5).px(12).py(8).gap(8);
    if (!p) return root.child(div().text_color(t.dim).child("No plan is waiting for review."));
    const comments = this.comments(p);
    const notes = this.compose(p) !== "";
    return root
      .child(h_flex().gap(8).items_center().flex_none()
        .child(div().flex_none().font_semibold().text_color(t.foreground).child("Plan review"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child([p.space, p.title].filter(Boolean).join(" · ")))
        .when(list.length > 1, (el) => el
          .child(this.link(t, "plan-prev", "‹", () => { this.at = (this.at + list.length - 1) % list.length; }))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${this.at + 1}/${list.length}`))
          .child(this.link(t, "plan-next", "›", () => { this.at = (this.at + 1) % list.length; })))
        .child(this.link(t, "plan-agent", "Go to agent", () => run("agent.focus", { terminal: p.terminal }))))
      .child(v_flex().id("plan-comments").flex_1().min_h(0).gap(6).overflow_y_scrollbar()
        .when(comments.length === 0, (el) => el.child(div().text_size(11.5).text_color(t.dim)
          .child("Select text in the plan above (text or preview) to comment on it.")))
        .children(comments.map((c) =>
          v_flex().id(`plan-comment-${c.id}`).flex_none().gap(3).px(8).py(6).rounded(6).bg(t.background).border_1().border_color(t.border)
            .cursor_pointer().hover((s) => s.border_color(t.accent))
            .on_click((e, cx) => openOverlay({ mod: "kapten-plan-review", kind: "popup", at: "pointer", width: 380, height: 170, props: { comment: c } }))
            .child(h_flex().gap(6).items_center()
              .child(div().flex_none().text_size(11.5).font_medium().text_color(t.accent).child(where(c)))
              .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(`“${oneLine(c.quote)}”`))
              .child(this.link(t, `plan-comment-x-${c.id}`, "×", () => setShared(COMMENTS, (shared(COMMENTS) ?? []).filter((x) => x.id !== c.id)))))
            .child(div().text_color(t.foreground).child(c.text ?? "")))))
      .child(div().flex_none().child(Textarea.new(this.feedback).w_full().px(8).py(5).rounded(6).border(1).border_color(t.input).bg(t.background).text_color(t.foreground)))
      .child(h_flex().gap(6).items_center().flex_none()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(this.error ? t.blocked : t.dim)
          .child(this.error || (this.busy ? "Answering…" : notes ? `${comments.length ? `${comments.length} comment${comments.length === 1 ? "" : "s"} · ` : ""}approving adds your notes to the plan` : "Edit the plan above to change it before approving.")))
        .child(this.button(t, "plan-send", "Send feedback", (cx) => this.answer("feedback", cx), false))
        .child(this.button(t, "plan-manual", "Approve - manual", (cx) => this.answer("manual", cx), false))
        .child(this.button(t, "plan-auto", "Approve - auto", (cx) => this.answer("auto", cx), true)));
  }
}
