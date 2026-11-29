// Herdr's Files panel, plus: a filter box that finds files by name in the whole folder, a dot on
// folders that hold changes, a button that closes every folder, drop files from the file manager
// to copy them in, and a right-click menu (Rename, Copy path, Show in Explorer/Finder/folder,
// Download, Move to trash). Works for this computer (Windows, macOS, Linux) and remote spaces.
//
// base.js is an unchanged copy of Herdr's shipped mods/files/main.js (herdr-app, Apache License
// 2.0), since mods can only import from their own folder. Everything here extends it; rows() and
// render() are copies, marked below.
import Files from "./base.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Editor } from "gpui-base";
import { exec, hc, home, focused, panes, spaces, terminals, notify, props, openOverlay, closeOverlay, shared, setShared, settings, theme, window } from "herdr";
import { randomUUID } from "crypto";

// Windows' own tar (bsdtar): Git's GNU tar, often earlier on PATH, reads "C:" as a remote host.
const isWindows = () => window()?.platform === "windows";
const TAR = () => isWindows() ? "C:\\Windows\\System32\\tar.exe" : "tar";
const TOTAL = 5000; // as in base.js
// Copied from base.js, which doesn't export them: the folder the panel shows, as a key.
function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
// The filter reads at most SEARCHED paths and shows the first MATCHES.
const SEARCHED = 40000, MATCHES = 200;
// A scratch path on this computer, and its removal.
const scratch = name => isWindows() ? `${home()}\\AppData\\Local\\Temp\\${name}` : `/tmp/${name}`;
const removeHere = path => (isWindows()
  ? exec("powershell", ["-NoProfile", "-Command", `Remove-Item -LiteralPath '${path.replace(/'/g, "''")}' -Recurse -Force -ErrorAction SilentlyContinue`])
  : exec("rm", ["-rf", "--", path])).catch(() => {});

// A PowerShell expression giving back `value`: UTF-16 code units as hex carry any path through
// -Command without quoting. Plain JS: this runtime's Buffer returns "" for toString("base64").
function powershellJson(value) {
  const text = JSON.stringify(value);
  let hex = "";
  for (let k = 0; k < text.length; k++) hex += text.charCodeAt(k).toString(16).padStart(4, "0");
  return `(-join ('${hex}' -split '(.{4})' -ne '' | ForEach-Object { [char][Convert]::ToUInt16($_, 16) }) | ConvertFrom-Json)`;
}

// A taken name gets " (1)", " (2)", ... before a file's extension, as Explorer does.
// Limit: exec stops after 30 s, so a drop that takes longer to copy or send fails partway.
// Past that, run the copy in a terminal (hc run) and wait for it instead.
// The same in sh, for macOS and Linux: $1 the destination, then the paths.
const COPY = 'dest=$1; shift; for p; do name=${p%/}; name=${name##*/}; base=$name; ext=; ' +
  'if [ ! -d "$p" ]; then case $name in ?*.*) base=${name%.*}; ext=.${name##*.} ;; esac; fi; ' +
  'target=$name; n=0; while [ -e "$dest/$target" ] || [ -L "$dest/$target" ]; do n=$((n+1)); target="$base ($n)$ext"; done; ' +
  'cp -R -- "$p" "$dest/$target" && printf "%s\\0" "$target"; done';

async function copyHere(paths, dest) {
  if (!isWindows()) {
    const r = await exec("sh", ["-c", COPY, "copy", dest, ...paths]);
    if (r.code !== 0) throw new Error(r.stderr || "Cannot copy the files");
    return r.stdout.split("\0").filter(Boolean);
  }
  const script = "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); " +
    `$j = ${powershellJson({ paths, dest })}; ` +
    "ConvertTo-Json -Compress -InputObject @(foreach ($p in $j.paths) { $i = Get-Item -LiteralPath $p -Force; " +
    "$plain = $i.PSIsContainer -or -not $i.BaseName; $base = if ($plain) { $i.Name } else { $i.BaseName }; $ext = if ($plain) { '' } else { $i.Extension }; " +
    "$name = $i.Name; $n = 0; while (Test-Path -LiteralPath (Join-Path $j.dest $name)) { $n++; $name = \"$base ($n)$ext\" }; " +
    "Copy-Item -LiteralPath $p -Destination (Join-Path $j.dest $name) -Recurse -Force; $name })";
  const r = await exec("powershell", ["-NoProfile", "-Command", script]);
  if (r.code !== 0) throw new Error(r.stderr || "Cannot copy the files");
  return JSON.parse(r.stdout || "[]");
}

