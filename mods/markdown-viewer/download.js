// Copies a file, from this computer or another machine, into this computer's Downloads folder.
import { exec, window } from "herdr";

// The other machine prints the file as base64 (`base64 < file` works on Linux and macOS alike).
const REMOTE = 'base64 < "$1"';

// file is on the machine `on`, here when null. The copy keeps its name, numbered " (1)" when taken;
// returns the name it got. A shell does it, as mods may not write files outside their own roots.
export async function download(file, on) {
  const windows = window()?.platform === "windows";
  let name = file.slice(file.lastIndexOf("/") + 1);
  if (windows) name = name.replace(/[<>:"\\|?*]/g, "_"); // not allowed in a name there
  const dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
  let r;
  if (windows) {
    const quote = (s) => `'${s.replace(/'/g, "''")}'`;
    r = await exec("powershell", ["-NoProfile", "-Command", [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding",
      on ? `$b = (hc exec --on ${quote(on)} sh -c ${quote(REMOTE.replace(/"/g, '\\"'))} sh ${quote(file)}) -join ''; if ($LASTEXITCODE) { exit 1 }` : "",
      "$d = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path",
      `$s = ${quote(stem)}; $e = ${quote(ext)}; $t = Join-Path $d "$s$e"; $i = 1`,
      "while (Test-Path -LiteralPath $t) { $t = Join-Path $d \"$s ($i)$e\"; $i++ }",
      on ? "[IO.File]::WriteAllBytes($t, [Convert]::FromBase64String($b))" : `Copy-Item -LiteralPath ${quote(file)} -Destination $t`,
      "[IO.Path]::GetFileName($t)",
    ].filter(Boolean).join("; ")], { timeout: 60000 });
  } else {
    // $1: the machine ("" for this one), $2: the file, $3 and $4: the name before and from its dot.
    const script = 'd=$(xdg-user-dir DOWNLOAD 2>/dev/null); { [ -n "$d" ] && [ "$d" != "$HOME" ]; } || d="$HOME/Downloads"; '
      + 'mkdir -p "$d" && t="$d/$3$4" i=1; while [ -e "$t" ]; do t="$d/$3 ($i)$4"; i=$((i + 1)); done; '
      + `if [ -n "$1" ]; then b=$(hc exec --on "$1" sh -c '${REMOTE}' sh "$2") && printf %s "$b" | base64 -d > "$t"; else cp -- "$2" "$t"; fi && printf %s "\${t##*/}"`;
    r = await exec("sh", ["-c", script, "sh", on ?? "", file, stem, ext], { timeout: 60000 });
  }
  if (r.code !== 0) throw new Error(r.stderr.trim().split(/\r?\n/)[0] || "The file could not be read.");
  return r.stdout.trim();
}
