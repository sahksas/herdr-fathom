// The strip along the bottom of the window. The layout lays its pattern (backgrounds/fathom/bar.png).
//
// Right: how many agents are working, blocked and done; when the counts change, the text scrambles
// for a moment before it settles. Left: CPU, memory and disk use of the machine the shown space is
// on, read every POLL_MS while the window is visible. It reads /proc, so it shows for Linux machines
// only; elsewhere the left side stays empty. After them, for each Claude Code account, the plan's
// weekly usage and each model's own weekly usage (Fable), read every USAGE_MS: a bar with a tick
// where the week has got to and the percentage, then the time left until the reset.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, appHome, exec, readTextFile, spaces, theme, window } from "herdr";

const TICK = 1000 / 12;
const FONT_SIZE = 11;
// The characters the scramble shows: mostly symbols, a few capitals.
const GARBLE = "#%&$@?!<>/*+=~^|;:#%&$@?!*+=AXZKQRWMBN";
const GARBLE_MS = 520;
const FONT = "Geist Mono";

const POLL_MS = 3000;
// CPU time so far, total and available memory (kB), and the root file system's use.
const STATS = "head -1 /proc/stat; grep -E '^(MemTotal|MemAvailable):' /proc/meminfo; df -P / | tail -1";
// From this percentage a figure turns the working color, from the next the blocked color.
const BUSY = 75;
const FULL = 90;

const USAGE_MS = 5 * 60 * 1000;
// While an account's usage can't be read, all are read again after this.
const RETRY_MS = 30 * 1000;
const WEEK_MS = 7 * 24 * 3600 * 1000;
const BAR = 72;
// Asks Claude Code for what /usage shows, without sending anything to a model, saving a session or
// running the user's hooks.
const CLAUDE = "-p --input-format stream-json --output-format stream-json --verbose --no-session-persistence";
// The accounts the bars show: a JSON array of {label, on, config}, the machine to ask (this computer
// when left out) and the account's CLAUDE_CONFIG_DIR (Claude Code's own when left out). Without the
// file, this computer's account, unlabelled.
const ACCOUNTS = () => `${appHome()}/data/fathom-field/accounts.json`;

// The account's weekly windows that have a figure: {name, used (percent), resets (ms since the
// epoch)}. On Windows PowerShell writes the request, as a command line would lose its double quotes,
// and runs claude.cmd, as its execution policy may refuse claude.ps1. Elsewhere the native
// installer's ~/.local/bin is added, as a login shell's PATH isn't there.
async function readUsage({ on, config }) {
  const r = !on && window()?.platform === "windows"
    ? await exec("powershell", ["-NoProfile", "-Command", [
      "cd $env:TEMP",
      ...(config ? [`$env:CLAUDE_CONFIG_DIR = '${config.replace(/'/g, "''")}'`] : []),
      "@{type='control_request';request_id='usage';request=@{subtype='get_usage';skip_behaviors=$true}} | ConvertTo-Json -Compress"
        + ` | claude.cmd --settings '${appHome()}/mods/fathom-field/quiet.json' ${CLAUDE}`,
    ].join("; ")], { timeout: 60000 })
    // $1: the account's CLAUDE_CONFIG_DIR, ~/ for the home folder, or empty.
    : await exec("sh", ["-c", 'cd / && PATH="$HOME/.local/bin:$PATH" d="$1"; case $d in "~/"*) d="$HOME/${d#??}";; esac; '
      + '[ -n "$d" ] && export CLAUDE_CONFIG_DIR="$d"; '
      + `echo '{"type":"control_request","request_id":"usage","request":{"subtype":"get_usage","skip_behaviors":true}}' | `
      + `claude --settings '{"disableAllHooks":true}' ${CLAUDE}`, "sh", config ?? ""],
    { on, timeout: 60000 });
  const line = r.stdout.split(/\r?\n/).find((l) => l.includes('"control_response"'));
  const limits = JSON.parse(line ?? "null")?.response?.response?.rate_limits;
  if (!limits) throw new Error(r.stderr.trim() || "Claude Code gave no usage: is this account logged in?");
  return [["week", limits.seven_day], ...(limits.model_scoped ?? []).map((m) => [m.display_name.toLowerCase(), m])]
    .filter(([, l]) => l && l.utilization !== null)
    .map(([name, l]) => ({ name, used: l.utilization_precise ?? l.utilization, resets: Date.parse(l.resets_at) }));
}

