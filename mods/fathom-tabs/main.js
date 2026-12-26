// Herdr's tab bar, plus a Skills button beside Files and Changes, and on Windows Git Bash
// and PowerShell, that show those panels (blocks of the layout's panel-body stack), and one for each program in
// data/fathom-tabs/shells.json. Each shell is one
// terminal for the whole window, started here, and its block added, when its panel opens; the panel
// closes when it exits. As in Herdr's own layout, the shown tab
// joins the surface below it: the bar is painted around it, so the seabed under the panes shows
// through the tab.
//
// base.js is an unchanged copy of Herdr's shipped mods/tabs/main.js (herdr-app, Apache License
// 2.0), since mods can only import from their own folder. Everything here extends it; only render() and its helpers are copies.
import Tabs from "./base.js";
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, layout, settings, nextCommand, focused, terminals, hc, home, notify, appHome } from "herdr";
import * as fs from "fs/promises";

// Copied from base.js, which doesn't export them; render() below needs them.
function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The bar's color. The layout leaves the tabs block unpainted, so that the shown tab can stay clear.
const CHROME = "#224ac0";
// The shown tab's height; the bar paints the rest of its height above it. The scroll row starts
// with a spacer, so tab i is its item i + 1.
const TAB_HEIGHT = 35;
// The shell panels by block id: the terminal's name, as the block shows it, and what it runs. PowerShell
// goes without its profile, which can start another shell inside Herdr. The two are for Windows; the
// person's own come from OWN: [{id, label, argv, on}], on: the machine (this computer when left out).
const SHELLS = {
  "git-bash": { windows: true, label: "Git Bash", name: "fathom-git-bash", argv: ["C:\\Program Files\\Git\\bin\\bash.exe", "--login", "-i"] },
  "powershell": { windows: true, label: "PowerShell", name: "fathom-powershell", argv: ["pwsh", "-NoLogo", "-NoProfile"] },
};
const OWN = () => `${appHome()}/data/fathom-tabs/shells.json`;
// The shell's terminal as Herdr's commands and blocks name it.
const address = ({ on, name }) => (on ? `${on}/${name}` : name);
// A shell's block in the layout, framed like a pane.
const shellBlock = (id) => ({
  id, type: "block", content: { terminal: address(SHELLS[id]) }, background: "background", radius: 12,
  border: { width: 1, color: "#f3f5f933" }, focus: { border: { width: 1, color: "#f3f5f9b3" } },
});
const isLive = (id) => terminals().some((x) => x.name === SHELLS[id].name && x.state === "live");

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

// A starred space (fathom-spaces) keeps its last tab: a fresh shell tab opens before that one closes,
// so the space stays and no "Close space?" comes up. It opens where the closing tab's terminal is
// now; the space's own folder is only where it was first made.
function closeTab(space, tab) {
  const starred = (shared("fathom-spaces.stars") ?? []).some((s) => s.id === space?.id);
  if (starred && space.tabs.length === 1) {
    const here = panes().find((p) => p.tab === tab.id && p.cwd)?.cwd ?? space.folder;
    run("tab.new", { space: space.id, ...(here ? { folder: here } : {}) });
  }
  run("tab.close", { id: tab.id });
}

