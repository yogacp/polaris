// Pure helpers for the timeline. No Herdr or file imports, so the tests run under plain node.

export const SHOW_LIMIT = 50;
export const PROMPT_MAX = 90;
const REPLY_MAX = 140;
const MB = 1024 * 1024;
const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const CONTROL = /\p{Cc}/gu;
const CONTROL_KEEP_LINES = /(?![\n\t])\p{Cc}/gu;
// "(2m 14s · ↓ 6.8k tokens)" as Claude Code draws it while it works.
const SPINNER = /\(\s*(?:(\d+)h\s*)?(?:(\d+)m\s*)?(\d+)s\s*·\s*↓\s*([\d.]+)(k?)\s*tokens/g;

export function projectFolder(cwd) {
  if (typeof cwd !== "string" || cwd === "") return null;
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}

export function transcriptDir(home, cwd) {
  const folder = projectFolder(cwd);
  if (folder === null || typeof home !== "string" || home === "") return null;
  return `${home}/.claude/projects/${folder}`;
}

export function newestTranscript(entries) {
  let best = null;
  for (const entry of entries) {
    if (!entry.name.endsWith(".jsonl")) continue;
    const newer = best === null || entry.mtimeMs > best.mtimeMs;
    const tie = best !== null && entry.mtimeMs === best.mtimeMs && entry.name > best.name;
    if (newer || tie) best = entry;
  }
  return best === null ? null : best.name;
}

export function parseLines(text) {
  const records = [];
  for (const line of String(text).split("\n")) {
    if (line.trim() === "") continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // A line still being written at the end of the file is normal; skip it.
    }
  }
  return records;
}

export function completeLines(text, startsMidLine) {
  const end = text.lastIndexOf("\n");
  if (end === -1) return "";
  const lines = text.slice(0, end + 1);
  if (!startsMidLine) return lines;
  const first = lines.indexOf("\n");
  return lines.slice(first + 1);
}

// Control characters become spaces; line breaks stay only when `keepLines`.
function clean(text, keepLines = false) {
  return String(text ?? "").replace(keepLines ? CONTROL_KEEP_LINES : CONTROL, " ");
}

function cut(text, max) {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : text;
}

// The prompt as one line of words, cut to `max` characters.
export function summarize(text, max = PROMPT_MAX) {
  return cut(clean(text).split(/\s+/).filter(Boolean).join(" "), max);
}

function fullText(text) {
  return clean(text, true).trim();
}

export function isPrompt(record) {
  if (!record || record.type !== "user" || record.isMeta === true || record.isSidechain === true) return false;
  const content = record.message?.content;
  if (typeof content !== "string") return false;
  const start = content.trimStart();
  if (start.startsWith("<") || start.startsWith("Caveat:") || start.startsWith("[Request interrupted")) return false;
  return summarize(content) !== "";
}

const isMainAssistant = (record) => record?.type === "assistant" && record.isSidechain !== true;

function timeOf(record) {
  const time = Date.parse(record?.timestamp);
  return Number.isFinite(time) ? time : null;
}

function contextTokens(usage) {
  return ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]
    .reduce((total, key) => total + (Number.isFinite(usage[key]) ? usage[key] : 0), 0);
}

// What the agent holds now: the latest reply's input, cached and not (Claude Code's context figure).
function latestContext(records) {
  for (let i = records.length - 1; i >= 0; i--) {
    const usage = isMainAssistant(records[i]) ? records[i].message?.usage : null;
    if (usage && typeof usage === "object") return contextTokens(usage);
  }
  return null;
}

function latestActivity(records) {
  let last = null;
  for (const record of records) {
    if (record?.type !== "user" && record?.type !== "assistant") continue;
    const time = timeOf(record);
    if (time !== null && (last === null || time > last)) last = time;
  }
  return last;
}

