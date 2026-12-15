# Notification bubble

A small glass card that stands in for Herdr's notification bar: when an agent needs you, or finishes while you are not looking, a rounded card floats up with the agent's name and where it is.

**What you see**
- One card, at most 320 px wide, with a 12 px radius, a 1 px `border` line, the `popover` glass fill and a large shadow. Its width is the window's, up to 320 px.
- A level dot, 8 px, on the left: blocked (red) for an error, working (amber) for a warning, done (green) for success, accent for info or an unknown level.
- The icon, 18 px, when the notification has one.
- The title in semibold 13 px, `foreground`, one line with an ellipsis.
- Under it, a muted 12 px location line, one line with an ellipsis: `space · tab`, or the agent's live title when it says something, the same rule as the glass toast. Other notifications show their body there.

**How it behaves**
- Click the card: it runs the notification's action (for an agent, `agent.focus`, which goes to that agent), then closes.
- Hover: the fill changes to `hover`. The pointer is a hand.
- Keyboard: the card takes focus with Tab. Enter or Space runs the action and closes; Escape closes without running it.
- No timer of its own. Herdr's `timeout` dismisses it.
- Nothing moves or animates.
- When Herdr is not the active window, the same notification also goes to the OS notification centre: macOS through `terminal-notifier`, Linux through `notify-send`, Windows through a PowerShell balloon tip. The card still shows either way.
- macOS: `terminal-notifier` must be installed with Homebrew (`brew install terminal-notifier`). Clicking the macOS notification opens the agent through `herdr-app do agent.focus --terminal <id>`, found on the user's PATH at runtime. If `herdr-app` is not found, the notification still posts, without a click action. If `terminal-notifier` is missing, nothing is posted and the card still shows.
- macOS may ask once for notification permission for `terminal-notifier`: allow it in System Settings > Notifications.
- No notification is posted when the platform is unknown.

**Built from**
- Layout: `layouts/Polaris.json`, root key `"toast": "polaris-bubble"`. Herdr shows this mod for every `notify()` and for Herdr's own notifications.
- Mod file: `main.js` (the view), `bubble-logic.js` (pure helpers: level colour, title cleanup, location join), `system-notify.js` (pure helpers: when and how to post the OS notification), `mod.json` (`place: none`).
- Herdr functions: `props`, `closeOverlay`, `run`, `theme`, `panes`, `spaces`, `window`, `exec`, `checking`; gpui-kit: `div`, `image`; gpui-base: `h_flex`, `v_flex`.
- Command: `run(action.name, action.args)`, usually `agent.focus {terminal}`.

**Watch out**
- The glass toast's login card (copy `hc machine login <name>`) is not in the bubble. A login notification shows its body line as plain text.
- The bubble ignores `fitHeight`; it always shows one line of each text.
- The overlay's size comes from Herdr, not from `mod.json`. The card caps itself at 320 px wide, but how Herdr places the toast overlay is not verified.
- `panes()` and `spaces()` are read on each render, so a pane that has closed shows only the body text, or nothing.

**Done when**
- `herdr-app check mods/polaris-bubble` passes.
- `npm test` passes, including `tests/polaris-bubble/bubble.test.mjs`.
- `layouts/Polaris.json` has `"toast": "polaris-bubble"` at the root and still parses.
- Not verified yet, needs a running window: a notification from `notify()` shows as a rounded card, not a bar; the dot colour matches the level; a click runs the action and closes it; Tab reaches the card and Enter runs it; a long title and a long location line truncate; an OS notification appears on macOS, Linux and Windows when Herdr is in the background, and the macOS permission prompt shows once.
