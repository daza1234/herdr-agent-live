#!/usr/bin/env node
// Installs the agent-live mod into Herdr's home folder. See README.md for the options.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({ options: {
  layout: { type: "string", default: "agent-live" }, from: { type: "string", default: "main" },
  lang: { type: "string" }, help: { type: "boolean", short: "h" },
} });
if (opt.help) {
  console.log(`node install.mjs [options]
  --layout <name>  layout that shows the panel (default: agent-live)
  --from <name>    layout to copy when that one doesn't exist yet (default: main)
  --lang en|id     panel language (default: en)`);
  process.exit(0);
}

const app = process.env.HERDR_APP_HOME || path.join(os.homedir(), ".config", "herdr-app");
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "mods", "agent-live");
const fail = (m) => { console.error(m); process.exit(1); };
if (!fs.existsSync(app)) fail(`Herdr's folder was not found: ${app}`);
if (["main", "terminals", "win98"].includes(opt.layout)) fail(`"${opt.layout}" is one of Herdr's own layouts. Pick another --layout name.`);

const file = (n) => path.join(app, "layouts", `${n}.json`);
const isNew = !fs.existsSync(file(opt.layout));
if (isNew && !fs.existsSync(file(opt.from))) fail(`Layout not found: ${opt.from}`);
const layout = JSON.parse(fs.readFileSync(file(isNew ? opt.from : opt.layout), "utf8"));
const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));

if (opt.lang && !["en", "id"].includes(opt.lang)) fail("--lang is en or id.");

// The panel shares one column with Files and Changes, to the right of the terminals, so that
// opening both leaves the terminals as wide as opening one. Everything else stays as it was.
if (!find(layout, "agent-live-column")) {
  const sheet = find(layout, "sheet");
  if (!sheet?.children) fail(`Layout "${opt.layout}" has no "sheet" row. Add the block by hand (see README.md).`);
  const take = (id) => { const i = sheet.children.findIndex((c) => c.id === id); return i < 0 ? null : sheet.children.splice(i, 1)[0]; };
  const panel = take("panel"), old = take("agent-live"); // version 1.0.0 had a column of its own
  const live = { id: "agent-live", type: "block", size: { weight: 3 }, min: 32, content: old?.content ?? { mod: "agent-live" } };
  const above = panel && { ...panel, size: { weight: 2 }, min: 120 };
  if (above) delete above.max;
  sheet.children.push({ id: "agent-live-column", type: "column", size: { px: 360 }, min: 36, max: 900,
    divider: { width: 1, color: "border" }, children: above ? [above, live] : [live] });
}
if (opt.lang) find(layout, "agent-live").content.props = { ...find(layout, "agent-live").content.props, lang: opt.lang };

const dest = path.join(app, "mods", "agent-live");
fs.mkdirSync(dest, { recursive: true });
for (const f of fs.readdirSync(src)) if (/\.(m?js|json)$/.test(f) && f !== "jsconfig.json") fs.copyFileSync(path.join(src, f), path.join(dest, f));
console.log(`Mod installed: ${dest}`);
const text = JSON.stringify(layout, null, 2) + "\n";
if (isNew || fs.readFileSync(file(opt.layout), "utf8") !== text) {
  if (!isNew) fs.copyFileSync(file(opt.layout), `${file(opt.layout)}.agent-live.bak`);
  fs.writeFileSync(file(opt.layout), text);
}
console.log(`Layout ready: ${opt.layout}`);
console.log(`Show it from Herdr with Ctrl+Shift+L until "${opt.layout}" appears.`);
