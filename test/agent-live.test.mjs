import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { claudeTool, codexTool, diff, parse, step } from "../mods/agent-live/collect.mjs";
import { layoutRows, rowsShown, tokens } from "../mods/agent-live/code.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME;
const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "agent-live-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (file, ...objects) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, objects.map((o) => JSON.stringify(o) + "\n").join("")); };
const claude = (name, input, t = new Date()) => ({ type: "assistant", timestamp: t.toISOString(), cwd: "C:\\work\\shop", message: { content: [{ type: "tool_use", name, input }] } });

test("follows all three agents and reports each entry once", (t) => {
  const home = temp(t);
  const c = path.join(home, ".claude/projects/p/s.jsonl");
  put(c, claude("Write", { file_path: "a.js", content: "one" }));
  let r = step({}, home);
  assert.deepEqual(r.events.map((e) => [e.agent, e.name, e.kind, e.text, e.old]), [["claude", "shop", "write", "one", true]]);
  assert.equal(step(r.cursor, home).events.length, 0);

  put(c, claude("Edit", { file_path: "a.js", old_string: "one", new_string: "två ✓" }));
  put(path.join(home, ".codex/sessions/2026/01/02/rollout-a.jsonl"), { type: "session_meta", payload: { cwd: "/work/api" } },
    { type: "response_item", timestamp: new Date().toISOString(), payload: { type: "function_call", name: "exec_command", arguments: '{"cmd":"npm test"}' } });
  const id = "11111111-2222";
  put(path.join(home, ".gemini/antigravity-cli/history.jsonl"), { conversationId: id, workspace: "/work/game" });
  put(path.join(home, `.gemini/antigravity-cli/brain/${id}/.system_generated/logs/transcript_full.jsonl`),
    { created_at: new Date().toISOString(), tool_calls: [{ name: "write_file", args: { Path: "g.js", Content: "play" } }] });
  r = step(r.cursor, home);
  assert.deepEqual(r.events.map((e) => [e.agent, e.name, e.kind, e.text]).sort(), [
    ["agy", "game", "write", "play"], ["claude", "shop", "edit", "-one\n+två ✓"], ["codex", "api", "run", "npm test"]]);
  assert.equal(step(r.cursor, home).events.length, 0);
});

test("waits for a half-written line and survives a shortened log", (t) => {
  const home = temp(t), f = path.join(home, ".claude/projects/p/s.jsonl");
  put(f, { type: "user" });
  let r = step({}, home);
  const line = JSON.stringify(claude("Bash", { command: "ls" })) + "\n";
  fs.appendFileSync(f, line.slice(0, 40));
  r = step(r.cursor, home);
  assert.equal(r.events.length, 0);
  fs.appendFileSync(f, line.slice(40));
  r = step(r.cursor, home);
  assert.equal(r.events[0].text, "ls");
  fs.writeFileSync(f, "");
  assert.equal(step(r.cursor, home).events.length, 0);
});

test("a revived log shows only new entries", (t) => {
  const home = temp(t);
  const { cursor } = step({}, home);
  put(path.join(home, ".claude/projects/p/old.jsonl"), claude("Bash", { command: "old" }, new Date(Date.now() - 864e5)), claude("Bash", { command: "new" }));
  assert.deepEqual(step(cursor, home).events.map((e) => e.text), ["new"]);
});

test("the collector returns as soon as something is written", async (t) => {
  const home = temp(t), f = path.join(home, ".claude/projects/p/s.jsonl");
  put(f, { type: "user" });
  const { cursor } = step({}, home);
  const child = spawn(process.execPath, [path.join(root, "mods/agent-live/collect.mjs"), JSON.stringify(cursor), home]);
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  setTimeout(() => put(f, claude("Bash", { command: "echo hi" })), 500);
  await new Promise((ok) => child.on("close", ok));
  assert.equal(JSON.parse(out).events[0].text, "echo hi");
});

test("files that may hold secrets are never passed on", () => {
  for (const p of ["/a/.env", "C:\\a\\.env.local", "server.pem", "/x/credentials.json", "id_rsa"]) {
    const [e] = parse("claude", JSON.stringify(claude("Write", { file_path: p, content: "TOKEN=1" }))).events;
    assert.equal(e.text, "", p); assert.equal(e.secret, true, p);
  }
  for (const p of [".env.example", "keyboard.js", "src/environment.ts"]) {
    assert.equal(parse("claude", JSON.stringify(claude("Write", { file_path: p, content: "x" }))).events[0].text, "x", p);
  }
});

