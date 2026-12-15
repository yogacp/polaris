// Pure helpers for the system (OS) notification the bubble posts when Herdr is not the active window.
// No herdr or gpui imports, so the test runner can load them.
// Title and body only travel as argv items. macOS -execute is one shell string, so it holds only a quoted
// herdr-app path and a terminal id that passed TERMINAL_ID. Windows payloads are base64, so the script
// source never holds the raw text.

const TERMINAL_ID = /^[A-Za-z0-9_-]{1,64}$/;

// Show only when Herdr is not the frontmost window. No window info (null) counts as not active.
export function shouldNotifySystem(win) {
  return win == null || win.active !== true;
}

const shellQuote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

// The shell command terminal-notifier runs on click, or null when it cannot be built safely.
function focusCommand(herdrApp, action) {
  const terminal = action?.name === "agent.focus" ? action.args?.terminal : undefined;
  if (typeof terminal !== "string" || !TERMINAL_ID.test(terminal)) return null;
  if (typeof herdrApp !== "string" || !/^\/[^\0\r\n]+$/.test(herdrApp)) return null;
  return `${shellQuote(herdrApp)} do agent.focus --terminal ${terminal}`;
}

const WINDOWS_SCRIPT = (titleB64, bodyB64) =>
  [
    "Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
    `$title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${titleB64}'))`,
    `$body = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${bodyB64}'))`,
    "$icon = New-Object System.Windows.Forms.NotifyIcon",
    "$icon.Icon = [System.Drawing.SystemIcons]::Information",
    "$icon.BalloonTipTitle = $title",
    "$icon.BalloonTipText = $body",
    "$icon.Visible = $true",
    "$icon.ShowBalloonTip(5000)",
    "Start-Sleep -Seconds 6",
    "$icon.Dispose()",
  ].join("\n");

// The command to post one notification on this platform, or null when there is nothing to post
// (no title, or a platform we have no command for, such as null from a missing window).
// herdrApp is the absolute herdr-app path looked up at runtime; without it, or without a valid agent
// terminal, macOS posts the notification without a click action.
export function systemCommand(platform, { title, body, action, herdrApp } = {}) {
  const t = String(title ?? "");
  const b = String(body ?? "");
  if (!t) return null;
  switch (platform) {
    case "macos": {
      const execute = focusCommand(herdrApp, action);
      return {
        command: "terminal-notifier",
        args: ["-title", t, "-message", b, ...(execute ? ["-execute", execute] : [])],
      };
    }
    case "linux":
      return { command: "notify-send", args: ["--", t, b] };
    case "windows": {
      const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
      const script = WINDOWS_SCRIPT(b64(t), b64(b));
      return {
        command: "powershell",
        args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
      };
    }
    default:
      return null;
  }
}
