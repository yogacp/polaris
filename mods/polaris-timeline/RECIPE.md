# Timeline

A panel that lists the prompts sent to the focused Claude Code agent, from its transcript, so you can see what it was asked.

**What you see**
- A list of the prompts sent to the focused agent, with the agent's activity.
- States: "Open a Claude Code agent to see its prompts." when no agent is focused; "No prompts yet." when the transcript is empty; "Working…" while it runs; "Done." when it finishes.
- Tool names appear in the activity lines: Bash, Edit, MultiEdit, NotebookEdit, Write.

**How it behaves**
- Follows the focused agent (Herdr's `focused`). Focusing another agent switches the list.
- Reads the agent's transcript file, and reloads when it changes.
- A transcript that cannot be read shows "Transcript unreadable:" with the reason.

**Built from**
- Mod files: `main.js` (panel) and `loader.js` (reads and parses transcript lines, including the `stat` step), `timeline.js`.
- Herdr functions: `agents`, `focused`, `panes`, `hc`, `exec`, `checking`, `home`, `theme`, `window`.
- Herdr CLI: `hc read <address>` gets the focused agent's address.
- Program: `stat`.

**Watch out**
- Needs the Claude Code CLI and its transcript files under `~/.claude/`.
- The panel shows "No transcript found for this folder." when the agent has no transcript yet.

**Done when**
- `herdr-app check` passes.
- With a Claude Code agent focused, the prompts it has been sent appear in order.
- Switching to another agent changes the list.
- `npm test` passes.
