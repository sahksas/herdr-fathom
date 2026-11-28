// Herdr's Files panel, plus: drop files from the file manager to copy them in, and a right-click
// menu (Rename, Copy path, Show in Explorer/Finder/folder, Download, Move to trash). Works for this
// computer (Windows, macOS, Linux) and remote spaces.
//
// base.js is an unchanged copy of Herdr's shipped mods/files/main.js (herdr-app, Apache License
// 2.0), since mods can only import from their own folder. Everything here extends it; only rows() is a copy, marked below.
import Files from "./base.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, hc, home, focused, terminals, notify, props, openOverlay, closeOverlay, shared, setShared, theme, window } from "herdr";
import { randomUUID } from "crypto";

// Windows' own tar (bsdtar): Git's GNU tar, often earlier on PATH, reads "C:" as a remote host.
const isWindows = () => window()?.platform === "windows";
const TAR = () => isWindows() ? "C:\\Windows\\System32\\tar.exe" : "tar";
const TOTAL = 5000; // as in base.js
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
    super.init(p, cx);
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

  // Copied from base.js rows(); the right-click and folder drop lines are the additions.
  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[`${this.root}/${path}`];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "fathom-files", kind: "popup", width: 210, props: { menu: { root: this.root, on: this.on, path, dir: entry.dir } } }); })
        .when(entry.dir, el => el.on_drop((e, cx) => { cx.stop_propagation(); this.drop(e.paths, path, cx); }))
        .child(entry.dir ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (this.popup) return this.popup.render(cx);
    const change = shared("fathom-files.changed");
    if (change && change.at !== this.changedAt) {
      this.changedAt = change.at;
      // A renamed or trashed folder that was open: close it, or reloading it fails.
      if (change.root === this.root && this.folders.has(change.path)) this.toggle(change.path, cx);
      this.refresh(cx);
    }
    return super.render(cx).on_drop((e, cx) => this.drop(e.paths, "", cx));
  }
}
