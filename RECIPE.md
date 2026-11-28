# fathom

A window in deep blue (`#15308f`) with a fine ASCII-art pattern of a seabed's contours under the panes
and in the sidebar. The lists are quiet: one font family, no colored stripes, status as a small glyph.
Yellow (`#f6e634`) marks work in progress and the focus; pink marks what needs the person. Panes are
cards with thin light borders. A strip at the bottom counts the agents and shows the machine's load.

![fathom](preview.png)

## What you see

Left to right, then top to bottom:

- **Sidebar**, 268px, not resizable by drag (44 to 480px by the toggle), over `backgrounds/fathom/sidebar.png`
  (cover):
  - `workspace-chrome` brand row, 46px, drags the window.
  - Spaces (`fathom-spaces`) and Agents (`fathom-agents`), one weight each, at least 90px. Section labels
    12px semibold in `muted`; rows 12px; a space's colored initial, its name, its repo or branch only
    where unusual, a status glyph (12px wide, 11px) unless idle, and a star (13px) on starred rows and
    under the pointer. Agents are grouped as Needs you, Done, Working, Idle.
  - `workspace-chrome` footer, 69px.
- **Work column**:
  - Tab bar (`fathom-tabs`), 42px, `#224ac0`, drags the window: pills for the space's tabs, `+`, Files,
    Changes and Skills buttons, and on Linux and Windows the window buttons.
  - Work body, padding 10px, gap 10px, over `backgrounds/fathom/field.png` (cover):
    - Center row: spacer column `center-left`, the tab block `main`, spacer column `center-right`;
      the spacers are hidden and 0px unless a lone pane is centered.
    - Panes: gap 10px, radius 12px, background `background` (transparent), border 1px `#f3f5f933`,
      focus border 1px `#f3f5f9b3`, framed even when alone; a 30px header on top (`fathom-pane`).
    - Panel column, 368px (280 to 900), hidden until Files, Changes or Skills opens it: a stack of
      `fathom-files`, `fathom-changes` and `fathom-skills` (ids `files`, `changes`, `skills`).
  - Bottom strip (`fathom-field`), 30px, over `backgrounds/fathom/bar.png`: left, the machine's name and
    `cpu`, `mem`, `disk` percentages in `muted` (`working` color from 75%, `blocked` from 90%); right,
    `working N`, `blocked N`, `done N` in their colors, or `idle`. Geist Mono 11px.
  - Status bar (`workspace-status`), 28px, over `backgrounds/fathom/bar.png`.
- Terminals: padding 14px by 12px, opacity 0, so the field pattern shows behind the text.

Theme `fathom` (`themes/fathom.json`): background and canvas `#15308f`, chrome `#224ac0`,
raised `#2b55cc`, foreground `#f3f5f9`, muted `#dde6f8`, dim `#c9d7f4`, border `#f3f5f959`, accent,
working, cursor and solid `#f6e634` (text on it `#0f1d5c`), blocked `#ffbccd`, done `#7ee6e6`. The
layout overrides `background` to `#15308f00`, `canvas` to `#15308fff` and `chrome` to `#224ac000`, so
the background images show through.

## How it behaves

- Agent status: working shows the yellow glyph and counts in the strip; blocked shows pink and sorts
  first under Needs you; done shows teal under Done; idle shows nothing on the row.
- When the strip's counts change, its text scrambles through symbol frames for 520ms, then settles.
- Star a space with its row's star or Star in its right-click menu: it sorts first within its
  machine's list. A starred space's menu has no Close, and closing its last tab or pane (menu, tab
  close button, pane close button) opens a fresh shell tab in the
  pane's folder first, so the space stays. Stars are kept in shared state `fathom-spaces.stars` and
  follow a space whose id changes.
- A tab with one pane keeps it at most 1000px wide, centered between the spacers. The pane's zoom
  button toggles it to full width and back (Herdr doesn't zoom a lone pane).
- Double-click within 6px of the gap between two side-by-side headers: the panes of that row become
  equally wide, one boundary at a time, at most 12 moves.
- The strip reads the load of the shown space's machine every 3s while the window is visible; for
  this computer only on Linux. Nothing shows when it can't be read.
- Files: right-click a row for Rename (a dialog, the name without its extension selected; a taken
  name is refused), Copy path, Show in Explorer / Finder / folder (this computer only), Download (into
  the Downloads folder, numbered ` (1)` when taken), Move to trash. Files dropped from the file manager
  onto the panel or a folder row are copied in, numbered the same way; to another machine they go
  packed with `tar` through `hc put`.
- Changes: right-click a file for Discard changes on it, or on every change in each folder above it,
  with the count, after a confirming dialog. Tracked files return to HEAD; new ones leave the index and
  go to the trash.
- Skills: the focused terminal's skills, the repository's (`.claude/skills` at its root) above a rule,
  then the person's (`~/.claude/skills`, or the running `claude`'s `CLAUDE_CONFIG_DIR`), each newest
  first, with its description. A click copies `/<name>`.
- Ctrl+click a `.md`, `.markdown` or `.mdx` path in a terminal: it opens in `markdown-viewer` in a pane
  split to the right of that terminal. Ctrl+click an image path: it shows over the whole window,
  dimmed `#00000066`, as large as fits, with its path under it; a click or Esc closes it.
- Keys: `ctrl-shift-m` opens the Markdown picker. `fathom-tabs.close` and `fathom-tabs.close-pane`,
  bound to no key, close the tab and the pane with the starred-space rule.

## Built from

