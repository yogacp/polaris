# To-do

A to-do panel that keeps its tasks in a Markdown file inside the Obsidian vault, so the same list shows in Obsidian.

**What you see**
- Three groups: To do, In progress, Done. Each task shows its text and a status marker.
- A field at the top: "Add a task and press Enter".
- An empty state: "No tasks yet. Add one above; todo.md is created in the TODO folder of your Obsidian vault."

**How it behaves**
- Tasks are stored in `todo.md` as Markdown checkboxes: `[ ]` to do, `[/]` in progress, `[x]` done.
- Changing a task's status rewrites its line. If the file changed on disk since it was read, the panel reloads and asks you to try again. Nothing is saved in that case.
- A failed save reloads the file and shows an error.

**Built from**
- Mod files: `main.js` (panel), `todo-core.js` (parsing, status changes, and the path constant `TODO_RELATIVE`).
- Herdr functions: `readTextFile`, `writeTextFile`, `home`, `checking`, `exec`, `theme`, `window`.
- Program: `mkdir -p` creates the folder on first use.

**Watch out**
- The file is `~/Documents/Obsidian/TODO/todo.md`. Change `TODO_RELATIVE` in `todo-core.js` for another folder.
- Lines that carry a Meegle work-item id are kept, and the panel flags a mismatch when the id does not match the line.

**Done when**
- `herdr-app check` passes.
- Adding a task with Enter writes a `[ ]` line to `todo.md`.
- Changing a task's status to In progress and then Done rewrites its marker.
- `npm test` passes the to-do path test.
