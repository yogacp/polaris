// Pure to-do logic: no herdr imports, so tests can run it without the app.
const MARK = { todo: " ", "in progress": "/", done: "x" };
const STATUS_BY_MARK = { " ": "todo", "/": "in progress", x: "done", X: "done" };
const NEXT = { todo: "in progress", "in progress": "done", done: "todo" };
const MEEGLE_FOR = { todo: "Todo", "in progress": "Todo", done: "Complete" };

const TASK = /^- \[([ /xX])\] (.+?)\r?$/;
const MEEGLE_ID = /^  meegle: (.+?)\s*\r?$/;
const MEEGLE_STATE = /^  meegle-state: (Todo|Complete)\s*\r?$/;

// The task file lives in the vault at this path, relative to the home folder.
export const TODO_RELATIVE = "Documents/Obsidian/TODO";

export function parse(text) {
  const lines = text.split("\n");
  const tasks = [];
  let current = null;
  lines.forEach((raw, line) => {
    const task = TASK.exec(raw);
    if (task) {
      current = { line, raw, status: STATUS_BY_MARK[task[1]], title: task[2], meegleId: null, meegleState: null };
      tasks.push(current);
      return;
    }
    if (!raw.startsWith("  ") || !current) {
      current = null;
      return;
    }
    const id = MEEGLE_ID.exec(raw);
    if (id && current.meegleId === null) current.meegleId = id[1];
    const state = MEEGLE_STATE.exec(raw);
    if (state && current.meegleState === null) current.meegleState = state[1];
  });
  return { lines, tasks };
}

export function setStatus(text, line, status) {
  const lines = text.split("\n");
  if (!TASK.test(lines[line])) throw new Error("not a task line");
  lines[line] = lines[line].replace(/^- \[[ /xX]\]/, `- [${MARK[status]}]`);
  return lines.join("\n");
}

// The line index can be stale by the time a click lands, so a task is found again by its exact text.
// Returns null when no line or more than one line matches: the caller must not write then.
export function locateTask(text, raw) {
  const matches = [];
  text.split("\n").forEach((line, index) => {
    if (line === raw) matches.push(index);
  });
  return matches.length === 1 ? matches[0] : null;
}

export function nextStatus(status) {
  return NEXT[status];
}

export function addTask(text, title) {
  const clean = title.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const base = text === "" || text.endsWith("\n") ? text : `${text}\n`;
  return `${base}- [ ] ${clean}\n`;
}

export function meegleFor(status) {
  return MEEGLE_FOR[status];
}

export function isMismatch(task) {
  return task.meegleId !== null && task.meegleState !== null && task.meegleState !== MEEGLE_FOR[task.status];
}

export function groupTasks(tasks) {
  const groups = { todo: [], "in progress": [], done: [] };
  for (const task of tasks) groups[task.status].push(task);
  return groups;
}

export const READ_FAILED = "Could not read todo.md.";
export const SAVE_FAILED = "Could not save todo.md. It was reloaded; try again.";

// Timer reloads only touch the read error; a save error stays until a write succeeds.
export function applyEvent(errors, event) {
  switch (event) {
    case "read-ok":
      return { ...errors, read: null };
    case "read-failed":
      return { ...errors, read: READ_FAILED };
    case "write-ok":
      return { ...errors, save: null };
    case "save-failed":
      return { ...errors, save: SAVE_FAILED };
    default:
      throw new Error(`unknown event: ${event}`);
  }
}
