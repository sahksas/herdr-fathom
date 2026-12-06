# fathom

A deep blue Herdr layout with an ASCII-art seabed behind the panes.
Adds starred spaces that never close, a centered single pane, double-click to even pane widths,
right-click menus for files and git changes, a skills panel, a web panel, Ctrl+click previews for
Markdown and images, and a strip with agent counts and CPU, memory and disk load.

![fathom](preview.png)

## What you see

- Sidebar, 268px (44 to 480px by the toggle), background `backgrounds/fathom/sidebar.png`:
  - `workspace-chrome` brand row, 46px.
  - `fathom-spaces`: one row per space: colored initial, name, repo or branch when it differs from
    the name, status glyph unless idle, star on starred rows and on hover.
  - `fathom-agents`: agents grouped as Needs you, Done, Working, Idle; under the list, above
    the footer, a folded Hidden group.
  - `workspace-chrome` footer, 69px.
- Tab bar (`fathom-tabs`), 42px, `#224ac0` painted by the mod around the shown tab: tabs 35px high,
  top corners 9px; the shown tab is left unpainted, so the seabed runs from it into the work body,
  and the bar curves out 9px at its foot. Then `+`, Files, Changes, Skills and Web buttons, window
  buttons on Linux and Windows. Web shows only with webtab installed.
- Work column background `backgrounds/fathom/field.png`, under the tab bar and the work body.
- Work body, padding and gap 10px:
  - Row of spacer `center-left`, tab block `main`, spacer `center-right`.
  - Panes: radius 12px, border 1px `#f3f5f933`, focused `#f3f5f9b3`, 30px header (`fathom-pane`)
    with the folder and its git branch.
  - Panel column, 368px (280 to 900), hidden until opened: `fathom-files`, `fathom-changes`,
    `fathom-skills`, `fathom-web`.
- Strip (`fathom-field`), 30px: left, machine name and `cpu`, `mem`, `disk` %; right, `working N`,
  `blocked N`, `done N`, or `idle`. Geist Mono 11px.
- Status bar (`workspace-status`), 28px.
- Settings > Look, card Fathom: Load strip and Status bar switches, both on; off hides the strip or
  the status bar.
- Terminals: padding 14px by 12px, opacity 0.

Colors are in `themes/fathom.json`: background `#15308f`, chrome `#224ac0`, foreground `#f3f5f9`,
working and accent `#f6e634`, blocked `#ffbccd`, done `#7ee6e6`.

## How it behaves

- Spaces: a star (row icon or menu) sorts the space first in its machine's list. A starred space has
  no Close in its menu. Closing its last tab or pane opens a shell tab in the pane's folder first.
  Stars are stored in shared state `fathom-spaces.stars`.
- Agents: the eye on a hovered row hides the agent; it leaves the list for the
  Hidden group, whose rows show it again. Kept in shared state `fathom-agents.hidden` until its
  terminal closes.
- Lone pane: at most 1000px wide, centered. The zoom button toggles full width. A click on the
  space beside it keeps the pane focused.
- Double-click within 6px of the gap between two side-by-side headers: that row's panes get equal
  widths.
- Strip: reads the shown space's machine's load every 3s while the window is visible. The counts
  scramble for 520ms when they change. cpu, mem and disk turn `working` color from 75% and `blocked`
  from 90%.
- Files: a filter box under the title matches file paths in the whole folder (Git's tracked and
  untracked files, ignored ones left out; outside a repository, only the open folders), name matches
  first, at most 200. Enter opens the first match, Esc or × clears it. Folders holding a change get
  a `blocked`-colored dot. Collapse all closes every folder.
- Files, right-click: Rename, Copy path, Show in file manager, Download (to Downloads, ` (1)` when
  taken), Move to trash. Drop files from the file manager to copy them in.
- Changes: the header shows the branch, `↑N` commits ahead of its upstream and `↓N` behind. Files are
  in two groups, Staged and Changes, each a tree of folders; a folder holding only one folder shares
  its row (`src/lib`). Groups and folders open and close on click. `+` stages and `−` unstages a
  file, a folder or a group. Commit commits the staged files, or every change when none are staged
  (the button says `Commit N` or `Commit all`). Outside a repository, or with no changes, the panel
  shows one line in the middle and no commit box. Drag the line between the list and the diff to set
  the list's height (68px and up, kept in shared `fathom-changes.list-height`); a double-click on it
  gives the list its own height again.
- Changes, right-click: Discard changes on a file or a folder, after a confirm dialog. Tracked files
  return to HEAD; new files go to the trash.
- Skills: the focused terminal's repo skills (`.claude/skills`), then the user's (`~/.claude/skills`
  or `CLAUDE_CONFIG_DIR`), with those of a plugin folder linked into it (`skills/<plugin>/skills`)
  as `<plugin>:<name>`. A click copies `/<name>`.
- Web: a browser with an address bar, back, forward, reload and browser tabs. Select text in a
  terminal and right-click, Open in web panel: opens the first http(s) URL in it, or searches the
  text. The browser starts the first time the panel shows Web.
