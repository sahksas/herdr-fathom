// Herdr's Changes panel, plus: files split into Staged and Changes, each a tree of folders that open
// and close, with a stage or unstage button on each file, folder and group, the branch with
// ahead/behind in the header, a line between the list and the diff that drags to set the list's
// height, a commit of the staged files only (or of everything when none are staged), an empty panel
// with one line when the folder isn't a Git repository or has no changes, and a right-click menu on
// each file to discard its changes, or every change in one of the folders above it. Works for this computer and remote spaces.
//
// base.js is an unchanged copy of Herdr's shipped mods/changes/main.js (herdr-app, Apache License
// 2.0), since mods can only import from their own folder. Everything here extends it; only render() is a copy, marked below.
import Changes from "./base.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, theme, settings, props, openOverlay, closeOverlay, shared, setShared, spaces, panes, focused, window } from "herdr";

// base.js's shared git status scans: their porcelain lines carry the staged and unstaged columns
// that base.js folds into one letter.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

// Copied from base.js, which doesn't export them; render() below needs key(), rowHeight() and charWidth().
function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
const rowHeight = size => Math.ceil(size * 1.8), charWidth = size => size * 0.64;

// A PowerShell expression giving back `value` (as in fathom-files): hex UTF-16 needs no quoting,
// and this runtime's Buffer returns "" for toString("base64").
function powershellJson(value) {
  const text = JSON.stringify(value);
  let hex = "";
  for (let k = 0; k < text.length; k++) hex += text.charCodeAt(k).toString(16).padStart(4, "0");
  return `(-join ('${hex}' -split '(.{4})' -ne '' | ForEach-Object { [char][Convert]::ToUInt16($_, 16) }) | ConvertFrom-Json)`;
}

// Files in HEAD go back to it (staged and unstaged changes alike). Files HEAD lacks, untracked
// or only added, have no copy in git to return to, so they leave the index and go to the trash
// (gio on another machine and on Linux, the Finder's on macOS, the Recycle Bin on Windows) rather
// than away for good.
const isNew = f => f.fresh || f.status === "A";
async function discard(root, on, files) {
  const git = async (args, what) => {
    const r = await exec("git", args, { cwd: root, on });
    if (r.code !== 0) throw new Error(r.stderr || what);
  };
  const tracked = files.filter(f => !isNew(f)).map(f => f.path), added = files.filter(f => isNew(f) && !f.fresh).map(f => f.path);
  const fresh = files.filter(isNew).map(f => `${root}/${f.path}`);
  if (tracked.length) await git(["restore", "--source=HEAD", "--staged", "--worktree", "--", ...tracked], "Cannot discard the changes");
  if (added.length) await git(["rm", "--cached", "--quiet", "--", ...added], "Cannot unstage the new files");
  if (fresh.length) {
    const platform = window()?.platform;
    const r = on || platform === "linux" ? await exec("gio", ["trash", "--", ...fresh], on ? { on } : {})
      : platform === "macos" ? await exec("osascript", ["-e", "on run argv", "-e", "repeat with p in argv",
        "-e", 'tell application "Finder" to delete (POSIX file (p as text) as alias)', "-e", "end repeat", "-e", "end run", ...fresh])
      : await exec("powershell", ["-NoProfile", "-Command", "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName Microsoft.VisualBasic; " +
        `foreach ($p in ${powershellJson(fresh)}) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }`]);
    if (r.code !== 0) throw new Error(r.stderr || "Cannot move the new files to the trash");
  }
}
const firstLine = e => String(e?.message ?? e).trim().split(/\r?\n/)[0];

// Right-click menu: the file, then each folder above it, with how many changes each holds.
class DiscardMenu {
  constructor(target) { this.target = target; }

  render() {
    const t = theme(), { path, files } = this.target, parts = path.split("/");
    const scopes = [{ label: "Discard changes", files: files.filter(f => f.path === path) }];
    for (let i = parts.length - 1; i > 0; i--) {
      const folder = parts.slice(0, i).join("/") + "/", inside = files.filter(f => f.path.startsWith(folder));
      scopes.push({ label: `Discard ${inside.length} change${inside.length === 1 ? "" : "s"} in ${folder}`, files: inside });
    }
    return v_flex().id("discard-menu").w_full().min_h(0).p(5).bg(t.popover).text_size(12.8).children(scopes.map((s, i) =>
      h_flex().id(`dm-${i}`).h(31).px(8).gap(9).rounded(7).items_center().cursor_pointer().text_color(t.foreground).hover(st => st.bg(t.hover))
        .on_click(() => {
          closeOverlay(props().overlay);
          openOverlay({ mod: "fathom-changes", kind: "dialog", width: 440, props: { discard: { ...this.target, label: s.label, files: s.files } } });
        })
        .child(svg("mods/workspace-chrome/x.svg").size(14).flex_none().text_color(t.muted)).child(div().flex_1().min_w(0).truncate().child(s.label))));
  }
}

