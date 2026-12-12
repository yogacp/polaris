import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Button, TextView } from "gpui-base";
import { agents, checking, exec, focused, hc, home, panes, theme, window } from "herdr";
import { exists, readdir } from "fs/promises";
import { agentName, claudeAgents, followedAgent, parseSpinner, signature, summarize, timelineView } from "./timeline.js";
import { loadTimeline } from "./loader.js";

const io = { run: exec, readdir, exists };

const POLL_MS = 2000;
const ICON = "mods/polaris-timeline/icon.svg";
const NOTES = {
  nofolder: "This agent has no working folder.",
  notfound: "No transcript found for this folder.",
  unreadable: "Transcript unreadable:",
  empty: "No prompts yet.",
};
const KEY_STEP = { up: -1, left: -1, down: 1, right: 1 };

const folderOf = (agent) =>
  panes().find((p) => p.pane === agent.pane || p.terminal === agent.address)?.cwd ?? null;
const focusedAddress = () => {
  const f = focused();
  return f?.agent ?? f?.terminal ?? null;
};
const sameLive = (a, b) => (a === null || b === null ? a === b : a.secs === b.secs && a.tokens === b.tokens);
const tilde = (path, home) => (home && path.startsWith(home) ? `~${path.slice(home.length)}` : path);

