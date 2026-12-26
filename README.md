# fathom

A deep blue layout for the [Herdr](https://herdr.dev) desktop app, with its mods.

![fathom](preview.png)

- Starred spaces: listed first, last tab never closes
- A lone pane centered at 1000px; double-click between panes to even their widths
- Files with a filter box; Changes as Staged and unstaged folder trees with stage buttons and the
  branch; right-click menus on both (rename, download, trash, discard)
- Skills and slash commands panel
- A pane running Claude Code can be shown as a chat, on this computer or another machine
- Git Bash and PowerShell panels on Windows, and panels for programs of your own, on any machine
- Ctrl+click a path to read a Markdown or other text file, or to enlarge an image
- Agent counts, machine load and Claude Code usage in the bottom strip

## Install

Copy `layouts/`, `themes/`, `backgrounds/` and `mods/` into `~/.config/herdr-app/` and merge
`keys.json`. Switch to the layout first, so Herdr doesn't add the link mods to your current one.

```sh
herdr-app do layout.switch --name fathom
```

Claude Code theme: copy `claude-code/fathom.json` to `~/.claude/themes/` and pick `custom:fathom`.

## Runs

`sh`, `tar`, `git`, `gio trash` / PowerShell / `osascript` for file actions, `/proc` reads for the
load, `hc` for other machines. `claude` for the usage bars and the command lists; `perl` for the
chat (Git for Windows brings it). The macOS file actions are untested, and the chat finds Claude Code
only on Windows and Linux.

## License

Apache License 2.0. `mods/markdown-viewer` is [herdr-markdown](https://github.com/jgrecoarroyo/herdr-markdown)
by Juan Greco, MIT.