class DiscardDialog {
  constructor(target) { this.target = target; }

  run(cx) {
    const { root, on, files } = this.target;
    this.busy = true; this.error = null; cx.notify();
    cx.spawn(async cx => {
      try { await discard(root, on, files); setShared("fathom-changes.changed", Date.now()); closeOverlay(props().overlay); }
      catch (e) { this.busy = false; this.error = firstLine(e); cx.notify(); }
    });
  }

  render() {
    const t = theme(), { label, files } = this.target, fresh = files.filter(isNew).length;
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.ansi1 : t.input).bg(primary ? t.ansi1 : t.raised)
      .text_color(primary ? t.background : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover(s => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("discard").w_full().min_h(0).p(18).gap(10).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(15).font_semibold().child(`${label}?`))
      .child(v_flex().max_h(160).id("discard-files").overflow_y_scrollbar().text_size(12).text_color(t.muted)
        .children(files.slice(0, 50).map(f => div().truncate().child(`${isNew(f) ? "new  " : ""}${f.path}`)))
        .when(files.length > 50, el => el.child(div().text_color(t.dim).child(`and ${files.length - 50} more`))))
      .child(div().text_size(11.5).text_color(t.dim).child(fresh
        ? `Changes to tracked files can't be undone. ${fresh} new file${fresh === 1 ? "" : "s"} go${fresh === 1 ? "es" : ""} to the trash.`
        : "This can't be undone."))
      .when(Boolean(this.error), el => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
      .child(h_flex().pt(10).gap(8).justify_end()
        .child(button("dd-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
        .child(button("dd-discard", this.busy ? "Discarding…" : "Discard", true, (_e, cx) => { if (!this.busy) this.run(cx); })));
  }
}

export default class MyChanges extends Changes {
  init(p, cx) {
    const pr = props();
    if (pr?.menu) { this.popup = new DiscardMenu(pr.menu); return; }
    if (pr?.discard) { this.popup = new DiscardDialog(pr.discard); return; }
    this.changedAt = shared("fathom-changes.changed");
    this.xy = new Map(); this.folded = new Set(); this.listHeight = shared("fathom-changes.list-height");
    super.init(p, cx);
  }

  rightClick(f) {
    return (_e, cx) => {
      cx.stop_propagation();
      openOverlay({ mod: "fathom-changes", kind: "popup", width: 280, props: { menu: { root: this.root, on: this.on, path: f.path, files: this.files.map(({ path, fresh, status }) => ({ path, fresh, status })) } } });
    };
  }

  // Each path's two porcelain columns (index, worktree), from the scan this.files came from.
  staging() {
    const scan = this.root ? scans.get(JSON.stringify([this.on, this.root])) : null;
    const text = scan?.status?.code === 0 ? scan.status.stdout : null;
    if (text !== null && text !== this.statusText) {
      this.statusText = text;
      this.xy = new Map(text.split("\0").filter(Boolean).map(e => [e.slice(3), e.slice(0, 2)]));
    }
    return this.xy;
  }

  // The branch and how far it is from its upstream, read again after each status scan.
  readBranch(cx) {
    const k = JSON.stringify([this.on, this.root, this.context?.lastStatus]);
    if (!this.root || k === this.branchKey) return;
    this.branchKey = k;
    const root = this.root, on = this.on;
    cx.spawn(async cx => {
      const git = args => exec("git", [...READ, ...args], { cwd: root, on }).catch(() => null);
      const head = await git(["rev-parse", "--abbrev-ref", "HEAD"]);
      const ab = await git(["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]);
      if (this.branchKey !== k) return;
      const [ahead, behind] = ab?.code === 0 ? ab.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      this.branch = head?.code === 0 ? { name: head.stdout.trim(), ahead, behind } : null;
      cx.notify();
    });
  }

  // git add (deletions included) or its undo; a repository with no commit yet unstages with rm --cached.
  stage(paths, add, cx) {
    if (!this.root || this.busy || !paths.length) return;
    const root = this.root, on = this.on, context = this.context;
    const args = add ? ["add", "-A", "--", ...paths] : this.hasHead ? ["reset", "-q", "HEAD", "--", ...paths] : ["rm", "--cached", "-r", "-q", "--", ...paths];
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const r = await exec("git", args, { cwd: root, on });
        if (r.code !== 0) throw new Error(r.stderr || r.stdout);
      } catch (e) { if (this.current(context)) this.note = `${add ? "Stage" : "Unstage"} failed: ${firstLine(e)}`; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  // With files staged, only they are committed; with none, everything is, as base.js does.
  commit(cx) {
    if (![...this.staging().values()].some(xy => !" ?".includes(xy[0]))) return super.commit(cx);
    if (!this.message.trim() || !this.root || this.busy || this.loading) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        const r = await exec("git", ["commit", "-m", message], { cwd: root, on });
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  row(f, staged, depth, t) {
    const name = f.path.slice(f.path.lastIndexOf("/") + 1), id = `${staged ? "s" : "w"}-${f.path}`;
    const letter = staged ? f.index : f.status;
    return h_flex().id(`change-${id}`).h(28).flex_none().pl(27 + depth * 16).pr(4).gap(8).items_center().rounded(7).cursor_pointer().when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.path, cx))
      .on_mouse_down("right", this.rightClick(f))
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(!staged && f.add > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${f.add}`)))
      .when(!staged && f.del > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${f.del}`)))
      .child(div().w(12).flex_none().text_center().text_size(11).text_color(letter === "A" ? t.ansi2 : letter === "D" || letter === "U" ? t.ansi1 : t.blocked).child(letter))
      .child(this.stageButton(`sb-${id}`, staged, [f.path], t));
  }

  stageButton(id, staged, paths, t) {
    return div().id(id).p(4).rounded(5).flex_none().text_color(t.dim).hover(s => s.bg(t.raised).text_color(t.foreground)).cursor_pointer()
      .on_click((_e, cx) => { cx.stop_propagation(); this.stage(paths, !staged, cx); })
      .child(svg(`mods/workspace-chrome/${staged ? "minus" : "plus"}.svg`).size(13));
  }

  // Opens or closes a group ("s" or "w") or a folder in one ("s:src/lib"); everything starts open.
  fold(id, cx) {
    if (!this.folded.delete(id)) this.folded.add(id);
    cx.notify();
  }

  chevron(open, t) {
    return svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim);
  }

  group(label, files, staged, t) {
    const id = staged ? "s" : "w", open = !this.folded.has(id);
    return h_flex().id(`group-${label}`).h(28).flex_none().pl(8).pr(4).gap(6).items_center().rounded(7).text_size(11).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => this.fold(id, cx))
      .child(this.chevron(open, t))
      .child(div().font_semibold().child(label)).child(div().text_color(t.dim).child(String(files.length))).child(div().flex_1())
      .child(h_flex().id(`all-${label}`).gap(4).px(6).h(22).items_center().rounded(5).text_color(t.dim).cursor_pointer().hover(s => s.bg(t.raised).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.stage(files.map(f => f.path), !staged, cx); })
        .child(svg(`mods/workspace-chrome/${staged ? "minus" : "plus"}.svg`).size(12)).child(staged ? "Unstage all" : "Stage all"));
  }

