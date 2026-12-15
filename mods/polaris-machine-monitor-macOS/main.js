// Machine: memory, disks and cache cleanup for macOS, docked in the Polaris right panel. Readings
// come from readings.js (vm_stat, memory_pressure, df) every 3 seconds. Cleanup is two steps: the
// person picks caches, previews the plan with sizes, then presses Clean up, which runs execute()
// with the plan's own token. Trash follows the same two steps and is permanent. The pure logic
// lives in view.js, readings.js, cleanup.js and fs-adapter.js; this file only draws and wires.

import { View, div, svg, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex, Button, Scrollbar } from "gpui-base";
import * as fsp from "fs/promises";
import { exec, theme, home, settings, checking, window as hostWindow } from "herdr";
import { sample } from "./readings.js";
import * as cleanupModule from "./cleanup.js";
import { createCleanup } from "./cleanup.js";
import { createFsAdapter } from "./fs-adapter.js";
import {
  memoryView, disksView, offerRows, toggleKey, selectableKeys, selectAllIn, selectionState, selectionsFor, planView,
  planExpiry, resultSummary, freshnessLabel, trashView, trashPlanLine, summaryView, selectedLabel, cleanupSummaryLabel, categoryCounts,
  activeFilter, filterChips, filterItems, visibleItems, filterState, largestKb, shareOf, CACHE_PREVIEW_COUNT,
  initialSections, toggledSections, isOpen, reloadDue, keepSelection, offerErrorLines,
  cachesPreviewEnabled, cleanEnabled, trashPreviewEnabled, emptyTrashEnabled, permissionDenied, FULL_DISK_ACCESS,
  historyPoint, pushHistory, chartSlots, chartGuides, chartSegments, latestChartPoint, areaOutline, pointY, dotTop,
  CHART_HEIGHT, DOT_SIZE, actionButton, resultsBox, withoutResults, RESULT_ROW_HEIGHT, RESULT_GAP,
  resultsListHeight,
} from "./view.js";

const REFRESH_MS = 3000;
const FRESHNESS_TICK_MS = 1000;
const CACHE_LIST_HEIGHT = 240;
const SPIN_MS = 900;
// cleanup.js does not export its plan limit yet. Until it does, the expiry line stays hidden: the number
// is never copied here.
const PLAN_LIMIT_MS = cleanupModule.MAX_PLAN_AGE_MS;
const GUIDE_LABEL_LIFT = 13;
const AREA_OPACITY = 0.18;
const MOD = "mods/polaris-machine-monitor-macOS";
const MACOS_ONLY = "Machine reads macOS tools (vm_stat, memory_pressure, df, Trash), so it runs only on macOS.";
const TRASH_WARNING = "Emptying the Trash is permanent: the files cannot be recovered after this. Finder empties the Trash on every connected volume too, not only the home Trash, and the size shown covers only the home Trash. macOS may ask for Automation permission the first time.";
const FILTER_KEYS = ["all", "dev", "app", "system"];

const press = (e) => e.key === "enter" || e.key === "space";

function onMacos() {
  const platform = hostWindow()?.platform;
  return platform === undefined || platform === "macos";
}

// The footer's age label, a child view so its once-a-second redraw does not rebuild the panel.
// The parent sets takenAt through set_props after each successful reading.
class UpdatedLabel extends View {
  init(props, cx) {
    this.takenAt = props?.takenAt ?? null;
    if (checking()) return;
    cx.timer.every(FRESHNESS_TICK_MS, (cx) => cx.notify());
  }

  update(props) {
    this.takenAt = props?.takenAt ?? null;
  }

  render() {
    return div().text_color(theme().dim).child(freshnessLabel(this.takenAt, Date.now()));
  }
}