- Ctrl+click a `.md`, `.markdown` or `.mdx` path: opens in `markdown-viewer` split to the right.
- Ctrl+click an image path: shows it over the window, dimmed `#00000066`, path underneath. Click or
  Esc closes it. A right-click copies the image as a picture (PowerShell, `osascript`, `wl-copy` or
  `xclip`).
- `ctrl-shift-m` opens the Markdown picker. Commands `fathom-tabs.close` and `fathom-tabs.close-pane`
  close a tab or pane with the starred-space rule; no key is bound to them.

## Built from

- `layouts/fathom.json`: `title: "Fathom"`, `titlebar: "none"`, `terminal_menu: "fathom-menu"`,
  `link_handlers: ["fathom-md-link", "fathom-image-view"]`, `terminal_padding: [14, 12]`,
  `terminal_opacity: 0`, color overrides `background: #15308f00`, `canvas: #15308fff`,
  `chrome: #224ac000` so the background images show.
- `fathom-spaces`, `fathom-agents`, `fathom-tabs`, `fathom-pane`, `fathom-files`, `fathom-changes`:
  import the shipped mod's `main.js` copied as `./base.js` (herdr-app 0.1.20) and override `render()`.
  `fathom-changes` reads each file's staged and unstaged columns from base.js's shared status scans
  (`globalThis[Symbol.for("herdr.repoStatus.v2")]`) and the branch from `git rev-parse` and
  `git rev-list --left-right --count HEAD...@{upstream}`. `fathom-files` filters `git ls-files -co
  --exclude-standard`.
- `fathom-menu`: copy of the shipped `menu` (0.1.20) with Star/Unstar and the starred-space rules.
- `fathom-field`, `fathom-skills`, `fathom-md-link`, `fathom-image-view`: new.
- `fathom-gap`: fills `center-left` and `center-right`; a left press runs `pane.focus` on the
  focused pane. Without it, a press there leaves no element with the keyboard.
- `fathom-web`: imports webtab 0.2.0's `mods/webtab/main.js` copied as `./base.js`. Waits in `run()`
  until the panel shows `web`; on `attached` and each render, reads shared `fathom-web.open` (`{at}`,
  set by `fathom-menu` after `pane.focus` and `terminal.copy`) and sends `{t: "navigate", url}` with
  the clipboard text. Divides frame `w` and `h` by `settings().zoom`. `promote()` keeps 10 frames under
  the newest (base.js keeps 3, and the view flashes white while scrolling) and drops frames of an
  earlier size once two of the new size are drawn.
- Web needs [herdr-webtab](https://github.com/Stormxftw/herdr-webtab) installed: its engine
  (`mods/webtab/node/webtabd.mjs`, Node, headless Chrome) streams the page. `fathom-tabs` and
  `fathom-menu` show the Web items when `mods/webtab/mod.json` can be read.
- `markdown-viewer`: [herdr-markdown](https://github.com/jgrecoarroyo/herdr-markdown) with a Copy button in
  its header that copies the whole file.
- `keys.json`: `ctrl-shift-m` / `cmd-shift-o` to `mod.open:markdown-viewer`.
- `claude-code/fathom.json`: a Claude Code theme in the same colors.
- Programs: `sh` with `/proc` and `df` for the strip; `git`; `cp`, `mv`, `tar`, `gio trash` or
  `osascript`, or PowerShell and `tar.exe` on Windows, for files; `hc` for other machines.

## Watch out

- `base.js` is a copy of herdr-app 0.1.20 (webtab 0.2.0 for `fathom-web`); it does not follow updates.
- `fathom-pane` reads the sizes of `center-left`, `center-right`, `work-body`, `panel` and
  `sidebar`. Keep those ids. Hide the spacers when a tab has more than one pane.
- After the spacers change, wait about 300ms before measuring a header again.
- `pane.resize` acts as a drag: even out one boundary at a time.
- Event sizes are window px, layout sizes layout px: divide by `settings().zoom`.
- `/proc` is Linux only: the strip shows no load for this computer on macOS and Windows.
- `fs.writeFile` is refused outside granted roots: write files through a shell.
- On Windows use `C:\Windows\System32\tar.exe`; Git's tar reads `C:` as a host.
- Herdr adds a link mod to the shown layout the first time it sees it: switch to fathom before
  copying the mods in.

## Done when

- `herdr-app check` passes for each mod, and `layout.switch {name: "fathom"}` shows no errors in
  `herdr-app status`.
- Starring a space moves it first; closing its last tab leaves a shell tab.
- A lone pane is centered at 1000px; the zoom button widens it.
- Three uneven panes become equal on one double-click on a gap.
- The strip shows a Linux machine's name and cpu, mem and disk.
- Rename, Download and Move to trash work in Files; Discard works in Changes.
- In a repository with staged and unstaged files, Changes shows both trees; `+` on a folder stages
  it, Commit with files staged commits only those. The Files filter finds a file in a closed folder.
- Skills lists the focused terminal's skills; a click copies `/<name>`.
- Ctrl+click opens a Markdown path beside the terminal and an image path large.
- With webtab installed, Web shows a page; Open in web panel on a selected URL opens it there.
