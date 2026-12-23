#!/usr/bin/env node
// Waits for coding agents to do something and prints it as JSON: { cursor, events }.
// It only reads the session logs that the agents keep themselves, and writes no files.
//   node collect.mjs '<cursor JSON, or {}>' [home folder]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const RECENT = 15 * 60e3; // a log untouched for longer is not being worked on
const TAIL = 2 * 1024 ** 2; // how much of a log to read when it is first seen
const CHUNK = 16 * 1024 ** 2;
const MAX_TEXT = 100_000;
const MAX_OUT = 5e6; // Herdr accepts 8 MiB
const SECRET = /(^|[\\/])(\.env(\.(?!example|sample|template)[^\\/]*)?|\.netrc|\.npmrc|\.credentials[^\\/]*|credentials(\.\w+)?|secrets?\.\w+|id_(rsa|ed25519|ecdsa)|[^\\/]+\.(pem|pfx|p12|key|keystore|jks))$/i;

const ls = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const base = (p) => String(p ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
const lines = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");

// ---------- Turning one tool call into what the panel shows
export function diff(before, after) {
  const a = lines(before), b = lines(after);
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const mark = (list, sign) => list.map((l) => sign + l);
  return [...mark(a.slice(Math.max(0, head - 3), head), " "), ...mark(a.slice(head, a.length - tail), "-"),
    ...mark(b.slice(head, b.length - tail), "+"), ...mark(b.slice(b.length - tail, b.length - tail + 3), " ")].join("\n");
}

export function patches(text) {
  const body = /\*\*\* Begin Patch\r?\n([\s\S]*?)(?:\*\*\* End Patch|$)/.exec(text)?.[1];
  if (!body) return [];
  return body.split(/^\*\*\* (?=(?:Add|Update|Delete) File: )/m).slice(1).map((part) => {
    const [first, ...rest] = lines(part);
    const [, verb, file] = /^(\w+) File: (.*)$/.exec(first);
    const kept = rest.filter((l) => !l.startsWith("*** "));
    if (verb === "Add") return { kind: "write", path: file.trim(), text: kept.map((l) => l.replace(/^\+/, "")).join("\n") };
    return { kind: verb === "Delete" ? "delete" : "edit", path: file.trim(), diff: true, text: kept.join("\n") };
  });
}

// The longest piece of text in a tool's input: code sent to Blender, Roblox, a browser...
function longest(value, depth = 0) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || depth > 4) return "";
  return Object.values(value).map((v) => longest(v, depth + 1)).reduce((a, b) => (b.length > a.length ? b : a), "");
}
function other(name, input) {
  const text = longest(input);
  return [{ kind: "tool", path: name, text: text.length > 60 || text.includes("\n") ? text : "" }];
}

export function claudeTool(name, i = {}) {
  const file = i.file_path ?? i.notebook_path;
  switch (name) {
    case "Write": return [{ kind: "write", path: file, text: i.content }];
    case "Edit": return [{ kind: "edit", path: file, diff: true, text: diff(i.old_string, i.new_string) }];
    case "MultiEdit": return [{ kind: "edit", path: file, diff: true, text: (i.edits ?? []).map((e) => diff(e.old_string, e.new_string)).join("\n") }];
    case "NotebookEdit": return [{ kind: "edit", path: file, text: i.new_source }];
    case "Bash": case "PowerShell": return [{ kind: "run", path: i.description ?? "", text: i.command }];
    case "Read": return [{ kind: "read", path: file }];
    case "Grep": case "Glob": return [{ kind: "search", path: i.pattern }];
    default: return other(String(name).replace(/^mcp__/, "").replace("__", " · "), i);
  }
}

export function agyTool(name, a = {}) {
  switch (name) {
    case "write_file": return [{ kind: "write", path: a.Path, text: a.Content }];
    case "edit_file": return [{ kind: "edit", path: a.Path, diff: true, text: diff(a.Target, a.Replacement) }];
    case "run_command": return [{ kind: "run", path: a.toolSummary ?? "", text: a.CommandLine }];
    case "read_file": return [{ kind: "read", path: a.Path }];
    case "call_mcp_tool": return other(`${a.ServerName} · ${a.ToolName}`, a.Arguments);
    case "update_steps": case "manage_task": return [];
    default: return other(name, a);
  }
}

export function codexTool(name, input) {
  let text = String(input ?? "");
  if (text.includes("*** Begin Patch")) {
    try { const j = JSON.parse(text); text = longest(j); } catch { /* a script, not JSON */ }
    const found = patches(text);
    if (found.length) return found;
  }
  if (name === "wait" || name === "sleep") return [];
  try {
    const j = JSON.parse(text), cmd = j.cmd ?? j.command;
    if (cmd) return [{ kind: "run", path: "", text: Array.isArray(cmd) ? cmd[cmd.length - 1] : cmd }];
    return other(name, j);
  } catch { return [{ kind: "run", path: "", text }]; }
}

// ---------- One log line of each agent
const AGENTS = {
  claude(o) {
    if (o.type !== "assistant" || !Array.isArray(o.message?.content)) return {};
    return { t: o.timestamp, cwd: o.cwd, acts: o.message.content.filter((b) => b.type === "tool_use").flatMap((b) => claudeTool(b.name, b.input)) };
  },
  codex(o) {
    const p = o.payload ?? {};
    if (o.type === "session_meta" || o.type === "turn_context") return { cwd: p.cwd };
    if (p.type === "custom_tool_call") return { t: o.timestamp, acts: codexTool(p.name, p.input) };
    if (p.type === "function_call") return { t: o.timestamp, acts: codexTool(p.name, p.arguments) };
    return {};
  },
  agy(o) {
    return { t: o.created_at, acts: (o.tool_calls ?? []).flatMap((c) => agyTool(c.name, c.args)) };
  },
};

