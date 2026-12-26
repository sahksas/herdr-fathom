// The skills Claude Code can use in the focused terminal, on whichever machine it is: the
// repository's (.claude/skills at its root) first, then the person's (in the config folder: on
// another machine the running claude's CLAUDE_CONFIG_DIR, else ~/.claude), then the other slash
// commands Claude Code has there. A click copies "/<name>" to paste into the prompt.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, exec, focused, hc, home, theme } from "herdr";
import * as fs from "fs/promises";

// On another machine: for each SKILL.md, a \x1e line with "repo" or "user", its path, when its
// folder was made (seconds; the last change where the file system keeps no birth time) and its plugin, tab-separated,
// then its front matter's lines. The repository's are at its root, found from the terminal's folder.
// $1: the terminal's folder, $2: the config folder.
const FRONT_MATTERS = `
cfg="\${2:-$HOME/.claude}"
root=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || root="$1"
# The home folder's .claude holds the person's own skills, not a repository's.
[ "$root" = "$HOME" ] && root=/nonexistent
# A plugin linked into the skills folder keeps its skills one level down, named <plugin>:<skill>.
for f in "$root"/.claude/skills/*/SKILL.md "$cfg"/skills/*/SKILL.md "$cfg"/skills/*/skills/*/SKILL.md; do
  [ -f "$f" ] || continue
  case $f in "$cfg"/*) kind=user;; *) kind=repo;; esac
  case $f in "$cfg"/skills/*/skills/*) plugin=\${f#"$cfg"/skills/}; plugin=\${plugin%%/*};; *) plugin=;; esac
  added=$(stat -L -c %W "\${f%/*}" 2>/dev/null)
  [ "\${added:-0}" -gt 0 ] 2>/dev/null || added=$(stat -L -c %Y "\${f%/*}" 2>/dev/null)
  printf '\\036%s\\t%s\\t%s\\t%s\\n' "$kind" "$f" "\${added:-0}" "$plugin"
  sed -n '1{/^---$/!q;d};/^---$/q;p' "$f"
done`;