- `layouts/fathom.json`: root row with `titlebar: "none"`, `traffic_lights: [12, 16]`,
  `terminal_menu: "fathom-menu"`, `preview: "layouts/fathom.svg"`, the theme and color overrides
  above, `terminal_padding: [14, 12]`, `terminal_opacity: 0`, divider 1px `border`. Children as in
  What you see.
- Mods, each built on Herdr's shipped mod (herdr-app 0.1.18): `fathom-spaces`, `fathom-agents`,
  `fathom-tabs` and `fathom-pane` import an unchanged copy of the shipped `main.js` as `./base.js` and
  override `render()` and the helpers it needs; `fathom-menu` is a full copy of the shipped `menu`
  with Star/Unstar and the starred-space rules added; `fathom-files` and `fathom-changes` extend the
  shipped `files` and `changes` the same way; `fathom-field`, `fathom-skills`, `fathom-md-link` and
  `fathom-image-view` are new; `markdown-viewer` is herdr-markdown, unchanged. Shipped mods used
  directly: `workspace-chrome`, `workspace-status`.
- Root `link_handlers: ["fathom-md-link", "fathom-image-view"]`: each has a `link.js` exporting
  `handleLink` and a `link_handlers` rule in `mod.json` (`(?i)\.(md|markdown|mdx)$`,
  `(?i)\.(png|jpe?g|gif|webp|bmp|svg)$`).
- `keys.json`: `ctrl-shift-m` / `cmd-shift-o` `mod.open:markdown-viewer`, as herdr-markdown ships
  them. `fathom-tabs` reads `fathom-tabs.close` and `fathom-tabs.close-pane` with `nextCommand()`.
- `herdr` functions: `spaces`, `agents`, `panes`, `layout`, `theme`, `settings`, `window`, `shared`,
  `setShared`, `run` (`tab.new`, `pane.close`, `pane.resize`, `layout.resize`, `layout.show`,
  `layout.hide`, `layout.select`, `space.close`, `tab.close`), `openOverlay`, `exec`.
- Programs: `sh` with `/proc/stat`, `/proc/meminfo` and `df -P /` (fathom-field); `git rev-parse`
  (fathom-menu's worktree items); for files, PowerShell and Windows' own `tar.exe` on Windows, `sh`,
  `cp`, `mv`, `tar`, `gio trash` or `osascript` elsewhere, `hc put` and `hc exec` to other machines;
  `git restore` and `git rm --cached` (fathom-changes); `stat` and `git` (fathom-skills).
- Claude Code: `claude-code/fathom.json`, a theme in the same colors for agents in the panes.
- Art: `backgrounds/fathom/field.png` (2560x1040, transparent, pattern only), `sidebar.png` (268 wide) and
  `bar.png` (strip), each made from one drawing of a seabed's contours in navy ink on white: every
  4x7px cell of the image is replaced by one of ` .:-=+*#%@` by its darkness, in a monospace face, in
  the theme's blues. `sidebar.png` and `bar.png` cut a vertical and a horizontal band from the same
  pattern over the chrome blue.

## Watch out

- Mods import only from their own folder, so each `fathom-*` mod carries the shipped code as `base.js`.
  It is a copy of herdr-app 0.1.18: after a Herdr update the shipped mods may move on while these
  stay as they were.
- Keep the spacers' ids (`center-left`, `center-right`) and `work-body`, `panel`, `sidebar`: `fathom-pane`
  reads their sizes to center a lone pane. Hide the spacers whenever a tab has more than one pane, or
  they take width from the panes.
- Right after the spacers change, a header still reports its old width for a frame: wait about 300ms
  before measuring again, or the pane jitters.
- `pane.resize` acts as a drag: when the panes beyond a boundary were split together, they all grow or
  shrink with it. Even out one boundary at a time.
- Event positions and sizes are window px; layout sizes are layout px: divide by `settings().zoom`.
- `/proc` exists only on Linux; on macOS and Windows the strip's left side stays empty for this
  computer.
- A mod can't write files itself (`fs.writeFile` is refused outside granted roots), so copies, trash
  and the image view's copy go through a shell. Herdr shows only images inside its own folder.
- On Windows, Git's GNU tar, often first on PATH, reads `C:` as a remote host: use
  `C:\Windows\System32\tar.exe`. `exec()` decodes output as text, so a binary stream from another
  machine goes through a file (PowerShell) or a pipe (sh), never through `exec`'s output.
- Herdr adds a mod with link rules to the layout on screen the first time it sees it: switch to the
  layout before copying the link mods in.

## Done when

- `herdr-app check` passes for each `mods/fathom-*`, and `layout.switch {name: "fathom"}` shows it
  with no errors in `herdr-app status`.
- The sidebar, tab bar, pane cards and strip show over the seabed pattern in the colors above.
- Starring a space from its menu moves it first in its machine's list, and closing its last tab
  leaves a fresh shell tab in its place.
- A tab with one pane shows it centered at 1000px on a wide window; its zoom button widens it.
- Three panes side by side, dragged uneven, become equal on one double-click on a gap.
- With a Linux machine's space shown, the strip shows its name and cpu, mem and disk figures.
- Right-clicking a file in Files shows the menu; Rename, Download and Move to trash work on this
  computer and on another machine's space.
- Right-clicking a changed file in Changes discards it after the dialog.
- The Skills button shows the focused terminal's skills; a click copies `/<name>`.
- Ctrl+clicking a Markdown path opens it rendered beside the terminal; an image path opens it large.