export function parse(agent, line) {
  let r;
  try { r = AGENTS[agent](JSON.parse(line)); } catch { return {}; }
  return { cwd: r.cwd, events: (r.acts ?? []).map((e) => {
    const out = { ...e, path: String(e.path ?? ""), text: String(e.text ?? ""), t: Date.parse(r.t) || Date.now() };
    if (SECRET.test(out.path)) { out.text = ""; out.secret = true; }
    if (out.text.length > MAX_TEXT) { out.text = out.text.slice(0, MAX_TEXT); out.cut = true; }
    return out;
  }) };
}

// ---------- Finding and following the logs
function logs(home, env = process.env) {
  const found = [], since = Date.now() - RECENT;
  const add = (agent, file) => {
    try { const s = fs.statSync(file); if (s.mtimeMs > since) found.push({ agent, file, size: s.size }); } catch { }
  };
  const jsonl = (agent, dir) => { for (const f of ls(dir)) if (f.name.endsWith(".jsonl")) add(agent, path.join(dir, f.name)); };

  const claude = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "projects");
  for (const p of ls(claude)) {
    for (const f of ls(path.join(claude, p.name))) {
      const full = path.join(claude, p.name, f.name);
      if (f.isDirectory()) jsonl("claude", path.join(full, "subagents"));
      else if (f.name.endsWith(".jsonl")) add("claude", full);
    }
  }
  // Codex files a session under the day it started, so look back over the newest days.
  const codex = path.join(env.CODEX_HOME || path.join(home, ".codex"), "sessions");
  const newest = (dir, n) => ls(dir).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name)).sort().slice(-n);
  for (const day of newest(codex, 2).flatMap((y) => newest(y, 2)).flatMap((m) => newest(m, 31)).slice(-14)) jsonl("codex", day);

  const brain = path.join(home, ".gemini", "antigravity-cli", "brain");
  for (const d of ls(brain)) add("agy", path.join(brain, d.name, ".system_generated", "logs", "transcript_full.jsonl"));
  return found;
}

function read(file, from, to) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(to - from);
    return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, from));
  } finally { fs.closeSync(fd); }
}

function firstCwd(agent, file, home) {
  try {
    if (agent === "agy") {
      const id = path.basename(path.resolve(file, "../../.."));
      const all = fs.readFileSync(path.join(home, ".gemini", "antigravity-cli", "history.jsonl"), "utf8").split("\n").reverse();
      return JSON.parse(all.find((l) => l.includes(id)) ?? "{}").workspace ?? "";
    }
    return /"cwd":("(?:[^"\\]|\\.)*")/.exec(read(file, 0, 65536).toString("utf8"))?.[1] ? JSON.parse(RegExp.$1) : "";
  } catch { return ""; }
}

/** One look at every log. Returns what was added since the cursor. */
export function step(cursor, home) {
  const first = !cursor.since;
  const since = cursor.since ?? Date.now() - RECENT;
  const files = {}, events = [];
  for (const { agent, file, size } of logs(home)) {
    let at = cursor.files?.[file];
    const seen = at && at[0] <= size;
    if (!seen) at = [Math.max(0, size - TAIL), at?.[1] ?? firstCwd(agent, file, home)];
    let [pos, cwd] = at;
    if (size > pos) {
      const buf = read(file, pos, Math.min(size, pos + CHUNK));
      const end = buf.lastIndexOf(10) + 1; // the last line may still be on its way
      const text = buf.subarray(0, end).toString("utf8").split("\n");
      if (!seen && pos > 0) text.shift();
      for (const line of text) {
        if (!line) continue;
        const r = parse(agent, line);
        if (r.cwd) cwd = r.cwd;
        for (const e of r.events ?? []) if (seen || e.t >= since) events.push({ ...e, agent, session: file, name: base(cwd) });
      }
      // A single line longer than a chunk can't be shown: step over it.
      pos += end || (buf.length === CHUNK ? CHUNK : 0);
    }
    files[file] = [pos, cwd];
  }
  events.sort((a, b) => a.t - b.t);
  const kept = [], count = {};
  let bytes = 0;
  for (const e of events.reverse()) { // newest first, so the oldest are dropped
    bytes += Buffer.byteLength(JSON.stringify(e));
    if (bytes > MAX_OUT) break;
    count[e.session] = (count[e.session] ?? 0) + 1;
    if (first && count[e.session] > 8) continue;
    kept.push(first ? { ...e, old: true } : e);
  }
  return { cursor: { since, files }, events: kept.reverse() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const home = process.argv[3] || os.homedir();
  const until = Date.now() + Number(process.env.AGENT_LIVE_WAIT_MS ?? 25000);
  let state = JSON.parse(process.argv[2] || "{}");
  const first = !state.since;
  for (;;) {
    const r = step(state, home);
    state = r.cursor;
    if (first || r.events.length || Date.now() >= until) { process.stdout.write(JSON.stringify(r)); break; }
    await new Promise((ok) => setTimeout(ok, 350));
  }
}
