// Herdr's Changes panel, plus a right-click menu on each file to discard its changes, or every
// change in one of the folders above it. Works for this computer and remote spaces.
//
// base.js is an unchanged copy of Herdr's shipped mods/changes/main.js (herdr-app, Apache License
// 2.0), since mods can only import from their own folder. Everything here extends it; only render() is a copy, marked below.
import Changes from "./base.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, theme, settings, props, openOverlay, closeOverlay, shared, setShared, spaces, panes, focused, window } from "herdr";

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
    super.init(p, cx);
  }

  rightClick(f) {
    return (_e, cx) => {
      cx.stop_propagation();
      openOverlay({ mod: "fathom-changes", kind: "popup", width: 280, props: { menu: { root: this.root, on: this.on, path: f.path, files: this.files.map(({ path, fresh, status }) => ({ path, fresh, status })) } } });
    };
  }

  // Copied from base.js render(); the popup, reload and on_mouse_down("right") lines are the additions.
  render(cx) {
    if (this.popup) return this.popup.render(cx);
    if (shared("fathom-changes.changed") !== this.changedAt) { this.changedAt = shared("fathom-changes.changed"); this.refresh(cx); }
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), size = settings().font_size, add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    return v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).max_h(this.files.length * 28 + 12).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).children(this.files.map((f) => {
        const parts = f.path.split("/"), name = parts.pop();
        return h_flex().id(`change-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.path, cx))
          .on_mouse_down("right", this.rightClick(f))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full().child(v_virtual_list("changes-diff", this.rows.length, rowHeight(size), (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("Select a file to view its changes"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : "Commit")));
  }
}
