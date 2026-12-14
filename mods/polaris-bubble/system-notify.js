// Pure helpers for the system (OS) notification the bubble posts when Herdr is not the active window.
// No herdr or gpui imports, so node:test can load them.
// Title and body only travel as argv items. Windows is the one exception: its payload is base64, so the
// script source never holds the raw text, and base64 cannot carry a quote, a newline or a leading dash.

// AppleScript reads its arguments from `argv`; the text is never pasted into the source.
export const APPLESCRIPT = [
  "on run argv",
  "display notification (item 2 of argv) with title (item 1 of argv)",
  "end run",
];

// Show only when Herdr is not the frontmost window. No window info (null) counts as not active.
export function shouldNotifySystem(win) {
  return win == null || win.active !== true;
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
export function systemCommand(platform, { title, body }) {
  const t = String(title ?? "");
  const b = String(body ?? "");
  if (!t) return null;
  switch (platform) {
    case "macos":
      return {
        command: "osascript",
        args: [...APPLESCRIPT.flatMap((line) => ["-e", line]), "--", t, b],
      };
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