// Output tokens are counted once per API message: Claude Code writes one record per content block,
// and each record repeats the message's usage. The last text block is the reply.
function spanOf(records, from, to) {
  const counted = new Set();
  const edits = new Set();
  let outputTokens = 0;
  let commands = 0;
  let reply = "";
  for (let i = from + 1; i < to; i++) {
    const message = isMainAssistant(records[i]) ? records[i].message : null;
    if (!message || typeof message !== "object") continue;
    const id = typeof message.id === "string" ? message.id : null;
    if (id === null || !counted.has(id)) {
      if (id !== null) counted.add(id);
      const out = message.usage?.output_tokens;
      if (Number.isFinite(out)) outputTokens += out;
    }
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block?.type === "text" && typeof block.text === "string" && block.text.trim() !== "") reply = block.text.trim();
      if (block?.type !== "tool_use") continue;
      if (block.name === "Bash") commands += 1;
      const path = block.input?.file_path ?? block.input?.notebook_path;
      if (FILE_TOOLS.has(block.name) && typeof path === "string" && path !== "") edits.add(path);
    }
  }
  return { outputTokens, edits: [...edits], commands, reply: clean(reply, true) };
}

// Messages you sent while the agent worked on this prompt (queued commands); they stay in its turn.
function queuedFollowing(records, start, next) {
  const also = [];
  for (let i = start + 1; i < next; i++) {
    const record = records[i];
    const queued = record?.type === "attachment" ? record.attachment : null;
    if (queued?.type !== "queued_command" || typeof queued.prompt !== "string") continue;
    if ((queued.origin?.kind ?? "human") !== "human") continue;
    const text = fullText(queued.prompt);
    if (text !== "") also.push({ at: timeOf(record), text });
  }
  return also;
}

// A prompt's span runs from the prompt through the last assistant record before the next prompt
// (that record included), or to the end of the records when no next prompt exists. Its end time is
// that record's time, or the next prompt's time when there is no assistant record, or null.
export function summarizeRecords(records) {
  const starts = [];
  records.forEach((record, i) => {
    if (isPrompt(record)) starts.push(i);
  });
  const prompts = starts.map((start, k) => {
    const next = k + 1 < starts.length ? starts[k + 1] : records.length;
    let reply = null;
    for (let i = start + 1; i < next; i++) {
      if (isMainAssistant(records[i])) reply = i;
    }
    const end = reply ?? next;
    const span = spanOf(records, start, reply === null ? next : reply + 1);
    const content = records[start].message.content;
    return {
      at: timeOf(records[start]),
      text: summarize(content),
      full: fullText(content),
      also: queuedFollowing(records, start, next),
      reply: span.reply,
      endAt: end < records.length ? timeOf(records[end]) : null,
      outputTokens: span.outputTokens,
      edits: span.edits,
      commands: span.commands,
    };
  });
  return { prompts, lastAt: latestActivity(records), context: latestContext(records) };
}

export function formatClock(ms) {
  if (!Number.isFinite(ms)) return "--:--";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms)) return null;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 === 0 ? `${m}m` : `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`;
}

export function formatTokens(n) {
  if (!Number.isFinite(n)) return null;
  const v = Math.round(n);
  if (v < 1000) return String(v);
  return v < 10000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v / 1000)}k`;
}

// The reply's start: its first sentence (two when the first is only a word or two, like "Done.").
export function firstSentence(markdown) {
  const plain = clean(markdown, true)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\*\*|__|`|^#+\s*|^>\s*/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  const parts = plain.split(/(?<=[.!?])\s/);
  const first = parts[0]?.length < 25 && parts[1] ? `${parts[0]} ${parts[1]}` : (parts[0] ?? "");
  return cut(first, REPLY_MAX);
}

function countLabel(n, windowed, bytes) {
  const noun = n === 1 ? "prompt" : "prompts";
  return windowed ? `${n} ${noun} in the last ${Math.round(bytes / MB)} MB` : `${n} ${noun}`;
}

// The working agent's own counter, from its screen ("(2m 14s · ↓ 6.8k tokens)"); the last one shown.
export function parseSpinner(screen) {
  let last = null;
  for (const m of String(screen ?? "").matchAll(SPINNER)) {
    if (Number.isFinite(parseFloat(m[4]))) last = m;
  }
  if (last === null) return null;
  const tokens = Math.round(parseFloat(last[4]) * (last[5] ? 1000 : 1));
  const secs = Number(last[1] ?? 0) * 3600 + Number(last[2] ?? 0) * 60 + Number(last[3]);
  return { secs, tokens };
}

