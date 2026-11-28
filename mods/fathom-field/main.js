// The strip along the bottom of the window. The layout lays its pattern (backgrounds/fathom/bar.png).
//
// Right: how many agents are working, blocked and done; when the counts change, the text scrambles
// for a moment before it settles. Left: CPU, memory and disk use of the machine the shown space is
// on, read every POLL_MS while the window is visible. It reads /proc, so it shows for Linux machines
// only; elsewhere the left side stays empty.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, exec, spaces, theme, window } from "herdr";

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
    this.poll(cx);
    cx.timer.every(POLL_MS, (later) => this.poll(later));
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
      .child(this.meters(t))
      .child(label);
  }
}