test("Codex patches are split per file", () => {
  const got = codexTool("exec", "text(await tools.apply_patch(`*** Begin Patch\n*** Update File: a.js\n@@\n x\n-y\n+z\n*** Add File: b.js\n+hello\n+there\n*** Delete File: c.js\n*** End Patch`))");
  assert.deepEqual(got.map((e) => [e.kind, e.path, e.text]), [["edit", "a.js", "@@\n x\n-y\n+z"], ["write", "b.js", "hello\nthere"], ["delete", "c.js", ""]]);
  assert.equal(codexTool("apply_patch", JSON.stringify({ input: "*** Begin Patch\n*** Add File: d.js\n+1\n*** End Patch" }))[0].path, "d.js");
});

test("diffs keep a little context, and code sent to other tools is found", () => {
  assert.equal(diff("a\nb\nc", "a\nB\nc"), " a\n-b\n+B\n c");
  assert.equal(diff("a", "a\nb"), " a\n+b");
  const [e] = claudeTool("mcp__blender__execute_blender_code", { code: "import bpy\nprint(1)" });
  assert.deepEqual([e.kind, e.path, e.text], ["tool", "blender · execute_blender_code", "import bpy\nprint(1)"]);
});

test("rows wrap, and typing reveals them in order", () => {
  const rows = layoutRows("abcdef\n\n+x", 4, true);
  assert.deepEqual(rows.map((r) => [r.n, r.sign, r.from, r.to]), [[1, "", 0, 4], [0, "", 4, 6], [2, "", 7, 7], [3, "+", 9, 10]]);
  assert.deepEqual([0, 3, 4, 7, 10].map((n) => rowsShown(rows, n)), [1, 1, 2, 3, 4]);
});

test("coloring never changes the text", () => {
  for (const [line, file] of [["const a = f('x\\'y', 1.5) // hi", "a.js"], ["x = 1 # note", "a.py"], ["  \"open", "a.js"], ["#fff; url(http://a.b)", "a.css"], ["", "a.js"]]) {
    assert.equal(tokens(line, file).map((x) => x[1]).join(""), line);
  }
  assert.deepEqual(tokens("return 1", "a.js"), [["keyword", "return"], ["", " "], ["number", "1"]]);
});

test("the installer adds one block and keeps the source layout", (t) => {
  const app = temp(t), dir = path.join(app, "layouts");
  fs.mkdirSync(dir);
  const main = JSON.stringify({ id: "root", children: [{ id: "sheet", type: "row", children: [{ id: "main" }, { id: "panel", size: { px: 368 }, min: 280, max: 900, hidden: true }] }] });
  fs.writeFileSync(path.join(dir, "main.json"), main);
  const go = (...a) => spawnSync(process.execPath, [path.join(root, "install.mjs"), ...a], { env: { ...process.env, HERDR_APP_HOME: app }, encoding: "utf8" });
  assert.equal(go("--lang", "id").status, 0);
  assert.equal(go().status, 0);
  const made = JSON.parse(fs.readFileSync(path.join(dir, "agent-live.json"), "utf8"));
  assert.deepEqual(made.children[0].children.map((c) => c.id), ["main", "agent-live-column"]);
  const [panel, live] = made.children[0].children[1].children;
  assert.deepEqual([panel.id, panel.hidden, panel.max, live.id, live.content.props.lang], ["panel", true, undefined, "agent-live", "id"]);
  assert.equal(fs.readFileSync(path.join(dir, "main.json"), "utf8"), main);
  assert.ok(fs.existsSync(path.join(app, "mods/agent-live/collect.mjs")));
  assert.equal(go("--layout", "main").status, 1);
  assert.equal(go("--lang", "xx").status, 1);

  // A layout from 1.0.0, where the panel had a column of its own
  fs.writeFileSync(path.join(dir, "old.json"), JSON.stringify({ id: "root", children: [{ id: "sheet", children: [{ id: "main" }, { id: "panel" }, { id: "agent-live", content: { mod: "agent-live", props: { lang: "id" } } }] }] }));
  assert.equal(go("--layout", "old", "--lang", "en").status, 0);
  const old = JSON.parse(fs.readFileSync(path.join(dir, "old.json"), "utf8")).children[0].children;
  assert.deepEqual([old.map((c) => c.id), old[1].children.map((c) => c.id), old[1].children[1].content.props.lang], [["main", "agent-live-column"], ["panel", "agent-live"], "en"]);
});
