# Extensions

A right-hand panel for Claude Code: the installed plugins, the marketplaces they come from, the MCP servers those plugins declare, and the skills on disk.

**What you see**
- Header: "Extensions", a refresh button, and four tabs with counts: Skills, Plugins, MCP, Browse.
- A search field and a footer with the marketplaces and the Add and Update buttons.
- Plugin rows with the name, the marketplace, the version and the state; expanded rows show the description.
- Browse lists plugins not installed yet, most-installed first, with an Install button. Install and Remove need a second click to confirm.

**How it behaves**
- Every list and action goes through the `claude` CLI with argument arrays only; nothing runs in a shell.
- URL marketplace sources must start with `https://`.
- The MCP tab lists server names only. Headers, arguments and environment values are not kept.
- A failed command shows its last line under its row, with a Dismiss button.

**Built from**
- Mod files: `main.js` (panel), `claude.js` (parsing and validation, no Herdr imports, testable under plain Node), `skills.js` (reads skills from disk).
- Herdr functions: `exec`, `run`, `readTextFile`, `home`, `theme`, `window`, `checking`, `props`.
- Program: `claude plugin ...` and `claude mcp` (through the CLI, argument arrays).
- Commands: `mod.open`, `marketplace` lists.

**Watch out**
- Needs the Claude Code CLI on the PATH. Without it the panel shows the CLI error.
- Installing and updating plugins uses the network through the CLI.
- Skills are read from disk. The CLI cannot enable or disable them, so the panel does not offer that.
- Browse shows a count of the full catalogue; the list shows the first page. "Show more" loads the next page.

**Done when**
- `herdr-app check` passes.
- The four tabs show counts from the installed plugins and the catalogue.
- Searching filters the Plugins list.
- Opening the MCP tab lists server names without errors.
- `npm test` passes the catalog and parsing tests.