export default class Machine extends View {
  init(_props, cx) {
    this.handles = {
      plan: cx.focus_handle(),
      clean: cx.focus_handle(),
      "select-all": cx.focus_handle(),
      "clear-selection": cx.focus_handle(),
      "show-more": cx.focus_handle(),
      "trash-plan": cx.focus_handle(),
      "trash-empty": cx.focus_handle(),
      "results-done": cx.focus_handle(),
      "trash-results-done": cx.focus_handle(),
      "cleanup-toggle": cx.focus_handle(),
      "cleanup-help": cx.focus_handle(),
      "cleanup-help-close": cx.focus_handle(),
    };
    for (const key of FILTER_KEYS) this.handles[`filter-${key}`] = cx.focus_handle();
    this.sections = initialSections();
    this.history = [];
    this.planRequest = 0;
    this.reading = null;
    this.readError = "";
    this.sampling = false;
    this.offer = null;
    this.offerError = "";
    this.offerErrors = [];
    this.offerLoading = false;
    this.offerLoadedAt = null;
    this.filter = "all";
    this.expanded = false;
    this.selected = [];
    this.plan = null;
    this.planError = "";
    this.results = null;
    this.planning = false;
    this.cleaning = false;
    this.trash = undefined;
    this.trashError = "";
    this.trashLoading = false;
    this.trashLoadedAt = null;
    this.trashPlan = null;
    this.trashPlanError = "";
    this.trashPlanning = false;
    this.trashResult = null;
    this.emptying = false;
    this.cleanup = createCleanup({
      home: home(),
      run: exec,
      fs: createFsAdapter({ run: exec, readdir: (path) => fsp.readdir(path), home: home() }),
    });
    this.updated = cx.new(UpdatedLabel, { takenAt: null });
    if (checking()) return;
    cx.timer.every(REFRESH_MS, (cx) => {
      this.refresh(cx);
      this.reloadIfDue(cx);
    });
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
        this.history = pushHistory(this.history, historyPoint(this.reading.memory, this.reading.takenAt));
        this.updated.set_props({ takenAt: this.reading.takenAt });
      } catch (e) {
        this.readError = e.message;
      }
      this.sampling = false;
      cx.notify();
    });
  }

  // Background reloads of Caches and Trash. Runs on the 3-second tick; the decision is reloadDue().
  reloadIfDue(cx, { opened = false } = {}) {
    if (!onMacos()) return;
    const busy = Boolean(this.plan || this.trashPlan || this.planning || this.trashPlanning || this.cleaning || this.emptying);
    const visible = hostWindow()?.visible !== false;
    const now = Date.now();
    if (reloadDue({ now, loadedAt: this.offerLoadedAt, inFlight: this.offerLoading, busy, visible, opened })) {
      this.loadOffer(cx);
    }
    if (reloadDue({ now, loadedAt: this.trashLoadedAt, inFlight: this.trashLoading, busy, visible, opened })) {
      this.loadTrash(cx);
    }
  }

  loadOffer(cx) {
    if (!onMacos()) {
      this.offerError = MACOS_ONLY;
      return;
    }
    this.offerLoading = true;
    cx.spawn(async (cx) => {
      try {
        const offer = await this.cleanup.offer(home());
        this.offer = offer;
        this.offerErrors = offerErrorLines(offer.errors);
        this.offerError = "";
        this.selected = keepSelection(this.selected, offer.items);
        for (const row of offerRows(offer.items)) this.handles[`pick-${row.key}`] ??= cx.focus_handle();
      } catch (e) {
        this.offerError = e.message;
      }
      this.offerLoading = false;
      this.offerLoadedAt = Date.now();
      cx.notify();
    });
  }

  loadTrash(cx) {
    if (!onMacos()) {
      this.trashError = MACOS_ONLY;
      return;
    }
    this.trashLoading = true;
    cx.spawn(async (cx) => {
      try {
        this.trash = await this.cleanup.offerTrash(home());
        this.trashError = "";
      } catch (e) {
        this.trashError = e.message;
      }
      this.trashLoading = false;
      this.trashLoadedAt = Date.now();
      cx.notify();
    });
  }

  setSelection(selected, cx) {
    Object.assign(this, selectionState(selected));
    this.planRequest += 1;
    cx.notify();
  }

  toggle(key, cx) {
    this.setSelection(toggleKey(this.selected, key), cx);
  }

  currentView() {
    const items = this.offer?.items ?? [];
    const filter = activeFilter(this.filter, categoryCounts(items));
    return { items, filter, inView: filterItems(items, filter) };
  }

  setFilter(key, cx) {
    Object.assign(this, filterState(this, key, categoryCounts(this.offer?.items ?? [])));
    cx.notify();
  }

  toggleExpanded(cx) {
    this.expanded = !this.expanded;
    cx.notify();
  }

  // Opens or closes the Cleanup section. Opening it reloads both lists at once. It runs no clean
  // action: Preview and the clean actions still need their own press.
  setCleanupOpen(open, cx) {
    this.sections = toggledSections(this.sections, "cleanup", open);
    if (open) this.reloadIfDue(cx, { opened: true });
    cx.notify();
  }

  // Opens or closes a help box. It runs no action and reloads nothing.
  toggleHelp(key, cx) {
    this.sections = toggledSections(this.sections, key, !isOpen(this.sections, key));
    cx.notify();
  }

  selectAll(cx) {
    this.setSelection(selectAllIn(this.selected, this.currentView().inView), cx);
  }

  clearSelection(cx) {
    this.setSelection([], cx);
  }

  // Preview plans the picked caches. Its result box and the busy flag are set here and cleared in
  // finally, so a throw never leaves the spinner running.
  makePlan(cx) {
    if (this.planning) return;
    const selections = selectionsFor(this.selected, this.offer?.items ?? []);
    const request = ++this.planRequest;
    Object.assign(this, withoutResults(this));
    this.planning = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const plan = await this.cleanup.plan(home(), selections);
        if (request === this.planRequest) {
          this.plan = plan;
          this.planError = "";
        }
      } catch (e) {
        if (request === this.planRequest) {
          this.plan = null;
          this.planError = e.message;
        }
      } finally {
        this.planning = false;
        cx.notify();
      }
    });
  }

  // Done clears the Caches result box only. The selection, the plan and the lists stay as they are.
  clearResults(cx) {
    Object.assign(this, withoutResults(this));
    cx.notify();
  }

  clean(cx) {
    const plan = this.plan;
    if (!plan || plan.items.length === 0 || this.cleaning || this.planning) return;
    this.cleaning = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.results = await this.cleanup.execute(plan, plan.token);
      } catch (e) {
        this.results = [{ path: "", ok: false, error: e.message }];
      } finally {
        this.cleaning = false;
        this.plan = null;
        this.selected = [];
        this.loadOffer(cx);
        this.loadTrash(cx);
        cx.notify();
      }
    });
  }

  planTrash(cx) {
    if (this.trashPlanning) return;
    this.trashResult = null;
    this.trashPlanning = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.trashPlan = await this.cleanup.planTrash(home());
        this.trashPlanError = "";
      } catch (e) {
        this.trashPlan = null;
        this.trashPlanError = e.message;
      } finally {
        this.trashPlanning = false;
        cx.notify();
      }
    });
  }

  clearTrashResult(cx) {
    this.trashResult = null;
    cx.notify();
  }

  emptyTrash(cx) {
    const plan = this.trashPlan;
    if (!plan || this.emptying || this.trashPlanning) return;
    this.emptying = true;
    this.trashResult = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.trashResult = await this.cleanup.executeTrash(plan, plan.token);
      } catch (e) {
        this.trashResult = { ok: false, error: e.message };
      } finally {
        this.emptying = false;
        this.trashPlan = null;
        this.loadTrash(cx);
        cx.notify();
      }
    });
  }

  render(cx) {
    const t = theme();
    const family = settings().font_family;
    const mono = typeof family === "string" && family ? family : "monospace";
    const handle = (id) => this.handles[id];

    // variant: outline (default), primary (the one main action), destructive, or link (text only).
    // spinning adds a turning icon before the label; the label already says what runs, so no colour is needed.
    const button = (id, label, onClick, disabled, variant = "outline", spinning = false) => {
      const link = variant === "link";
      const primary = variant === "primary" && !disabled;
      const fg = disabled ? t.dim : primary ? t.accent_foreground : variant === "destructive" ? t.ansi1 : t.accent;
      const edge = disabled ? t.border : variant === "destructive" ? t.ansi1 : t.accent;
      return h_flex().id(id).h(link ? 22 : 24).px(link ? 4 : 10).flex_none().items_center().gap(6).rounded(6).border_1()
        .border_color(link ? t.background : edge).bg(primary ? t.accent : t.background)
        .text_size(12).text_color(fg)
        .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(primary ? t.accent : t.hover)))
        .disabled(disabled).role("button").accessibility_label(label).tab_stop(!disabled).track_focus(handle(id))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_key_down((e, cx) => { if (!disabled && press(e)) onClick(cx); })
        .on_click((_e, cx) => { cx.stop_propagation(); if (!disabled) onClick(cx); })
        .when(spinning, (el) => el.child(svg(`${MOD}/spinner.svg`).size(12).flex_none().text_color(fg).spin(SPIN_MS)))
        .child(label);
    };

    // A filter chip. The selected chip is also bold and has an accent border, so state is not colour alone.
    const chip = (id, label, count, on, onClick) => h_flex().id(id).h(22).px(8).flex_none().items_center().rounded(11).border_1()
      .border_color(on ? t.accent : t.border).bg(on ? t.hover : t.background)
      .text_size(11.5).text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_semibold())
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .role("button").accessibility_label(`${label}, ${count} ${count === 1 ? "item" : "items"}${on ? ", selected" : ""}`)
      .tab_stop(true).track_focus(handle(id))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => { if (press(e)) onClick(cx); })
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(`${label} ${count}`);

    const card = (icon, title, right, body) => v_flex().flex_none().gap(10).p(12).rounded(10).border_1().border_color(t.border).bg(t.raised)
      .child(h_flex().flex_none().items_center().gap(8).children([
        icon,
        div().font_semibold().child(title),
        div().flex_1(),
        right,
      ]))
      .children(body.filter(Boolean));

    const note = (text, color = t.dim) => div().text_size(11.5).whitespace_normal().text_color(color).child(text);

    // The Cleanup section: a disclosure button in the header, and the body only while open. The open
    // state lives in this.sections, so the 3-second refresh keeps it. When macOS blocked a folder
    // (denied), a ? button sits beside the header and opens the Full Disk Access box inside the card.
    const disclosure = (key, icon, title, summary, body, denied) => {
      const open = isOpen(this.sections, key);
      const helpKey = `${key}Help`;
      const helpOpen = isOpen(this.sections, helpKey);
      const header = Button.new(`${key}-toggle`)
        .track_focus(handle(`${key}-toggle`)).tab_stop(true)
        .accessibility_label(`${title}, ${summary}, ${open ? "expanded" : "collapsed"}`)
        .flex_1().min_w(0).flex().items_center().gap(8).px(2).py(2).rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.setCleanupOpen(!open, cx))
        .children([
          icon,
          div().font_semibold().child(title),
          div().flex_1(),
          div().min_w(0).truncate().text_size(12).text_color(t.muted).child(summary),
          div().flex_none().w(12).text_color(t.muted).child(open ? "▾" : "▸"),
        ]);
      const helpButton = denied && h_flex().id(`${key}-help`).size(20).flex_none().items_center().justify_center().rounded(10)
        .border_1().border_color(helpOpen ? t.accent : t.border).bg(helpOpen ? t.hover : t.background)
        .text_size(11).font_semibold().text_color(t.accent)
        .cursor_pointer().hover((s) => s.bg(t.hover))
        .role("button").accessibility_label(`Help: Full Disk Access`).tab_stop(true).track_focus(handle(`${key}-help`))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_key_down((e, cx) => { if (press(e)) this.toggleHelp(helpKey, cx); })
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleHelp(helpKey, cx); })
        .child("?");
      const closeHelp = (cx) => {
        this.toggleHelp(helpKey, cx);
        this.handles[`${key}-help`].focus();
      };
      const helpBox = denied && helpOpen && v_flex().flex_none().gap(8).p(10).rounded(8).border_1().border_color(t.border).bg(t.background).children([
        h_flex().items_center().gap(8).children([
          div().flex_1().min_w(0).font_semibold().child(FULL_DISK_ACCESS.title),
          button(`${key}-help-close`, "Close", closeHelp, false, "link"),
        ]),
        note(FULL_DISK_ACCESS.body, t.muted),
        v_flex().flex_none().gap(4).children(FULL_DISK_ACCESS.steps.map((step, i) => h_flex().items_start().gap(7).text_size(11.5)
          .children([
            div().flex_none().font_family(mono).text_color(t.muted).child(`${i + 1}.`),
            div().flex_1().min_w(0).whitespace_normal().text_color(t.muted).child(step),
          ]))),
        note(FULL_DISK_ACCESS.note, t.muted),
      ]);
      return v_flex().flex_none().gap(10).p(12).rounded(10).border_1().border_color(t.border).bg(t.raised)
        .child(h_flex().flex_none().items_center().gap(6).children([header, helpButton].filter(Boolean)))
        .children([helpBox, ...(open ? body : [])].filter(Boolean));
    };

    // Memory

    const mem = this.reading ? memoryView(this.reading.memory) : null;
    const pressureRow = (p) => v_flex().gap(4).children([
      h_flex().items_center().gap(8).children([
        div().flex_1().min_w(0).text_color(t.muted).child("Memory pressure"),
        div().flex_none().px(7).py(1).rounded(4).border_1().border_color(t[p.tone])
          .text_size(11).font_semibold().text_color(t[p.tone]).child(p.word),
      ]),
      p.derived && note("Estimated from memory in use: memory_pressure gave no reading.", t.muted),
    ].filter(Boolean));

    // The pressure history: a line of the last 3 minutes with a filled area down to the bottom of the
    // plot. Each stretch takes its level's colour. The dashed guides sit at readings.js's thresholds,
    // their labels inside the plot above each guide; the dot marks the latest reading. Lines, areas and
    // guides are gpui-kit paths; the labels and the dot are plain elements.
    const historyChart = (history) => {
      const slots = chartSlots(history);
      const segments = chartSegments(slots);
      const latest = latestChartPoint(slots);
      const plotted = segments.filter((s) => s.points.length > 1);
      const area = plotted.map((s) => globalThis.window.paint_path(
        PathBuilder.fill().add_polygon(areaOutline(s.points).map((p) => [`${p.x}%`, p.y]), true).build(),
        Background.solid(t[s.tone]).opacity(AREA_OPACITY)).absolute().top(0).left(0).size_full());
      const line = plotted.map((s) => globalThis.window.paint_path(
        PathBuilder.stroke(2).add_polygon(s.points.map((p) => [`${p.x}%`, p.y]), false).build(),
        t[s.tone]).absolute().top(0).left(0).size_full());
      const guides = chartGuides().map((g) => globalThis.window.paint_path(
        PathBuilder.stroke(1).dash_array([4, 3]).add_polygon([["0%", pointY(g.percent)], ["100%", pointY(g.percent)]], false).build(),
        t[g.tone]).absolute().top(0).left(0).size_full());
      const guideLabels = chartGuides().map((g) => div().absolute().left(6).top(pointY(g.percent) - GUIDE_LABEL_LIFT)
        .text_size(10).font_family(mono).text_color(t.dim).child(g.label));
      const dot = latest && div().absolute().right(0).top(dotTop(latest.y)).size(DOT_SIZE).rounded_full().bg(t[latest.tone]);
      const empty = history.length === 0 && div().absolute().inset_0().flex().items_center().justify_center()
        .text_size(11).text_color(t.dim).child("Collecting readings…");
      return v_flex().gap(4).children([
        div().relative().w_full().h(CHART_HEIGHT).children([...area, ...guides, ...line, ...guideLabels, dot, empty].filter(Boolean)),
        h_flex().justify_between().text_size(10.5).text_color(t.dim).children([
          div().child("3 min ago"),
          div().child(latest ? "now" : ""),
        ]),
      ]);
    };

    const stackBar = (stack) => h_flex().h(8).rounded(4).overflow_hidden().bg(t.border).children(stack.map((part) =>
      div().h_full().w(`${(part.fraction * 100).toFixed(1)}%`).bg(t[part.tone])));

    const legendRow = (r) => h_flex().id(`mem-${r.key}`).items_center().gap(8).text_size(12)
      .child(r.tone ? div().size(8).rounded(2).flex_none().bg(t[r.tone]) : div().size(8).flex_none())
      .child(div().flex_1().min_w(0).text_color(r.headline ? t.foreground : t.muted).when(r.headline, (el) => el.font_semibold()).child(r.label))
      .child(div().flex_none().font_family(mono).text_color(t.foreground).when(r.headline, (el) => el.font_semibold()).child(r.value));
    const legendBlock = (m) => h_flex().items_stretch().gap(12).children([
      v_flex().flex_1().min_w(0).gap(5).children(m.legendLeft.map(legendRow)),
      div().w(1).flex_none().bg(t.border),
      v_flex().flex_1().min_w(0).gap(5).children(m.legendRight.map(legendRow)),
    ]);

    const memoryBody = mem
      ? [
        pressureRow(mem.pressure),
        historyChart(this.history),
        stackBar(mem.stack),
        legendBlock(mem),
      ]
      : [note(this.readError || "Reading memory…", this.readError ? t.ansi1 : t.dim)];
    const memoryCard = card(svg(`${MOD}/memory.svg`).size(14).flex_none().text_color(t.accent), "Memory",
      div().font_family(mono).text_size(12).text_color(t.muted).child(mem ? mem.totalLabel : ""), memoryBody);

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
    const diskCard = card(svg(`${MOD}/hard-drive.svg`).size(14).flex_none().text_color(t.accent), "Disk",
      div().text_size(12).text_color(t.muted)
        .child(this.reading ? `${disks.length} volume${disks.length === 1 ? "" : "s"}` : ""), diskBody);

    // Cleanup: one section with the summary, the Caches list and footer, then the Trash

    const { items: offerItems, filter, inView } = this.currentView();
    const counts = categoryCounts(offerItems);
    const { shown, hiddenCount } = visibleItems(offerItems, filter, this.expanded);
    const maxKb = largestKb(offerItems);
    const rows = offerRows(shown);
    const hasRows = offerItems.length > 0;
    const viewSelectable = selectableKeys(inView);
    const summary = summaryView(offerItems, this.selected, this.trash ?? null);

    const summaryBlock = v_flex().flex_none().gap(8).p(10).rounded(8).border_1().border_color(t.border).bg(t.background).children([
      h_flex().items_center().gap(8).children([
        div().font_family(mono).font_semibold().text_size(20).child(summary.totalLabel),
        div().text_size(11.5).text_color(t.muted).child(summary.caption),
      ]),
      h_flex().h(8).rounded(4).overflow_hidden().bg(t.border).children([
        div().h_full().w(`${(summary.cachesFraction * 100).toFixed(1)}%`).bg(t.working),
        div().h_full().w(`${(summary.trashFraction * 100).toFixed(1)}%`).bg(t.ansi4),
      ]),
      h_flex().items_center().gap(14).text_size(11.5).children([
        h_flex().items_center().gap(6).children([
          div().size(8).rounded(2).flex_none().bg(t.working),
          div().text_color(t.muted).child(summary.cachesLabel),
        ]),
        h_flex().items_center().gap(6).children([
          div().size(8).rounded(2).flex_none().bg(t.ansi4),
          div().text_color(t.muted).child(summary.trashLabel),
        ]),
      ]),
    ]);

    const pickRow = (r) => {
      const on = this.selected.includes(r.key);
      const broken = Boolean(r.error);
      const id = `pick-${r.key}`;
      const label = `${r.title}, ${r.sizeLabel ?? "size unknown"}, ${on ? "selected" : "not selected"}`;
      const share = shareOf(r.sizeKb, maxKb);
      return h_flex().id(id).flex_none().gap(9).px(4).py(5).rounded(6).items_center().accessibility_label(label)
        .role("check_box").disabled(broken).tab_stop(!broken).track_focus(handle(id))
        .when(!broken, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .on_key_down((e, cx) => { if (!broken && press(e)) this.toggle(r.key, cx); })
        .on_click((_e, cx) => { if (!broken) this.toggle(r.key, cx); })
        .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(4).border_1()
          .border_color(on ? t.accent : t.border).bg(on ? t.accent : t.background)
          .when(on, (el) => el.child(svg(`${MOD}/check.svg`).size(10).text_color(t.accent_foreground))))
        .child(v_flex().flex_1().min_w(0).gap(3).children([
          div().font_semibold().truncate().child(r.title),
          broken
            ? div().text_size(11).text_color(t.ansi1).whitespace_normal().child(`Size unknown: ${r.error}`)
            : h_flex().items_center().gap(6).min_w(0).children([
              div().flex_none().text_size(11).text_color(t.muted).child(r.categoryLabel),
              div().flex_1().min_w(0).truncate().font_family(mono).text_size(10.5).text_color(t.dim).child(r.path),
            ]),
          !broken && div().h(3).rounded(2).bg(t.border).child(div().h_full().rounded(2)
            .w(`${(share * 100).toFixed(1)}%`).bg(on ? t.accent : t.muted)),
        ].filter(Boolean)))
        .child(div().flex_none().font_family(mono).text_size(11.5).text_color(on ? t.foreground : t.muted)
          .child(r.sizeLabel ?? "?"));
    };

    const plan = this.plan ? planView(this.plan) : null;
    const cleanable = cleanEnabled({ plan: this.plan, cleaning: this.cleaning, planning: this.planning });
    const previewable = cachesPreviewEnabled({ selectedCount: this.selected.length, cleaning: this.cleaning, planning: this.planning });
    const previewAction = actionButton({ busy: this.planning, enabled: previewable, idleLabel: "Preview", busyLabel: "Previewing…" });
    const cleanAction = actionButton({ busy: this.cleaning, enabled: cleanable, idleLabel: "Clean up", busyLabel: "Cleaning…" });
    const planBlock = () => {
      if (this.planError) return note(this.planError, t.ansi1);
      if (!plan) return null;
      const expiry = PLAN_LIMIT_MS ? planExpiry(this.plan.createdAt, Date.now(), PLAN_LIMIT_MS) : null;
      return v_flex().flex_none().gap(4).p(8).rounded(8).bg(t.background).border_1().border_color(t.border).children([
        div().font_semibold().text_size(12).child(`Preview: ${plan.count} item${plan.count === 1 ? "" : "s"}, ${plan.totalLabel}`),
        expiry && note(expiry.label, expiry.expired ? t.ansi1 : t.muted),
        ...plan.lines.map((l) => h_flex().id(`plan-${l.key}`).gap(8).text_size(11.5).children([
          div().flex_1().min_w(0).truncate().text_color(t.muted).child(l.title),
          div().flex_none().font_family(mono).child(l.sizeLabel),
        ])),
        ...plan.refused.map((r) => note(`Left out (${r.key}): ${r.reason}`, t.ansi1)),
        plan.count === 0 && note("Nothing in this plan can be cleaned. Pick other items.", t.muted),
        plan.count > 0 && note("Clean up moves these folders to the Trash. npm cache is cleared with npm.", t.muted),
      ].filter(Boolean));
    };
    // The results box: a header with the summary and Done, then the rows. Past RESULT_ROWS rows the list
    // keeps a fixed height and scrolls inside the box, so the footer below stays where it is.
    const resultsCard = (heading, doneId, onDone, rows, count) => {
      const { scroll } = resultsBox(count);
      const list = v_flex().gap(RESULT_GAP).children(rows);
      return v_flex().flex_none().gap(8).p(10).rounded(8).border_1().border_color(t.border).bg(t.background).children([
        h_flex().flex_none().items_center().gap(8).children([
          div().flex_1().min_w(0).font_semibold().text_size(12).child(heading),
          button(doneId, "Done", onDone, false),
        ]),
        scroll
          ? v_flex().relative().flex_none().h(resultsListHeight())
            .child(v_flex().id(`${doneId}-scroll`).size_full().overflow_y_scroll().pr(8).child(list))
            .child(Scrollbar.vertical(`${doneId}-scroll`).absolute().inset_0())
          : list,
      ]);
    };
    const resultRow = (r, id) => h_flex().id(id).min_h(RESULT_ROW_HEIGHT).gap(7).text_size(11.5).items_center().children([
      div().flex_none().text_color(r.ok ? t.done : t.ansi1).child(r.ok ? "Done" : "Failed"),
      div().flex_1().min_w(0).whitespace_normal().text_color(t.muted)
        .child(r.ok ? (r.path || "") : r.error),
    ]);
    const resultBlock = () => {
      if (!this.results) return null;
      return resultsCard(resultSummary(this.results), "results-done", (cx) => this.clearResults(cx),
        this.results.map((r, i) => resultRow(r, `result-${i}`)), this.results.length);
    };

    const chipRow = h_flex().flex_none().items_center().gap(6).children([
      ...filterChips(counts, filter).map((c) => chip(`filter-${c.key}`, c.label, c.count, c.active,
        (cx) => this.setFilter(c.key, cx))),
      div().flex_1(),
      button("select-all", "Select all", (cx) => this.selectAll(cx),
        viewSelectable.length === 0 || this.cleaning, "link"),
      button("clear-selection", "Clear", (cx) => this.clearSelection(cx),
        this.selected.length === 0 || this.cleaning, "link"),
    ]);
    const showMore = inView.length > CACHE_PREVIEW_COUNT && button("show-more",
      this.expanded ? "Show fewer" : `Show ${hiddenCount} more`, (cx) => this.toggleExpanded(cx), false);
    const footerRow = h_flex().flex_none().items_center().gap(8).children([
      div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(selectedLabel(offerItems, this.selected)),
      button("plan", previewAction.label, (cx) => this.makePlan(cx), previewAction.disabled, "outline", previewAction.spinning),
      button("clean", cleanAction.label, (cx) => this.clean(cx), cleanAction.disabled, "primary", cleanAction.spinning),
    ]);

    // Trash, inside the Cleanup section. Its own Preview and Empty Trash, as before.

    const trashInfo = trashView(this.trash ?? null);
    const trashPreviewable = trashPreviewEnabled({ trash: this.trash ?? null, emptying: this.emptying, trashPlanning: this.trashPlanning });
    const trashEmptyable = emptyTrashEnabled({ trashPlan: this.trashPlan, emptying: this.emptying, trashPlanning: this.trashPlanning });
    const trashPreviewAction = actionButton({ busy: this.trashPlanning, enabled: trashPreviewable, idleLabel: "Preview", busyLabel: "Previewing…" });
    const trashEmptyAction = actionButton({ busy: this.emptying, enabled: trashEmptyable, idleLabel: "Empty Trash…", busyLabel: "Emptying…" });
    const trashPlanBlock = () => {
      if (this.trashPlanError) return note(this.trashPlanError, t.ansi1);
      if (!this.trashPlan) return null;
      return v_flex().flex_none().gap(6).p(8).rounded(8).bg(t.background).border_1().border_color(t.border).children([
        div().font_semibold().text_size(12).child(trashPlanLine(this.trashPlan)),
        note(TRASH_WARNING, t.ansi1),
      ]);
    };
    const trashResultBox = () => {
      if (!this.trashResult) return null;
      const r = this.trashResult;
      return resultsCard(resultSummary([r]), "trash-results-done", (cx) => this.clearTrashResult(cx),
        [resultRow({ ok: r.ok, path: "Trash emptied", error: r.error }, "trash-result")], 1);
    };
    const trashBlock = v_flex().flex_none().gap(8).children([
      div().font_semibold().text_size(12).child("Trash"),
      this.trashError && note(this.trashError, t.ansi1),
      h_flex().items_center().gap(8).children([
        div().font_family(mono).font_semibold().text_size(20).child(this.trash === undefined ? "…" : trashInfo.sizeLabel),
        div().text_size(11.5).text_color(t.muted).child("freed when emptied"),
      ]),
      div().p(9).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(11.5).text_color(t.muted)
        .whitespace_normal().child("Moving items to the Trash doesn't free space until you empty it."),
      note("Home Trash only. Finder also empties the Trash on every connected volume.", t.dim),
      h_flex().flex_none().gap(8).items_center().children([
        button("trash-plan", trashPreviewAction.label, (cx) => this.planTrash(cx), trashPreviewAction.disabled, "outline",
          trashPreviewAction.spinning),
        button("trash-empty", trashEmptyAction.label, (cx) => this.emptyTrash(cx), trashEmptyAction.disabled, "destructive",
          trashEmptyAction.spinning),
      ]),
      trashPlanBlock(),
      trashResultBox(),
    ].filter(Boolean));

    const cachesErrors = [
      ...(this.offer?.errors ?? []).map((e) => e.error),
      ...offerItems.map((item) => item.error),
      this.offerError,
      this.trashError,
    ];
    const cleanupDenied = permissionDenied(cachesErrors);
    const cleanupSummary = this.offer ? cleanupSummaryLabel(offerItems, this.trash ?? null) : "";
    const stackIcon = v_flex().size(14).flex_none().justify_between().children([0, 1, 2].map(() => div().w(14).h(3).rounded(1).bg(t.accent)));
    const cleanupCard = disclosure("cleanup", stackIcon, "Cleanup", cleanupSummary, [
      summaryBlock,
      this.offerError && note(this.offerError, t.ansi1),
      ...this.offerErrors.map((line) => note(line, t.ansi1)),
      this.offer === null && !this.offerError && note("Looking for caches…"),
      this.offer && !hasRows && note("No caches found to clean."),
      hasRows && chipRow,
      // The documented pattern for a list that scrolls alone (gpui-kit.d.ts, Scrollbar): a box with a
      // fixed height, the scroll area inside it, and a bar paired by id. overflow_y_scrollbar() would
      // wrap the list and keep its size off this box.
      hasRows && v_flex().relative().flex_none().h(CACHE_LIST_HEIGHT)
        .child(v_flex().id("cache-list").size_full().overflow_y_scroll().pr(8).gap(2).children(rows.map(pickRow)))
        .child(Scrollbar.vertical("cache-list").absolute().inset_0()),
      hasRows && showMore,
      hasRows && footerRow,
      planBlock(),
      resultBlock(),
      div().h(1).bg(t.border),
      trashBlock,
    ], cleanupDenied);

    const footer = h_flex().flex_none().items_center().justify_between().text_size(10.5).text_color(t.dim)
      .child(div().font_family(mono).child("vm_stat · df · memory_pressure"))
      .child(this.updated);

    // The root is the one scroll area: when the panel is shorter than its content, the whole panel scrolls.
    return v_flex().id("machine-panel").size_full().min_h(0).overflow_y_scrollbar().p(12).gap(12).text_size(12.5).text_color(t.foreground)
      .child(h_flex().flex_none().items_center().gap(8).children([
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
