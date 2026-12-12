import { View, div } from "gpui-kit";
import { v_flex, h_flex, Button, InputState, Input } from "gpui-base";
import { checking, exec, home, readTextFile, writeTextFile, theme, window } from "herdr";
import { parse, setStatus, nextStatus, addTask, locateTask, meegleFor, isMismatch, groupTasks, applyEvent } from "./todo-core.js";

const GROUPS = [
  ["todo", "To do"],
  ["in progress", "In progress"],
  ["done", "Done"],
];
const MARKER = { todo: "[ ]", "in progress": "[/]", done: "[x]" };
const FOLDER_SUFFIX = "/Documents/Obsidian/Eigerindo/TODO";

export default class TodoVault extends View {
  init(_props, cx) {
    this.folder = `${home()}${FOLDER_SUFFIX}`;
    this.file = `${this.folder}/todo.md`;
    this.text = undefined;
    this.errors = { read: null, save: null };
    this.clickError = null;
    this.input = InputState.new({ placeholder: "Add a task and press Enter" });
    this.input.on("submit", (_event, cx) => this.add(cx));
    if (checking()) return;
    this.reload(cx);
    cx.timer.every(2000, (cx) => {
      if (window()?.visible) this.reload(cx);
    });
  }

  reload(cx) {
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        const text = await readTextFile(this.file);
        changed = text !== this.text || this.errors.read !== null;
        this.text = text;
        this.errors = applyEvent(this.errors, "read-ok");
      } catch {
        changed = this.errors.read === null;
        this.errors = applyEvent(this.errors, "read-failed");
      }
      if (changed) cx.notify();
    });
  }

  add(cx) {
    if (this.text === undefined) return;
    const next = addTask(this.text ?? "", this.input.value());
    if (next === null) return;
    this.save(cx, next, this.text, () => this.input.set_value(""));
  }

  cycle(cx, task) {
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(this.file);
        this.text = text;
        const line = text === null ? null : locateTask(text, task.raw);
        if (line === null) {
          this.clickError = "File changed, reloaded. Nothing was changed; try again.";
        } else {
          const next = setStatus(text, line, nextStatus(task.status));
          await writeTextFile(this.file, next, text);
          this.text = next;
          this.errors = applyEvent(this.errors, "write-ok");
          this.clickError = null;
        }
      } catch {
        this.clickError = "Could not change status. Nothing was saved; try again.";
      }
      cx.notify();
    });
  }

  save(cx, next, expected, onSaved) {
    cx.spawn(async (cx) => {
      try {
        if (expected === null) await exec("mkdir", ["-p", this.folder]);
        await writeTextFile(this.file, next, expected);
        this.text = next;
        this.errors = applyEvent(this.errors, "write-ok");
        onSaved?.();
      } catch {
        this.errors = applyEvent(this.errors, "save-failed");
        this.reload(cx);
      }
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    const doc = this.text ? parse(this.text) : { tasks: [] };
    const groups = groupTasks(doc.tasks);
    const empty = this.text === null;

    return v_flex().size_full().bg(t.surface).p(16).gap(14).text_size(13).text_color(t.foreground).children([
      div().font_semibold().text_size(15).child("To-do"),
      v_flex().gap(6).children([
        div().text_color(t.muted).child("New task"),
        h_flex().gap(8).items_center().children([
          Input.new(this.input).flex_1().accessibility_label("New task"),
        ]),
      ]),
      this.errors.read ? div().text_color(t.blocked).child(this.errors.read) : null,
      this.errors.save ? div().text_color(t.blocked).child(this.errors.save) : null,
      this.clickError ? div().text_color(t.blocked).child(this.clickError) : null,
      empty ? div().text_color(t.muted).child("No tasks yet. Add one above; todo.md is created in the TODO folder of your Obsidian vault.") : null,
      ...GROUPS.map(([status, label]) =>
        v_flex().gap(4).children([
          div().text_color(t.muted).font_semibold().child(`${label} (${groups[status].length})`),
          ...groups[status].map((task) => this.row(task, t)),
        ])),
    ].filter(Boolean));
  }

  row(task, t) {
    const mismatch = isMismatch(task);
    const linked = task.meegleId !== null;
    return h_flex().id(`todo-${task.line}`).gap(10).items_center().min_w(0).children([
      Button.new(`todo-mark-${task.line}`)
        .flex_none()
        .w(40)
        .text_color(t.muted)
        .hover((s) => s.text_color(t.foreground))
        .accessibility_label(`${task.title}, ${task.status}. Activate to change status`)
        .tooltip("Change status")
        .on_click((_event, cx) => this.cycle(cx, task))
        .child(MARKER[task.status]),
      div().flex_1().min_w(0).truncate().child(task.title),
      linked
        ? div().flex_none().text_color(mismatch ? t.blocked : t.dim).text_size(12)
            .child(`Meegle ${task.meegleId}: ${meegleFor(task.status)}${mismatch ? `, mismatch (recorded ${task.meegleState})` : ""}`)
        : null,
    ].filter(Boolean));
  }
}
