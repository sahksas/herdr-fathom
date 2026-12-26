// Herdr's agents list, made quieter for the fathom layout.
// base.js is an unchanged copy of Herdr's shipped mods/agents/main.js (herdr-app, Apache License
// 2.0), since mods can only import from their own folder.
// render() is a copy
// with the look changed; the helpers above it are copied because base.js doesn't export them.
// Agents can be hidden: they leave the list for a folded Hidden group under it, above Settings,
// kept in shared "fathom-agents.hidden" until shown again or their terminal is gone.
// A third sort groups agents by account: the config folder each runs with (Claude Code's
// CLAUDE_CONFIG_DIR, Codex's CODEX_HOME), named in ACCOUNTS.
import Agents from "./base.js";
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, settings, exec, readTextFile, appHome } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "account", label: "Grouped by account", icon: "server" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}


// The panel: a thin wash of the deep paper, so the layout's pattern shows through but stays behind the text.
const panel = (t) => (t.canvas ?? t.background).slice(0, 7) + "66";
// A section's label, in the list's own type.
const sectionLabel = (t, text) => div().text_size(12).font_semibold().text_color(t.muted).child(text);
const HIDDEN = "fathom-agents.hidden";
const HIDDEN_HEIGHT = "fathom-agents.hidden-height";
const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : "");
// Account names by config folder, in the order their groups show: {"~/work/.claude": "work", ...}.
// A folder not named shows as itself; an agent without one, as its program.
const ACCOUNTS = () => `${appHome()}/data/fathom-agents/accounts.json`;
// Prints "terminal folder" for each of the user's processes started in a Herdr terminal with a
// CLAUDE_CONFIG_DIR or CODEX_HOME, the folder under ~ when in the home folder.
const SCAN = `for d in /proc/[0-9]*; do [ -O "$d" ] || continue; { tr '\\0' '\\n' < "$d/environ"; } 2>/dev/null | awk -v h="$HOME" '
/^HC_TERMINAL_ID=/ { t = substr($0, 16) }
/^(CLAUDE_CONFIG_DIR|CODEX_HOME)=/ { c = substr($0, index($0, "=") + 1) }
END { if (t != "" && c != "") { if (index(c, h "/") == 1) c = "~" substr(c, length(h) + 1); print t, c } }'; done | sort -u`;

export default class MyAgents extends Agents {
  init(p, cx) {
    super.init(p, cx);
    this.folded?.add("hidden");
    this.hiddenHeight = shared(HIDDEN_HEIGHT);
    // Positions kept by the mod: an area left out of the tree, or under a parent that gained an
    // id, would otherwise start again at the top.
    this.listScroll = ScrollHandle.new();
    this.hiddenScroll = ScrollHandle.new();
    // Each agent's config folder, null when it has none; filled by scan().
    this.folders = new Map();
    this.names = {};
    readTextFile(ACCOUNTS()).then((text) => { this.names = JSON.parse(text); cx.notify(); }).catch(() => {});
  }

  // Reads the config folders of the agents on machine ("" for this computer). /proc is Linux only:
  // elsewhere the agents go by their program.
  scan(machine, addresses, cx) {
    this.scanning ??= new Set();
    if (this.scanning.has(machine)) return;
    this.scanning.add(machine);
    cx.spawn(async (cx) => {
      const r = machine || window()?.platform === "linux"
        ? await exec("sh", ["-c", SCAN], { on: machine || undefined, timeout: 20000 }).catch(() => ({ stdout: "" }))
        : { stdout: "" };
      const found = new Map(r.stdout.split("\n").filter(Boolean).map((l) => {
        const [id, ...folder] = l.split(" ");
        return [machine ? `${machine}/${id}` : id, folder.join(" ")];
      }));
      for (const a of addresses) this.folders.set(a, found.get(a) ?? null);
      this.scanning.delete(machine);
      cx.notify();
    });
  }