  // The group's rows: its header, then its files as a tree. A folder holding only one folder shares
  // its row ("src/lib"), as in VS Code. Folders come first, each list by name.
  groupRows(label, files, staged, t) {
    const id = staged ? "s" : "w", out = [this.group(label, files, staged, t)];
    if (this.folded.has(id)) return out;
    const tree = { dirs: new Map(), files: [] };
    for (const f of files) {
      let node = tree;
      for (const part of f.path.split("/").slice(0, -1)) {
        if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
        node = node.dirs.get(part);
      }
      node.files.push(f);
    }
    const under = node => [...node.files, ...[...node.dirs.values()].flatMap(under)];
    const walk = (node, prefix, depth) => {
      for (let [name, child] of [...node.dirs].sort(([a], [b]) => a.localeCompare(b))) {
        while (!child.files.length && child.dirs.size === 1) { const [only, next] = [...child.dirs][0]; name += `/${only}`; child = next; }
        const path = prefix ? `${prefix}/${name}` : name, fid = `${id}:${path}`, open = !this.folded.has(fid), inside = under(child);
        out.push(h_flex().id(`dir-${fid}`).h(28).flex_none().pl(8 + depth * 16).pr(4).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => this.fold(fid, cx))
          .child(this.chevron(open, t))
          .child(svg("mods/files/folder.svg").size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(String(inside.length)))
          .child(this.stageButton(`sb-${fid}`, staged, inside.map(f => f.path), t)));
        if (open) walk(child, path, depth + 1);
      }
      for (const f of [...node.files].sort((a, b) => a.path.localeCompare(b.path))) out.push(this.row(f, staged, depth, t));
    };
    walk(tree, "", 0);
    return out;
  }

  // One line in the middle of an empty panel, the folder under it.
  empty(t, text, detail) {
    return v_flex().flex_1().min_h(0).items_center().justify_center().gap(6).px(20)
      .child(div().text_color(t.muted).child(text))
      .when(Boolean(detail), el => el.child(div().max_w_full().truncate().text_size(11).text_color(t.dim).child(detail)));
  }

  // Started from a copy of base.js render(); the header, groups, stage buttons, empty states, popup,
  // reload and on_mouse_down("right") are the changes.
  render(cx) {
    if (this.popup) return this.popup.render(cx);
    if (shared("fathom-changes.changed") !== this.changedAt) { this.changedAt = shared("fathom-changes.changed"); this.refresh(cx); }
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    this.readBranch(cx);
    const t = theme(), size = settings().font_size, add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const xy = this.staging(), staged = [], unstaged = [];
    for (const f of this.files) {
      const [x, y] = xy.get(f.path) ?? "  ";
      if (x !== " " && x !== "?" && f.status !== "U") staged.push({ ...f, index: x === "D" ? "D" : x === "A" ? "A" : "M" });
      if (y !== " " || x === "?" || f.status === "U" || !xy.has(f.path)) unstaged.push(f);
    }
    const enabled = Boolean(this.message.trim() && this.root && this.files.length && !this.busy && !this.loading);
    const folder = location().cwd, b = this.root ? this.branch : null;
    const list = [...(staged.length ? this.groupRows("Staged", staged, true, t) : []), ...(unstaged.length ? this.groupRows("Changes", unstaged, false, t) : [])];
    const panel = v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child("Changes"))
        .when(Boolean(b), el => el.child(h_flex().min_w(0).gap(5).items_center().text_size(11).text_color(t.muted)
          .child(svg("mods/workspace-chrome/git-branch.svg").size(12).flex_none().text_color(t.dim))
          .child(div().min_w(0).truncate().child(b.name))
          .when(b.ahead > 0, el => el.child(div().flex_none().text_color(t.foreground).child(`↑${b.ahead}`)))
          .when(b.behind > 0, el => el.child(div().flex_none().text_color(t.foreground).child(`↓${b.behind}`)))))
        .child(div().flex_1())
        .when(add > 0, el => el.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${add}`)))
        .when(del > 0, el => el.child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${del}`))));
    if (!this.files.length) {
      const text = !folder ? "No folder" : this.error === "Not a git repository" ? "Not a Git repository"
        : this.error ? firstLine(this.error) : this.loading || !this.root ? "Loading changes…" : "No changes";
      return panel.child(this.empty(t, text, text === "No changes" || text === "No folder" ? null : folder))
        .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)));
    }
    const zoom = Number(settings().zoom) || 1;
    return panel
      .on_size_change((size) => { this.panelPx = size.height; })
      // The split between the list and the diff follows a left drag anywhere in the window.
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") { this.drag = null; return; }
        const most = Math.max(68, ((this.panelPx ?? 0) - 160 * zoom) / zoom);
        this.listHeight = Math.min(most, Math.max(68, (this.drag.px + e.position.y - this.drag.y) / zoom));
        cx.notify();
      })
      .on_window_mouse_up("left", () => { if (this.drag) { this.drag = null; setShared("fathom-changes.list-height", this.listHeight); } })
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().id("changes-list-box").relative().on_size_change((size) => { this.listPx = size.height; })
        .when(this.listHeight > 0, el => el.h(this.listHeight).flex_none())
        .when(!(this.listHeight > 0), el => el.flex_1().min_h(44).max_h(list.length * 28 + 12))
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).children(list))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      // Drag to set the list's height; a double-click gives it back its own.
      .child(div().id("changes-split").h(7).flex_none().flex().flex_col().justify_center().cursor_row_resize().hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          if (e.click_count === 2) { this.drag = null; this.listHeight = null; setShared("fathom-changes.list-height", null); cx.notify(); return; }
          this.drag = { y: e.position.y, px: this.listPx ?? 0 };
        })
        .child(div().h(1).w_full().bg(t.border)))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full().child(v_virtual_list("changes-diff", this.rows.length, rowHeight(size), (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("Select a file to view its changes"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().flex_none().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx))
          .child(this.busy ? "Working…" : staged.length ? `Commit ${staged.length}` : "Commit all")));
  }
}
