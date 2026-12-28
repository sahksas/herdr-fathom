# fathom

A deep blue Herdr layout with an ASCII-art seabed behind the panes.
Adds starred spaces that never close, a centered single pane, double-click to even pane widths,
right-click menus for files and git changes, a skills panel, Git Bash and PowerShell panels, Claude Code
panes shown as a chat,
Ctrl+click previews for Markdown and images, and a strip with agent counts, CPU, memory and disk
load, and Claude Code usage.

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
  and the bar curves out 9px at its foot. Then `+`, Files, Changes and Skills buttons, on Windows Git Bash
  and PowerShell, and window buttons on Linux and Windows.
- Work column background `backgrounds/fathom/field.png`, under the tab bar and the work body.
- Work body, padding and gap 10px:
  - Row of spacer `center-left`, tab block `main`, zero-wide `chat-layer` (`fathom-chat`), spacer
    `center-right`.
  - Panes: radius 12px, border 1px `#f3f5f933`, focused `#f3f5f9b3`, 30px header (`fathom-pane`)
    with the folder and its git branch.
  - Panel column, 368px (280 to 900), hidden until opened: `fathom-files`, `fathom-changes`,
    `fathom-skills`, and, once opened, terminal blocks `git-bash`, `powershell` and
    those of `shells.json`,
    framed like panes.
- Strip (`fathom-field`), 30px: left, machine name and `cpu`, `mem`, `disk` %, then per Claude Code
  account its label, the plan's weekly usage, `week`, and one per model with its own weekly limit
  (`fable`), each a 72px by 5px bar with a 1px tick where the week has got to and the percentage, then
  the time to the reset (`1d1h`); right,
  `working N`, `blocked N`, `done N`, or `idle`. Geist Mono 11px.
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
  terminal closes. The group is up to 240px high and scrolls; drag the line above it to set its
  height (kept in shared `fathom-agents.hidden-height`); a double-click on it gives back the 240px.
- Agents, sort: Priority, Grouped by space, or Grouped by account. By account, the groups are the
  config folder each agent runs with (Claude Code's `CLAUDE_CONFIG_DIR`, Codex's `CODEX_HOME`), read
  from `/proc/<pid>/environ` of the processes whose `HC_TERMINAL_ID` is the agent's terminal, once
  per agent. `data/fathom-agents/accounts.json` in the app home names them and sets their order
  (`{"~/work/.claude": "work"}`); a folder not named shows as itself, an agent without one (and every
  agent on macOS and Windows) as its program. Rows name their space, as in Priority.
- Lone pane: at most 1000px wide, centered, while the panel is closed; with the panel open it fills
  the row. The zoom button toggles full width. A click on the space beside it keeps the pane focused.
- Double-click within 6px of the gap between two side-by-side headers: that row's panes get equal
  widths.
- Strip: reads the shown space's machine's load every 3s while the window is visible. The counts
  scramble for 520ms when they change. cpu, mem and disk turn `working` color from 75% and `blocked`
  from 90%.
- Usage: asked of Claude Code every 5 minutes while the window is visible, with a `get_usage` control
  request to `claude -p --input-format stream-json` (`--no-session-persistence`, hooks off through
  `--settings`; no model is called). The accounts come from `data/fathom-field/accounts.json` in the
  app home, an array of `{label, on, config}`: the machine (this computer when left out) and the
  account's `CLAUDE_CONFIG_DIR` (`~/` allowed); without the file, this computer's account, unlabelled.
  Bars fill `done` color, `working` from 75%, `blocked` from 90%. Hover shows the exact figure and the
  reset time. An account whose usage can't be read (logged out, no subscription) shows `--` after its
  label, with the reason on hover, and all are asked again every 30s until it can.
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
  as `<plugin>:<name>`, then the other slash commands Claude Code has in that folder, its own
  included, from an `initialize` control request to `claude -p` with hooks and MCP servers off, once
  per folder until the mods reload. A click copies `/<name>`.
- Git Bash and PowerShell, on Windows: one shell each for the whole window, the same in every space
  (`C:\Program Files\Git\bin\bash.exe --login -i`, and `pwsh -NoLogo -NoProfile`: a profile can start
  another shell inside Herdr). They keep running while the panel is closed; `exit` closes the panel,
  and the button then opens a new one. `data/fathom-tabs/shells.json` in the app home adds buttons that
  work the same, on every system: an array of `{id, label, argv, on}`, `on` the machine (this computer
  when left out), such as `{"id": "claude", "label": "Claude", "on": "vps", "argv": ["zsh", "-ic", "cd ~/app && claude"]}`.
