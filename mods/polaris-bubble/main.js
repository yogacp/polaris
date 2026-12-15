// polaris-bubble: the `toast` mod for the Polaris layout. A floating glass card instead of Herdr's full-width bar.
// Same props and actions as the glass toast (click runs the action, then closes); the location line follows its agentBody.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, theme, panes, spaces, window, exec, checking } from "herdr";
import { levelToken, agentWhat, locationLine, firstLine } from "./bubble-logic.js";
import { shouldNotifySystem, systemCommand } from "./system-notify.js";

function agentLocation(p) {
  const terminal = p.action?.name === "agent.focus" ? p.action.args?.terminal : null;
  if (!terminal) return null;
  const pane = panes().find((x) => x.terminal === terminal);
  if (!pane) return null;
  const space = spaces().find((s) => s.tabs?.some((t) => t.id === pane.tab));
  const tab = space?.tabs.find((t) => t.id === pane.tab);
  return locationLine(space?.name, agentWhat({ title: pane.title, terminal, programName: pane.program?.name }, tab));
}

// herdr-app is looked up on the user's PATH at runtime, never hardcoded. Null means the click cannot open the agent.
async function herdrAppPath() {
  try {
    const r = await exec("/bin/sh", ["-c", "command -v herdr-app"]);
    const path = r.code === 0 ? r.stdout.trim() : "";
    if (path) return path;
  } catch (e) {
    console.log(`polaris-bubble: could not look up herdr-app: ${String(e?.message ?? e)}`);
    return null;
  }
  console.log("polaris-bubble: herdr-app not found on PATH; the macOS notification will not open the agent on click");
  return null;
}

// Each notification opens its own overlay copy, so init runs once per notification (render runs again on every notify).
async function postSystemNotification(p) {
  if (checking()) return;
  const win = window();
  if (!shouldNotifySystem(win)) return;
  const platform = win?.platform;
  const herdrApp = platform === "macos" && p.action?.name === "agent.focus" ? await herdrAppPath() : null;
  const call = systemCommand(platform, { title: p.title, body: p.body, action: p.action, herdrApp });
  if (!call) return;
  const failed = (why) => console.log(`polaris-bubble: system notification failed: ${why}`);
  try {
    const r = await exec(call.command, call.args);
    if (r.code !== 0) failed(`${call.command} exited ${r.code}: ${String(r.stderr ?? "").trim().split("\n", 1)[0]}`);
  } catch (e) {
    failed(`${call.command} did not start: ${String(e?.message ?? e)}`);
  }
}

export default class Bubble extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    postSystemNotification(props() ?? {});
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const activate = () => {
      if (p.action?.name) run(p.action.name, p.action.args ?? {});
      closeOverlay(p.overlay);
    };
    const where = agentLocation(p) ?? p.body ?? null;
    return h_flex()
      .id("bubble")
      .w_full()
      .max_w(320)
      .min_w(0)
      .px(14)
      .py(10)
      .gap(10)
      .items_center()
      .rounded(12)
      .border_1()
      .border_color(t.border)
      .bg(t.popover)
      .shadow_lg()
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .track_focus(this.handle)
      .tab_stop(true)
      .on_key_down((e) => {
        if (e.key === "enter" || e.key === "space") activate();
        if (e.key === "escape") closeOverlay(p.overlay);
      })
      .on_click(activate)
      .child(div().size(8).rounded_full().flex_none().bg(t[levelToken(p.level)]))
      .when(Boolean(p.icon), (el) => el.child(image(p.icon).w(18).h(18).flex_none()))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(div().truncate().font_semibold().text_size(13).text_color(t.foreground).child(firstLine(p.title)))
          .when(Boolean(where), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(firstLine(where)))),
      );
  }
}
