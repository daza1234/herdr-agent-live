# Agent Live for Herdr

Watch your coding agents write code, live, in a panel beside your terminals in [Herdr](https://herdr.dev). Works with Claude Code, Codex and Antigravity CLI.

<img src="preview.png" width="360" alt="Agent Live typing out a file that Claude is writing">

## Features

- **Code typed out as it arrives:** new files, edits as a diff, commands, and code sent to tools such as Blender or Roblox Studio.
- **Opens by itself** when an agent starts, and folds to a thin strip after three quiet minutes.
- **Leaves room for your terminals.** It shares one column with Files and Changes instead of adding another.
- **One tab per session.** It follows the latest one; click a tab to stay on it.
- **Recent activity** at the bottom. Click an entry to read it again, scroll to move through it.
- **In English**, with Indonesian as an option.
- **Local only:** no network requests, and no copies of your code are saved.

## How live is it?

Agents record a file or command in their session log once they have finished composing it, not letter by letter. The panel picks it up within about half a second and types it out from there. While an agent is still composing a long file, the panel says "Thinking…".

## Requirements

- The Herdr desktop app
- [Node.js](https://nodejs.org) 20 or later, available as `node`
- At least one of Claude Code, Codex or Antigravity CLI

Developed and tested on Windows 11. macOS and Linux are untested.

## Installation

```sh
git clone https://github.com/daza1234/herdr-agent-live.git
cd herdr-agent-live
node install.mjs
```

Then press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> in Herdr until the `agent-live` layout appears.

| Option | Effect |
|---|---|
| `--layout <name>` | Adds the panel to this layout, created if missing. Default: `agent-live` |
| `--from <name>` | Layout to copy when creating one. Default: `main` |
| `--lang en` or `--lang id` | Sets the panel language. Default: `en` |

If you already use a layout of your own, such as the one from [Usage Meter](https://github.com/daza1234/herdr-usage-meter), add the panel to it with `--layout usage-meter`. The earlier file is kept beside it as `.agent-live.bak`.

### Adding the block by hand

Copy `mods/agent-live` to `~/.config/herdr-app/mods/`, then add this to a row in one of your own layouts. To share the column with Files and Changes, move the `panel` node into `children`, before `agent-live`, with `"size": { "weight": 2 }`.

```json
{ "id": "agent-live-column", "type": "column", "size": { "px": 360 }, "min": 36, "max": 900, "children": [
  { "id": "agent-live", "type": "block", "size": { "weight": 3 }, "min": 32, "content": { "mod": "agent-live" } }
] }
```

Keep both `id`s: the mod uses them to open and fold the panel.

## Privacy

The panel shows what your agents write and run, so mind it when sharing your screen. Contents of files that usually hold secrets (`.env`, private keys, credentials) are hidden. Secrets typed inside a command or another file are not detected.

## Troubleshooting

- **The panel is missing.** Another layout is active. Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> to go back to yours.
- **It stays folded.** You folded it by hand. Click the strip to open it and let it open by itself again.
- **Nothing shows up.** Check that `node --version` works in a new terminal, then restart Herdr.
- **Anything else.** Run `herdr-app check ~/.config/herdr-app/mods/agent-live`.

## Uninstalling

Switch to another layout, then delete `layouts/agent-live.json` and `mods/agent-live` from `~/.config/herdr-app`. If you used `--layout`, restore its `.agent-live.bak`, or move `panel` back into the `sheet` row and remove `agent-live-column`.

## Development

```sh
npm test
```

The tests run in temporary folders and do not touch your settings.

This is a community project, not affiliated with Herdr, Anthropic, OpenAI or Google.

## License

[MIT](LICENSE)
