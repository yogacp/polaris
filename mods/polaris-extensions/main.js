// Extensions: Claude Code's plugins, the marketplaces they come from, the MCP servers that
// installed plugins declare, and the skills on disk (personal and per installed plugin). Docked on
// the right (mod.json: 368 px), or opened from the command palette ("Claude Code plugins"). Every
// list and action goes through the `claude` CLI with argv arrays only; the parsing and validation
// live in claude.js. Skills are read from disk (skills.js); the CLI cannot enable or disable them.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, theme, checking, home } from "herdr";
import * as fs from "fs/promises";
import {
  CATALOG_ARGS, MARKETPLACE_LIST_ARGS, MARKETPLACE_UPDATE_ARGS, ARM_EXPIRY_MS,
  parseCatalog, parseMarketplaceList, installArgs, updateArgs, toggleArgs, uninstallArgs, addMarketplaceArgs,
  rowModel, filterPlugins, mcpRows, catalogRows, catalogCount, formatCount, thousands, lastLine, initialArm, clickRemove, expireArm,
} from "./claude.js";
import { pluginInstallPaths, readSkills, filterSkills } from "./skills.js";

const LIST_TIMEOUT = 60000;
const ACTION_TIMEOUT = 120000;
const PAGE = 40;
const ICON = "mods/extensions";
const RELOAD_NOTE = "Restart running agents, or run /reload-plugins in them, to pick this up.";
const TABS = [["skills", "Skills"], ["plugins", "Plugins"], ["mcp", "MCP"], ["browse", "Browse"]];

const claude = (args, timeout) =>
  exec("claude", args, { timeout }).catch((e) => {
    const why = String(e?.message ?? e);
    throw new Error(/time/i.test(why)
      ? "claude took too long to answer"
      : `Cannot run claude (is the CLI installed and on PATH?): ${lastLine(why)}`);
  });

const failure = (r, what) => lastLine(r.stderr) || lastLine(r.stdout) || `${what} exited with code ${r.code}`;