// To the trash, never deleted for good: the freedesktop trash (gio) on another machine and on Linux,
// the Finder's on macOS, the Recycle Bin on Windows.
async function trash(path, on) {
  const r = on || window()?.platform === "linux" ? await exec("gio", ["trash", "--", path], on ? { on } : {})
    : !isWindows() ? await exec("osascript", ["-e", "on run argv", "-e", 'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)', "-e", "end run", path])
    : await exec("powershell", ["-NoProfile", "-Command", "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName Microsoft.VisualBasic; " +
      `$p = ${powershellJson(path)}; $f = [Microsoft.VisualBasic.FileIO.FileSystem]; ` +
      "if (Test-Path -LiteralPath $p -PathType Container) { $f::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } else { $f::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }"]);
  if (r.code !== 0) throw new Error(r.stderr || "Cannot move it to the trash");
}

// Unpacks beside the destination, then renames into place the same way as copyHere.
const UNPACK = 'tar_file=$1; dest=$2; tmp=$(mktemp -d "$dest/.herdr-drop.XXXXXX") || exit 1; ' +
  'tar -xf "$tar_file" -C "$tmp"; code=$?; rm -f "$tar_file"; [ "$code" = 0 ] || { rm -rf "$tmp"; exit 1; }; ' +
  'for src in "$tmp"/* "$tmp"/.[!.]* "$tmp"/..?*; do [ -e "$src" ] || [ -L "$src" ] || continue; name=${src##*/}; ' +
  'base=$name; ext=; if [ ! -d "$src" ]; then case $name in ?*.*) base=${name%.*}; ext=.${name##*.} ;; esac; fi; ' +
  'target=$name; n=0; while [ -e "$dest/$target" ] || [ -L "$dest/$target" ]; do n=$((n+1)); target="$base ($n)$ext"; done; ' +
  'mv "$src" "$dest/$target" && printf "%s\\0" "$target"; done; rmdir "$tmp"';