- Chat: the header of a pane running Claude Code has a Chat button that shows that same conversation as
  a chat over the terminal; Terminal goes back. Your messages sit on the right, answers as Markdown.
  All of it can be selected with the mouse, across messages too, and is copied when the mouse is let go,
  as in a terminal. A Copy button under an answer copies its Markdown, one under a message of yours its text; one in the corner of a block of
  code, of what went into a tool and of what came back copies that.
  Tools that follow one another share a line (`Read 2 files, ran 3 shell commands`, `1 failed`), which
  opens to a line for each (its name, then its description, command or path), and that to what went in
  and what came back. A subagent's start and a plan have lines of their own; answered questions show
  as heading and answer, and open to the whole question. Claude Code keeps running in the terminal: answers appear a passage at
  a time, and under them what it is doing. Ctrl+Enter (Cmd+Enter on macOS) sends; Enter starts a new
  line. A `/` at the start of a line or after a space lists the commands and skills of that account
  and folder; Up and Down move, Tab or Enter takes one, which goes in as a chip. Up on the input's
  first row and Down on its last go through the messages sent, then those of earlier sessions in that folder,
  and back to the draft. Ctrl+R searches the prompts of all sessions, as in the terminal: Up and Down move,
  Ctrl+S goes from everywhere to this session to this folder, Enter puts one into the input, Esc ends it.
  Stop or Esc interrupts. A
  file or a picture is attached by pasting it or dropping it on the chat, and shows
  over the input until sent; a click takes it off. Pictures you sent and those Claude read show in the
  conversation, 320x200 at most; a click enlarges one. Messages of other Claudes are small notes.
  Under the input are the session's subagents in their colors, each with its task and what it is doing or
  `idle`: teammates always, others while they work. A press on one, or Open on the line of the Agent
  tool that started it, shows its own conversation, to read only, on the right, or over the chat in a
  pane under 860px; Close or a second press ends that. A
  question, a permission prompt or a plan to approve shows as a card with its options to press, a
  field for an answer of your own where the terminal takes one (Ctrl+Enter or Answer sends it), and
  Cancel, also Esc. One the chat can't read shows a button to the terminal. Behind it all is the
  panes' pattern. Show earlier reads further back.
  A question taller than the chat shows from its top, and stays where it is scrolled to.
- Ctrl+click a file's path: opens in `markdown-viewer` split to the right, Markdown rendered and any
  other text file as source, colored by its extension, with the line of a `:42` selected. A local file
  that isn't text up to 1 MiB goes to the system's opener; one on another machine shows a notice.
  Copy copies the whole file; Download puts it in this computer's Downloads under its own name, ` (1)`
  when taken, from another machine too.
- Ctrl+click an image path: shows it over the window, dimmed `#00000066`, path underneath. Click or
  Esc closes it. A right-click opens a menu: Copy image puts it on the clipboard as a picture
  (PowerShell, `osascript`, `wl-copy` or `xclip`); Download copies it to Downloads under its own
  name, ` (1)` when taken. With the menu open, a click shuts only the menu.
- `ctrl-shift-m` opens the Markdown picker. Commands `fathom-tabs.close` and `fathom-tabs.close-pane`
  close a tab or pane with the starred-space rule; no key is bound to them.

## Built from