  // The sort menu, from SORTS above (base.js keeps its own two).
  sortMenu(t) {
    const on = sortOf().id;
    return v_flex().w_full().p(5).bg(t.popover).text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex().id(`sort-${s.id}`).h(31).px(8).gap(9).rounded(7).items_center()
        .text_color(t.foreground).hover((el) => el.bg(t.hover))
        .on_click(() => { setShared("agents.sort", s.id); closeOverlay(props().overlay); })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const zoom = Number(settings().zoom) || 1;
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    // A hidden terminal that is gone is forgotten, unless its whole machine is out of reach.
    const known = new Set(all.map((x) => x.address)), reached = new Set(all.map((x) => machineOf(x.address)));
    const hiddenList = shared(HIDDEN) ?? [];
    const keptHidden = hiddenList.filter((h) => known.has(h) || !reached.has(machineOf(h)));
    if (keptHidden.length !== hiddenList.length) setShared(HIDDEN, keptHidden);
    const hidden = new Set(keptHidden);
    const hiddenAgents = list.filter((a) => hidden.has(a.address));
    list = list.filter((a) => !hidden.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    const byAccount = sort.id === "account";
    // By account: the agents whose folder isn't known yet are read, a machine at a time.
    const account = (a) => {
      const folder = this.folders.get(a.address);
      return folder ? (this.names[folder] ?? folder) : a.program?.name || "Other";
    };
    if (byAccount) {
      // An agent that left is read again when it comes back: the terminal may run another account.
      for (const address of this.folders.keys()) if (!this.listed.has(address)) this.folders.delete(address);
      const unknown = list.filter((a) => !this.folders.has(a.address));
      for (const machine of new Set(unknown.map((a) => machineOf(a.address)))) {
        this.scan(machine, unknown.filter((a) => machineOf(a.address) === machine).map((a) => a.address), cx);
      }
    }
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = kidStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority || byAccount) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    if (byAccount) {
      // Named accounts in ACCOUNTS's order, then the others by name; within one, by priority.
      const named = Object.values(this.names);
      const order = (a) => { const i = named.indexOf(account(a)); return i < 0 ? named.length : i; };
      list = [...list].sort((x, y) => order(x) - order(y) || account(x).localeCompare(account(y)));
    }
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = []) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      const isHidden = hidden.has(a.address);
      const hide = div()
        .id(`hide-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isHidden ? "Show in the list" : "Hide from the list")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          setShared(HIDDEN, isHidden ? keptHidden.filter((h) => h !== a.address) : [...keptHidden, a.address]);
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/fathom-agents/${isHidden ? "eye" : "eye-off"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || byAccount || isPinned;
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.raised))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(full && more ? 120 : 200).truncate().text_color(a.focused ? t.foreground : idle ? t.dim : t.muted).when(a.focused, (el) => el.font_semibold()).child(name))
          .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(this.hovered === a.address, el => el.child(hide).when(!isHidden, el => el.child(pin)))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : byAccount ? `acc-${account(a)}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : byAccount ? account(a) : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(10)
        .h(32)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(12)
        .font_semibold()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || byAccount || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(panel(t))
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(sectionLabel(t, "Agents"))
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "fathom-agents", kind: "popup", width: 200, height: 171, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !hiddenAgents.length && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").track_scroll(this.listScroll).children(rows))
      // Hidden stays at the bottom, above Settings, wherever the list is scrolled.
      // A scroll area scrolls only with a set height (max_h alone clips): rows are 30px, sub-rows 26px.
      // Dragging the line above it sets its height, kept in shared HIDDEN_HEIGHT; a double-click
      // gives it back its own.
      .when(!collapsed && hiddenAgents.length > 0, (el) => {
        const open = !this.folded.has("hidden");
        const items = open ? hiddenAgents.flatMap(withKids) : [];
        const content = hiddenAgents.length * 30 + (items.length - hiddenAgents.length) * 26;
        const height = Math.min(this.hiddenHeight ?? 240, content);
        return el
          .on_size_change((size) => { this.panelPx = size.height; })
          .on_window_mouse_move((e, cx) => {
            if (!this.drag) return;
            if (e.pressed_button !== "left") { this.drag = null; return; }
            // The list above keeps at least about two rows.
            const most = Math.max(30, Math.min(content, (this.panelPx ?? 0) / zoom - 160));
            this.hiddenHeight = Math.min(most, Math.max(30, this.drag.px - (e.position.y - this.drag.y) / zoom));
            cx.notify();
          })
          .on_window_mouse_up("left", () => { if (this.drag) { this.drag = null; setShared(HIDDEN_HEIGHT, this.hiddenHeight); } })
          .child(div().id("ag-hidden-split").h(7).flex_none().flex().flex_col().justify_center()
            .when(open, (s) => s.cursor_row_resize().hover((st) => st.bg(t.hover))
              .on_mouse_down("left", (e, cx) => {
                cx.stop_propagation();
                if (e.click_count === 2) { this.drag = null; this.hiddenHeight = null; setShared(HIDDEN_HEIGHT, null); cx.notify(); return; }
                this.drag = { y: e.position.y, px: height };
              }))
            .child(div().h(1).w_full().bg(t.border)))
          .child(v_flex().flex_none().px(8).pb(8)
            .child(header({ id: "hidden", label: "Hidden", status: null, members: hiddenAgents }))
            .when(open, (el) => el.child(v_flex().id("ag-hidden").h(height).overflow_y_scrollbar().mode("always").track_scroll(this.hiddenScroll).children(items))));
      })
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
