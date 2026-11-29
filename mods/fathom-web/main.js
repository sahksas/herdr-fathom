// The web panel: webtab (github.com/Stormxftw/herdr-webtab, Apache License 2.0) in the side panel's
// `web` block. base.js is an unchanged copy of webtab 0.2.0's mods/webtab/main.js; the engine it
// starts is the installed mods/webtab. Added here: the browser starts only once the panel shows this
// block, a terminal selection sent by fathom-menu opens here, frames fill the view at any zoom,
// frames of an earlier size go once the new size is drawn, and the panel has the other panels' frame.
import WebTab from "./base.js";
import { div } from "gpui-kit";
import { layout, shared, settings, theme } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

function shown() {
  const root = layout();
  const panel = find(root, "panel");
  return Boolean(panel) && !panel.hidden && find(root, "panel-body")?.active === "web";
}

// The selection as an address: its first http(s) URL, else the text itself (webtab searches it).
function address(text) {
  const s = (text ?? "").trim();
  return s.match(/https?:\/\/[^\s"'<>]+/)?.[0] ?? s.split(/\s+/).join(" ");
}

export default class FathomWeb extends WebTab {
  init(p, cx) {
    // A request older than this copy is from before a restart: leave it.
    this.done = Date.now() - 10000;
    super.init(p, cx);
  }

  async run(cx, pr) {
    while (!shown()) await cx.sleep(500);
    return super.run(cx, pr);
  }

  onMsg(m, cx) {
    // The engine sizes frames in window px (on_size_change); image() sizes are layout px.
    if (m.t === "frame") {
      const zoom = settings().zoom || 1;
      m = { ...m, w: m.w / zoom, h: m.h / zoom };
    }
    super.onMsg(m, cx);
    if (m.t === "attached") this.openRequested(cx);
  }

  // base.js draws a new frame under the ones on screen, since image() shows nothing until a file is
  // decoded, and keeps 3 of them. Scrolling sends frames faster than they decode, so all 3 can be
  // undecoded at once and the view flashes white: keep 10 (the engine keeps the last 12 files). After a
  // resize, a larger old frame shows around the new ones (a second scrollbar): drop the old size once
  // two frames of the new size are drawn.
  promote() {
    this.frames.push(this.incoming);
    this.incoming = null;
    const top = this.frames.at(-1);
    const same = this.frames.filter((f) => f.w === top.w && f.h === top.h);
    this.frames = (same.length >= 2 ? same : this.frames).slice(-10);
  }

  // fathom-menu copies the selection, then sets "fathom-web.open" to { at }.
  openRequested(cx) {
    const req = shared("fathom-web.open");
    if (!req || req.at <= this.done || !this.sock || !this.target) return;
    this.done = req.at;
    const url = address(cx.read_from_clipboard());
    if (url) this.cmd({ t: "navigate", url });
  }

  render(cx) {
    this.openRequested(cx);
    const t = theme();
    return div().size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border)
      .child(super.render(cx));
  }
}
