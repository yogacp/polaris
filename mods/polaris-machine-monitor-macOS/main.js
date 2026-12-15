// Machine: memory, disks and cache cleanup for macOS, docked in the Polaris right panel. Readings
// come from readings.js (vm_stat, memory_pressure, df) every 3 seconds. Cleanup is two steps: the
// person picks caches, reviews the plan with sizes, then presses Clean, which runs execute() with
// the plan's own token. Trash follows the same two steps and is permanent. The pure logic lives in
// view.js, donut.js, readings.js, cleanup.js and fs-adapter.js; this file only draws and wires.

import { View, div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fsp from "fs/promises";
import { exec, theme, home, settings, checking, window as hostWindow } from "herdr";
import { sample } from "./readings.js";
import { createCleanup } from "./cleanup.js";
import { createFsAdapter } from "./fs-adapter.js";
import { donutPaths } from "./donut.js";
import {
  memoryView, disksView, offerRows, toggleKey, selectionsFor, planView, resultSummary, updatedLabel, trashLine, trashPlanLine,
} from "./view.js";

const REFRESH_MS = 3000;
const MOD = "mods/polaris-machine-monitor-macOS";
const MACOS_ONLY = "Machine reads macOS tools (vm_stat, memory_pressure, df, Trash), so it runs only on macOS.";
const TRASH_WARNING = "Emptying the Trash is permanent: the files cannot be recovered after this. Finder empties the Trash on every connected volume too, not only the home Trash, and the size shown covers only the home Trash. macOS may ask for Automation permission the first time.";

const press = (e) => e.key === "enter" || e.key === "space";

function onMacos() {
  const platform = hostWindow()?.platform;
  return platform === undefined || platform === "macos";
}

export default class Machine extends View {
  init(_props, cx) {
    this.handles = {
      plan: cx.focus_handle(),
      clean: cx.focus_handle(),
      "trash-plan": cx.focus_handle(),
      "trash-empty": cx.focus_handle(),
    };
    this.reading = null;
    this.readError = "";
    this.sampling = false;
    this.offer = null;
    this.offerError = "";
    this.selected = [];
    this.plan = null;
    this.planError = "";
    this.results = null;
    this.cleaning = false;
    this.trash = undefined;
    this.trashError = "";
    this.trashPlan = null;
    this.trashPlanError = "";
    this.trashResult = null;
    this.emptying = false;
    this.cleanup = createCleanup({
      home: home(),
      run: exec,
      fs: createFsAdapter({ run: exec, readdir: (path) => fsp.readdir(path) }),
    });
    if (checking()) return;
    cx.timer.every(REFRESH_MS, (cx) => this.refresh(cx));
    this.refresh(cx);
    this.loadOffer(cx);
    this.loadTrash(cx);
  }

  refresh(cx) {
    if (!onMacos()) {
      this.readError = MACOS_ONLY;
      return;
    }
    if (this.sampling || hostWindow()?.visible === false) return;
    this.sampling = true;
    cx.spawn(async (cx) => {
      try {
        this.reading = await sample(exec);
        this.readError = "";
      } catch (e) {
        this.readError = e.message;
      }
      this.sampling = false;
      cx.notify();
    });
  }

  loadOffer(cx) {
    if (!onMacos()) {
      this.offerError = MACOS_ONLY;
      return;
    }
    cx.spawn(async (cx) => {
      try {
        this.offer = await this.cleanup.offer(home());
        this.offerError = "";
        for (const row of offerRows(this.offer.items)) this.handles[`pick-${row.key}`] ??= cx.focus_handle();
      } catch (e) {
        this.offerError = e.message;
      }
      cx.notify();
    });
  }

  loadTrash(cx) {
    if (!onMacos()) {
      this.trashError = MACOS_ONLY;
      return;
    }
    cx.spawn(async (cx) => {
      try {
        this.trash = await this.cleanup.offerTrash(home());
        this.trashError = "";
      } catch (e) {
        this.trashError = e.message;
      }
      cx.notify();
    });
  }

  toggle(key, cx) {
    this.selected = toggleKey(this.selected, key);
    this.plan = null;
    this.planError = "";
    this.results = null;
    cx.notify();
  }

  makePlan(cx) {
    const selections = selectionsFor(this.selected, this.offer?.items ?? []);
    this.results = null;
    cx.spawn(async (cx) => {
      try {
        this.plan = await this.cleanup.plan(home(), selections);
        this.planError = "";
      } catch (e) {
        this.plan = null;
        this.planError = e.message;
      }
      cx.notify();
    });
  }

  clean(cx) {
    const plan = this.plan;
    if (!plan || plan.items.length === 0 || this.cleaning) return;
    this.cleaning = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.results = await this.cleanup.execute(plan, plan.token);
      } catch (e) {
        this.results = [{ path: "", ok: false, error: e.message }];
      }
      this.cleaning = false;
      this.plan = null;
      this.selected = [];
      this.loadOffer(cx);
      this.loadTrash(cx);
      cx.notify();
    });
  }

  planTrash(cx) {
    this.trashResult = null;
    cx.spawn(async (cx) => {
      try {
        this.trashPlan = await this.cleanup.planTrash(home());
        this.trashPlanError = "";
      } catch (e) {
        this.trashPlan = null;
        this.trashPlanError = e.message;
      }
      cx.notify();
    });
  }

  emptyTrash(cx) {
    const plan = this.trashPlan;
    if (!plan || this.emptying) return;
    this.emptying = true;
    this.trashResult = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.trashResult = await this.cleanup.executeTrash(plan, plan.token);
      } catch (e) {
        this.trashResult = { ok: false, error: e.message };
      }
      this.emptying = false;
      this.trashPlan = null;
      this.loadTrash(cx);
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    const family = settings().font_family;
    const mono = typeof family === "string" && family ? family : "monospace";
    const handle = (id) => this.handles[id];
    const now = Date.now();

    const button = (id, label, onClick, disabled) => h_flex().id(id).h(24).px(9).flex_none().items_center().rounded(6).border_1()
      .border_color(disabled ? t.border : t.accent).text_size(12).text_color(disabled ? t.dim : t.accent)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .disabled(disabled).role("button").accessibility_label(label).tab_stop(!disabled).track_focus(handle(id))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => { if (!disabled && press(e)) onClick(cx); })
      .on_click((_e, cx) => { cx.stop_propagation(); if (!disabled) onClick(cx); })
      .child(label);

    const card = (icon, title, right, body) => v_flex().flex_none().gap(9).p(12).rounded(10).border_1().border_color(t.border).bg(t.raised)
      .child(h_flex().items_center().gap(8).children([
        svg(`${MOD}/${icon}`).size(14).flex_none().text_color(t.accent),
        div().font_semibold().child(title),
        div().flex_1(),
        right,
      ]))
      .children(body.filter(Boolean));

    const note = (text, color = t.dim) => div().text_size(11.5).whitespace_normal().text_color(color).child(text);

    // Memory

    const mem = this.reading ? memoryView(this.reading.memory) : null;
    const ring = (paths) => div().relative().size(96).flex_none()
      .children(paths.map((p) => globalThis.window.paint_path(PathBuilder.fill().add_polygon(p.points, true).build(), t[p.tone])
        .absolute().top(0).left(0).size_full()))
      .child(v_flex().absolute().top(0).left(0).size_full().items_center().justify_center()
        .child(div().font_family(mono).font_semibold().text_size(13.5).child(mem.inUseLabel))
        .child(div().text_size(10.5).text_color(t.dim).child("in use")));
    const legendRow = (r) => h_flex().id(`mem-${r.key}`).items_center().gap(8).text_size(12)
      .child(div().size(8).rounded(2).flex_none().bg(t[r.tone]))
      .child(div().flex_1().min_w(0).text_color(t.muted).child(r.label))
      .child(div().font_family(mono).text_color(t.foreground).child(r.value));
    const pressureBlock = (p) => v_flex().gap(6).children([
      h_flex().items_center().gap(7).children([
        div().size(8).rounded(4).flex_none().bg(t[p.tone]),
        div().flex_1().text_color(t.muted).child("Memory pressure"),
        div().font_semibold().text_color(t[p.tone]).child(p.word),
      ]),
      v_flex().gap(4).children([
        h_flex().relative().h(6).children([
          ...p.levels.map((l) => div().flex_1().h_full().bg(t[l.tone]).opacity(l.current ? 1 : 0.3)),
          div().absolute().top(-3).left(`${(p.markerFraction * 100).toFixed(2)}%`).w(2).h(12).rounded(1).bg(t.foreground),
        ]),
        h_flex().children(p.levels.map((l) => div().flex_1().text_center().text_size(10.5)
          .text_color(l.current ? t.foreground : t.dim).when(l.current, (el) => el.font_semibold()).child(l.word))),
        p.derived && note("Estimated from memory in use: memory_pressure gave no reading.", t.muted),
      ].filter(Boolean)),
    ]);
    const memoryBody = mem
      ? [
        h_flex().items_center().gap(14).children([
          ring(donutPaths(mem.ring)),
          v_flex().flex_1().min_w(0).gap(5).children(mem.legend.map(legendRow)),
        ]),
        div().h(1).bg(t.border),
        pressureBlock(mem.pressure),
      ]
      : [note(this.readError || "Reading memory…", this.readError ? t.ansi1 : t.dim)];
    const memoryCard = card("memory.svg", "Memory", div().font_family(mono).text_size(12).text_color(t.muted)
      .child(mem ? mem.totalLabel : ""), memoryBody);

    // Disk

    const disks = this.reading ? disksView(this.reading.disks) : [];
    const diskRow = (d) => v_flex().id(`disk-${d.key}`).gap(5).children([
      h_flex().items_center().gap(7).min_w(0).children([
        div().flex_shrink(1).min_w(0).truncate().child(d.name),
        d.lowSpace && div().flex_none().px(5).py(1).rounded(4).border_1().border_color(t.ansi1)
          .text_size(10.5).text_color(t.ansi1).child("Low space"),
        div().flex_1(),
        div().flex_none().font_family(mono).text_size(11.5).text_color(t.muted).child(d.freeLabel),
      ].filter(Boolean)),
      div().h(4).rounded(2).bg(t.border).child(div().h_full().rounded(2)
        .w(`${(d.usedFraction * 100).toFixed(1)}%`).bg(d.lowSpace ? t.ansi1 : t.accent)),
    ]);
    const diskBody = this.reading
      ? disks.map(diskRow)
      : [note(this.readError || "Reading disks…", this.readError ? t.ansi1 : t.dim)];
    const diskCard = card("hard-drive.svg", "Disk", div().text_size(12).text_color(t.muted)
      .child(this.reading ? `${disks.length} volume${disks.length === 1 ? "" : "s"}` : ""), diskBody);

    // Caches

    const rows = this.offer ? offerRows(this.offer.items) : [];
    const pickRow = (r) => {
      const on = this.selected.includes(r.key);
      const broken = Boolean(r.error);
      const id = `pick-${r.key}`;
      const label = `${r.title}, ${r.sizeLabel ?? "size unknown"}, ${on ? "selected" : "not selected"}`;
      return h_flex().id(id).gap(9).px(4).py(5).rounded(6).items_center().accessibility_label(label)
        .role("check_box").disabled(broken).tab_stop(!broken).track_focus(handle(id))
        .when(!broken, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .on_key_down((e, cx) => { if (!broken && press(e)) this.toggle(r.key, cx); })
        .on_click((_e, cx) => { if (!broken) this.toggle(r.key, cx); })
        .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(4).border_1()
          .border_color(on ? t.accent : t.border).bg(on ? t.accent : t.background)
          .when(on, (el) => el.child(svg(`${MOD}/check.svg`).size(10).text_color(t.accent_foreground))))
        .child(v_flex().flex_1().min_w(0).children([
          div().truncate().child(r.title),
          broken
            ? div().text_size(11).text_color(t.ansi1).whitespace_normal().child(`Size unknown: ${r.error}`)
            : div().text_size(11).text_color(t.dim).child(r.where),
        ]))
        .child(div().flex_none().font_family(mono).text_size(11.5).text_color(on ? t.foreground : t.muted)
          .child(r.sizeLabel ?? "?"));
    };
    const plan = this.plan ? planView(this.plan) : null;
    const cleanable = Boolean(plan && plan.count > 0 && !this.cleaning);
    const planBlock = () => {
      if (this.planError) return note(this.planError, t.ansi1);
      if (!plan) return null;
      return v_flex().gap(4).p(8).rounded(8).bg(t.background).border_1().border_color(t.border).children([
        div().font_semibold().text_size(12).child(`Plan: ${plan.count} item${plan.count === 1 ? "" : "s"}, ${plan.totalLabel}`),
        ...plan.lines.map((l) => h_flex().id(`plan-${l.key}`).gap(8).text_size(11.5).children([
          div().flex_1().min_w(0).truncate().text_color(t.muted).child(l.title),
          div().flex_none().font_family(mono).child(l.sizeLabel),
        ])),
        ...plan.refused.map((r) => note(`Left out (${r.key}): ${r.reason}`, t.ansi1)),
        plan.count === 0 && note("Nothing in this plan can be cleaned. Pick other items.", t.muted),
        plan.count > 0 && note("Clean moves these folders to the Trash. npm cache is cleared with npm.", t.muted),
      ].filter(Boolean));
    };
    const resultBlock = () => {
      if (!this.results) return null;
      return v_flex().gap(3).children([
        div().font_semibold().text_size(12).child(resultSummary(this.results)),
        ...this.results.map((r, i) => h_flex().id(`result-${i}`).gap(7).text_size(11.5).items_center().children([
          div().flex_none().text_color(r.ok ? t.done : t.ansi1).child(r.ok ? "Done" : "Failed"),
          div().flex_1().min_w(0).whitespace_normal().text_color(t.muted)
            .child(r.ok ? (r.path || "") : r.error),
        ])),
      ]);
    };

    // Trash

    const trashEmptyable = Boolean(this.trashPlan && this.trashPlan.items.length > 0 && !this.emptying);
    const trashBlock = () => {
      if (this.trashPlanError) return note(this.trashPlanError, t.ansi1);
      if (!this.trashPlan) return null;
      return v_flex().gap(6).p(8).rounded(8).bg(t.background).border_1().border_color(t.border).children([
        div().font_semibold().text_size(12).child(trashPlanLine(this.trashPlan)),
        note(TRASH_WARNING, t.ansi1),
        h_flex().children([button("trash-empty", this.emptying ? "Emptying…" : "Empty Trash", (cx) => this.emptyTrash(cx), !trashEmptyable)]),
      ]);
    };
    const trashResultLine = () => {
      if (!this.trashResult) return null;
      const ok = this.trashResult.ok;
      return h_flex().gap(7).text_size(11.5).items_center().children([
        div().flex_none().text_color(ok ? t.done : t.ansi1).child(ok ? "Done" : "Failed"),
        div().flex_1().min_w(0).whitespace_normal().text_color(t.muted).child(ok ? "Trash emptied" : this.trashResult.error),
      ]);
    };
    const trashSection = [
      div().h(1).bg(t.border),
      div().font_semibold().text_size(12).child("Trash"),
      this.trashError
        ? note(this.trashError, t.ansi1)
        : div().text_size(12).text_color(t.muted).child(this.trash === undefined ? "Reading Trash…" : trashLine(this.trash)),
      h_flex().gap(8).items_center().children([
        button("trash-plan", "Plan empty", (cx) => this.planTrash(cx), !this.trash || this.emptying),
      ]),
      trashBlock(),
      trashResultLine(),
    ];

    const cleanupBody = [
      this.offerError && note(this.offerError, t.ansi1),
      this.offer === null && !this.offerError && note("Looking for caches…"),
      this.offer && rows.length === 0 && note("No caches found to clean."),
      ...rows.map(pickRow),
      this.offer && rows.length > 0 && h_flex().mt(4).gap(8).items_center().children([
        button("plan", "Plan", (cx) => this.makePlan(cx), this.selected.length === 0 || this.cleaning),
        button("clean", this.cleaning ? "Cleaning…" : "Clean", (cx) => this.clean(cx), !cleanable),
        div().flex_1(),
        div().text_size(11).text_color(t.dim).child(`${this.selected.length} selected`),
      ]),
      planBlock(),
      resultBlock(),
      ...trashSection,
      note("Moving items to the Trash does not free space until the Trash is emptied.", t.muted),
    ];
    const cleanupCard = card("trash.svg", "Caches", div().text_size(12).text_color(t.muted)
      .child(this.offer ? `${rows.length} offered` : ""), cleanupBody);

    const footer = h_flex().items_center().justify_between().text_size(10.5).text_color(t.dim).children([
      div().font_family(mono).child("vm_stat · df · memory_pressure"),
      div().child(this.reading ? updatedLabel(this.reading.takenAt, now) : "waiting for the first reading"),
    ]);

    return v_flex().size_full().p(12).gap(10).overflow_y_scrollbar().text_size(12.5).text_color(t.foreground)
      .child(h_flex().items_center().gap(8).children([
        svg(`${MOD}/icon.svg`).size(16).flex_none().text_color(t.accent),
        div().font_semibold().text_size(14).child("Machine"),
        div().px(6).py(1).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.muted).child("macOS"),
        div().flex_1(),
        h_flex().items_center().gap(6).text_size(11).text_color(t.dim).children([
          div().size(6).rounded(3).bg(t.accent),
          div().child("every 3s"),
        ]),
      ]))
      .child(memoryCard)
      .child(diskCard)
      .child(cleanupCard)
      .child(footer);
  }
}