export default class Extensions extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.tab = "plugins";
    this.query = "";
    this.installed = null; // null until the first list arrives
    this.available = [];
    this.marketplaces = [];
    this.skills = null; // null until the first read; then the skills found on disk
    this.skillsSkipped = 0;
    this.skillsError = "";
    this.skipped = 0;
    this.listError = "";
    this.marketError = "";
    this.limit = PAGE;
    this.loading = false;
    this.stale = false;
    this.started = false;
    this.busy = null; // { key, label }: the one command running
    this.fail = {}; // key -> the last line of a failed command, shown under its row
    this.message = "";
    this.hint = "";
    this.notice = false;
    this.open = null; // the expanded plugin's id
    this.adding = false; // the marketplace field shows
    this.arm = initialArm();
    this.search = InputState.new({ placeholder: "Search" });
    this.search.on("change", (_e, cx) => {
      this.query = this.search.value();
      this.limit = PAGE;
      cx.notify();
    });
    this.source = InputState.new({ placeholder: "owner/repo, https URL or short name" });
    this.source.on("submit", (_e, cx) => this.addMarketplace(cx));
  }

  async close() {
    this.search.release();
    this.source.release();
  }

  // Loads the installed list with the catalog, then the marketplaces, then the skills on disk. A
  // failed answer keeps the last good list on screen and says why above it.
  refresh(cx) {
    if (this.loading) {
      this.stale = true;
      return;
    }
    this.loading = true;
    cx.spawn(async (cx) => {
      let plugins = [];
      try {
        const r = await claude(CATALOG_ARGS, LIST_TIMEOUT);
        if (r.code !== 0) throw new Error(failure(r, "claude plugin list"));
        ({ installed: this.installed, available: this.available, skipped: this.skipped } = parseCatalog(r.stdout));
        plugins = pluginInstallPaths(r.stdout);
        this.listError = "";
      } catch (e) {
        this.listError = e.message;
      }
      try {
        const m = await claude(MARKETPLACE_LIST_ARGS, LIST_TIMEOUT);
        if (m.code !== 0) throw new Error(failure(m, "claude plugin marketplace list"));
        this.marketplaces = parseMarketplaceList(m.stdout);
        this.marketError = "";
      } catch (e) {
        this.marketError = e.message;
      }
      try {
        const found = await readSkills(fs, { personalDir: `${home()}/.claude/skills`, plugins });
        ({ skills: this.skills, skipped: this.skillsSkipped } = found);
        this.skillsError = "";
      } catch (e) {
        this.skillsError = `Cannot read skills from disk: ${lastLine(String(e?.message ?? e))}`;
      }
      this.loading = false;
      cx.notify();
      if (this.stale) {
        this.stale = false;
        this.refresh(cx);
      }
    });
  }

  // One claude command for `key` (a plugin id, or "marketplace"). `then` runs when it succeeds.
  // The lists reload either way, so a row that moved or vanished is drawn from the new answer.
  run(key, label, args, cx, then = null) {
    if (this.busy) return;
    this.busy = { key, label };
    delete this.fail[key];
    this.arm = initialArm();
    this.hint = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await claude(args, ACTION_TIMEOUT);
        if (r.code !== 0) throw new Error(failure(r, args.slice(0, 3).join(" ")));
        this.notice = true;
        then?.();
      } catch (e) {
        this.fail[key] = e.message;
      } finally {
        this.busy = null;
        this.refresh(cx);
        cx.notify();
      }
    });
  }

  current(id) {
    return (this.installed ?? []).find((p) => p.id === id) ?? null;
  }

  // A row whose plugin is no longer in the list: nothing runs, and the list reloads.
  gone(cx) {
    this.message = "That plugin changed since the list loaded; the list has reloaded.";
    this.refresh(cx);
    cx.notify();
  }

  refused(key, cx) {
    this.fail[key] = "Refused: that plugin id is not valid.";
    cx.notify();
  }

  toggleOpen(id, cx) {
    this.open = this.open === id ? null : id;
    cx.notify();
  }

  toggle(id, cx) {
    const p = this.current(id);
    if (!p) return this.gone(cx);
    let args;
    try {
      args = toggleArgs(id, !p.enabled);
    } catch {
      return this.refused(id, cx);
    }
    this.run(id, p.enabled ? "Disabling…" : "Enabling…", args, cx);
  }

  update(id, cx) {
    if (!this.current(id)) return this.gone(cx);
    let args;
    try {
      args = updateArgs(id);
    } catch {
      return this.refused(id, cx);
    }
    this.run(id, "Updating…", args, cx);
  }

  install(id, cx) {
    if (!this.available.some((a) => a.id === id)) return this.gone(cx);
    let args;
    try {
      args = installArgs(id);
    } catch {
      return this.refused(id, cx);
    }
    this.run(id, "Installing…", args, cx);
  }

  // Two clicks for anything that changes the machine or fetches code: the first arms `key`; a second
  // click after ARM_DELAY_MS, before ARM_EXPIRY_MS, runs `act`. Helpers in claude.js hold the timing.
  confirmClick(key, cx, act) {
    if (this.busy) return;
    const prevSeq = this.arm.seq;
    const { state, remove, hint } = clickRemove(this.arm, key, Date.now());
    this.arm = state;
    this.hint = hint;
    if (remove) return act(cx);
    if (state.seq !== prevSeq) {
      const seq = state.seq;
      cx.timer.after(ARM_EXPIRY_MS, (cx) => {
        const next = expireArm(this.arm, seq);
        if (next !== this.arm) {
          this.arm = next;
          this.hint = "";
          cx.notify();
        }
      });
    }
    cx.notify();
  }

  onRemoveClick(id, cx) {
    if (!this.current(id)) return this.gone(cx);
    this.confirmClick(id, cx, (cx) => {
      let args;
      try {
        args = uninstallArgs(id);
      } catch {
        return this.refused(id, cx);
      }
      this.run(id, "Removing…", args, cx);
    });
  }

  onInstallClick(id, cx) {
    if (!this.available.some((a) => a.id === id)) return this.gone(cx);
    this.confirmClick(id, cx, (cx) => this.install(id, cx));
  }

  // The source is checked before the arm, so a refused one never arms; the arm is keyed by the
  // source, so changing it between clicks starts a new arm.
  onAddClick(cx) {
    let key;
    try {
      key = `marketplace:${addMarketplaceArgs(this.source.value().trim())[3]}`;
    } catch {
      this.fail.marketplace = "Refused: use owner/repo, an https URL without credentials, or a short name with no spaces.";
      return cx.notify();
    }
    this.confirmClick(key, cx, (cx) => this.addMarketplace(cx));
  }

  addMarketplace(cx) {
    let args;
    try {
      args = addMarketplaceArgs(this.source.value().trim());
    } catch {
      this.fail.marketplace = "Refused: use owner/repo, an https URL without credentials, or a short name with no spaces.";
      return cx.notify();
    }
    this.run("marketplace", "Adding…", args, cx, () => {
      this.adding = false;
      this.source.set_value("");
    });
  }

  updateMarketplaces(cx) {
    this.run("marketplace", "Updating…", MARKETPLACE_UPDATE_ARGS, cx);
  }

  setTab(tab, cx) {
    if (tab === this.tab) return;
    this.tab = tab;
    this.open = null;
    this.arm = initialArm();
    this.hint = "";
    this.adding = false;
    this.limit = PAGE;
    cx.notify();
  }

  // Escape backs out of the marketplace field, a pending remove, then an open row.
  key(e, cx) {
    if (e.key !== "escape") return;
    if (this.adding) this.adding = false;
    else if (this.arm.armed) this.arm = initialArm();
    else if (this.open) this.open = null;
    else return;
    this.hint = "";
    this.handle.focus();
    cx.notify();
  }

  render(cx) {
    const t = theme();
    if (!this.started) {
      this.started = true;
      if (!checking()) this.refresh(cx);
    }
    const installed = this.installed ?? [];
    const installedIds = new Set(installed.map((p) => p.id));
    const q = this.query.trim();
    const browse = this.tab === "browse";
    const plugins = this.tab === "plugins" || browse;
    const busyKey = (key) => (this.busy?.key === key ? this.busy.label : null);

    const dim = (text, color = t.dim) => div().px(8).py(6).text_size(12).text_color(color).whitespace_normal().child(text);
    const heading = (label, n = null) => h_flex().h(26).flex_none().mt(6).px(8).gap(7).items_center().text_size(11)
      .text_color(t.dim).child(div().child(label))
      .when(n != null, (el) => el.child(div().text_color(t.muted).child(String(n))));
    const twoLines = (text) => div().text_size(11.5).line_height("16px").max_h(32).overflow_hidden()
      .whitespace_normal().text_color(t.muted).child(text);
    const badge = (text) => div().flex_shrink(1).min_w(0).max_w(160).truncate().px(5).py(1).rounded(4).border_1()
      .border_color(t.border).text_size(10).text_color(t.muted).child(text);
    const button = (id, label, onClick, { strong = false, tone = null, disabled = false } = {}) => {
      const color = tone ?? (strong ? t.accent : t.muted);
      return h_flex().id(id).h(22).px(7).flex_none().items_center().rounded(5).border_1()
        .border_color(disabled ? t.border : color).text_size(11.5).text_color(disabled ? t.dim : color)
        .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (!disabled) {
            onClick(cx);
            cx.notify();
          }
        })
        .child(label);
    };
    const track = (id, on, working, onClick) => div().id(`switch-${id}`).flex_none().w(26).h(14).rounded(7).p(2).flex()
      .items_center()
      .when(on, (el) => el.bg(t.accent).justify_end())
      .when(!on, (el) => el.bg(t.border).justify_start())
      .when(working, (el) => el.opacity(0.6))
      .when(!working, (el) => el.cursor_pointer())
      .tooltip(on ? "Disable" : "Enable")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!working) {
          onClick(cx);
          cx.notify();
        }
      })
      .child(div().size(10).rounded(5).bg(on ? t.accent_foreground : t.dim));
    const failLine = (key) => (this.fail[key]
      ? h_flex().id(`fail-${key}`).mt(4).px(8).py(5).gap(6).items_start().rounded(6).bg(t.raised)
        .child(div().flex_1().min_w(0).whitespace_normal().text_size(11).line_height("15px").text_color(t.ansi1)
          .child(this.fail[key]))
        .child(button(`fail-x-${key}`, "Dismiss", () => { delete this.fail[key]; }))
      : null);
    const rowBox = (id, onClick, on) => v_flex().id(`row-${id}`).flex_none().w_full().min_w(0).overflow_hidden()
      .px(8).py(6).gap(3).rounded(8).cursor_pointer().border_1()
      .bg(on ? t.raised : t.background).border_color(on ? t.accent : t.background)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => onClick(cx));

    const pluginRow = (p) => {
      const m = rowModel(p);
      const on = this.open === p.id;
      const armed = this.arm.armed === p.id;
      const working = this.busy?.key === p.id;
      const actions = working
        ? [button(`busy-${p.id}`, this.busy.label, () => {}, { disabled: true })]
        : [
          !p.builtin && button(`update-${p.id}`, "Update", (cx) => this.update(p.id, cx)),
          m.remove === "button" && button(`remove-${p.id}`, armed ? "Confirm remove" : "Remove",
            (cx) => this.onRemoveClick(p.id, cx), { tone: armed ? t.ansi1 : null }),
          m.remove === "scope" && div().text_size(11).text_color(t.dim).child("Remove in its scope"),
        ];
      const declares = p.mcpServers.length;
      return rowBox(p.id, (cx) => this.toggleOpen(p.id, cx), on)
        .child(h_flex().gap(6).items_center().min_w(0).children([
          div().flex_shrink(1).min_w(0).truncate().text_size(13)
            .text_color(p.enabled ? t.foreground : t.muted).child(m.name),
          div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(p.marketplace),
          p.version && p.version !== "unknown" && div().flex_none().max_w(80).truncate().text_size(11)
            .text_color(t.dim).child(p.version),
          track(p.id, p.enabled, working, (cx) => this.toggle(p.id, cx)),
        ].filter(Boolean)))
        .when(on, (el) => el.child(v_flex().gap(4).children([
          m.description && div().text_size(11.5).line_height("16px").whitespace_normal().text_color(t.muted)
            .child(m.description),
          declares > 0 && div().text_size(11).text_color(t.dim)
            .child(`Declares ${declares} MCP server${declares === 1 ? "" : "s"}`),
          h_flex().gap(6).items_center().children(actions.filter(Boolean)),
        ].filter(Boolean))));
    };

    const catalogRow = (a) => {
      const on = this.open === a.id;
      const working = busyKey(a.id);
      return v_flex().id(`row-a-${a.id}`).flex_none().w_full().min_w(0).overflow_hidden()
        .px(8).py(8).gap(3).border_b(1).border_color(t.border).cursor_pointer()
        .bg(on ? t.raised : t.background).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.toggleOpen(a.id, cx))
        .child(h_flex().gap(8).items_center().min_w(0).children([
          div().flex_shrink(1).min_w(0).truncate().text_size(13).child(a.name),
          div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(a.marketplace),
          a.installs != null && div().flex_none().text_size(11).text_color(t.dim)
            .child(`${formatCount(a.installs)} install${a.installs === 1 ? "" : "s"}`),
          button(`install-${a.id}`, working ?? (this.arm.armed === a.id ? "Confirm install" : "Install"),
            (cx) => this.onInstallClick(a.id, cx),
            { disabled: Boolean(working) }),
        ].filter(Boolean)))
        .when(Boolean(a.description), (el) => el.child(on
          ? div().text_size(11.5).line_height("16px").whitespace_normal().text_color(t.muted).child(a.description)
          : twoLines(a.description)))
        .when(on && Boolean(a.version), (el) => el.child(div().text_size(11).text_color(t.dim)
          .child(`Version ${a.version}`)));
    };

    const kids = [];
    if (this.notice) {
      kids.push(h_flex().id("notice").mt(4).px(10).py(6).gap(8).items_center().rounded(8).bg(t.raised).text_size(12)
        .child(div().flex_1().min_w(0).whitespace_normal().child(RELOAD_NOTE))
        .child(button("notice-x", "Dismiss", () => { this.notice = false; })));
    }
    if (this.message) kids.push(dim(this.message, t.muted));
    if (this.hint) kids.push(dim(this.hint, t.muted));
    if (this.listError) kids.push(dim(this.listError, t.ansi1));
    if (this.skipped) kids.push(dim(`${this.skipped} entries could not be read and were left out.`, t.muted));

    if (this.tab === "skills") {
      kids.push(dim("Read from disk: personal skills and the skills of installed plugins. The CLI cannot turn skills on or off."));
      if (this.skillsError) kids.push(dim(this.skillsError, t.ansi1));
      if (this.skillsSkipped) kids.push(dim(`${this.skillsSkipped} skill files could not be read and were left out.`, t.muted));
      const all = this.skills ?? [];
      const shown = filterSkills(all, this.query);
      if (this.skills === null) kids.push(dim(this.loading ? "Loading…" : "Not loaded yet. Press Refresh.", t.dim));
      else if (all.length === 0) kids.push(dim("No skills found in ~/.claude/skills or the installed plugins."));
      else if (shown.length === 0) kids.push(dim("No skill matches.", t.muted));
      for (const [i, s] of shown.entries()) {
        kids.push(h_flex().id(`skill-${i}`).px(8).py(6).rounded(8).child(v_flex().flex_1().min_w(0).gap(2)
          .children([
            h_flex().gap(6).items_center().min_w(0).children([
              div().flex_shrink(1).min_w(0).truncate().text_size(13).child(s.name),
              div().flex_none().max_w(140).truncate().text_size(11).text_color(t.dim).child(s.source),
            ]),
            s.description && div().truncate().text_size(11.5).text_color(t.muted).child(s.description),
          ].filter(Boolean))));
      }
    } else if (this.tab === "mcp") {
      kids.push(dim("MCP servers declared by installed plugins. Servers added with claude mcp add, and their connection state, are not listed: claude mcp list starts each one to check it, so this panel does not run it."));
      const rows = mcpRows(installed, this.query);
      if (this.installed && rows.length === 0) {
        kids.push(dim(q ? "No server matches." : "No MCP servers from installed plugins.", t.muted));
      }
      for (const r of rows) {
        kids.push(h_flex().id(`mcp-${r.plugin}-${r.server}`).px(8).py(6).rounded(8).child(v_flex().flex_1().min_w(0).gap(2)
          .children([
            div().truncate().text_size(13).child(r.server),
            div().truncate().text_size(11).text_color(t.dim).child(r.plugin),
          ])));
      }
    } else if (this.tab === "browse") {
      const cat = catalogRows(this.available, installedIds, this.query, this.limit);
      kids.push(h_flex().px(8).pb(8).mb(4).gap(8).items_center().border_b(1).border_color(t.border).children([
        div().flex_1().min_w(0).text_size(11.5).text_color(t.dim).child(`${thousands(cat.total)} plugins to install`),
        button("back-to-installed", "Back to installed", (cx) => this.setTab("plugins", cx)),
      ]));
      if (this.installed === null) kids.push(dim(this.loading ? "Loading…" : "Not loaded yet. Press Refresh.", t.dim));
      else if (this.available.length === 0) kids.push(dim("No plugins in the marketplaces yet."));
      else if (cat.total === 0) kids.push(dim("No plugin in the marketplaces matches."));
      for (const a of cat.shown) kids.push(catalogRow(a), failLine(a.id));
      if (cat.total > cat.shown.length) {
        kids.push(h_flex().px(8).py(6).gap(8).items_center().text_size(11.5).text_color(t.dim).children([
          div().child(`Showing ${cat.shown.length} of ${thousands(cat.total)}`),
          button("catalog-more", "Show more", () => { this.limit += PAGE; }),
        ]));
      }
    } else {
      kids.push(heading("Installed", this.installed ? installed.length : null));
      if (this.installed === null) kids.push(dim(this.loading ? "Loading…" : "Not loaded yet. Press Refresh.", t.dim));
      else if (installed.length === 0) kids.push(dim("No plugins installed."));
      else if (filterPlugins(installed, this.query).length === 0) kids.push(dim("No installed plugin matches."));
      for (const p of filterPlugins(installed, this.query)) kids.push(pluginRow(p), failLine(p.id));
    }

    const footer = v_flex().flex_none().px(8).py(6).gap(6).border_t(1).border_color(t.border).children([
      this.adding && h_flex().gap(6).items_center().children([
        div().flex_1().min_w(0).child(Input.new(this.source).h(28).px(9).rounded(7).bg(t.raised)
          .text_size(12).text_color(t.foreground)),
        button("marketplace-add-go", busyKey("marketplace") ?? (this.arm.armed?.startsWith("marketplace:") ? "Confirm add" : "Add"),
          (cx) => this.onAddClick(cx),
          { strong: true, disabled: Boolean(this.busy) }),
        button("marketplace-add-cancel", "Cancel", () => { this.adding = false; }),
      ].filter(Boolean)),
      failLine("marketplace"),
      h_flex().gap(8).items_center().children([
        div().flex_none().text_size(11).text_color(t.muted).child("Marketplaces:"),
        div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
          .child(this.marketplaces.length > 0 ? this.marketplaces.join("  ") : "none"),
        button("marketplace-add", "+ Add", () => { this.adding = !this.adding; }),
        button("marketplace-update", busyKey("marketplace") ?? "Update", (cx) => this.updateMarketplaces(cx),
          { disabled: Boolean(this.busy) }),
      ]),
      this.marketError && div().text_size(11).text_color(t.ansi1).child(this.marketError),
    ].filter(Boolean));

    const counts = {
      skills: this.skills ? this.skills.length : null,
      plugins: this.installed ? installed.length : null,
      browse: this.installed ? catalogCount(this.available, installedIds, "") : null,
      mcp: this.installed ? mcpRows(installed, "").length : null,
    };
    const tabChip = ([key, label]) => h_flex().id(`tab-${key}`).h(20).px(7).gap(4).flex_none().items_center().rounded(5)
      .cursor_pointer()
      .text_color(this.tab === key ? t.foreground : t.muted)
      .when(this.tab === key, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => this.setTab(key, cx))
      .child(div().child(label))
      .when(counts[key] != null, (el) => el.child(div().text_color(t.dim)
        .child(key === "browse" ? thousands(counts[key]) : String(counts[key]))));

    return v_flex().id("extensions").track_focus(this.handle).size_full().min_h(0).rounded(10).overflow_hidden()
      .bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => this.key(e, cx))
      .children([
        h_flex().h(42).flex_none().px(14).pr(10).gap(8).items_center().border_b(1).border_color(t.border).children([
          div().flex_none().font_semibold().child("Extensions"),
          div().flex_1(),
          h_flex().id("ext-refresh").size(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
            .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip(this.loading ? "Loading…" : "Refresh")
            .on_click((_e, cx) => this.refresh(cx))
            .child(svg(`${ICON}/refresh.svg`).size(14).when(this.loading, (el) => el.spin(900))),
        ]),
        h_flex().h(30).flex_none().gap(2).px(8).pt(5).items_center().text_size(11.5).children(TABS.map(tabChip)),
        v_flex().flex_none().px(8).pt(4).pb(4).child(Input.new(this.search).h(30).px(9).rounded(8)
          .bg(t.raised).text_size(13).text_color(t.foreground)),
        v_flex().id("ext-scroll").flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(8).gap(1)
          .children(kids.filter(Boolean)),
        plugins && footer,
      ].filter(Boolean));
  }
}