// name and description from a front matter's lines; a folded or block description is joined.
function parse(lines) {
  let name = "", description = "", more = false;
  for (const line of lines) {
    const n = /^name:\s*(.*)$/.exec(line), d = /^description:\s*(.*)$/.exec(line);
    if (n) { name = n[1].trim(); more = false; }
    else if (d) { description = /^[|>][-+]?$/.test(d[1].trim()) ? "" : d[1].trim(); more = true; }
    else if (more && /^\s/.test(line)) description += (description ? " " : "") + line.trim();
    else more = false;
  }
  const unquote = (s) => s.replace(/^(["'])(.*)\1$/, "$2");
  return { name: unquote(name), description: unquote(description) };
}

// The CLAUDE_CONFIG_DIR of the claude running in a terminal on another machine; "" otherwise.
async function configDir(terminal, on) {
  const r = await hc(["get", terminal, "--json"]);
  const pid = r.code === 0 ? JSON.parse(r.stdout).foreground?.pid : null;
  if (!Number.isInteger(pid)) return "";
  const env = await exec("sh", ["-c", "tr '\\0' '\\n' < /proc/$1/environ | sed -n 's/^CLAUDE_CONFIG_DIR=//p'", "sh", String(pid)], { on });
  return env.code === 0 ? env.stdout.trim() : "";
}

async function remoteSkills(on, cwd, config) {
  const r = await exec("sh", ["-c", FRONT_MATTERS, "sh", cwd, config], { on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot list the skills");
  return r.stdout.split("\x1e").filter(Boolean).map((part) => {
    const [head, ...lines] = part.split("\n");
    const [kind, file, added, plugin] = head.split("\t");
    const skill = parse(lines);
    if (plugin && skill.name) skill.name = `${plugin}:${skill.name}`;
    return { ...skill, file, kind, added: Number(added) * 1000 || 0 };
  });
}

// When each folder in dir was made, in ms by folder name. Herdr's fs has no stat, so PowerShell says.
async function madeTimes(dir) {
  const quoted = `'${dir.replace(/'/g, "''")}'`;
  const r = await exec("powershell", ["-NoProfile", "-Command",
    `Get-ChildItem -LiteralPath ${quoted} -Directory | ForEach-Object { $_.Name + [char]9 + [DateTimeOffset]::new($_.CreationTimeUtc).ToUnixTimeMilliseconds() }`,
  ]).catch(() => null);
  return new Map((r?.stdout ?? "").split(/\r?\n/).filter(Boolean).map((line) => {
    const [name, ms] = line.split("\t");
    return [name, Number(ms) || 0];
  }));
}

async function localSkills(cwd) {
  const found = [];
  const root = (await exec("git", ["-C", cwd, "rev-parse", "--show-toplevel"]).catch(() => null))?.stdout?.trim() || cwd;
  // The home folder's .claude holds the person's own skills, not a repository's.
  const isHome = root.replace(/\\/g, "/").toLowerCase() === home().replace(/\\/g, "/").toLowerCase();
  const dirs = [...(isHome ? [] : [["repo", `${root}/.claude/skills`]]), ["user", `${home()}/.claude/skills`]];
  for (const [kind, dir] of dirs) {
    const names = await fs.readdir(dir).catch(() => []);
    const made = names.length ? await madeTimes(dir) : new Map();
    for (const entry of names) {
      const file = `${dir}/${entry}/SKILL.md`;
      const text = await fs.readFile(file, "utf8").catch(() => null);
      const front = text && /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
      if (front) found.push({ ...parse(front[1].split(/\r?\n/)), file, kind, added: made.get(entry) ?? 0 });
    }
  }
  return found;
}

// Every slash command Claude Code has in a folder, its own and skills included, as the initialize
// answer of one that is asked only that lists them. Hooks and MCP servers stay off.
async function listCommands(on, cwd, config) {
  const flags = "--strict-mcp-config --input-format stream-json --output-format stream-json --verbose --no-session-persistence";
  const quote = (s) => `'${s.replace(/'/g, "''")}'`;
  const r = await (on
    ? exec("sh", ["-c", `cd "$1" || exit; PATH="$HOME/.local/bin:$PATH"; [ -z "$2" ] || export CLAUDE_CONFIG_DIR="$2"
printf '%s\\n' '{"type":"control_request","request_id":"init","request":{"subtype":"initialize"}}' | claude -p --settings '{"disableAllHooks":true}' ${flags}`, "sh", cwd, config], { on, timeout: 60000 })
    : exec("powershell", ["-NoProfile", "-Command", `Set-Location -LiteralPath ${quote(cwd)}; @{type='control_request';request_id='init';request=@{subtype='initialize'}} | ConvertTo-Json -Compress`
      + ` | claude.cmd -p --settings ${quote(`${appHome()}/mods/fathom-chat/quiet.json`)} ${flags}`], { timeout: 60000 }));
  const line = r.stdout.split(/\r?\n/).find((l) => l.includes('"control_response"'));
  if (!line) throw new Error(r.stderr.trim() || "Cannot list the commands");
  // Names that start with "__" are Claude Code's internal ones.
  return JSON.parse(line).response.response.commands.filter((c) => !c.name.startsWith("__"))
    .map((c) => ({ name: c.name, description: c.description, file: `command:${c.name}` }));
}

// When a skill was added, as the panel shows it: 2026-11-27.
const day = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default class Skills extends View {
  init() {
    this.terminal = undefined;
    this.skills = null;
    // The focused terminal's commands (null while they are read), and those read so far by machine,
    // config folder and folder: asking starts a Claude Code, so each is asked once.
    this.commands = [];
    this.read = new Map();
    this.error = null;
    this.copied = null;
  }

  load(f, cx) {
    this.terminal = f?.terminal ?? null;
    this.skills = null; this.commands = null; this.error = null;
    if (!this.terminal) { this.skills = { repo: [], user: [] }; this.commands = []; return; }
    const terminal = this.terminal, on = terminal.includes("/") ? terminal.split("/")[0] : null, cwd = f.cwd ?? (on ? "/" : home());
    cx.spawn(async (cx) => {
      const config = on ? await configDir(terminal, on).catch(() => "") : "";
      try {
        const listed = on ? await remoteSkills(on, cwd, config) : await localSkills(cwd);
        // Newest first: the one added last at the top.
        const group = (kind) => [...new Map(listed.filter((s) => s.kind === kind && s.name).map((s) => [s.name, s])).values()]
          .sort((a, b) => b.added - a.added || a.name.localeCompare(b.name));
        if (this.terminal === terminal) this.skills = { repo: group("repo"), user: group("user") };
      } catch (e) {
        if (this.terminal === terminal) { this.error = String(e?.message ?? e); this.skills = { repo: [], user: [] }; }
      }
      cx.notify();
      const key = `${on ?? ""}|${config}|${cwd}`;
      try {
        if (!this.read.has(key)) this.read.set(key, await listCommands(on, cwd, config));
        if (this.terminal === terminal) this.commands = this.read.get(key);
      } catch (e) {
        if (this.terminal === terminal) { this.error ??= String(e?.message ?? e); this.commands = []; }
      }
      cx.notify();
    });
  }

  render(cx) {
    const t = theme(), f = focused();
    if ((f?.terminal ?? null) !== this.terminal) this.load(f, cx);
    const { repo = [], user = [] } = this.skills ?? {};
    const names = new Set([...repo, ...user].map((s) => s.name));
    const commands = (this.skills && this.commands ? this.commands : []).filter((c) => !names.has(c.name));
    const count = repo.length + user.length;
    const row = (s) => v_flex().id(`skill-${s.file}`).flex_none().px(8).py(6).gap(2).rounded(7).cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => { cx.write_to_clipboard(`/${s.name}`); this.copied = s.name; cx.notify(); })
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().font_medium().child(s.name))
        .when(s.added > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(day(s.added)))))
      .child(div().text_size(11.5).text_color(t.dim).truncate().child(s.description));
    // The repository's skills first, then the person's own, then the commands, each under a band of its own.
    const section = (title, list, first) => (el) => el
      .child(h_flex().flex_none().mt(first ? 0 : 10).mb(4).px(8).h(26).gap(6).items_center().rounded(6).bg(t.raised)
        .when(!first, (band) => band.border_t(1).border_color(t.border))
        .child(div().text_size(11).font_semibold().text_color(t.foreground).child(title))
        .child(div().text_size(10.5).text_color(t.muted).child(String(list.length))))
      .children(list.map(row));
    return v_flex().id("skills").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Skills"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${count} skills`))
        .when(commands.length > 0, (el) => el.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${commands.length} commands`)))
        .child(div().flex_1())
        .when(Boolean(this.copied), (el) => el.child(div().text_size(11).text_color(t.done).child(`Copied /${this.copied}`))))
      .child(v_flex().id("skills-list").flex_1().min_h(0).overflow_y_scrollbar().p(6)
        .when(this.skills === null, (el) => el.child(div().p(8).text_color(t.dim).child("Loading skills…")))
        .when(this.skills !== null && this.commands !== null && !(count + commands.length), (el) => el.child(div().p(8).text_color(t.dim).child(this.error || (this.terminal ? "No skills or commands" : "No terminal has focus"))))
        .when(repo.length > 0, section("Repository", repo, true))
        .when(user.length > 0, section("User", user, repo.length === 0))
        .when(commands.length > 0, section("Commands", commands, count === 0))
        .when(this.skills !== null && this.commands === null, (el) => el.child(div().p(8).text_color(t.dim).child("Reading commands…")))
        .when(Boolean(this.error) && count + commands.length > 0, (el) => el.child(div().p(8).text_color(t.dim).child(this.error))));
  }
}