// The time until ms since the epoch, as 2d5h, 5h12m or 12m.
function until(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d > 0 ? `${d}d${h % 24}h` : h > 0 ? `${h}h${m % 60}m` : `${m}m`;
}

const garble = (text) =>
  [...text].map((c) => (c === " " ? c : GARBLE[Math.floor(Math.random() * GARBLE.length)])).join("");

function summary(list) {
  const count = (status) => list.filter((a) => a.status === status).length;
  return { working: count("working"), blocked: count("blocked"), done: count("done") };
}

// CPU time (idle and total), and memory and disk use in percent, from the output of STATS.
function parse(text) {
  const lines = text.split("\n");
  const cpu = lines[0].trim().split(/\s+/).slice(1).map(Number);
  const kb = (name) => Number(/(\d+)/.exec(lines.find((l) => l.startsWith(name)) ?? "")?.[1] ?? 0);
  const total = kb("MemTotal:"), available = kb("MemAvailable:");
  const disk = Number(/(\d+)%/.exec(lines.find((l) => l.endsWith(" /")) ?? "")?.[1] ?? NaN);
  return {
    // idle and iowait count as unused.
    cpu: { idle: cpu[3] + cpu[4], total: cpu.reduce((a, b) => a + b, 0) },
    mem: total ? Math.round((1 - available / total) * 100) : NaN,
    disk,
  };
}

// The machine of the shown space: its name, or null for this computer.
const shownMachine = () => spaces().find((s) => s.active)?.machine ?? null;

export default class FathomField extends View {
  init(_props, cx) {
    this.shownLabel = "";
    this.garbling = false;
    this.load = null;
    this.lastCpu = null;
    this.machine = undefined;
    this.usage = null;
    this.poll(cx);
    cx.timer.every(POLL_MS, (later) => this.poll(later));
    this.usageAt = 0;
    this.pollUsage(cx);
    cx.timer.every(RETRY_MS, (later) => {
      if (this.usage?.some((a) => a.problem) || Date.now() - this.usageAt >= USAGE_MS) this.pollUsage(later);
    });
  }

  pollUsage(cx) {
    if (this.readingUsage || window()?.visible === false) return;
    this.readingUsage = true;
    this.usageAt = Date.now();
    cx.spawn(async (cx) => {
      // An account shows "--" while Claude Code can't tell, as when logged out; a broken file shows none.
      try {
        const accounts = JSON.parse(await readTextFile(ACCOUNTS()).catch(() => "[{}]"));
        this.usage = await Promise.all(accounts.map((a) => readUsage(a).then(
          (windows) => ({ label: a.label, windows }),
          (error) => ({ label: a.label, windows: [], problem: String(error?.message ?? error) }))));
      } catch { this.usage = null; }
      this.readingUsage = false;
      cx.notify();
    });
  }

