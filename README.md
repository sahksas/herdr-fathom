# fathom

A deep blue layout for the [Herdr](https://herdr.dev) desktop app, with its mods.

![fathom](preview.png)

- Starred spaces: listed first, last tab never closes
- A lone pane centered at 1000px; double-click between panes to even their widths
- Files with a filter box; Changes as Staged and unstaged folder trees with stage buttons and the
  branch; right-click menus on both (rename, download, trash, discard)
- Skills panel
- Ctrl+click a Markdown path to read it, an image path to enlarge it
- Agent counts and machine load in the bottom strip
- With [herdr-webtab](https://github.com/Stormxftw/herdr-webtab) installed: a Web panel, and Open in
  web panel on a terminal selection's right-click menu

## Install

Copy `layouts/`, `themes/`, `backgrounds/` and `mods/` into `~/.config/herdr-app/` and merge
`keys.json`. Switch to the layout first, so Herdr doesn't add the link mods to your current one.

```sh
herdr-app do layout.switch --name fathom
```

For the Web panel, install herdr-webtab (Node 22+, Chrome or Edge): `node install.mjs --no-guard
--no-agents` in its clone.

Claude Code theme: copy `claude-code/fathom.json` to `~/.claude/themes/` and pick `custom:fathom`.

## Runs

`sh`, `tar`, `git`, `gio trash` / PowerShell / `osascript` for file actions, `/proc` reads for the
load, `hc` for other machines. No network. The macOS file actions are untested.

## License

Apache License 2.0. `mods/markdown-viewer` is [herdr-markdown](https://github.com/jgrecoarroyo/herdr-markdown)
by Juan Greco, MIT. `mods/fathom-web/base.js` is from herdr-webtab by Joseph Shaw, Apache 2.0
(`mods/fathom-web/NOTICE`).