async function copyThere(paths, dest, on) {
  const f = focused();
  const terminal = f?.terminal?.startsWith(`${on}/`) ? f.terminal
    : terminals().find(t => t.address?.startsWith(`${on}/`) && t.state === "live")?.address;
  if (!terminal) throw new Error(`No terminal on ${on} to send the files through`);
  const tar = scratch(`herdr-drop-${randomUUID()}.tar`), args = ["-cf", tar];
  for (const p of paths) {
    const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/")), parent = p.slice(0, i);
    // A bare "C:" would mean that drive's current folder, not its root.
    args.push("-C", parent.endsWith(":") ? `${parent}\\` : parent, p.slice(i + 1));
  }
  try {
    const packed = await exec(TAR(), args);
    if (packed.code !== 0) throw new Error(packed.stderr || "Cannot pack the files");
    const sent = await hc(["put", terminal, tar, "--json"]);
    if (sent.code !== 0) throw new Error(sent.stderr || "Cannot send the files");
    const r = await exec("sh", ["-c", UNPACK, "drop", JSON.parse(sent.stdout).path, dest], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot unpack the files");
    return r.stdout.split("\0").filter(Boolean);
  } finally {
    await removeHere(tar);
  }
}

// The Downloads folder, wherever the person moved it.
async function downloadsFolder() {
  if (!isWindows()) {
    const r = await exec("sh", ["-c", 'd=$(xdg-user-dir DOWNLOAD 2>/dev/null); { [ -n "$d" ] && [ "$d" != "$HOME" ]; } || d="$HOME/Downloads"; mkdir -p "$d" && printf %s "$d"']);
    if (r.code !== 0 || !r.stdout) throw new Error(r.stderr || "Cannot find the Downloads folder");
    return r.stdout;
  }
  const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path"]);
  if (r.code !== 0 || !r.stdout.trim()) throw new Error(r.stderr || "Cannot find the Downloads folder");
  return r.stdout.trim();
}

// Packs the remote path (stdin: Windows PowerShell 5.1 puts a byte-order mark before it, and an
// absolute path starts at its first "/"). pax records names as UTF-8, which Windows' tar reads right.
const FETCH = 'IFS= read -r p; p="/${p#*/}"; cd -- "$(dirname -- "$p")" && tar --format=pax -cf - -- "$(basename -- "$p")"';

// Brings a file or folder from another machine into `dir` here and returns its local path.
// exec() decodes output as text, so PowerShell starts hc itself and streams its stdout to a file.
async function fetchThere(path, on, dir) {
  if (!isWindows()) {
    // sh passes the bytes through untouched, so the archive goes straight into tar.
    const r = await exec("sh", ["-c", 'mkdir -p "$3" && printf "%s\\n" "$1" | hc exec -i --on "$2" sh -c "$4" | tar -xf - -C "$3"', "fetch", path, on, dir, FETCH]);
    if (r.code !== 0) throw new Error(r.stderr || "Cannot fetch it");
    return `${dir}/${path.split("/").pop()}`;
  }
  const job = { path, dir, args: `exec -i --on "${on}" sh -c "${FETCH.replace(/"/g, '\\"')}"` };
  const r = await exec("powershell", ["-NoProfile", "-Command", "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); " +
    `$j = ${powershellJson(job)}; New-Item -ItemType Directory -Force $j.dir | Out-Null; $tar = Join-Path $j.dir 'fetch.tar'; ` +
    "$psi = New-Object System.Diagnostics.ProcessStartInfo 'hc'; $psi.Arguments = $j.args; $psi.UseShellExecute = $false; " +
    "$psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; " +
    "$p = [Diagnostics.Process]::Start($psi); $err = $p.StandardError.ReadToEndAsync(); " +
    "$b = [System.Text.UTF8Encoding]::new($false).GetBytes($j.path + \"`n\"); $p.StandardInput.BaseStream.Write($b, 0, $b.Length); $p.StandardInput.Close(); " +
    "$f = [IO.File]::Create($tar); $p.StandardOutput.BaseStream.CopyTo($f); $f.Close(); $p.WaitForExit(); " +
    "if ($p.ExitCode) { throw $err.Result }; & \"$env:SystemRoot\\System32\\tar.exe\" -xf $tar -C $j.dir; if ($LASTEXITCODE) { throw 'Cannot unpack it' }; Remove-Item -LiteralPath $tar"]);
  if (r.code !== 0) throw new Error(r.stderr || "Cannot fetch it");
  return `${dir}\\${path.split("/").pop()}`;
}

// Copies into Downloads, numbered like a drop when the name is taken. Returns the name it got.
async function download(path, on) {
  const dest = await downloadsFolder();
  if (!on) return (await copyHere([path], dest))[0];
  const tmp = scratch(`herdr-download-${randomUUID()}`);
  try { return (await copyHere([await fetchThere(path, on, tmp)], dest))[0]; }
  finally { await removeHere(tmp); }
}

// Renames within its folder; a taken name is refused, never replaced.
async function renameEntry(dir, from, to, on) {
  const r = on || !isWindows() ? await exec("sh", ["-c", 'if [ -e "$2" ] || [ -L "$2" ]; then echo "$2 already exists" >&2; exit 1; fi; mv -- "$1" "$2"', "rename", `${dir}/${from}`, `${dir}/${to}`], on ? { on } : {})
    : await exec("powershell", ["-NoProfile", "-Command", "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); " +
      `$j = ${powershellJson({ path: `${dir}/${from}`, to })}; Rename-Item -LiteralPath $j.path -NewName $j.to`]);
  if (r.code !== 0) throw new Error(r.stderr || "Cannot rename it");
}

// The menu and the rename dialog are this mod opened as an overlay; this tells the panels to reload.
const changed = (root, path) => setShared("fathom-files.changed", { at: Date.now(), root, path });
const firstLine = e => String(e?.message ?? e).trim().split(/\r?\n/)[0];

class FileMenu {
  constructor(target) { this.target = target; }

  trash(cx) {
    const { root, on, path } = this.target;
    this.busy = true; cx.notify();
    cx.spawn(async () => {
      try { await trash(`${root}/${path}`, on); changed(root, path); }
      catch (e) { notify({ title: `Cannot delete ${path.split("/").pop()}`, body: firstLine(e), level: "error" }); }
      closeOverlay(props().overlay);
    });
  }

  download(full, cx) {
    const { on, path } = this.target, name = path.split("/").pop();
    this.busy = "download"; cx.notify();
    cx.spawn(async () => {
      try { notify({ title: `Downloaded ${await download(full, on)}`, body: "To your Downloads folder", level: "success" }); }
      catch (e) { notify({ title: `Cannot download ${name}`, body: firstLine(e), level: "error" }); }
      closeOverlay(props().overlay);
    });
  }

  render() {
    const t = theme(), { root, on, path } = this.target;
    const platform = window()?.platform, local = !on;
    const full = local && platform === "windows" ? `${root}\\${path.replace(/\//g, "\\")}` : `${root}/${path}`;
    // Where the file manager shows it: selected in Explorer and the Finder, its folder elsewhere.
    const reveal = platform === "windows" ? ["Show in Explorer", "explorer.exe", [`/select,${full}`]]
      : platform === "macos" ? ["Show in Finder", "open", ["-R", full]]
      : ["Show in folder", "xdg-open", [full.slice(0, full.lastIndexOf("/")) || "/"]];
    const item = (id, icon, label, action) => h_flex().id(`fm-${id}`).h(31).px(8).gap(9).rounded(7).items_center().cursor_pointer()
      .text_color(this.busy ? t.dim : t.foreground).hover(s => s.bg(t.hover)).on_click((_e, cx) => { if (!this.busy) action(cx); })
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none().text_color(t.muted)).child(div().flex_1().child(label));
    return v_flex().id("file-menu").w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .child(item("rename", "square-pen", "Rename", () => { closeOverlay(props().overlay); openOverlay({ mod: "fathom-files", kind: "dialog", width: 420, props: { rename: this.target } }); }))
      .child(item("copy-path", "file-text", "Copy path", cx => { cx.write_to_clipboard(full); closeOverlay(props().overlay); }))
      .when(local, el => el.child(item("reveal", "folder", reveal[0], () => { exec(reveal[1], reveal[2]).catch(() => {}); closeOverlay(props().overlay); })))
      .child(item("download", "archive", this.busy === "download" ? "Downloading…" : "Download", cx => this.download(full, cx)))
      .child(div().mx(7).my(4).h(1).bg(t.border))
      .child(item("trash", "x", this.busy ? "Moving to trash…" : "Move to trash", cx => this.trash(cx)));
  }
}

