// Shows the Claude Code running in a pane as a chat (chat.js), in the pane's place. The button is on
// the pane's header (fathom-pane), which keeps the list of such terminals in shared CHATS.
//
// Two things in one mod. As the zero-wide block `chat-layer` beside the tab's block, it opens a
// borderless floating window over each such pane of the shown tab, and closes it when the pane goes
// out of sight: only floating windows are drawn above terminals and still below dialogs and
// notifications. In such a window, it is the chat.
import { View, div, image } from "gpui-kit";
import { Popup } from "gpui-base";
import { checking, closeOverlay, layout, openOverlay, panes, props, setShared, settings, shared, spaces, terminals, theme } from "herdr";
import Chat, { CHATS, overlays } from "./chat.js";

// The windows open now, by pane: a window that isn't in it, as after a reload, closes itself.
const WINDOWS = "fathom-chat.windows";
// Where each pane's header is, as fathom-pane reports it: { x, y, width } in window px. x and y are
// null until the pointer has moved since the header last changed its width.
const BOXES = "fathom-pane.boxes";
// The header's height and the pane's border, in layout px.
const HEADER = 30, BORDER = 1;
const IDLE = 3000;
// The size of the picture behind the panes (`background` of the layout's `work`).
const FIELD = { width: 2560, height: 1040 };

function node(tree, id) {
  if (!tree || tree.id === id) return tree ?? null;
  for (const child of tree.children ?? []) {
    const found = node(child, id);
    if (found) return found;
  }
  return null;
}
const px = (n) => (n && !n.hidden ? n.size?.px ?? 0 : 0);
// Where the part right of the sidebar and its line starts, in window px.
function workLeft(tree, zoom) {
  const sidebar = Math.round(px(node(tree, "sidebar")) * zoom);
  return sidebar && sidebar + 1;
}

export default class FathomChat extends View {
  init() {
    this.overlay = props()?.overlay ?? null;
    if (!this.overlay && !checking()) setShared(WINDOWS, {});
  }

  close() {
    if (!this.overlay) for (const w of Object.values(shared(WINDOWS) ?? {})) closeOverlay(w.id);
  }

  render(cx) {
    if (this.overlay) return this.window(cx);
    const wanted = this.height ? this.places() : {};
    const key = JSON.stringify(wanted);
    if (key !== this.key && !checking()) {
      this.key = key;
      cx.timer.after(0, (cx) => this.place(wanted, key, cx));
    }
    return div().id("chat-layer").size_full().on_size_change((size, cx) => { this.height = size.height; cx.notify(); });
  }

  // Where a chat goes, by pane: { address, x, y, width, height }, x and y in window px, the
  // size in layout px, as openOverlay takes them.
  places() {
    // A terminal goes back to a shell when Claude Code ends or this computer restarts.
    const chats = panes().filter((p) => p.program?.key === "claude" && shared(CHATS)?.includes(p.terminal)).map((p) => p.terminal);
    const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active)?.id;
    const all = panes().filter((p) => p.tab === tab);
    const shown = all.some((p) => p.zoomed) ? all.filter((p) => p.zoomed) : all;
    if (!shown.some((p) => chats.includes(p.terminal))) return {};

    const tree = layout();
    const zoom = Number(settings().zoom) || 1;
    const pad = Number(node(tree, "work-body")?.padding) || 0;
    const top = (px(node(tree, "tabs")) + pad) * zoom;
    const boxes = shared(BOXES) ?? {};
    // A pane alone starts where the tab's area does, each part of the way there in whole px; more
    // than one are where their headers say.
    const left = workLeft(tree, zoom) + Math.round(pad * zoom) + Math.round(px(node(tree, "center-left")) * zoom) + BORDER;
    const placed = shown.length > 1
      ? shown.map((p) => ({ ...p, box: boxes[p.pane] }))
      : [{ ...shown[0], box: { ...boxes[shown[0].pane], x: left, y: top + BORDER * zoom } }];
    if (placed.some((p) => !p.box?.width || p.box.y == null)) return {};

