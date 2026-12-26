// Herdr's pane header, plus:
// - a double-click on the boundary between two side-by-side panes makes the panes of that row
//   equally wide;
// - a tab's lone pane, unless zoomed, is kept at most MAX_WIDTH wide in the middle of the window
//   while the panel is closed, in layouts that have the spacers `center-left` and `center-right`
//   beside the tab's block;
// - closing the last pane of a starred space (fathom-spaces) opens a fresh shell tab first, so the
//   space stays;
// - the folder is followed by its git branch, as in Herdr's own layout;
// - a pane where Claude Code runs has a button that shows it as a chat (fathom-chat), and back, in
//   layouts that have the block `chat-layer`. Every header reports where it is, for the chat to go
//   over its pane.
//
// base.js is an unchanged copy of Herdr's shipped mods/pane/main.js (herdr-app, Apache License
// 2.0), since mods can only import from their own folder. Everything here extends it.
import Pane from "./base.js";
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, panes, props, run, setShared, settings, shared, spaces, theme } from "herdr";

// Every header copy shares this module, so each one's latest box (window px) is seen by all.
const boxes = new Map();
// How far, in window px, a double-click may land from the gap between two headers.
const SLOP = 6;
// Each header's width now (window px), as it last reported it.
const widths = new Map();
// The most boundary moves one double-click makes before it gives up.
const MAX_MOVES = 12;
// The widest a lone pane gets, in layout px.
const MAX_WIDTH = 1000;

function node(tree, id) {
  if (!tree || tree.id === id) return tree ?? null;
  for (const child of tree.children ?? []) {
    const found = node(child, id);
    if (found) return found;
  }
  return null;
}

const shown = (n) => (n && !n.hidden ? n : null);
const px = (n) => shown(n)?.size?.px ?? 0;
// After the spacers change, the header reports the widths it passes through on the way: they are
// ignored until this time (ms since the epoch).
let settlingUntil = 0;
// Tabs whose lone pane the zoom button widened. Herdr doesn't zoom a tab's only pane, so its zoom
// button toggles this instead; like a zoom, it ends once the tab holds more than one pane.
const widened = new Set();

// Each pane's header in window px, for fathom-chat: { x, y, width }, x and y once a pointer event has
// told them. A new width means the pane moved, so they go until the next one.
const BOXES = "fathom-pane.boxes";
function report(pane, { x, y, width }) {
  const all = shared(BOXES) ?? {};
  const box = { x: x && Math.round(x), y: y && Math.round(y), width: Math.round(width) };
  const old = all[pane];
  if (old?.width === box.width && (box.y === undefined || (old.x === box.x && old.y === box.y))) return;
  const there = panes().map((p) => p.pane);
  setShared(BOXES, { ...Object.fromEntries(Object.entries(all).filter(([id]) => there.includes(id))), [pane]: box });
}
// The terminals shown as a chat.
const CHATS = "fathom-chat.terminals";

function hideSpacers(tree) {
  for (const id of ["center-left", "center-right"]) if (shown(node(tree, id))) run("layout.hide", { id });
}

export default class MyPane extends Pane {
  // The shipped header shows `cwd` as the folder: it gets the branch after it, and `folder` keeps
  // the folder alone.
  me() {
    const p = super.me();
    return p && { ...p, folder: p.cwd, cwd: p.cwd && p.branch ? `${p.cwd} · ${p.branch}` : p.cwd };
  }