export default class ChatTimeline extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handles = new Map();
    this.cache = new Map();
    this.followed = null;
    this.focusSeen = null;
    this.result = null;
    this.resultFor = null;
    this.sig = null;
    this.live = null;
    this.open = null;
    this.at = 0;
    this.busy = false;
    this.again = false;
    this.reading = false;
    if (checking()) return;
    cx.timer.every(POLL_MS, (cx) => {
      if (!window()?.visible) return;
      this.refresh(cx);
      this.readLive(cx);
    });
    this.refresh(cx);
  }

  reset() {
    this.open = null;
    this.at = 0;
    this.live = null;
  }

  syncHandles(list, cx) {
    const live = new Set(list.map((a) => a.address));
    for (const [address, handle] of this.handles) {
      if (live.has(address)) continue;
      handle.release();
      this.handles.delete(address);
    }
    for (const a of list) {
      if (!this.handles.has(a.address)) this.handles.set(a.address, cx.focus_handle());
    }
  }

  // A read that is already running makes the next one wait for it, so a click is never dropped.
  refresh(cx) {
    if (this.busy) {
      this.again = true;
      return;
    }
    const list = claudeAgents(agents());
    this.syncHandles(list, cx);
    const focus = focusedAddress();
    const agent = followedAgent(list, focus, this.focusSeen, this.followed);
    this.focusSeen = focus;
    if ((agent?.address ?? null) !== this.followed) this.reset();
    this.followed = agent?.address ?? null;
    if (agent === null) return this.show(cx, null, null);
    const address = agent.address;
    const cwd = folderOf(agent);
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const result = await loadTimeline(home(), cwd, this.cache, io);
        this.show(cx, address, result);
      } finally {
        this.busy = false;
        if (this.again) {
          this.again = false;
          this.refresh(cx);
        }
      }
    });
  }

  show(cx, address, result) {
    this.resultFor = address;
    this.result = result;
    const sig = `${address}\u0002${result ? signature(result) : ""}`;
    if (sig === this.sig) return;
    this.sig = sig;
    cx.notify();
  }

  // The working agent's own counter, read off its screen (the same figures the CLI shows).
  readLive(cx) {
    const address = this.followed;
    const agent = claudeAgents(agents()).find((a) => a.address === address);
    if (agent?.status !== "working") {
      if (this.live !== null) {
        this.live = null;
        cx.notify();
      }
      return;
    }
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["read", address]).catch(() => null);
        const live = parseSpinner(r?.stdout);
        if (address !== this.followed || sameLive(live, this.live)) return;
        this.live = live;
        cx.notify();
      } finally {
        this.reading = false;
      }
    });
  }

  render(cx) {
    const t = theme();
    const list = claudeAgents(agents());
    const current = list.find((a) => a.address === this.followed) ?? null;
    const ready = current !== null && this.resultFor === current.address && this.result !== null;
    const view = ready && this.result.state === "ok"
      ? timelineView(this.result, { working: current.status === "working", live: this.live })
      : null;
    const parts = [this.header(view, current, t)];
    if (list.length > 1) parts.push(this.picker(list, current, t));
    parts.push(this.body(list, current, ready, view, t));
    return v_flex().id("chat-timeline").track_focus(this.handle).size_full().min_h(0).rounded(10).overflow_hidden()
      .bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_key_down((event, cx) => this.key(event, cx, view))
      .children(parts);
  }

  header(view, current, t) {
    const right = view === null ? "" : [view.down, view.context].filter(Boolean).join(" · ");
    return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b_1().border_color(t.border)
      .child(svg(ICON).size(14).flex_none().text_color(t.muted))
      .child(div().flex_none().font_semibold().child("Timeline"))
      .when(view !== null, (el) => el.child(div().flex_none().px(5).py(1).rounded(4).border_1().border_color(t.border)
        .text_size(10).text_color(t.muted).child(view.count)))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim)
        .child(current ? agentName(current) : ""))
      .when(right !== "", (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(right)));
  }

  picker(list, current, t) {
    return v_flex().flex_none().gap(2).px(10).pt(8).children(list.map((a, i) => {
      const on = current?.address === a.address;
      const handle = this.handles.get(a.address);
      return Button.new(`agent-${a.address}`)
        .when(handle, (el) => el.track_focus(handle))
        .tab_stop(on)
        .selected(on)
        .set_position(i + 1, list.length)
        .px(8).py(4).rounded(4)
        .border_1().border_color(on ? t.border : t.background)
        .text_color(on ? t.foreground : t.muted)
        .when(on, (el) => el.bg(t.raised))
        .hover((s) => s.bg(t.hover))
        .focus((s) => s.border_color(t.accent))
        .on_key_down((event) => {
          const step = KEY_STEP[event.key];
          if (step === undefined) return;
          const next = list[Math.min(Math.max(i + step, 0), list.length - 1)];
          this.handles.get(next.address)?.focus();
        })
        .on_click((_event, cx) => {
          this.followed = a.address;
          this.reset();
          this.refresh(cx);
        })
        .child(div().truncate().child(`${a.space_name} / ${a.tab_name}`));
    }));
  }

  body(list, current, ready, view, t) {
    const note = (text) => div().px(14).py(10).text_size(12).text_color(t.dim).child(text);
    if (current === null) return note(list.length === 0 ? "No Claude agent open." : "Open a Claude Code agent to see its prompts.");
    if (!ready) return note("Loading…");
    if (this.result.state === "unreadable") return note(`${NOTES.unreadable} ${this.result.detail}`);
    if (this.result.state !== "ok") return note(NOTES[this.result.state]);
    if (view.cards.length === 0) return note(view.count);
    return v_flex().id("chat-timeline-prompts").flex_1().min_h(0).overflow_y_scrollbar().pl(8).pr(8).pt(6).pb(8)
      .children(view.cards.map((card, i) => this.item(card, i, view.cards.length, t)));
  }

  key(event, cx, view) {
    const cards = view?.cards ?? [];
    if (cards.length === 0) return;
    const last = cards.length - 1;
    this.at = Math.min(this.at, last);
    if (event.key === "enter") {
      const id = cards[this.at].id;
      this.open = this.open === id ? null : id;
    } else if (event.key === "escape") {
      this.open = null;
    } else if (event.key === "down") {
      this.at = Math.min(last, this.at + 1);
    } else if (event.key === "up") {
      this.at = Math.max(0, this.at - 1);
    } else {
      return;
    }
    if (this.open !== null && (event.key === "down" || event.key === "up")) this.open = cards[this.at].id;
    cx.notify();
  }

  select(i, id, cx) {
    this.at = i;
    this.open = id;
    this.handle.focus();
    cx.notify();
  }

  item(card, i, count, t) {
    const on = this.open === card.id;
    const picked = this.at === i;
    const newest = i === 0;
    const last = i === count - 1;
    const dot = v_flex().w(14).flex_none().items_center()
      .child(div().w(2).h(14).bg(newest ? t.background : t.border))
      .child(div().size(10).flex_none().rounded(5).border_2()
        .border_color(card.working ? t.working : picked || on ? t.accent : t.border)
        .bg(card.working ? t.working : t.background))
      .child(div().w(2).flex_1().bg(last ? t.background : t.border));
    const hasFacts = card.status !== "" || card.details !== "";
    const body = v_flex().flex_1().min_w(0).my(4).px(10).py(7).gap(4).rounded(8).border_1()
      .bg(newest || on ? t.raised : t.background)
      .border_color(newest || on ? t.accent : t.background)
      .hover((s) => s.bg(t.hover))
      .child(h_flex().text_size(10.5).text_color(t.dim)
        .when(on, (el) => el.cursor_pointer().on_click((_e, cx) => {
          this.open = null;
          this.handle.focus();
          cx.notify();
        }))
        .child(div().child(`#${card.id} ${card.time}`)))
      .child(div().text_size(12.5).line_height("17px").text_color(t.foreground)
        .when(!on, (el) => el.truncate().child(card.text))
        .when(on, (el) => el.whitespace_normal().child(card.full)))
      .when(card.also.length > 0 && !on, (el) => el.child(div().text_size(11).text_color(t.dim).truncate()
        .child(`+ ${card.also.length} more message${card.also.length > 1 ? "s" : ""}: ${card.also.map((m) => summarize(m.text, Infinity)).join(" · ")}`)))
      .when(card.also.length > 0 && on, (el) => el.child(v_flex().gap(3).pl(8).border_l(2).border_color(t.border)
        .children(card.also.map((m) => h_flex().gap(6).items_start().text_size(12).line_height("16px")
          .child(div().flex_none().text_size(10.5).text_color(t.dim).pt(1).child(m.time))
          .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.foreground).child(m.text))))))
      .when(hasFacts, (el) => el.child(h_flex().min_w(0).text_size(11).text_color(t.dim)
        .child(div().flex_none().text_color(card.working ? t.working : t.dim).child(card.status))
        .child(div().min_w(0).truncate().child(card.status !== "" && card.details !== "" ? ` · ${card.details}` : card.details))))
      .when(!on && card.summary !== "", (el) => el.child(div().text_size(11.5).line_height("16px").text_color(t.muted).truncate()
        .child(card.summary)))
      .when(on, (el) => el.child(v_flex().mt(4).pt(6).gap(6).border_t_1().border_color(t.border)
        .child(card.reply
          ? TextView.markdown(`reply-${card.id}`, card.reply).raw_html(false).selectable(true).text_size(12.5)
          : div().text_size(12).text_color(t.dim).child(card.working ? "Working…" : "(no reply text)"))
        .when(card.edits.length > 0, (el) => el.child(v_flex().gap(1).text_size(11).text_color(t.dim)
          .child(div().child("Changed"))
          .children(card.edits.map((x) => div().truncate().text_color(t.muted).child(tilde(x, home()))))))));
    const row = h_flex().id(`prompt-${card.id}`).items_stretch().gap(8).child(dot).child(body);
    return on ? row : row.cursor_pointer().on_click((_e, cx) => this.select(i, card.id, cx));
  }
}