- `layouts/fathom.json`: `title: "Fathom"`, `titlebar: "none"`, `terminal_menu: "fathom-menu"`,
  `link_handlers: ["fathom-image-view", "fathom-md-link"]`, `terminal_padding: [14, 12]`,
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
- `fathom-chat`: new. The zero-wide block `chat-layer`, after the tab's block, opens a borderless
  `kind: "window"` overlay over each pane whose terminal is in shared `fathom-chat.terminals`, and
  closes it when the pane leaves the screen. Places come from the headers (`fathom-pane.boxes`) and
  the layout's sizes. The overlay finds the terminal's Claude Code by `HC_TERMINAL_ID` in its
  environment (`/proc` on Linux, the process's memory through `find.ps1` on Windows), its session in
  `sessions/<pid>.json` of the config folder, and reads `projects/*/<session>.jsonl` past the last
  offset with `transcript.pl` (the prompts for Ctrl+R from `history.jsonl` there), which waits up to 45s for more and puts the pictures in
  `data/fathom-chat/images` of the app home, as `image()` shows only files of that folder; those of
  another machine come through `hc exec`. Pictures not shown for a week are deleted. Subagents
  come from `projects/*/<session>/subagents`: `<id>.meta.json` names one, and the end of `<id>.jsonl`
  tells whether its turn goes on. Messages go through `hc send`, run on the terminal's own machine (from
  another one hc wraps them in `<hc from=…>`), the paths of attached files first, one a line (Claude
  Code takes in pictures' paths as pictures), after `hc put` when the terminal is on another machine;
  where `keybindings.json` makes Enter a new line, Ctrl+Enter follows once the text shows in the
  terminal. While the agent is blocked, `dialog.js` reads the question from `terminalRows()`; an
  answer is Up and Down through `hc keys` until the cursor is seen on the option, then Enter or
  Space. An overlay can't show what is behind it without the terminal's text, so the chat draws the
  part of `field.png` (2560x1040) it covers, and the pane's corners. A press moves a `window` overlay
  unless it is stopped, and stopped it can't select text: while the pointer moves over the chat, and 3s
  after, the chat is the content of a gpui-base `Popup`, which the press doesn't pass. That lies over
  dialogs, so not while `herdr-app status` lists one. At other times it is the same `Popup`'s trigger:
  another element would lose the selection and the place in the list.
- `fathom-gap`: fills `center-left` and `center-right`; a left press runs `pane.focus` on the
  focused pane. Without it, a press there leaves no element with the keyboard.
- `markdown-viewer`: [herdr-markdown](https://github.com/jgrecoarroyo/herdr-markdown) with Copy and
  Download buttons in its header, and other text files shown as source (`props.line` selects a line).
- `keys.json`: `ctrl-shift-m` / `cmd-shift-o` to `mod.open:markdown-viewer`.
- `claude-code/fathom.json`: a Claude Code theme in the same colors.
- Programs: `sh` with `/proc` and `df` for the strip; `claude` (`claude.cmd` through PowerShell on
  Windows, with `mods/fathom-field/quiet.json`; elsewhere from `PATH` or `~/.local/bin`) for the usage
  bars and the command lists; `perl` for the chat (`C:\Program Files\Git\usr\bin\perl.exe` on Windows);
  `git`; `cp`, `mv`, `tar`, `gio trash` or
  `osascript`, or PowerShell and `tar.exe` on Windows, for files; `hc` for other machines.

## Watch out

- `base.js` is a copy of herdr-app 0.1.20; it does not follow updates.
- `fathom-pane` reads the sizes of `center-left`, `center-right`, `work-body`, `panel` and
  `sidebar`. Keep those ids. Hide the spacers when a tab has more than one pane.
- After the spacers change, wait about 300ms before measuring a header again. A header can report
  its new width before `layout()` shows the panel opened or closed, and spacers the row cannot fit
  are shrunk without a new width: never add a header width to spacer sizes twice.
  Headers in tabs not shown keep their timers and old widths: only the shown tab's may size them.
- A mod is clipped to its block, terminals are drawn over what a pane header draws outside itself, and
  a `Popup` covers dialogs and notifications: only a `kind: "window"` overlay goes over a terminal
  and under dialogs. One can't be moved and takes every press in its box, so it is as big as the pane
  and opened anew when the pane moves.
- `terminal.park` takes the terminal off the agents list and ends its keep: it is no way to put a mod
  in a terminal's place.
- `cx.propagate()` in an action's handler does not give the key to the input's own binding: it ends as an
  unknown command. A key the input needs too is bound under a `key_context` set only while the mod wants it.
  Bindings stay until the app restarts, also those of an earlier version of the mod.
- `scroll_to_item` on an item taller than the list goes to its top: to follow the end, end the list with an
  item of its own.
- A `Popup` that closes gives the keyboard to what had it before it opened.
- A dialog that closes gives the keyboard to the pane's terminal, under the chat. Mods learn of
  dialogs only from `herdr-app status`.
- The `git-bash` and `powershell` blocks show the terminals named `fathom-git-bash` and
  `fathom-powershell`, which `fathom-tabs` starts with `hc run --name`. Start it before the block shows: a block
  without its terminal doesn't attach later.
  Herdr takes the block out of the layout file when its terminal ends: `fathom-tabs` puts it back with
  `layout.set`.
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
- A lone pane is centered at 1000px with the panel closed and fills the row with it open; the zoom
  button widens it.
- Three uneven panes become equal on one double-click on a gap.
- The strip shows a Linux machine's name and cpu, mem and disk.
- Rename, Download and Move to trash work in Files; Discard works in Changes.
- In a repository with staged and unstaged files, Changes shows both trees; `+` on a folder stages
  it, Commit with files staged commits only those. The Files filter finds a file in a closed folder.
- Skills lists the focused terminal's skills and slash commands; a click copies `/<name>`.
- Ctrl+click opens a Markdown path beside the terminal and an image path large.
- Git Bash and PowerShell open with the keyboard in them; `exit` closes the panel and the button opens
  a new one.
- Chat on a pane running Claude Code shows its conversation with its pictures, here and on another
  machine; subagents show under the input while they work, and a press shows one's conversation; a
  pasted picture shows over the input and Claude sees it; a message sent
  there appears in the terminal; a split, a zoom and a closed dialog leave it over its pane with the
  keyboard in it; dragging over text selects and copies it and the chat stays in place; a dialog opened
  over it is in front.