class RenameDialog {
  constructor(target, cx) {
    this.target = target;
    const name = target.path.split("/").pop(), dot = target.dir ? -1 : name.lastIndexOf(".");
    this.input = InputState.new({ value: name });
    // The name without its extension is selected, as in Explorer.
    this.input.set_selected_range({ start: 0, end: dot > 0 ? dot : name.length });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  submit(cx) {
    const { root, on, path } = this.target, name = this.input.value(), old = path.split("/").pop();
    if (!name.trim() || name === old) return closeOverlay(props().overlay);
    if (/[\\/]/.test(name)) { this.error = "A name can't contain / or \\"; return cx.notify(); }
    const dir = path.includes("/") ? `${root}/${path.slice(0, path.lastIndexOf("/"))}` : root;
    cx.spawn(async cx => {
      try { await renameEntry(dir, old, name, on); changed(root, path); closeOverlay(props().overlay); }
      catch (e) { this.error = firstLine(e); cx.notify(); }
    });
  }

  render() {
    const t = theme();
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover(s => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("rename").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(15).font_semibold().child("Rename"))
      .child(Input.new(this.input).mt(14).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .when(Boolean(this.error), el => el.child(div().pt(6).text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(h_flex().pt(20).gap(8).justify_end()
        .child(button("rn-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
        .child(button("rn-save", "Rename", true, (_e, cx) => this.submit(cx))));
  }
}

export default class MyFiles extends Files {
  init(p, cx) {
    const pr = props();
    if (pr?.menu) { this.popup = new FileMenu(pr.menu); return; }
    if (pr?.rename) { this.popup = new RenameDialog(pr.rename, cx); return; }
    this.changedAt = shared("fathom-files.changed")?.at;
    this.query = "";
    this.filter = InputState.new({ placeholder: "Filter files" });
    this.filter.on("change", (_e, cx) => { this.query = this.filter.value(); cx.notify(); });
    this.filter.on("submit", (_e, cx) => { const first = this.matches()[0]; if (first) this.show(first, cx); });
    super.init(p, cx);
  }

  // Every file under the folder, for the filter: Git's list (tracked and untracked, ignored files
  // left out) in a repository, else the files of the folders open in the tree. Read again after
  // each refresh of the tree while a filter is typed.
  search(cx) {
    const context = this.context, root = this.root, on = this.on;
    this.searched = this.marks;
    if (!root) return;
    cx.spawn(async cx => {
      const r = await exec("git", ["--no-optional-locks", "ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, on }).catch(() => null);
      if (!this.current(context)) return;
      this.inGit = r?.code === 0;
      this.paths = this.inGit ? r.stdout.split("\0").filter(Boolean).slice(0, SEARCHED) : this.loaded();
      cx.notify();
    });
  }

  loaded() {
    const out = [];
    const walk = prefix => {
      for (const e of this.entries.get(prefix) ?? []) {
        const path = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.dir) walk(path); else out.push(path);
      }
    };
    walk("");
    return out;
  }

  // Paths containing the filter, ignoring case; those whose name contains it come first.
  matches() {
    const q = this.query.trim().toLowerCase();
    if (!q || !this.paths) return [];
    const hits = this.paths.filter(p => p.toLowerCase().includes(q));
    const named = hits.filter(p => p.slice(p.lastIndexOf("/") + 1).toLowerCase().includes(q));
    return [...named, ...hits.filter(p => !named.includes(p))].slice(0, MATCHES);
  }

  // Git keys its marks by "C:/..." paths, while a Windows folder here reads "C:\...".
  base() { return this.root?.replaceAll("\\", "/"); }
  mark(path) { return this.marks[`${this.base()}/${path}`]; }

  // Folders holding a changed file, from the Git marks.
  changedFolders() {
    if (this.foldersFor !== this.marks) {
      this.foldersFor = this.marks;
      this.changed = new Set();
      const prefix = `${this.base()}/`;
      for (const mark of Object.keys(this.marks)) {
        if (!mark.startsWith(prefix)) continue;
        const parts = mark.slice(prefix.length).split("/");
        for (let i = 1; i < parts.length; i++) this.changed.add(parts.slice(0, i).join("/"));
      }
    }
    return this.changed;
  }

  collapse(cx) {
    this.folders.clear();
    for (const path of [...this.entries.keys()]) if (path) this.entries.delete(path);
    cx.notify();
  }

  menu(path, dir) {
    return (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "fathom-files", kind: "popup", width: 210, props: { menu: { root: this.root, on: this.on, path, dir } } }); };
  }

  drop(paths, folder, cx) {
    const { root, on } = this;
    if (!root || !paths.length) return;
    const dest = folder ? `${root}/${folder}` : root;
    cx.spawn(async cx => {
      try {
        const names = on ? await copyThere(paths, dest, on) : await copyHere(paths, dest);
        notify({ title: `Copied ${names.length} item${names.length === 1 ? "" : "s"}`, body: names.join(", "), level: "success" });
      } catch (e) { notify({ title: "Copy failed", body: String(e?.message ?? e), level: "error" }); }
      this.refresh(cx);
    });
  }

  markColor(mark, t) { return mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked; }

  // Copied from base.js rows(); the right-click, folder drop and changed-folder dot lines are the additions.
  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    const changed = this.changedFolders();
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.mark(path);
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .on_mouse_down("right", this.menu(path, entry.dir))
        .when(entry.dir, el => el.on_drop((e, cx) => { cx.stop_propagation(); this.drop(e.paths, path, cx); }))
        .child(entry.dir ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(this.markColor(mark, t)).child(mark)))
        .when(entry.dir && !mark && changed.has(path), el => el.child(div().size(6).mr(3).flex_none().rounded_full().bg(t.blocked))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  // The filter's matches, one row each: name, then its folder.
  hits(t) {
    return this.matches().map(path => {
      const i = path.lastIndexOf("/"), mark = this.mark(path);
      return h_flex().id(`hit-${path}`).h(28).flex_none().px(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => this.show(path, cx))
        .on_mouse_down("right", this.menu(path, false))
        .child(svg("mods/files/file.svg").size(14).flex_none().text_color(t.muted))
        .child(h_flex().flex_1().min_w(0).child(div().max_w(240).min_w(0).flex_none().truncate().child(path.slice(i + 1)))
          .child(div().pl(6).min_w(0).text_size(11).text_color(t.dim).truncate().child(i < 0 ? "" : path.slice(0, i))))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(this.markColor(mark, t)).child(mark)));
    });
  }

  // Copied from base.js render(); the popup, reload, filter, collapse button and drop are the additions.
  render(cx) {
    if (this.popup) return this.popup.render(cx);
    const change = shared("fathom-files.changed");
    if (change && change.at !== this.changedAt) {
      this.changedAt = change.at;
      // A renamed or trashed folder that was open: close it, or reloading it fails.
      if (change.root === this.root && this.folders.has(change.path)) this.toggle(change.path, cx);
      this.refresh(cx);
    }
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), font = this.code ? settings() : null, filtering = Boolean(this.query.trim());
    if (filtering && this.searched !== this.marks) this.search(cx);
    const hits = filtering ? this.hits(t) : [];
    return v_flex().id("files").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_drop((e, cx) => this.drop(e.paths, "", cx))
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child(div().font_semibold().child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? ""))
        .when(!this.file && this.folders.size > 0 && !filtering, el => el.child(div().id("files-collapse").px(6).h(22).flex().flex_none().items_center().rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.raised).text_color(t.foreground)).on_click((_e, cx) => this.collapse(cx)).child("Collapse all"))))
      .when(!this.file, el => el.child(h_flex().id("files-filter").h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
          .on_key_down((e, cx) => { if (e.key === "escape" && filtering) { this.filter.set_value(""); this.query = ""; cx.stop_propagation(); cx.notify(); } })
          .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
          .child(div().flex_1().min_w(0).h_full().flex().items_center().cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.filter).h_full().w_full().text_size(12).text_color(t.foreground)))
          .when(filtering, el => el.child(div().id("files-clear").p(4).rounded(5).flex_none().text_color(t.dim).cursor_pointer().hover(s => s.bg(t.raised).text_color(t.foreground))
            .on_click((_e, cx) => { this.filter.set_value(""); this.query = ""; cx.notify(); }).child(svg("mods/workspace-chrome/x.svg").size(13)))))
        .child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6)
          .when(filtering, el => el.children(hits)
            .when(!hits.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.paths ? "No matching files" : "Searching…")))
            .when(Boolean(this.paths) && !this.inGit, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("Not a Git repository: only open folders are searched")))
            .when(hits.length >= MATCHES, el => el.child(div().p(8).text_size(11).text_color(t.dim).child(`Showing the first ${MATCHES} matches`))))
          .when(!filtering, el => el.children(this.rows("", 0, [], t))
            .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
            .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total"))))))
      .when(Boolean(this.file), el => el.child(this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
