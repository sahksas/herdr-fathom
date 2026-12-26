// The overlay link.js opens: the window darkened, the copied image as large as fits in the middle,
// and its path small under it. Esc or a click anywhere closes it; a right-click opens a menu to copy
// the image or download it.
import { div, image, svg, View } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, closeOverlay, exec, props, settings, theme, window } from "herdr";

// Puts the image file on the clipboard as a picture; throws with the reason. GPUI's clipboard
// takes text only, so the system does it: PowerShell on Windows, osascript on macOS, wl-copy or
// xclip on Linux.
async function copyImage(file) {
  const platform = window()?.platform;
  let r;
  if (platform === "windows") {
    const quoted = `'${file.replace(/\//g, "\\").replace(/'/g, "''")}'`;
    r = await exec("powershell", ["-NoProfile", "-STA", "-Command", [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
      `$i = [Drawing.Image]::FromFile(${quoted})`,
      "[Windows.Forms.Clipboard]::SetImage($i)",
      "$i.Dispose()",
    ].join("; ")]);
  } else if (platform === "macos") {
    r = await exec("osascript", ["-e", "on run [f]", "-e", "set the clipboard to (read (POSIX file f) as «class PNGf»)", "-e", "end run", file]);
  } else {
    // $1: the file, $2: its type.
    const script = 'if [ -n "$WAYLAND_DISPLAY" ] && command -v wl-copy >/dev/null; then wl-copy --type "$2" < "$1"; '
      + 'else xclip -selection clipboard -t "$2" -i "$1"; fi';
    const ext = (/\.([A-Za-z0-9]+)$/.exec(file)?.[1] ?? "png").toLowerCase();
    const type = { jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml" }[ext] ?? `image/${ext}`;
    r = await exec("sh", ["-c", script, "sh", file, type]);
  }
  if (r.code !== 0) throw new Error(r.stderr.trim().split(/\r?\n/)[0] || "cannot copy the image");
}

// Copies the file into the Downloads folder as name, numbered " (1)" when taken; returns the name
// it got. A shell does it, as fs.writeFile is refused outside the mod's roots.
async function download(file, name) {
  let r;
  if (window()?.platform === "windows") {
    const quote = (s) => `'${s.replace(/'/g, "''")}'`;
    r = await exec("powershell", ["-NoProfile", "-Command", [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
      "$d = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path",
      `$n = ${quote(name)}`,
      "$b = [IO.Path]::GetFileNameWithoutExtension($n); $e = [IO.Path]::GetExtension($n); $t = Join-Path $d $n; $i = 1",
      "while (Test-Path -LiteralPath $t) { $t = Join-Path $d \"$b ($i)$e\"; $i++ }",
      `Copy-Item -LiteralPath ${quote(file.replace(/\//g, "\\"))} -Destination $t`,
      "[IO.Path]::GetFileName($t)",
    ].join("; ")]);
  } else {
    // $1: the file, $2: the name.
    const script = 'd=$(xdg-user-dir DOWNLOAD 2>/dev/null); { [ -n "$d" ] && [ "$d" != "$HOME" ]; } || d="$HOME/Downloads"; '
      + 'mkdir -p "$d" && b="${2%.*}" e=".${2##*.}" t="$d/$2" i=1; '
      + 'while [ -e "$t" ]; do t="$d/$b ($i)$e"; i=$((i + 1)); done; cp -- "$1" "$t" && printf %s "${t##*/}"';
    r = await exec("sh", ["-c", script, "sh", file, name]);
  }
  if (r.code !== 0) throw new Error(r.stderr.trim().split(/\r?\n/)[0] || "cannot download the image");
  return r.stdout.trim();
}

export default class ImageView extends View {
  init() {
    this.note = null;
    // Where the right-click menu shows, in layout px; null while it is shut.
    this.menu = null;
  }

  // Runs one of the menu's actions, saying how it went under the path.
  act(busy, action, done, cx) {
    this.menu = null; this.note = busy; cx.notify();
    cx.spawn(async (cx) => {
      try { this.note = done(await action()); }
      catch (error) { this.note = `Cannot do it: ${error?.message ?? error}`; }
      cx.notify();
    });
  }

  render() {
    const t = theme(), p = props() ?? {};
    const file = `${appHome()}/${p.image}`, name = (p.name ?? "").split(/[\\/]/).pop() || p.image?.split("/").pop();
    const item = (id, icon, label, action) => h_flex().id(`iv-${id}`).h(31).px(8).gap(9).rounded(7).items_center()
      .text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none().text_color(t.muted)).child(div().flex_1().child(label));
    return v_flex().id("fathom-image-view").relative().size_full().min_h(0).px(48).pt(64).pb(36).gap(14).items_center()
      .bg("#00000066").cursor_pointer()
      // With the menu open, a click shuts only the menu.
      .on_click((_e, cx) => { if (this.menu) { this.menu = null; cx.notify(); } else closeOverlay(p.overlay); })
      .when(Boolean(p.image), (el) => el.on_mouse_down("right", (e, cx) => {
        const zoom = Number(settings().zoom) || 1;
        this.menu = { x: e.position.x / zoom, y: e.position.y / zoom }; cx.notify();
      }))
      .child(div().flex_1().min_h(0).w_full().flex().items_center().justify_center()
        .when(Boolean(p.image), (el) => el.child(image(p.image).size_full()))
        .when(Boolean(p.error), (el) => el.child(div().text_size(13).text_color(t.blocked).child(`Cannot show it: ${p.error}`))))
      .child(div().flex_none().max_w_full().truncate().text_size(11.5).text_color("#ffffff99").child(p.name ?? ""))
      .when(Boolean(this.note), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.done).child(this.note)))
      .when(Boolean(this.menu), (el) => el.child(v_flex().id("iv-menu").absolute().left(this.menu.x).top(this.menu.y).w(190).p(5)
        .rounded(8).border_1().border_color(t.border).bg(t.popover).text_size(12.8).cursor_default()
        .child(item("copy", "files", "Copy image", (cx) => this.act("Copying image…", () => copyImage(file), () => "Copied image", cx)))
        .child(item("download", "archive", "Download", (cx) => this.act("Downloading…", () => download(file, name), (got) => `Downloaded ${got} to your Downloads folder`, cx)))));
  }
}
