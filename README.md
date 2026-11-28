# fathom

A layout for the [Herdr](https://herdr.dev) desktop app in deep blue, with a fine ASCII-art seabed
pattern under the panes and in the sidebar, quiet lists, yellow for work in progress, and a strip at
the bottom with the agents' counts and the machine's load. It comes with the mods that make it work
the way it does.

![fathom](preview.png)

## What it adds besides the look

- **Starred spaces.** Star a space from its right-click menu, or the star that shows on its row under
  the pointer: it moves to the top of its machine's list, and its last tab never closes (closing it
  opens a fresh shell tab first).
- **A lone pane in the middle.** A tab with one pane keeps it at most 1000px wide, centered. The zoom
  button on its header lets it fill the width and back.
- **Even widths.** Double-click the gap between two side-by-side pane headers and every pane in that
  row gets the same width.
- **Files, with a right-click menu.** Rename, Copy path, Show in Explorer (Finder, or the folder
  elsewhere), Download to your Downloads folder, Move to trash; drop files from your file manager onto
  the panel or a folder to copy them in. On this computer and on your other machines.
- **Changes, with a right-click menu.** Discard a file's changes, or every change in a folder above it.
  New files go to the trash, not away for good.
- **Skills.** A Skills button beside Files and Changes lists the Claude Code skills the focused
  terminal can use: the repository's first, then yours, newest first. A click copies `/<name>`.
- **Ctrl+click a Markdown path** in a terminal to read it rendered beside it, in the Markdown viewer
  ([herdr-markdown](https://github.com/jgrecoarroyo/herdr-markdown), included).
- **Ctrl+click an image path** to see it large over the dimmed window.
- **Machine load.** The bottom strip shows CPU, memory and disk use of the machine the shown space is
  on, when that is a Linux machine.

## Install

Copy `layouts/`, `themes/`, `backgrounds/` and `mods/` into `~/.config/herdr-app/`, keeping the folder
names, and merge `keys.json` into yours. Switch to the layout before the mods are in place: Herdr adds
a mod with link rules to the layout on screen the first time it sees one, and fathom lists its own.

```sh
herdr-app do layout.switch --name fathom
for m in ~/.config/herdr-app/mods/fathom-* ~/.config/herdr-app/mods/markdown-viewer; do herdr-app check "$m"; done
```

`ctrl-shift-l` switches back to your own layout. Deleting the files removes it.

### Keys

`keys.json` holds the Markdown viewer's own keys: `ctrl-shift-m` (`cmd-shift-o` on macOS) picks a
Markdown file to read. `fathom-tabs` also answers `fathom-tabs.close` and `fathom-tabs.close-pane`,
which close the tab or the pane as its buttons do, keeping a starred space's last tab; bind them to
keys of your own if you like.

### Claude Code in the same blue

`claude-code/fathom.json` is a Claude Code theme for agents running on this background. Copy it to
`~/.claude/themes/` and start Claude Code with `--settings '{"theme":"custom:fathom"}'`, or pick it in
`/theme`. For pictures in the conversation, with an Open link that fathom's image view enlarges, add
[show-image](https://github.com/sahksas/claude-show-image).

## What it runs

- `fathom-field`: `sh -c` with `head /proc/stat`, `grep /proc/meminfo` and `df -P /` every 3 seconds
  while the window is visible, on the machine of the shown space.
- `fathom-files` and `fathom-changes`: on Windows, PowerShell (copy, Recycle Bin, the Downloads
  folder) and `tar`; on macOS and Linux, `sh`, `cp`, `mv`, `tar`, and `gio trash` (Linux) or the Finder
  through `osascript` (macOS); on other machines, `sh`, `tar` and `gio trash` there, files sent through
  `hc`. `git restore` and `git rm --cached` for discarding changes.
- `fathom-skills`: `sh`, `git rev-parse` and `stat` on the focused terminal's machine to read
  `.claude/skills/*/SKILL.md`; on Linux it reads `CLAUDE_CONFIG_DIR` of the running `claude` from
  `/proc`.
- `fathom-image-view`: copies the clicked image into `~/.config/herdr-app/data/fathom-image-view/`
  with PowerShell or `sh`, through `hc exec` for another machine.
- `fathom-menu`: `git rev-parse` for its worktree items, as Herdr's own menu does.
- `markdown-viewer`: see its own [README](https://github.com/jgrecoarroyo/herdr-markdown).

Nothing reaches the network.

The macOS paths of `fathom-files` and `fathom-changes` have not been tried on a Mac.

## License

Apache License 2.0, except `mods/markdown-viewer`, which is
[herdr-markdown](https://github.com/jgrecoarroyo/herdr-markdown) by Juan Greco, unchanged, under the
MIT license in its folder. The `fathom-*` mods that extend Herdr's shipped ones carry an unchanged copy
of the shipped `mods/<name>/main.js` as `base.js` (herdr-app, Apache License 2.0); `fathom-menu` is a
modified copy of the shipped menu; the top of each `main.js` says what changed.