export default class MyTabs extends Tabs {
  init(p, cx) {
    super.init(p, cx);
    cx.spawn(async (cx) => {
      const text = await fs.readFile(OWN(), "utf8").catch(() => null);
      if (!text) return;
      for (const { id, ...shell } of JSON.parse(text)) SHELLS[id] = { ...shell, name: `fathom-${id}` };
      cx.notify();
    });
    // keys.json binds the close keys here: "fathom-tabs.close" closes the shown tab as its × does, and
    // "fathom-tabs.close-pane" the focused pane, a starred space's last one after a fresh tab opens.
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        const space = spaces().find((s) => s.active);
        const tab = space?.tabs.find((x) => x.active);
        if (!tab) continue;
        if (command === "close") closeTab(space, tab);
        if (command === "close-pane") {
          const pane = focused()?.pane;
          if (!pane) continue;
          if (panes().filter((x) => x.tab === tab.id).length === 1) closeTab(space, tab);
          else run("pane.close", { pane });
        }
      }
    });
  }

  // Shows a shell's panel, its terminal started first: a block shown before its terminal runs
  // fails to attach and doesn't try again until it is shown anew. Herdr takes the block out of the
  // layout when its terminal ends, so it is put back here.
  openShell(id, cx, focus) {
    const { label, name, argv, on } = SHELLS[id];
    cx.spawn(async (cx) => {
      if (!isLive(id)) {
        this.starting = id;
        const r = await hc(["run", "--bg", "--rm", "--no-parent", "--name", name, ...(on ? ["--on", on] : ["--cwd", home()]), "--", ...argv]);
        // The name is taken when the terminal runs already but isn't listed yet.
        if (r.code !== 0 && !(r.stdout + r.stderr).includes("name_taken")) {
          this.starting = null;
          return notify({ title: `Cannot open ${label}`, body: r.stderr.trim(), level: "error" });
        }
      }
      const tree = layout(), body = find(tree, "panel-body");
      if (!body.children.some((c) => c.id === id)) {
        body.children.push(shellBlock(id));
        run("layout.set", { layout: tree });
      }
      run("layout.select", { stack: "panel-body", child: id });
      run("layout.show", { id: "panel" });
      if (focus) cx.timer.after(100, () => run("pane.focus", { terminal: address(SHELLS[id]) }));
    });
  }

  // Closes the panel when the shell it shows exits: its block is gone, and another would show. A panel that comes back without one (a space's panel
  // restored after a restart) is closed and opened with a new one.
  syncShell(panel, body, cx) {
    const open = panel && !panel.hidden && SHELLS[body?.active] ? body.active : null;
    if (this.starting && isLive(this.starting)) this.starting = null;
    if (open && this.starting !== open && !isLive(open)) {
      run("layout.hide", { id: "panel" });
      if (this.shellOpen !== open) this.openShell(open, cx, false);
    }
    if (this.shellOpen && panel && !panel.hidden && !body.children.some((c) => c.id === this.shellOpen)) run("layout.hide", { id: "panel" });
    this.shellOpen = open;
  }

  // Copied from base.js render(); the lines with "skills", "fathom-menu" and SHELLS, and closeTab and syncShell, are the additions.
  render(cx) {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active + 1);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(12).gap(7).rounded_t(9).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active + 1); cx.notify(); }))
        .text_color(c.active ? t.foreground : t.muted)
        .when(!c.active, el => el.hover(s => s.bg(t.hover)))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "fathom-menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); closeTab(space, c); }).child(svg("mods/pane/close.svg").size(12))));
      // Around the shown tab the bar curves: inward at its top corners, outward at its foot.
      if (!c.active) return h_flex().id(`tab-slot-${c.id}`).h_full().px(2).items_end().flex_none().bg(CHROME)
        .when(i === active - 1, el => el.rounded_br(9)).when(i === active + 1, el => el.rounded_bl(9)).child(tab);
      const corner = side => svg(`mods/fathom-tabs/corner-${side}.svg`).size(9).absolute().top(0).text_color(CHROME);
      return v_flex().id(`tab-slot-${c.id}`).h_full().flex_none()
        .child(div().flex_1().bg(CHROME))
        .child(div().relative().child(tab).child(corner("left").left(0)).child(corner("right").right(0)));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const shells = Object.keys(SHELLS).filter((id) => !SHELLS[id].windows || w?.platform === "windows");
    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "skills", ...shells.filter((id) => find(body, id))];
    this.syncPanel(space, panel, body, enabled);
    this.syncShell(panel, body, cx);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => {
          if (on) run("layout.hide", { id: "panel" });
          else if (SHELLS[id]) this.openShell(id, cx, true);
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full().min_w(0)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active + 1); cx.notify(); } })
        .child(div().w(lightsPadding).h_full().flex_none().bg(CHROME).when(active === 0, el => el.rounded_br(9)))
        .children(shown.map(item))
        .child(div().flex_1().min_w(0).h_full().bg(CHROME).when(active >= 0 && active === shown.length - 1, el => el.rounded_bl(9))))
      .child(h_flex().h_full().flex_none().pl(3).pr(10).gap(3).items_center().bg(CHROME)
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .child(panelButton("skills", "Skills", "mods/fathom-tabs/skills.svg"))
      .children(shells.map((id) => panelButton(id, SHELLS[id].label, "mods/workspace-chrome/terminal.svg")))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close")))));
  }
}
