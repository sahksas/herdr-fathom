// A Ctrl+click on an image path in a terminal (or on show-image's "open" link under a picture)
// opens it large over the window. Herdr shows only images in its own folder, so the file is copied
// to data/fathom-image-view first. A mod may not write files itself (fs.writeFile is refused outside its
// granted roots, and mod.json cannot grant one), so a shell does the copying: PowerShell on
// Windows, sh elsewhere; from another machine through `hc exec`, base64 on the way.
import { appHome, exec, openOverlay, window } from "herdr";

const DIR = "data/fathom-image-view";
// The other machine prints the file as base64 (`base64 < file` works on Linux and macOS alike).
const REMOTE = "base64 < \"$1\"";

// Copies file (on machine, or here when machine is null) to target; throws with the reason.
async function copy(file, machine, target) {
  if (window()?.platform === "windows") {
    const quote = (s) => `'${s.replace(/'/g, "''")}'`;
    const to = target.replace(/\//g, "\\");
    const steps = machine
      ? [`$b = (hc exec --on ${quote(machine)} sh -c ${quote(REMOTE)} sh ${quote(file)}) -join ''`,
         `[IO.File]::WriteAllBytes(${quote(to)}, [Convert]::FromBase64String($b))`]
      : [`Copy-Item -LiteralPath ${quote(file)} -Destination ${quote(to)}`];
    const r = await exec("powershell", ["-NoProfile", "-Command", [
      "$ErrorActionPreference = 'Stop'",
      `New-Item -ItemType Directory -Force (Split-Path ${quote(to)}) | Out-Null`,
      `Get-ChildItem -LiteralPath (Split-Path ${quote(to)}) -File | Remove-Item -Force`,
      ...steps,
      `if ((Get-Item -LiteralPath ${quote(to)}).Length -eq 0) { throw 'it came back empty' }`,
    ].join("; ")]);
    if (r.code !== 0) throw new Error(r.stderr.trim().split(/\r?\n/)[0] || `cannot copy ${file}`);
    return;
  }
  // $1: the machine ("" for this one), $2: the target, $3: the file.
  const script = 'set -e; mkdir -p "$(dirname "$2")"; rm -f "$(dirname "$2")"/*; '
    + `if [ -n "$1" ]; then hc exec --on "$1" sh -c '${REMOTE}' sh "$3" | base64 -d > "$2"; else cp -- "$3" "$2"; fi; `
    + '[ -s "$2" ] || { echo "it came back empty" >&2; exit 1; }';
  const r = await exec("sh", ["-c", script, "sh", machine ?? "", target, file]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n")[0] || `cannot copy ${file}`);
}

// The file a click names: Herdr resolves a local path; a remote one keeps the text as clicked.
async function clicked(link, source) {
  let file = link.path ?? decodeURIComponent(link.raw.replace(/^file:\/\/[^/]*/, "")).replace(/(:\d+(:\d+)?)$/, "");
  if (file.startsWith("~/")) {
    const home = (await exec("printenv", ["HOME"], { on: source.machine })).stdout.trim();
    file = home + file.slice(1);
  } else if (!file.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(file) && source.cwd) {
    file = `${source.cwd}/${file}`;
  }
  return file;
}

export async function handleLink({ link, source }) {
  if (link.kind !== "file") return "pass";
  let file = link.raw;
  // The whole window, with no frame of Herdr's: main.js darkens it and shows the picture alone.
  const show = (more) => openOverlay({ mod: "fathom-image-view", kind: "dialog", frame: "none", width: 1, height: 1, props: { name: file, ...more } });
  try {
    file = await clicked(link, source);
    const ext = (/\.([A-Za-z0-9]+)$/.exec(file)?.[1] ?? "png").toLowerCase();
    // One copy per click, under a name of its own, so a changed file shows as it is now;
    // copy() first clears the copies of earlier clicks.
    const relative = `${DIR}/${Date.now().toString(36)}.${ext}`;
    await copy(file, source.machine, `${appHome()}/${relative}`);
    show({ image: relative });
  } catch (error) {
    show({ error: String(error?.message ?? error) });
  }
  return "handled";
}
