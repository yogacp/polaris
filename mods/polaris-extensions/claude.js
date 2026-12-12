// Pure helpers for the Claude Code plugins panel: parsing `claude plugin list --json` and
// `claude plugin marketplace list --json`, validating ids and sources before they reach argv,
// building the CLI commands, the row model, the search filter, and the two-click remove state.
// No imports from "herdr" or "gpui-kit", so the node tests can load this file.

// The CLI form is name@marketplace. A dot is allowed only after a part's first character,
// so "." and ".." can never be a whole segment; no slash is allowed at all.
const PLUGIN_PART = "[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}";
const PLUGIN_ID = new RegExp(`^${PLUGIN_PART}@${PLUGIN_PART}$`);
const BUILTIN_MARKETPLACE = "builtin";
const MARKETPLACE_SOURCE = /^(?:~|[A-Za-z0-9])[A-Za-z0-9._/:@~+-]{0,199}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

export const ARM_DELAY_MS = 1500;
export const ARM_EXPIRY_MS = 6000;
export const CONFIRM_HINT = "Click again to confirm";
export const MARKETPLACE_UPDATE_ARGS = ["plugin", "marketplace", "update"];

export const isPluginId = (id) => typeof id === "string" && /^[A-Za-z0-9]/.test(id) && PLUGIN_ID.test(id);

// A short token with no spaces (owner/repo, a marketplace name, a local path), or an https URL
// without embedded credentials. A leading dash is refused so the value can never read as an option.
export function isMarketplaceSource(source) {
  if (typeof source !== "string" || source.length > 300 || CONTROL.test(source)) return false;
  if (source.includes("://")) {
    if (!source.startsWith("https://")) return false;
    try {
      const url = new URL(source);
      return url.hostname !== "" && url.username === "" && url.password === "";
    } catch {
      return false;
    }
  }
  return MARKETPLACE_SOURCE.test(source);
}

export function uninstallArgs(id) {
  if (!isPluginId(id)) throw new Error("invalid plugin id");
  return ["plugin", "uninstall", id];
}

export function toggleArgs(id, enable) {
  if (!isPluginId(id)) throw new Error("invalid plugin id");
  return ["plugin", enable ? "enable" : "disable", id];
}

export function addMarketplaceArgs(source) {
  if (!isMarketplaceSource(source)) throw new Error("invalid marketplace source");
  return ["plugin", "marketplace", "add", source];
}

export const marketplaceOf = (id) => (id.includes("@") ? id.slice(id.indexOf("@") + 1) : "");
export const nameOf = (id) => (id.includes("@") ? id.slice(0, id.indexOf("@")) : id);

const mcpNames = (servers) =>
  servers && typeof servers === "object" && !Array.isArray(servers) ? Object.keys(servers) : [];

// Returns { plugins, skipped }. Built-in plugins are kept and flagged. Entries that do not match
// the expected shape are counted in `skipped`. MCP entries are reduced to server names: headers,
// args and env are never kept. Throws if the text is not a JSON array.
export function parsePluginList(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("claude plugin list did not return JSON");
  }
  if (!Array.isArray(data)) throw new Error("claude plugin list did not return an array");
  const plugins = [];
  let skipped = 0;
  for (const entry of data) {
    if (!entry || typeof entry !== "object" || !isPluginId(entry.id) ||
        typeof entry.scope !== "string" || typeof entry.enabled !== "boolean") {
      skipped += 1;
      continue;
    }
    const marketplace = marketplaceOf(entry.id);
    plugins.push({
      id: entry.id,
      name: nameOf(entry.id),
      marketplace,
      version: typeof entry.version === "string" ? entry.version : "",
      scope: entry.scope,
      enabled: entry.enabled,
      builtin: marketplace === BUILTIN_MARKETPLACE,
      summary: typeof entry.summary === "string" ? entry.summary : "",
      mcpServers: mcpNames(entry.mcpServers),
    });
  }
  return { plugins, skipped };
}

// Marketplace names from `claude plugin marketplace list --json`.
export function parseMarketplaceList(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("claude plugin marketplace list did not return JSON");
  }
  if (!Array.isArray(data)) throw new Error("claude plugin marketplace list did not return an array");
  return data.filter((e) => e && typeof e.name === "string" && e.name !== "").map((e) => e.name);
}

// Hides what a CLI line should never show: credentials in a URL, and token-like key=value pairs.
const redact = (line) => line
  .replace(/\/\/[^\s/@]+@/g, "//***@")
  .replace(/\bBearer\s+\S+/gi, "Bearer ***")
  .replace(/\b(token|key|secret|password|api[_-]?key)=\S+/gi, "$1=***");

