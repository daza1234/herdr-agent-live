# Agent Live

A panel to the right of the terminals that types out the code, edits and commands of Claude Code, Codex and Antigravity as they arrive.

![Agent Live](preview.png)

## What you see

- A 32 px header: a status dot, "Live" and "Fold".
- With more than one session, a tab for each: the agent's icon and the project folder's name.
- A line with the current action ("Writing cart.js"), its verb in `ansi2` (write), `ansi3` (edit), `ansi1` (delete), `ansi5` (run) or `ansi6` (tool).
- The code: 12 px in the terminal font, 18 px rows, line numbers, simple syntax colors, and an `accent` block cursor while typing. Edits show `+` and `-` instead of numbers.
- The last six activities, newest first.
- Folded: a 32 px line below Files or Changes when one is open, else a 36 px strip at the edge with the dot and the agents' icons.
- The last activities shrink to three or two when the panel is short.

## How it behaves

- A new activity opens the panel and is typed out over 3 to 30 seconds, faster when more is waiting.
- Working: the dot pulses in `working`, and "Thinking…" shows when nothing is being typed. Blocked, done and idle agents all show a still, dim dot.
- It folds after three minutes without activity, unless a tab is picked or an agent is working. Folding by hand keeps it folded until it is opened by hand.
- Clicking a tab stays on that session; clicking it again follows the latest one. Clicking an activity shows it in full; "Back to live" returns. The wheel scrolls the code.
- Sessions leave after 15 minutes without activity.

## Built from

- A column with id `agent-live-column`, last in the `sheet` row of a copy of the `main` layout. It holds the layout's own `panel` (Files and Changes, weight 2) above a block with id `agent-live` (weight 3), so both open cost the terminals no more width than one. Props of the block: `lang` (`en`, the default, or `id`) and `home` (another home folder to read logs from).
- `mods/agent-live/main.js`: the view. Uses `exec`, `panes`, `theme`, `settings`, `layout`, `props`, `window` and the `layout.resize` command.
- `mods/agent-live/code.js`: wrapping and coloring.
- `mods/agent-live/collect.mjs`: run by Node with a cursor. It checks the logs every 350 ms and returns when something was added, or after 25 seconds. It reads `~/.claude/projects`, `~/.codex/sessions` and `~/.gemini/antigravity-cli/brain`, and writes no files.
- Icons come from Herdr's own `icons/` folder.

## Watch out

- Logs hold finished tool calls, not single letters. The typing is a replay.
- A log's last line can be half written: only read up to the last line break.
- Codex writes patches inside a script; take the part between `*** Begin Patch` and `*** End Patch`.
- Each redraw redraws the whole window. Redraw every 100 ms while typing and not at all otherwise.
- Resize the block instead of hiding it: a hidden block doesn't start with the app.
- `on_size_change` reports window pixels; divide by the zoom.

## Done when

- `herdr-app check` passes for the mod and `npm test` passes.
- A file written by an agent is typed out in the panel, and an edit shows as a diff.
- The folded panel opens when an agent does something.
- Writing `.env` shows a notice instead of its contents.