  // Per account: its label, each weekly window's bar, filled in the done color and louder from BUSY
  // and FULL percent, then the time left until the plan's week resets. Without a reading, "--" and why.
  usageMeters(t) {
    return h_flex().gap(18).items_center().children((this.usage ?? []).filter((a) => a.problem || a.windows.length > 0).map((a) =>
      h_flex().gap(12).items_center()
        .when(Boolean(a.label), (el) => el.child(div().text_color(t.foreground).child(a.label)))
        .children(a.windows.map((u) => {
          const color = u.used >= FULL ? t.blocked : u.used >= BUSY ? t.working : t.done;
          const pace = Math.min(1, Math.max(0, 1 - (u.resets - Date.now()) / WEEK_MS));
          const at = new Date(u.resets);
          const when = `${at.getMonth() + 1}/${at.getDate()} ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
          return h_flex().gap(6).items_center()
            .tooltip(`${a.label ? `${a.label} ` : ""}${u.name}: ${u.used}% used, ${Math.round(pace * 100)}% of the week gone, resets ${when}`)
            .child(div().text_color(t.dim).child(u.name))
            .child(div().relative().w(BAR).h(5).rounded_full().bg(t.border)
              .child(div().absolute().left(0).top(0).h_full().w((BAR * Math.min(100, u.used)) / 100).rounded_full().bg(color))
              .child(div().absolute().left(BAR * pace - 0.5).top(-2).w(1).h(9).bg(t.foreground)))
            .child(div().text_color(color).child(`${Math.round(u.used)}%`));
        }))
        .when(Boolean(a.problem), (el) => el.tooltip(a.problem))
        .child(div().text_color(t.dim).child(a.problem ? "--" : until(a.windows[0].resets)))));
  }

  // One reading. The CPU use is the share of the time since the last reading that was not idle.
  poll(cx) {
    if (this.reading || window()?.visible === false) return;
    const machine = shownMachine();
    if (machine === null && window()?.platform !== "linux") {
      this.load = null;
      return;
    }
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", STATS], { on: machine ?? undefined, timeout: 5000 });
        if (r.code !== 0) throw new Error(r.stderr);
        const now = parse(r.stdout);
        // Another machine starts a new CPU count.
        const last = machine === this.machine ? this.lastCpu : null;
        this.machine = machine;
        this.lastCpu = now.cpu;
        const spent = last ? now.cpu.total - last.total : 0;
        const cpu = spent > 0 ? Math.round((1 - (now.cpu.idle - last.idle) / spent) * 100) : NaN;
        this.load = { machine, cpu, mem: now.mem, disk: now.disk };
      } catch {
        // Nothing shows while the machine can't be read.
        this.load = null;
        this.lastCpu = null;
      }
      this.reading = false;
      cx.notify();
    });
  }

  // When the text changes, show scrambled frames for GARBLE_MS, then the text.
  label(text, cx) {
    if (text !== this.shownLabel) {
      this.shownLabel = text;
      this.garbling = true;
      cx.timer.after(GARBLE_MS, (later) => {
        this.garbling = false;
        later.notify();
      });
    }
    return this.garbling ? Array.from({ length: 6 }, () => garble(text)) : null;
  }

  // Left: the machine's name and its cpu, mem and disk use, higher figures in louder colors.
  meters(t) {
    if (!this.load) return div();
    const meter = (name, value) => h_flex().gap(5)
      .child(div().text_color(t.dim).child(name))
      .child(div().text_color(value >= FULL ? t.blocked : value >= BUSY ? t.working : t.muted)
        .child(Number.isFinite(value) ? `${value}%` : "--"));
    return h_flex().gap(14).items_center()
      .child(div().text_color(t.dim).child(this.load.machine ?? "this computer"))
      .child(meter("cpu", this.load.cpu))
      .child(meter("mem", this.load.mem))
      .child(meter("disk", this.load.disk));
  }

  render(cx) {
    const t = theme();
    const s = summary(agents());
    const parts = [
      s.working > 0 ? [`working ${s.working}`, t.working] : null,
      s.blocked > 0 ? [`blocked ${s.blocked}`, t.blocked] : null,
      s.done > 0 ? [`done ${s.done}`, t.done] : null,
    ].filter(Boolean);
    const text = parts.length > 0 ? parts.map(([p]) => p).join("  ") : "idle";
    const scrambled = this.label(text, cx);
    const label = scrambled
      ? div().text_color(t.accent).frames(scrambled, TICK)
      : h_flex()
          .gap(12)
          .children(
            parts.length > 0
              ? parts.map(([p, color]) => div().text_color(color).child(p))
              : [div().text_color(t.dim).child("idle")],
          );

    return h_flex()
      .size_full()
      .px(12)
      .justify_between()
      .items_center()
      .font_family(FONT)
      .text_size(FONT_SIZE)
      .child(h_flex().gap(14).items_center().child(this.meters(t)).child(this.usageMeters(t)))
      .child(label);
  }
}