// The last non-empty line, for the red note under the list.
export function lastLine(text, max = 200) {
  const line = redact((text ?? "").split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "");
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

// What one plugin row shows, and which remove control it gets: none for built-ins, a note for
// plugins whose scope the panel does not manage, a button otherwise.
export function rowModel(p) {
  return {
    id: p.id,
    name: p.name,
    meta: p.version ? `${p.marketplace} · ${p.version}` : p.marketplace,
    description: p.summary,
    enabled: p.enabled,
    switchLabel: p.enabled ? "Enabled" : "Disabled",
    remove: p.builtin ? "none" : p.scope !== "user" ? "scope" : "button",
  };
}

// Case-insensitive match on name, marketplace and description. An empty query keeps everything.
export function filterPlugins(plugins, query) {
  const q = (query ?? "").trim().toLowerCase();
  if (q === "") return plugins;
  return plugins.filter((p) =>
    [p.name, p.marketplace, p.summary].some((field) => field.toLowerCase().includes(q)));
}

// One row per MCP server that an installed plugin declares.
export function mcpRows(plugins, query) {
  const rows = plugins.flatMap((p) => p.mcpServers.map((server) => ({ server, plugin: p.id })));
  const q = (query ?? "").trim().toLowerCase();
  if (q === "") return rows;
  return rows.filter((r) => r.server.toLowerCase().includes(q) || r.plugin.toLowerCase().includes(q));
}

export function tabCounts(plugins) {
  return { plugins: plugins.length, mcp: plugins.reduce((n, p) => n + p.mcpServers.length, 0) };
}

// Two-click remove. The confirm click counts only from ARM_DELAY_MS after arming and
// before ARM_EXPIRY_MS; inside the delay it does nothing and returns a hint. `seq` changes
// on every arm, so a timer armed earlier cannot disarm a later arm of the same row.
export const initialArm = () => ({ armed: null, seq: 0, at: 0 });

export function clickRemove(state, id, now) {
  if (state.armed === id) {
    const elapsed = now - state.at;
    if (elapsed < ARM_DELAY_MS) return { state, remove: false, hint: CONFIRM_HINT };
    if (elapsed < ARM_EXPIRY_MS) return { state: { armed: null, seq: state.seq + 1, at: 0 }, remove: true, hint: "" };
  }
  return { state: { armed: id, seq: state.seq + 1, at: now }, remove: false, hint: "" };
}

export function expireArm(state, seq) {
  return state.armed !== null && state.seq === seq ? { armed: null, seq, at: 0 } : state;
}

export const CATALOG_ARGS = ["plugin", "list", "--json", "--available"];
export const MARKETPLACE_LIST_ARGS = ["plugin", "marketplace", "list", "--json"];

export function installArgs(id) {
  if (!isPluginId(id)) throw new Error("invalid plugin id");
  return ["plugin", "install", id];
}

export function updateArgs(id) {
  if (!isPluginId(id)) throw new Error("invalid plugin id");
  return ["plugin", "update", id];
}

// `claude plugin list --json --available`: { installed, available }. The installed entries carry no
// description, so the catalog's fills it in. Entries that don't fit are counted in `skipped`.
export function parseCatalog(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("claude plugin list --available did not return JSON");
  }
  if (!data || typeof data !== "object" || !Array.isArray(data.installed) || !Array.isArray(data.available)) {
    throw new Error("claude plugin list --available did not return installed and available lists");
  }
  const { plugins: installed, skipped } = parsePluginList(JSON.stringify(data.installed));
  const available = [];
  let skippedAvailable = 0;
  for (const entry of data.available) {
    if (!entry || typeof entry !== "object" || !isPluginId(entry.pluginId)) {
      skippedAvailable += 1;
      continue;
    }
    available.push({
      id: entry.pluginId,
      name: nameOf(entry.pluginId),
      marketplace: marketplaceOf(entry.pluginId),
      description: typeof entry.description === "string" ? entry.description : "",
      installs: Number.isInteger(entry.installCount) ? entry.installCount : null,
      version: typeof entry.version === "string" ? entry.version : "",
    });
  }
  const described = new Map(available.map((a) => [a.id, a.description]));
  for (const p of installed) p.summary ||= described.get(p.id) ?? "";
  return { installed, available, skipped: skipped + skippedAvailable };
}

// Catalog plugins not installed yet, most installed first, matched against the search. `total` is
// how many match; `shown` is the first `limit` of them.
const catalogMatches = (available, installedIds, query) => {
  const q = (query ?? "").trim().toLowerCase();
  return available
    .filter((a) => !installedIds.has(a.id))
    .filter((a) => q === "" || [a.name, a.marketplace, a.description].some((f) => f.toLowerCase().includes(q)));
};

export function catalogRows(available, installedIds, query, limit) {
  const rows = catalogMatches(available, installedIds, query)
    .sort((a, b) => (b.installs ?? 0) - (a.installs ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { total: rows.length, shown: rows.slice(0, limit) };
}

export const catalogCount = (available, installedIds, query) => catalogMatches(available, installedIds, query).length;

// "840", "3.5k", "12k", "1.2M", as the catalog shows install counts.
export function formatCount(n) {
  if (!Number.isInteger(n)) return "";
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}

// "4100" as "4,100".
export const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