    const gap = (Number(node(tree, "main")?.content?.pane?.gap) || 0) + 2 * BORDER;
    const found = {};
    for (const { pane, terminal, box } of placed) {
      if (!chats.includes(terminal)) continue;
      // Down to the pane below, or to the end of the tab's area.
      const below = placed.map((p) => p.box)
        .filter((b) => b.y > box.y + 2 && b.x < box.x + box.width && b.x + b.width > box.x)
        .map((b) => b.y - gap * zoom);
      const y = box.y + HEADER * zoom;
      const height = Math.min(top + this.height - BORDER * zoom, ...below) - y;
      found[pane] = { address: terminal, x: Math.ceil(box.x), y: Math.round(y), width: Math.round(box.width / zoom), height: Math.round(height / zoom) };
    }
    return found;
  }

  // Opens and closes the windows. One can't be moved, so a pane that moved gets a new one, once it
  // stays where it is.
  place(wanted, key, cx) {
    const open = { ...shared(WINDOWS) };
    let moved = false;
    for (const [pane, w] of Object.entries(open)) {
      if (JSON.stringify(wanted[pane]) === w.at) continue;
      closeOverlay(w.id);
      delete open[pane];
      moved ||= Boolean(wanted[pane]);
    }
    if (moved) {
      setShared(WINDOWS, open);
      return cx.timer.after(150, (cx) => this.key === key && this.place(wanted, key, cx));
    }
    for (const [pane, at] of Object.entries(wanted)) {
      if (open[pane]) continue;
      const id = openOverlay({
        mod: "fathom-chat", props: { ...at, pane }, kind: "window", frame: "none",
        at: { x: at.x, y: at.y }, width: at.width, height: at.height,
      });
      open[pane] = { id, at: JSON.stringify(at) };
    }
    setShared(WINDOWS, open);
  }

  // The chat in its window, told how its terminal is doing. A view can't be made or told anything
  // during render.
  window(cx) {
    const { address, pane } = props();
    const me = panes().find((p) => p.pane === pane);
    const live = {
      address, status: me?.status ?? null, focused: Boolean(me?.focused), front: Boolean(this.front),
      doing: terminals().find((t) => t.address === address)?.report?.msg ?? null,
    };
    const key = JSON.stringify(live);
    if (key !== this.key) {
      this.key = key;
      cx.timer.after(0, (cx) => {
        if (shared(WINDOWS)?.[pane]?.id !== this.overlay) return closeOverlay(this.overlay);
        if (this.chat) return this.chat.set_props(live);
        this.chat = cx.new(Chat, live);
        cx.notify();
      });
    }
    if (!this.chat) return div();
    const frame = node(layout(), "main")?.content?.pane;
    const color = frame?.border?.color ?? "border";
    const { width, height } = props();
    const front = this.front;
    const content = div().relative().w(width).h(height).overflow_hidden().bg(theme().canvas)
      .on_window_mouse_move((e, cx) => this.pointer(e, cx))
      // A press drags a floating window, unless it is stopped; but then it can't select text either.
      // In front, it does not reach the window.
      .on_mouse_down("left", (_e, cx) => { if (!front) cx.stop_propagation(); })
      .child(this.field())
      // The window's square corners cover the pane's round ones.
      .child(div().absolute().top(-20).left(-BORDER).right(-BORDER).bottom(-BORDER).rounded(frame?.radius ?? 0).border_1().border_color(theme()[color] ?? color))
      .child(div().absolute().top(0).left(0).size_full().child(this.chat));
    // A Popup either way: the texts keep their heights, and with them the list its place, and the selection.
    return Popup.new("chat-front", front ? div().size_full() : content).anchor("top_left").when(front, (el) => el.content(content));
  }

  // While the pointer moves over the chat, and for IDLE after, the chat is in front of its window, as a
  // Popup's content. That covers dialogs too: not while there is one.
  pointer(e, cx) {
    const { x, y } = e.local_position;
    this.over = x >= 0 && y >= 0 && x < e.bounds.width && y < e.bounds.height;
    this.held = Boolean(e.pressed_button);
    this.movedAt = Date.now();
    if (!this.over || this.watching) return;
    this.watching = true;
    cx.spawn(async (cx) => {
      do {
        const front = !(await overlays());
        if (front !== this.front) { this.front = front; cx.notify(); }
        await new Promise((done) => cx.timer.after(500, () => done()));
      } while (this.held || (this.over && Date.now() - this.movedAt < IDLE));
      this.watching = this.front = false;
      cx.notify();
    });
  }

  // The part of the picture behind the panes that this window hides, laid as the layout lays it:
  // over all that is right of the sidebar, cut to fit.
  field() {
    const tree = layout();
    const picture = node(tree, "work")?.background?.image;
    if (!picture) return div();
    const zoom = Number(settings().zoom) || 1;
    const all = globalThis.window.viewport_size();
    const left = workLeft(tree, zoom);
    const scale = Math.max((all.width - left) / FIELD.width, all.height / FIELD.height);
    const width = FIELD.width * scale, height = FIELD.height * scale;
    const { x, y } = props();
    return image(picture).absolute().w(width / zoom).h(height / zoom)
      .left((left + (all.width - left - width) / 2 - x) / zoom).top(((all.height - height) / 2 - y) / zoom);
  }
}