// The view model for the header and the list. Cards are newest first, numbered within the read window.
// `live` (parseSpinner) replaces the newest card's time and tokens while the agent works.
export function timelineView(result, { working = false, live = null } = {}) {
  const { prompts } = result;
  const newest = prompts.length - 1;
  const liveNow = working && live ? live : null;
  const down = prompts.reduce((sum, p, k) => sum + (k === newest && liveNow ? liveNow.tokens : p.outputTokens), 0);
  const cards = [];
  for (let k = newest; k >= 0 && cards.length < SHOW_LIMIT; k--) {
    const p = prompts[k];
    const isLive = working && k === newest;
    const doneAt = isLive ? null : p.endAt;
    const elapsedTo = isLive ? result.lastAt : p.endAt;
    const elapsedMs = p.at !== null && elapsedTo !== null ? Math.max(0, elapsedTo - p.at) : null;
    const durationMs = isLive && liveNow ? liveNow.secs * 1000 : elapsedMs;
    const tokens = isLive && liveNow ? liveNow.tokens : p.outputTokens;
    const duration = formatDuration(durationMs);
    const output = tokens > 0 ? `↓ ${formatTokens(tokens)} tokens` : null;
    const files = p.edits.length === 0 ? null : p.edits.length === 1 ? "1 file" : `${p.edits.length} files`;
    const commands = p.commands === 0 ? null : p.commands === 1 ? "1 command" : `${p.commands} commands`;
    cards.push({
      id: k + 1,
      time: formatClock(p.at),
      text: p.text,
      full: p.full,
      working: isLive,
      doneAt: doneAt === null ? null : formatClock(doneAt),
      status: isLive ? "working" : doneAt === null ? "" : `done ${formatClock(doneAt)}`,
      duration,
      output,
      files,
      commands,
      details: [duration, output, files, commands].filter(Boolean).join(" · "),
      summary: firstSentence(p.reply),
      reply: p.reply,
      edits: p.edits,
      also: p.also.map((m) => ({ time: formatClock(m.at), text: m.text })),
    });
  }
  return {
    count: countLabel(prompts.length, result.windowed, result.windowBytes),
    down: down > 0 ? `↓ ${formatTokens(down)}` : null,
    context: result.context ? `context ${formatTokens(result.context)}` : null,
    cards,
  };
}

// The error's own text as one line, at most 120 characters.
export function errorDetail(err) {
  return summarize(String(err?.message ?? err), 120);
}

export function signature(result) {
  const newest = result.prompts[result.prompts.length - 1];
  return [
    result.state,
    result.file ?? "",
    result.windowed ? result.windowBytes : "",
    result.prompts.length,
    newest ? JSON.stringify(newest) : "",
    result.lastAt ?? "",
    result.context ?? "",
    result.detail ?? "",
  ].join("\u0001");
}

export function isClaudeAgent(agent) {
  return agent?.app === "claude-code" || agent?.program?.key === "claude";
}

export function claudeAgents(list) {
  return list.filter(isClaudeAgent);
}

// The agent followed: the Claude agent you just moved to; else the one followed before (a click in
// the picker sets it); else the first Claude agent. Focus counts only when it changed since last time.
export function followedAgent(list, focusedAddress, previousFocus, followed) {
  const claude = claudeAgents(list);
  const find = (address) => claude.find((a) => a.address === address) ?? null;
  const moved = focusedAddress !== null && focusedAddress !== previousFocus ? find(focusedAddress) : null;
  return moved ?? find(followed) ?? claude[0] ?? null;
}

// The name of an agent: its pane's name, else its terminal title; a folder, a path or the address names nothing.
export function agentName(agent) {
  const raw = clean(agent?.pane_name).trim() || clean(agent?.title).trim();
  const namesNothing = raw === "" || /^[~/]/.test(raw) || raw === agent?.address;
  const name = raw.replace(/^[^\p{L}\p{N}[(]+/u, "").trim();
  return namesNothing || name === "" ? (agent?.program?.name ?? "") : name;
}