  render(cx) {
    // A zoom, or a pane opened or closed, redraws the header without resizing it, so the spacers
    // are let go or the pane centered here too, from the width the header last reported.
    const me = this.me();
    if (me && !this.isLone(me)) hideSpacers(layout());
    else if (me && this.lastWidth) this.center(this.lastWidth, cx);
    const header = super
      .render(cx)
      .on_window_mouse_up("left", (e, cx) => this.released(e, cx))
      .on_window_mouse_move((e) => e.bounds && report(props().pane, e.bounds))
      .on_size_change((size, cx) => {
        const pane = props()?.pane;
        if (pane) { widths.set(pane, size.width); report(pane, size); }
        this.lastWidth = size.width;
        this.center(size.width, cx);
      });
    const chats = shared(CHATS) ?? [];
    const chat = chats.includes(me?.terminal);
    if (me?.program?.key !== "claude" || !node(layout(), "chat-layer")) return header;
    const t = theme();
    return header.child(h_flex().id(`ph-chat-${me.pane}`).flex_none().h(20).px(6).gap(5).rounded(4).items_center()
      .text_size(11).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        const others = chats.filter((a) => a !== me.terminal && panes().some((p) => p.terminal === a));
        setShared(CHATS, chat ? others : [...others, me.terminal]);
        run("pane.focus", { pane: me.pane });
      })
      .child(svg(`mods/${chat ? "workspace-chrome/terminal" : "fathom-pane/chat"}.svg`).size(12))
      .child(chat ? "Terminal" : "Chat"));
  }

  // Ignores the header's widths for a moment, then looks once more at the last one it reported.
  settle(cx) {
    settlingUntil = Date.now() + 300;
    cx.timer.after(320, (later) => this.center(this.lastWidth, later));
  }

  isLone(me) {
    if (panes().filter((p) => p.tab === me.tab).length > 1) widened.delete(me.tab);
    return !me.zoomed && !widened.has(me.tab) && panes().filter((p) => p.tab === me.tab).length === 1;
  }

  // On a lone pane the zoom button widens it past MAX_WIDTH and back; elsewhere it zooms as shipped.
  // The close button on a starred space's last pane opens a fresh shell tab first.
  button(t, id, icon, command, args) {
    const me = this.me();
    const space = me && spaces().find((s) => s.tabs.some((tab) => tab.id === me.tab));
    const last = space && space.tabs.length === 1 && panes().filter((p) => p.tab === me.tab).length === 1;
    if (command === "pane.close" && last && (shared("fathom-spaces.stars") ?? []).some((s) => s.id === space.id)) {
      // As the shipped button, with the fresh tab opened before the pane closes.
      return div().id(id).p(3).rounded(4).text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          // Where this pane's terminal is now: the space's own folder is only where it was first made.
          const here = me.folder ?? space.folder;
          run("tab.new", { space: space.id, ...(here ? { folder: here } : {}) });
          run(command, args);
        })
        .child(svg(`mods/pane/${icon}.svg`).size(14));
    }
    if (command !== "pane.zoom" || !me || panes().filter((p) => p.tab === me.tab).length !== 1) {
      return super.button(t, id, icon, command, args);
    }
    const tab = me.tab;
    // The shipped handler runs too; its pane.zoom does nothing to a tab's only pane.
    return super.button(t, id, widened.has(tab) ? "unzoom" : "zoom", command, args).on_click((_e, cx) => {
      if (!widened.delete(tab)) widened.add(tab);
      cx.notify();
    });
  }

  // Keeps a lone pane MAX_WIDTH wide in the window's middle with the spacers beside the tab.
  // The region is the header's width plus the spacers'. Right after this mod changes the spacers,
  // layout() already holds their new widths while the header still reports its old one, so those
  // reports wait out the settling time; the window or sidebar changing leaves the spacers as they
  // were, so the sum holds and the spacers are resized straight away. An open panel can leave the
  // row too narrow for the spacers, which are then shrunk and no longer add up, so the spacers go
  // while it is open. A row shrunk past them reports no new width either: until the header does,
  // the sum is not taken again, or each redraw would add the old width to spacers grown by it.
  center(headerWidth, cx) {
    const tree = layout();
    const [left, right] = [node(tree, "center-left"), node(tree, "center-right")];
    const me = this.me();
    if (!left || !right || !me || Date.now() < settlingUntil) return;
    // A header in a tab not shown keeps its timers but gets no new widths: only the shown tab's
    // header sizes the spacers, or the two would keep undoing each other.
    if (!spaces().some((s) => s.active && s.tabs.some((t) => t.active && t.id === me.tab))) return;
    if (!this.isLone(me)) return hideSpacers(tree);
    // layout() can show the panel's opening or closing only after the header reports its new
    // width, so while it shows the panel open it is looked at every half second, and the pane is
    // centered again once the panel is closed.
    if (shown(node(tree, "panel"))) {
      if (!this.waiting) {
        this.waiting = true;
        const wait = (later) => {
          if (shown(node(layout(), "panel"))) return later.timer.after(500, wait);
          this.waiting = false;
          this.center(this.lastWidth, later);
        };
        cx.timer.after(500, wait);
      }
      return hideSpacers(tree);
    }

    // In layout px; the header is the card less its border.
    const zoom = Number(settings().zoom) || 1;
    const width = headerWidth / zoom + 2;
    const isShown = Boolean(shown(left) || shown(right));
    if (isShown && Math.abs(width - MAX_WIDTH) <= 2) return;
    if (isShown && this.sized?.width === headerWidth && this.sized.left === px(left) && this.sized.right === px(right)) return;
    const region = width + px(left) + px(right);
    if (region <= MAX_WIDTH) return hideSpacers(tree);
    // The window: the sidebar and the work area's padding on each side of the region.
    const pad = Number(node(tree, "work-body")?.padding) || 0;
    const before = px(node(tree, "sidebar")) + pad;
    const windowWidth = before + region + pad;
    const offset = Math.min(region - MAX_WIDTH, Math.max(0, Math.round(windowWidth / 2 - MAX_WIDTH / 2 - before)));
    this.settle(cx);
    this.sized = { width: headerWidth, left: offset, right: Math.round(region - MAX_WIDTH - offset) };
    run("layout.resize", { id: "center-left", px: this.sized.left });
    run("layout.resize", { id: "center-right", px: this.sized.right });
    if (!isShown) {
      run("layout.show", { id: "center-left" });
      run("layout.show", { id: "center-right" });
    }
  }

  released(e, cx) {
    const pane = props()?.pane;
    if (!pane || !e.bounds) return;
    boxes.set(pane, e.bounds);
    if (e.click_count !== 2) return;

    // The row: this tab's panes whose headers sit at this header's height, left to right.
    const tab = panes().find((p) => p.pane === pane)?.tab;
    const row = panes()
      .filter((p) => p.tab === tab && boxes.has(p.pane) && Math.abs(boxes.get(p.pane).y - e.bounds.y) < 2)
      .map((p) => ({ pane: p.pane, left: boxes.get(p.pane).x, right: boxes.get(p.pane).x + boxes.get(p.pane).width }))
      .sort((a, b) => a.left - b.left);
    const at = row.findIndex((p) => p.pane === pane);
    const next = row[at + 1];
    // Only the pane left of the boundary acts, so the row is evened once.
    if (!next || e.position.y < e.bounds.y || e.position.x < row[at].right - SLOP || e.position.x > next.left + SLOP) return;

    this.even(row.map((p) => p.pane), 0, cx);
  }

  // Moves the first boundary of the row whose left pane is off the even width, then, once the panes
  // have been laid out again, the next. One at a time because a move works as a drag does: when the
  // panes right of a boundary were split together, they all grow or shrink with it.
  even(row, moves, cx) {
    const now = row.map((p) => widths.get(p));
    if (moves >= MAX_MOVES || now.some((w) => w === undefined)) return;
    const width = now.reduce((a, b) => a + b, 0) / row.length;
    const i = now.findIndex((w, i) => i < row.length - 1 && Math.abs(w - width) > 1);
    if (i < 0) return;
    const px = Math.round((width - now[i]) / (Number(settings().zoom) || 1));
    if (px > 0) run("pane.resize", { direction: "right", pane: row[i], px });
    if (px < 0) run("pane.resize", { direction: "left", pane: row[i + 1], px: -px });
    cx.timer.after(120, (later) => this.even(row, moves + 1, later));
  }
}
