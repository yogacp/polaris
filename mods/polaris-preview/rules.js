// Pure rules for the Preview's web source. No herdr imports, so tests can load them.

// The DevToolsActivePort file Chrome writes into its profile: the port, then the browser's websocket path.
export function parseDevToolsPort(text) {
  if (typeof text !== "string") return null;
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (lines.length !== 2) return null;
  const [port, path] = lines;
  if (!/^\d{1,5}$/.test(port)) return null;
  const number = Number(port);
  if (number < 1 || number > 65535) return null;
  if (!/^\/devtools\/browser\/[A-Za-z0-9_-]+$/.test(path)) return null;
  return { port: number, path };
}

// Chrome's flags for a fresh profile: an ephemeral debugging port, bound to loopback.
export function chromeArgs(profile) {
  if (typeof profile !== "string" || !profile.startsWith("/") || /[\r\n]/.test(profile)) {
    throw new TypeError("the profile must be an absolute path");
  }
  return [
    "--headless=new",
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    "about:blank",
  ];
}

// The page's websocket, always on loopback: the host Chrome names is ignored. Null for anything
// but a page's path, or a URL with credentials.
export function pageSocketUrl(url, port) {
  const m = /^ws:\/\/[^/?#@]+(\/devtools\/page\/[A-Za-z0-9-]+)$/.exec(url ?? "");
  return m ? `ws://127.0.0.1:${port}${m[1]}` : null;
}

// What you typed, as an address. Only this computer: a bare port or a localhost
// address, http or https. Anything else (other hosts, file:, data:, credentials) is null.
export function address(text) {
  const s = (text ?? "").trim();
  if (!s) return null;
  if (/^\d{1,5}(\/.*)?$/.test(s)) return checked(`http://localhost:${s}`);
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`;
  return checked(full);
}

function checked(url) {
  const m = /^(https?):\/\/(localhost|127\.0\.0\.1|\[::1\])(:(\d{1,5}))?([/?#][^\s]*)?$/i.exec(url);
  if (!m) return null;
  if (m[4] !== undefined && (Number(m[4]) < 1 || Number(m[4]) > 65535)) return null;
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}${m[3] ?? ""}${m[5] ?? ""}`;
}

// An address as the bar shows it: no "http://", no lone trailing slash.
export const shortAddress = (url) => (url ?? "").replace(/^http:\/\//, "").replace(/^([^/]+)\/$/, "$1");

// A phone's page, and the most device pixels a web frame has: more costs memory in every ring file.
export const PHONE = { width: 390, height: 844, scale: 3 };
export const MAX_PIXELS = 3.2e6;

// The page's viewport: a phone's (touch on), or the area's at the display's scale, capped at MAX_PIXELS.
export function viewportFor(mobile, area, dpr) {
  if (mobile) return { width: PHONE.width, height: PHONE.height, scale: PHONE.scale, mobile: true };
  const scale = Math.max(1, Math.min(dpr, Math.floor(Math.sqrt(MAX_PIXELS / (area.width * area.height)) * 4) / 4));
  return { width: area.width, height: area.height, scale, mobile: false };
}

export function sameViewport(a, b) {
  return Boolean(a && b && a.width === b.width && a.height === b.height && a.scale === b.scale && a.mobile === b.mobile);
}
