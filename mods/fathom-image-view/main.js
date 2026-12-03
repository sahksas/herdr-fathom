// The overlay link.js opens: the window darkened, the copied image as large as fits in the middle,
// and its path small under it. Esc or a click anywhere closes it; a right-click copies the image.
import { div, image, View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { appHome, closeOverlay, exec, props, theme, window } from "herdr";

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

export default class ImageView extends View {
  init() {
    this.note = null;
  }

  render() {
    const t = theme(), p = props() ?? {};
    return v_flex().id("fathom-image-view").size_full().min_h(0).px(48).pt(64).pb(36).gap(14).items_center()
      .bg("#00000066").cursor_pointer().on_click(() => closeOverlay(p.overlay))
      .when(Boolean(p.image), (el) => el.on_mouse_down("right", (_e, cx) => {
        this.note = "Copying image…"; cx.notify();
        cx.spawn(async (cx) => {
          try { await copyImage(`${appHome()}/${p.image}`); this.note = "Copied image"; }
          catch (error) { this.note = `Cannot copy it: ${error?.message ?? error}`; }
          cx.notify();
        });
      }))
      .child(div().flex_1().min_h(0).w_full().flex().items_center().justify_center()
        .when(Boolean(p.image), (el) => el.child(image(p.image).size_full()))
        .when(Boolean(p.error), (el) => el.child(div().text_size(13).text_color(t.blocked).child(`Cannot show it: ${p.error}`))))
      .child(div().flex_none().max_w_full().truncate().text_size(11.5).text_color("#ffffff99").child(p.name ?? ""))
      .when(Boolean(this.note), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.done).child(this.note)));
  }
}
