// The conversation of the Claude Code running in a pane's terminal, shown as a chat over it: your
// messages on the right, Claude's answers as Markdown, the tools it uses as a line that opens to
// show what went in and what came back.
//
// Claude Code goes on running in the terminal. What it says is read from its own transcript by
// transcript.pl, which waits on the terminal's machine for more; a message typed here is typed into
// the terminal by `hc send`, after the paths of its attached files, one a line: Claude Code takes in
// those of pictures as if they were dropped on it, and reads the others itself. What it asks isn't in
// the transcript until it is answered: dialog.js reads it from the terminal's screen, and an answer
// given here is keys pressed there.
//
// Under the input are the session's subagents and what each is doing; a press on one shows its own
// conversation beside this one, in a second Chat that only reads.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextView, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { appHome, checking, exec, hc, home, openOverlay, run, setShared, shared, terminalRows, theme, window } from "herdr";
import { readDialog, same } from "./dialog.js";

// How much of the transcript's end is read at first, and how many items show; "Show earlier"
// multiplies both.
const BACK = 4_000_000;
const SHOWN = 120;
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
// What a tool's line says after its name: the input field that tells most.
const GIST = ["description", "command", "file_path", "path", "pattern", "url", "query", "prompt", "skill"];
// Tools that keep a line of their own; the others that follow one another share one.
const ALONE = ["AskUserQuestion", "Agent", "Task", "ExitPlanMode"];
// What a line of several says, by tool: what was done, then to what.
const DID = {
  Bash: ["Ran", "shell command"], PowerShell: ["Ran", "shell command"], Read: ["Read", "file"],
  Edit: ["Edited", "file"], Write: ["Edited", "file"], NotebookEdit: ["Edited", "file"],
  Grep: ["Searched for", "pattern"], Glob: ["Searched for", "pattern"],
  WebSearch: ["Searched the web", "time"], WebFetch: ["Fetched", "page"],
};
// Where Ctrl+R searches, as the terminal calls and orders them.
const SCOPES = ["everywhere", "session", "project"];
const ago = (at) => {
  const m = Math.max(0, Math.floor((Date.now() - at) / 60000));
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
};
const MENU_KEYS = ["up", "down", "tab", "enter"];
// The colors Claude Code gives subagents.
const COLORS = { red: "#f87171", blue: "#60a5fa", green: "#4ade80", yellow: "#facc15", purple: "#c084fc", orange: "#fb923c", pink: "#f472b6", cyan: "#22d3ee" };
// A subagent's conversation goes beside this one in a pane at least this wide, else over it.
const SPLIT = 860;
const PERL = "C:\\Program Files\\Git\\usr\\bin\\perl.exe";

const quote = (s) => `'${s.replace(/'/g, "''")}'`;
const plain = (s) => s.replace(/\s+/g, " ").trim();
const isImage = (path) => /\.(png|jpe?g|gif|webp)$/i.test(path);
// A picture of PICTURES as large as fits in a box; image() alone fits only the width.
function picture(name, width, height) {
  const [, w, h] = /-(\d+)x(\d+)\./.exec(name) ?? [0, width, height];
  const scale = Math.min(width / w, height / h, 1);
  return image(`${PICTURES}/${name}`).w(w * scale).h(h * scale).flex_none();
}
const nameOf = (path) => path.split(/[\\/]/).pop();
const lines = (r) => {
  if (r.code !== 0) throw new Error(r.stderr.trim().split(/\r?\n/)[0] || "cannot read the conversation");
  return r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l));
};
const onWindows = () => window()?.platform === "windows";

// Where the conversations' pictures are put: image() shows only files of the app's folder.
const PICTURES = "data/fathom-chat/images";

// Runs transcript.pl for a machine (null: this one). It takes the folder for pictures last.
async function transcript(on, args) {
  const folder = `${appHome()}/${PICTURES}`.replace(/\\/g, "/");
  return lines(await exec(onWindows() ? PERL : "perl", [`${appHome()}/mods/fathom-chat/transcript.pl`,
    ...(on ? ["on", on, folder, ...args] : args[0] === "read" ? [...args, folder] : args)], { timeout: 70000 }));
}

// Copies pictures to where they can be shown; returns their names there, null for one it can't read.
async function keep(paths) {
  if (!paths.length) return [];
  return (await transcript(null, ["keep", `${appHome()}/${PICTURES}`.replace(/\\/g, "/"), ...paths])).map((r) => r.file);
}

// The Claude Code of a terminal: its process and config folder, or null.
async function findClaude(on, terminal) {
  const id = terminal.split("/").pop();
  const [found] = on || !onWindows()
    ? await transcript(on, ["find", id])
    : lines(await exec("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${appHome()}/mods/fathom-chat/find.ps1`, id, home()]));
  return found?.pid ? found : null;
}

// The slash commands Claude Code has in a folder, as the initialize answer of one that is asked only
// that lists them. Hooks and MCP servers stay off.
async function readCommands(on, cwd, config) {
  const flags = "--strict-mcp-config --input-format stream-json --output-format stream-json --verbose --no-session-persistence";
  const r = await (on || !onWindows()
    ? exec("sh", ["-c", `cd "$1" || exit; PATH="$HOME/.local/bin:$PATH"; export CLAUDE_CONFIG_DIR="$2"
printf '%s\\n' '{"type":"control_request","request_id":"init","request":{"subtype":"initialize"}}' | claude -p --settings '{"disableAllHooks":true}' ${flags}`, "sh", cwd, config], { on, timeout: 60000 })
    : exec("powershell", ["-NoProfile", "-Command", `Set-Location -LiteralPath ${quote(cwd)}; @{type='control_request';request_id='init';request=@{subtype='initialize'}} | ConvertTo-Json -Compress`
      + ` | claude.cmd -p --settings ${quote(`${appHome()}/mods/fathom-chat/quiet.json`)} ${flags}`], { timeout: 60000 }));
  const line = r.stdout.split(/\r?\n/).find((l) => l.includes('"control_response"'));
  // Names that start with "__" are Claude Code's internal ones.
  return line ? JSON.parse(line).response.response.commands.filter((c) => !c.name.startsWith("__")) : null;
}

// The clipboard's files, or its picture saved as a new file in the temporary folder: their paths.
async function clipboardFiles() {
  const r = await (onWindows()
    ? exec("powershell", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", `${appHome()}/mods/fathom-chat/clipboard.ps1`])
    : exec("sh", ["-c", `f="$(mktemp -d)/pasted.png"
if [ "$(uname)" = Darwin ]; then osascript -e 'on run [f]' -e 'set d to the clipboard as «class PNGf»' -e 'set h to open for access (POSIX file f) with write permission' -e 'write d to h' -e 'close access h' -e 'end run' "$f"
elif [ -n "$WAYLAND_DISPLAY" ] && command -v wl-paste >/dev/null; then wl-paste --type image/png > "$f"
else xclip -selection clipboard -t image/png -o > "$f"; fi >/dev/null && [ -s "$f" ] && echo "$f"`]));
  return r.stdout.split(/\r?\n/).filter(Boolean);
}

// Each folder's commands by machine, config folder and folder (null while they are read): asking
// starts a Claude Code, so each is asked once.
const commands = new Map();

// The terminals shown as a chat, by address. The button on a pane's header (fathom-pane) changes it.
export const CHATS = "fathom-chat.terminals";
function showTerminal(address) {
  setShared(CHATS, (shared(CHATS) ?? []).filter((a) => a !== address));
  run("pane.focus", { terminal: address });
}

// The dialogs, popups and windows open now, chats and notices left out: only `herdr-app status` tells.
export async function overlays() {
  const r = await exec("herdr-app", ["status"]).catch(() => null);
  return r?.code === 0 ? JSON.parse(r.stdout).overlays.filter((name) => !["fathom-chat", "toast"].includes(name)).length : 0;
}

// Markdown that shows a message as it was typed.
const literal = (s) => s.trim().replace(/[!-/:-@[-`{-~]/g, "\\$&").replace(/^[ \t]+/gm, (pad) => pad.replace(/./g, (c) => `&#${c.charCodeAt(0)};`)).replace(/\n(?!\n)/g, "  \n");
// An answer's Markdown in parts: { text }, and { code, language } for its code blocks.
function parts(markdown) {
  const all = [];
  let fence = null;
  for (const line of markdown.split("\n")) {
    const [, marks, language] = /^(`{3,}|~{3,})([^`]*)$/.exec(line) ?? [];
    if (fence && marks?.startsWith(fence) && !language.trim()) fence = null;
    else if (fence) all.at(-1).code.push(line);
    else if (marks) { fence = marks; all.push({ code: [], language: language.trim() }); }
    else if (all.at(-1)?.text) all.at(-1).text.push(line);
    else all.push({ text: [line] });
  }
  return all.map((p) => (p.code ? { code: p.code.join("\n"), language: p.language } : { text: p.text.join("\n") }))
    .filter((p) => p.code !== undefined || p.text.trim());
}

// Each terminal's conversation as read so far, and the message being typed: a chat's window is opened
// anew whenever its pane moves, and goes on from here.
const conversations = new Map();

export default class Chat extends View {
  // props: { address, status, doing, focused }: the terminal, its agent's status and what it says it
  // is doing, and whether its pane has the focus. For a subagent's conversation also agent, its row
  // of `m.agents`, claude, what findClaude found, and session.
  init(p, cx) {
    this.address = p.address;
    this.on = p.address.includes("/") ? p.address.split("/")[0] : null;
    const key = p.agent ? `${p.address}|${p.agent.id}` : p.address;
    this.m = conversations.get(key);
    if (!this.m) {
      // agents: this session's; shown: the id of the one whose conversation is open.
      this.m = { claude: p.claude ?? null, problem: null, back: BACK, most: SHOWN, open: new Set(), draft: null, files: [], agents: [], shown: null };
      this.clear(p.agent ? `${p.session}/subagents/${p.agent.id}` : "", -BACK);
      conversations.set(key, this.m);
    }
    // The last view opened on a conversation is the one that reads it.
    this.m.reader = this;
    this.input = TextareaState.new({ placeholder: "Message Claude" });
    this.input.set_auto_grow(1, 10);
    if (this.m.draft) {
      this.input.set_value(this.m.draft);
      const end = this.input.value().length;
      this.input.set_selected_range({ start: end, end });
    }
    // Ctrl+Enter (Cmd+Enter on macOS) sends; on Enter the textarea starts a new line itself.
    this.input.on("submit", (e, cx) => e.secondary && this.send(cx));
    this.pick = 0;
    // While an earlier message is recalled: { list, at, draft, whole }: the messages to go
    // through, its place there, the draft it took the place of, and whether earlier sessions were read.
    this.past = null;
    this.input.on("change", (_e, cx) => {
      this.pick = 0; this.past = null;
      this.m.draft = this.input.content();
      if (this.typed()) this.listCommands(cx);
      cx.notify();
    });
    this.input.on("blur", (_e, cx) => cx.spawn((cx) => this.afterDialog(cx)));
    this.input.on("paste_other", (_e, cx) => this.attach(clipboardFiles(), cx));
    // While the command list shows, its keys reach this view before the textarea's own bindings.
    try { cx.bind_keys(MENU_KEYS.map((k) => ({ keystroke: k, action: `fathom-chat::${k}`, context: "FathomChatMenu > Input" }))); } catch {}
    // Bound only while recalls() says so: a key handled here never gets to the input.
    try { cx.bind_keys(["up", "down"].map((k) => ({ keystroke: k, action: `fathom-chat::${k}`, context: `FathomChat_${k} > Input` }))); } catch {}
    try { cx.bind_keys(["FathomChat", "FathomChat > Input"].map((context) => ({ keystroke: "escape", action: "fathom-chat::escape", context }))); } catch {}
    // Ctrl+R's search while it is open: { all, at, scope }, the prompts (null while they are read), the
    // chosen one's place in found() and the place in SCOPES.
    this.search = null;
    this.query = InputState.new({ placeholder: "Search your prompts" });
    this.query.on("change", (_e, cx) => { if (this.search) this.search.at = 0; cx.notify(); });
    this.query.on("submit", (_e, cx) => this.search && this.endSearch(this.found()[this.search.at], cx));
    try {
      cx.bind_keys([
        ...["FathomChat", "FathomChat > Input"].map((context) => ({ keystroke: "ctrl-r", action: "fathom-chat::search", context })),
        ...[["up", "up"], ["down", "down"], ["ctrl-s", "scope"]].map(([keystroke, name]) => ({ keystroke, action: `fathom-chat::${name}`, context: "FathomChatSearch > Input" })),
      ]);
    } catch {}
    this.answer = TextareaState.new({ placeholder: "Something else" });
    this.answer.set_auto_grow(1, 5);
    // Which of the fields was used last, whether it has the keyboard, and when it lost it.
    for (const field of [this.input, this.answer, this.query]) {
      field.on("focus", () => { this.field = field; this.typing = true; });
      field.on("blur", () => { this.typing = false; this.leftAt = Date.now(); });
    }
    this.answer.on("submit", (e, cx) => e.secondary && this.answerText(cx));
    // The texts drawn, in order, and what is selected in them, by id.
    this.texts = [];
    this.selected = new Map();
    this.scroll = ScrollHandle.new();
    this.stick();
    this.update(p);
    if (checking()) return;
    cx.spawn((cx) => this.follow(cx));
    if (p.agent) return;
    cx.spawn((cx) => this.watch(cx));
    cx.spawn((cx) => this.watchDialog(cx));
    if (this.m.shown) cx.timer.after(0, (cx) => this.show(this.m.shown, cx));
  }

  // The pane's focus goes to its terminal, out of sight here: the input takes the keyboard from it.
  update(p) {
    if (p.focused && !this.focused) this.input.focus();
    // The Popup in main.js gives the keyboard, as it closes, to what had it before: the terminal, maybe.
    if (this.front && !p.front) setTimeout(() => {
      if (this.focused && !this.typing && Date.now() - this.leftAt < 500) this.field.focus();
    }, 100);
    this.front = p.front;
    this.agent = p.agent;
    this.status = p.status; this.doing = p.doing; this.focused = p.focused;
  }

  // A dialog gives the keyboard back to the terminal when it closes, not to this input. Nothing tells
  // a mod of dialogs but `herdr-app status`, so when one took the keyboard it is asked until that
  // one is gone. Anything else that took it, such as a panel's own input, keeps it.
  async afterDialog(cx) {
    if (!this.focused) return;
    const pause = (ms) => this.pause(cx, ms);
    // The dialog is listed a moment after it took the keyboard.
    await pause(200);
    const opened = await overlays();
    if (!opened) return;
    do await pause(300); while (await overlays() >= opened);
    if (this.focused && this.m.reader === this) this.input.focus();
  }

  // Empties the conversation, for a session read from an offset.
  clear(session, offset) {
    this.selected?.clear();
    Object.assign(this.m, { session, offset, items: [], tools: new Map(), sending: [], start: true, loaded: false });
  }

  // Reads the conversation as it grows, for as long as the chat is open or until this starts anew.
  async follow(cx) {
    const turn = (this.turn = {});
    const current = () => this.m.reader === this && this.turn === turn;
    const pause = (ms) => this.pause(cx, ms);
    while (current()) {
      try {
        this.m.claude ??= await findClaude(this.on, this.address);
        if (!this.m.claude) {
          this.m.problem = "No Claude Code conversation in this terminal yet.";
          cx.notify();
          await pause(3000);
          continue;
        }
        const { config, pid } = this.m.claude;
        const { session, offset } = this.m;
        const [head, ...entries] = await transcript(this.on, ["read", config, String(pid), session, String(offset)]);
        if (!current()) return;
        this.m.problem = null;
        // A subagent's conversation goes with its session.
        if (this.agent && (head.ended || head.session !== session)) return;
        if (head.ended) { this.m.claude = null; continue; }
        this.m.cwd = head.cwd; this.m.newline = head.newline;
        if (head.session !== session) {
          this.clear(head.session, -this.m.back);
          this.m.agents = [];
          this.show(null, cx);
          continue;
        }
        const first = !this.m.loaded, stick = first || this.atEnd();
        if (offset < 0) this.m.start = head.start;
        this.m.offset = Number(head.offset);
        this.m.loaded = true;
        for (const e of entries) this.take(e);
        if (stick) this.stick(first && Boolean(this.dialog)); else this.sticking = false;
        // A conversation not written yet has no file to wait on.
        if (!entries.length && this.m.offset === offset) await pause(500);
      } catch (error) {
        this.m.problem = `Cannot read the conversation: ${error?.message ?? error}`;
        this.m.claude = null;
        cx.notify();
        await pause(5000);
      }
      cx.notify();
    }
  }

  // Keeps the list of subagents up to date, and the open one's state.
  async watch(cx) {
    const pause = (ms) => this.pause(cx, ms);
    let key = "", of = "";
    while (this.m.reader === this) {
      const { claude, session } = this.m;
      if (!claude || !session) { await pause(500); continue; }
      if (session !== of) { of = session; key = ""; }
      try {
        const [head, ...rows] = await transcript(this.on, ["agents", claude.config, String(claude.pid), session, key]);
        if (this.m.reader !== this) return;
        if (session !== this.m.session) continue;
        // Nothing new for as long as it waits, or at once where the session is over.
        if (head.key === key) { await pause(1000); continue; }
        key = head.key;
        this.m.agents = rows;
        if (this.side) this.side.set_props(this.sideProps());
        cx.notify();
      } catch { await pause(5000); }
    }
  }

  // Reads what Claude asks for as long as it waits for an answer.
  async watchDialog(cx) {
    let missed = 0;
    while (this.m.reader === this) {
      const dialog = this.status === "blocked" ? readDialog(this.rows()) : null;
      // The screen shows none for a moment between two; after a second it is one this can't read.
      missed = dialog || this.status !== "blocked" ? 0 : missed + 1;
      const unread = missed > 4;
      if ((dialog || unread || this.status !== "blocked") && (JSON.stringify(dialog) !== JSON.stringify(this.dialog ?? null) || unread !== this.unread)) {
        // A new question shows from its top; one whose ticks changed stays where it is.
        if (!same(dialog, this.dialog)) { this.answer.set_value(""); this.stick(Boolean(dialog)); }
        // The field for an answer goes with its question, and the keyboard with it.
        if (this.dialog && !dialog && this.focused) this.input.focus();
        this.dialog = dialog; this.unread = unread;
        cx.notify();
      }
      await this.pause(cx, 250);
    }
  }
  pause(cx, ms) {
    return new Promise((done) => cx.timer.after(ms, () => done()));
  }

  // Answers the question shown: act(press) does it, on the terminal's screen. Each key goes in only
  // while that question is still there, and an option is taken only once the cursor is seen on it.
  reply(cx, act) {
    const shown = this.dialog;
    if (this.replying || !shown) return;
    this.replying = true;
    this.failed = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const now = () => {
        const dialog = readDialog(this.rows());
        if (!same(dialog, shown)) throw new Error("the question has changed");
        return dialog;
      };
      const press = async (...keys) => {
        const r = await hc(["keys", this.address, ...keys]);
        if (r.code !== 0) throw new Error("the terminal did not take it");
      };
      const goTo = async (index) => {
        const moves = index - now().cursor;
        if (moves) await press(...Array(Math.abs(moves)).fill(moves < 0 ? "up" : "down"));
        for (let i = 0; now().cursor !== index; i += 1) {
          if (i > 20) throw new Error("the terminal did not take it");
          await this.pause(cx, 100);
        }
      };
      try { await act({ now, press, goTo, pause: (ms) => this.pause(cx, ms) }); } catch (error) { this.failed = `Not answered: ${error?.message ?? error}`; }
      this.replying = false;
      cx.notify();
    });
  }
  choose(index, cx) {
    this.reply(cx, async ({ press, goTo }) => {
      await goTo(index);
      await press(this.dialog.options[index].checked === null ? "enter" : "space");
    });
  }
  cancel(cx) {
    this.reply(cx, ({ now, press }) => now() && press("escape"));
  }
  interrupt() {
    hc(["interrupt", this.address]).catch(() => {});
  }
  answerText(cx) {
    const text = this.answer.value().trim();
    if (!text) return;
    this.reply(cx, async ({ now, press, goTo, pause }) => {
      const { free } = this.dialog;
      await goTo(free);
      // In place of an answer typed before.
      await press("ctrl+u");
      let r = null;
      this.typeIn(text, true).then((done) => (r = done), () => (r = { code: 1 }));
      // hc answers some seconds after the text is in; the cursor or the question moves on at once.
      const taken = () => { try { return now().cursor !== free; } catch { return true; } };
      while (!r && !taken()) await pause(150);
      if (r && r.code !== 0) throw new Error("the terminal did not take it");
      this.answer.set_value("");
    });
  }

  // Shows a subagent's conversation, or none for null.
  show(id, cx) {
    const agent = this.m.agents.find((a) => a.id === id);
    // The one shown so far stops reading.
    const shown = conversations.get(`${this.address}|${this.m.shown}`);
    if (shown) shown.reader = null;
    this.side = null;
    this.m.shown = agent ? id : null;
    if (agent) this.side = cx.new(Chat, this.sideProps());
    cx.notify();
  }
  sideProps() {
    const agent = this.m.agents.find((a) => a.id === this.m.shown);
    return { address: this.address, agent, claude: this.m.claude, session: this.m.session, focused: false,
      status: agent?.working ? "working" : null, doing: agent?.doing };
  }

  take(e) {
    if (e.kind === "result") {
      const tool = this.m.tools.get(e.id);
      if (tool) { tool.result = e.text; tool.error = e.error; tool.images = e.images; tool.answers = e.answers; }
      return;
    }
    // As in the terminal, a line break in an answer's text stays one: two spaces mark it in Markdown.
    if (e.kind === "text") e.text = e.text.split(/(^ *```[^]*?^ *```)/m).map((s, i) => (i % 2 ? s : s.replace(/(\S)\n(?=.)/g, "$1  \n"))).join("");
    if (e.kind === "tool") this.m.tools.set(e.id, e);
    if (e.kind === "user") {
      // One sent from here leaves the sending list for its place.
      const i = this.m.sending.findIndex((s) => plain(s.text) === plain(e.text));
      if (i >= 0) this.m.sending.splice(i, 1);
    }
    this.m.items.push(e);
  }

  atEnd() {
    return this.scroll.offset().y + this.scroll.viewport_size().height >= this.scroll.content_size().height - 40;
  }

  // Keeps the list's end in view, or with question what Claude asks. The end is a child of its own:
  // scrolling to one taller than the list shows its top. Markdown gets its height after it is first
  // drawn, so this goes on as the rows grow (`sticking`), until the list is scrolled or a tool is opened.
  stick(question = false) {
    this.sticking = true; this.toQuestion = question;
    this.scroll.scroll_to_item(this.groups().length + this.m.sending.length + (question ? 1 : 2));
  }

  // The items shown, with tools that follow one another as one: { kind: "tools", tools }.
  groups() {
    const all = [];
    for (const item of this.m.items.slice(-this.m.most)) {
      if (item.kind !== "tool" || ALONE.includes(item.name)) all.push(item);
      else if (all.at(-1)?.kind === "tools") all.at(-1).tools.push(item);
      else all.push({ kind: "tools", tools: [item] });
    }
    return all;
  }

  earlier(cx) {
    if (this.m.items.length > this.m.most) this.m.most *= 4;
    else {
      this.m.back *= 4; this.m.most *= 4;
      this.clear(this.m.session, -this.m.back);
      // The read that is out may wait long for more.
      cx.spawn((cx) => this.follow(cx));
    }
    cx.notify();
  }

  // Adds the files of a promise of their paths (null: none) to the message being typed.
  attach(paths, cx) {
    cx.spawn(async (cx) => {
      try {
        const files = ((await paths) ?? []).filter((path) => !this.m.files.some((f) => f.path === path));
        const names = await keep(files.filter(isImage));
        for (const path of files) this.m.files.push({ path, image: isImage(path) ? names.shift() : null });
      } catch (error) {
        this.note(`Not attached: ${error?.message ?? error}`);
      }
      this.input.focus();
      cx.notify();
    });
  }

  note(text) {
    this.m.items.push({ kind: "note", text });
    this.stick();
  }

  // Whether Up (-1) or Down (1) in the input goes through the messages sent, as in the terminal: on its
  // first or last row, or while the cursor is where recall() left it. Elsewhere the key is the
  // input's own, which moves the cursor. The input doesn't tell its rows: they are reckoned.
  recalls(step) {
    const text = this.input.value(), { start, end } = this.input.selected_range();
    if (start !== end || (step > 0 && !this.past)) return false;
    if (this.past && end === text.length) return true;
    const room = Math.min(820, (this.width ?? 0) - 40) - 22;
    const row = (line) => Math.floor([...line].reduce((w, c) => w + (c < "\u2000" ? 7.5 : 14), 0) / room);
    const before = text.slice(0, end), after = text.slice(end);
    if (step < 0) return !before.includes("\n") && row(before) === 0;
    const line = before.split("\n").pop();
    return !after.includes("\n") && row(line) === row(line + after);
  }

  // Puts the message sent before (-1) or after (1) the shown one into the input; after the last, the
  // draft. Before this conversation's come those of earlier sessions in its folder.
  recall(step, cx) {
    const past = this.past ?? { draft: this.input.content(), list: [...this.m.items.filter((item) => item.kind === "user"), ...this.m.sending]
      .map((item) => item.text).filter((text, i, all) => text.trim() && text !== all[i - 1]) };
    past.at ??= past.list.length;
    const at = past.at + step;
    if (at >= 0) return at <= past.list.length && this.fill(past, at, cx);
    if (past.whole || !this.m.claude) return;
    past.whole = true;
    const text = this.input.value();
    cx.spawn(async (cx) => {
      const older = (await this.prompts().catch(() => [])).filter((p) => p.project === this.m.cwd && !past.list.includes(p.text));
      const more = [...new Set(older.map((p) => p.text))].reverse();
      past.list.unshift(...more);
      past.at += more.length;
      // Not over what was typed since.
      if (more.length && this.input.value() === text) this.fill(past, past.at - 1, cx);
    });
  }

  fill(past, at, cx) {
    this.put(at === past.list.length ? past.draft : past.list[at], cx);
    past.at = at;
    this.past = at === past.list.length ? null : past;
  }

  put(content, cx) {
    this.input.set_value(content);
    this.m.draft = this.input.content();
    const end = this.input.value().length;
    this.input.set_selected_range({ start: end, end });
    cx.notify();
  }

  // The prompts typed into Claude Code with this conversation's account, the latest first.
  async prompts() {
    return (await transcript(this.on, ["history", this.m.claude.config])).map((e) => ({
      text: e.display.replace(/\[(?:Pasted|\.\.\.Truncated) text #(\d+)[^\]]*\]/g, (all, id) => e.pastedContents?.[id]?.content ?? all).trim(),
      at: e.timestamp, project: e.project, session: e.sessionId,
    })).filter((p) => p.text).reverse();
  }

  // Ctrl+R, as in the terminal: a search in those prompts, with an input of its own. Again, it goes to
  // the next older one.
  startSearch(cx) {
    if (this.search) return this.moveSearch(1, cx);
    if (!this.m.claude) return;
    const search = (this.search = { all: null, at: 0, scope: 0 });
    this.query.set_value("");
    cx.timer.after(0, () => this.query.focus());
    cx.spawn(async (cx) => {
      try { search.all = await this.prompts(); }
      catch (error) { search.all = []; search.problem = `Cannot read them: ${error?.message ?? error}`; }
      cx.notify();
    });
    cx.notify();
  }

  // Those that hold every word typed, each text once.
  found() {
    const { all, scope } = this.search;
    const words = this.query.value().toLowerCase().split(/\s+/).filter(Boolean);
    const seen = new Set();
    return (all ?? []).filter((p) => {
      if ((scope === 1 && p.session !== this.m.session) || (scope === 2 && p.project !== this.m.cwd) || seen.has(p.text)) return false;
      const text = p.text.toLowerCase();
      return words.every((w) => text.includes(w)) && seen.add(p.text);
    });
  }

  moveSearch(step, cx) {
    this.search.at = Math.max(0, Math.min(this.found().length - 1, this.search.at + step));
    cx.notify();
  }

  // Ends the search, with a prompt to use or none: then the draft is still there.
  endSearch(prompt, cx) {
    this.search = null;
    if (prompt) { this.past = null; this.put(prompt.text, cx); }
    // The input is not in the window before the next frame.
    cx.timer.after(0, () => this.input.focus());
    cx.notify();
  }

  // The search, in the input's place: the latest is at the bottom, by the field, as in the terminal.
  searchPanel(t) {
    const { all, at, scope, problem } = this.search;
    const found = this.found();
    const from = Math.max(0, Math.min(at - 4, found.length - 9));
    const shown = found[at];
    return v_flex().gap(8).key_context("FathomChatSearch")
      .on_action("fathom-chat::up", (_e, cx) => this.moveSearch(1, cx))
      .on_action("fathom-chat::down", (_e, cx) => this.moveSearch(-1, cx))
      .on_action("fathom-chat::scope", (_e, cx) => { this.search.scope = (scope + 1) % SCOPES.length; this.search.at = 0; cx.notify(); })
      .child(div().px(8).text_size(12).text_color(t.muted).child(`Search prompts · ${SCOPES[scope]}`))
      .when(!found.length, (el) => el.child(div().px(8).text_size(12).text_color(t.dim).child(problem ?? (all ? "No prompt matches" : "Reading your prompts…"))))
      .when(Boolean(shown), (el) => el.child(div().max_h(150).overflow_hidden().px(10).py(8).rounded(9).border_1().border_color(t.border)
        .text_size(12.5).child(shown.text.split("\n").slice(0, 7).join("\n"))))
      .child(v_flex().children(found.slice(from, from + 9).map((p, i) => h_flex().id(`found-${from + i}`).h(28).px(8).gap(10).rounded(7).items_center().cursor_pointer()
        .when(from + i === at, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.endSearch(p, cx))
        .child(div().w(64).flex_none().text_size(12).text_color(t.dim).child(ago(p.at)))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(p.text.replace(/\s+/g, " ").slice(0, 200)))).reverse()))
      .child(div().px(10).py(5).rounded(9).border_1().border_color(t.accent).child(Input.new(this.query).w_full()))
      .child(div().px(8).text_size(11.5).text_color(t.dim).child("Up and Down to move, Ctrl+S to change scope, Enter to use, Esc to cancel"));
  }

  send(cx) {
    const text = this.input.value().trim();
    const files = this.m.files;
    if (!text && !files.length) return;
    // Without Claude Code, a shell would run the message.
    if (!this.m.claude) {
      this.note("Not sent: no Claude Code runs in this terminal.");
      return cx.notify();
    }
    this.input.set_value("");
    this.m.draft = null; this.past = null;
    this.m.files = [];
    const message = { text, images: files.map((f) => f.image).filter(Boolean) };
    this.m.sending.push(message);
    this.stick();
    cx.spawn(async (cx) => {
      const r = await this.type(message, files, cx).catch((error) => ({ code: 1, stderr: String(error?.message ?? error) }));
      const forget = () => { const i = this.m.sending.indexOf(message); if (i >= 0) this.m.sending.splice(i, 1); };
      if (r.code !== 0) {
        forget();
        // The message comes back to the input, before what was typed since.
        this.input.set_value([text, this.input.value()].filter(Boolean).join("\n"));
        this.m.draft = this.input.content();
        this.m.files = [...files, ...this.m.files];
        let why = r.stderr.trim();
        try { why = JSON.parse(why).error.message; } catch {}
        this.note(`Not sent: ${why || "the terminal did not take it"}`);
      } else if (text.startsWith("/")) {
        // Some commands open a menu in the terminal and leave nothing in the transcript.
        cx.timer.after(3000, (cx) => { forget(); cx.notify(); });
      }
      cx.notify();
    });
    cx.notify();
  }

  // Types a message into the terminal, its files first copied to the machine that runs it.
  async type(message, files, cx) {
    const paths = [];
    for (const { path } of files) {
      if (!this.on) { paths.push(path); continue; }
      const r = await hc(["put", this.address, path, "--json"]);
      if (r.code !== 0) return r;
      paths.push(JSON.parse(r.stdout).path);
    }
    // A command has to open the message.
    const typed = message.text;
    const join = (paths) => (typed.startsWith("/") ? [typed, ...paths] : [...paths, typed]).filter(Boolean).join("\n");
    // The transcript holds no path of a picture, only the picture.
    message.text = join(paths.filter((path) => !isImage(path)));
    const text = join(paths);
    const sent = this.typeIn(text).catch((error) => ({ code: 1, stderr: String(error?.message ?? error) }));
    if (this.m.newline) await this.submit(text, sent, cx);
    return sent;
  }

  // Pastes a text and presses Enter, also into a dialog with force. hc marks a message to an agent on
  // another machine as another agent's, but not one from the same machine: it is run there.
  typeIn(text, force = false) {
    const args = ["send", ...(force ? ["--force"] : [])];
    return this.on
      ? exec("sh", ["-c", 'PATH="$HOME/.local/bin:$PATH" exec hc "$@"', "sh", ...args, this.address.split("/").pop(), "--", text], { on: this.on, timeout: 90000 })
      : hc([...args, this.address, "--", text]);
  }

  // hc ends a message with Enter. Where Claude Code is set to start a new line on that, Ctrl+Enter
  // sends it, once the message shows in the terminal's input: until then what is there may be a
  // draft. Without a sight of it, hc's own answer some seconds later says that it is in.
  async submit(text, sent, cx) {
    const bare = (s) => s.replace(/\s+/g, "");
    const end = bare(text).slice(-12);
    let result = null;
    sent.then((r) => (result = r));
    while (!result) {
      await this.pause(cx, 150);
      const input = bare(this.rows().join("\n")).split("❯").pop();
      if (input.includes(end) || /\[(Pastedtext|Image)/.test(input)) break;
    }
    if (!result?.code) await hc(["keys", this.address, "ctrl+enter"]).catch(() => {});
  }

  // The last rows of the terminal; none while it has no view. An empty cell has no text.
  rows() {
    const total = terminalRows(this.address, 0, 1)?.total ?? 0;
    const read = terminalRows(this.address, Math.max(0, total - 128), 128);
    return (read?.rows ?? []).map((row) => row.cells.map((c) => c.text || " ").join(""));
  }

  // The commands that start with what follows the "/" being typed, then those that hold it; none
  // once a space follows the name.
  matches() {
    const typed = this.typed();
    if (!typed) return [];
    const list = this.known() ?? [];
    const q = typed.query.toLowerCase();
    return [...list.filter((c) => c.name.toLowerCase().startsWith(q)),
      ...list.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q))].slice(0, 8);
  }

  commandsKey() {
    return this.m.claude && this.m.cwd ? `${this.on ?? ""}|${this.m.claude.config}|${this.m.cwd}` : null;
  }

  // This conversation's commands: undefined before they are asked for, null while they are read.
  known() {
    return commands.get(this.commandsKey());
  }

  listCommands(cx) {
    const key = this.commandsKey();
    if (!key || commands.has(key)) return;
    commands.set(key, null);
    cx.spawn(async (cx) => {
      const list = await readCommands(this.on, this.m.cwd, this.m.claude.config).catch(() => null);
      // A folder that can't tell is asked again at its next "/".
      if (list) commands.set(key, list); else commands.delete(key);
      cx.notify();
    });
  }

  // The "/" word that ends at the cursor, when it starts a line or follows a space.
  typed() {
    const { start, end } = this.input.selected_range();
    if (start !== end || this.past) return null;
    const word = /(^|\s)\/(\S*)$/.exec(this.input.value().slice(0, end));
    return word ? { start: end - word[2].length - 1, end, query: word[2] } : null;
  }

  // The command takes the place of the typed word as a token, then a space, with the cursor after it.
  complete(command, cx) {
    const typed = this.typed();
    if (typed) this.input.set_selected_range({ start: typed.start, end: typed.end });
    this.input.replace_with_token({ id: `cmd:${command.name}`, text: `/${command.name}` });
    this.input.replace(" ");
    this.input.focus();
    cx.notify();
  }

  render(cx) {
    const t = theme();
    this.texts = [];
    const status = this.status;
    const button = (id, label, action) => h_flex().id(id).h(28).px(10).rounded(7).flex_none().items_center()
      .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => action(cx)).child(label);
    const column = (el) => h_flex().w_full().justify_center().child(el.w_full().min_w(0).max_w(820));

    const first = Math.max(0, this.m.items.length - this.m.most);
    const earlier = first > 0 || !this.m.start;
    const rows = this.groups().map((item, i, all) => column(this.item(t, item, this.m.items.indexOf(item), all[i + 1]))
      .on_size_change(() => this.sticking && this.stick(this.toQuestion)));
    this.m.sending.forEach((message, i) => rows.push(column(this.bubble(t, `chat-s-${i}`, message, 0.5))));

    // What the terminal is doing, as the list's last child.
    const now = this.dialog ? this.question(t, button)
      : status === "blocked" && this.unread
      ? h_flex().gap(10).p(12).rounded(10).items_center().border_1().border_color(t.blocked)
        .child(div().flex_1().min_w(0).child("Claude is waiting for an answer in the terminal."))
        .child(button("chat-answer", "Answer in the terminal", () => showTerminal(this.address)))
      : status === "working"
        ? h_flex().gap(8).text_color(t.dim).child(div().flex_none().frames(SPINNER, 80))
          .child(div().flex_1().min_w(0).truncate().child(this.doing || "Working"))
        : div().h(1);

    const list = v_flex().id("chat-list").flex_1().min_h(0).px(20).pt(18).pb(1).gap(16).overflow_y_scrollbar().track_scroll(this.scroll)
        .on_scroll_wheel(() => { this.sticking = false; })
        .child(column(h_flex().justify_center().text_size(12).text_color(t.dim)
          .child(this.m.problem ?? (!this.m.loaded ? "Reading the conversation…"
            : earlier ? button("chat-earlier", "Show earlier", (cx) => this.earlier(cx))
              : rows.length ? "" : "What shall we work on?"))))
        .children(rows)
        .child(column(now))
        .child(div().h(1).flex_none());
    if (this.agent) return v_flex().size_full().min_h(0).min_w(0).child(list);
    const shown = this.side && this.m.agents.find((a) => a.id === this.m.shown);
    const beside = (this.width ?? 0) >= SPLIT;
    return h_flex().id("fathom-chat").size_full()
      .on_mouse_down("left", () => {
        if (!this.focused) run("pane.focus", { terminal: this.address });
      })
      // Text takes the keyboard when it is pressed, to copy what is selected: without a selection, the
      // field gets it back.
      .on_mouse_up("left", (_e, cx) => {
        cx.timer.after(50, () => { if (!this.selected.size && this.focused) (this.search ? this.query : this.dialog ? this.field ?? this.input : this.input).focus(); });
      })
      .on_drop((e, cx) => this.attach(e.paths, cx))
      // As in the terminal: cancels what Claude asks, or stops it.
      .key_context("FathomChat").on_action("fathom-chat::search", (_e, cx) => this.startSearch(cx))
      .on_action("fathom-chat::escape", (_e, cx) => {
        if (this.search) this.endSearch(null, cx);
        else if (this.dialog) this.cancel(cx);
        else if (this.status === "working") this.interrupt();
      })
      .min_h(0).min_w(0).overflow_hidden().text_color(t.foreground).text_size(14)
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .when(!shown || beside, (el) => el.child(v_flex().flex_1().h_full().min_h(0).min_w(0)
      .child(list)
      .child(h_flex().flex_none().justify_center().px(20).pb(16).pt(4).child(v_flex().w_full().max_w(820).p(10).gap(8)
        .rounded(14).border_1().border_color(t.border).bg(t.raised)
        .when(Boolean(this.search), (el) => el.child(this.searchPanel(t)))
        .when(!this.search, (el) => el
        // Up and Down move through the command list, Tab or Enter takes the highlighted one.
        .when(this.matches().length > 0, (el) => MENU_KEYS.reduce((el, k) => el.on_action(`fathom-chat::${k}`, (_e, cx) => {
          const found = this.matches();
          if (k === "up" || k === "down") this.pick = (this.pick + (k === "down" ? 1 : found.length - 1)) % found.length;
          else if (found.length) this.complete(found[this.pick] ?? found[0], cx);
          cx.notify();
        }), el.key_context("FathomChatMenu")))
        .when(!this.matches().length, (el) => [["up", -1], ["down", 1]].filter(([, step]) => this.recalls(step))
          .reduce((el, [k, step]) => el.on_action(`fathom-chat::${k}`, (_e, cx) => this.recall(step, cx)), el)
          .key_context(["up", "down"].filter((k, i) => this.recalls(i ? 1 : -1)).map((k) => `FathomChat_${k}`).join(" ") || "FathomChatInput"))
        // The cursor may have moved, which the input doesn't tell.
        .on_key_up((_e, cx) => cx.notify()).on_mouse_up("left", (_e, cx) => cx.notify())
        .child(this.commandList(t))
        .when(this.m.files.length > 0, (el) => el.child(this.attached(t)))
        .child(Textarea.new(this.input).token((token) => (token.token.id.startsWith("cmd:") ? this.chip(t, token.token.text).h(token.line_height) : null)))
        .child(h_flex().items_center().gap(8)
          .child(div().flex_1())
          .when(status === "working", (el) => el.child(button("chat-stop", "Stop", () => this.interrupt())))
          .child(h_flex().id("chat-send").h(28).px(12).rounded(7).items_center().text_size(12).font_semibold()
            .bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.85))
            .on_click((_e, cx) => this.send(cx)).child("Send"))))))
      .child(this.agentList(t))))
      .when(Boolean(shown), (el) => el.child(v_flex().h_full().min_h(0).min_w(0)
        .when(beside, (el) => el.w(this.width * 0.46).flex_none().border_l(1).border_color(t.border))
        .when(!beside, (el) => el.flex_1())
        .child(h_flex().flex_none().h(38).px(16).gap(8).items_center().border_b(1).border_color(t.border).text_size(12.5)
          .child(this.dot(t, shown))
          .child(div().flex_none().font_semibold().child(shown.name))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(shown.about ?? ""))
          .child(button("chat-agent-close", "Close", (cx) => this.show(null, cx))))
        .child(div().flex_1().min_h(0).child(this.side))));
  }

  // What Claude asks, with its options to press.
  question(t, button) {
    const { ask, steps, body, options, free, sides } = this.dialog;
    const step = (label, key) => button(`ask-${key}`, label, (cx) => this.reply(cx, ({ now, press }) => now() && press(key)));
    return v_flex().gap(7).p(14).rounded(12).border_1().border_color(t.blocked).opacity(this.replying ? 0.6 : 1)
      .when(steps.length > 0, (el) => el.child(h_flex().gap(8).items_center().text_size(12).text_color(t.muted)
        .child(h_flex().flex_1().min_w(0).flex_wrap().gap(12).children(steps.map((s) => div().when(s.endsWith("✔"), (el) => el.text_color(t.done)).child(s.replace(/\s*✔$/, "")))))
        .when(sides, (el) => el.child(step("Back", "left")).child(step("Next", "right")))))
      .child(v_flex().when(!ask, (el) => el.font_family("Geist Mono").text_size(12.5))
        .children(body.map((row) => (row.trim() ? div().min_w(0).child(row) : div().h(8)))))
      .children(options.map((o, i) => (i === free ? h_flex().gap(8).items_center()
        .when(o.label !== "Type something else", (el) => el.child(div().flex_none().max_w(280).truncate().text_color(t.accent).child(o.label)))
        .child(div().flex_1().min_w(0).px(10).py(5).rounded(9).border_1().border_color(t.border).child(Textarea.new(this.answer)))
        .child(button("ask-text", "Answer", (cx) => this.answerText(cx)))
        : h_flex().id(`ask-${i}`).px(12).py(8).gap(10).rounded(9).items_center().border_1().border_color(o.checked ? t.accent : t.border).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.choose(i, cx))
          .when(o.checked !== null, (el) => el.child(div().size(12).flex_none().rounded(3).border_1().border_color(t.accent)
            .when(o.checked, (el) => el.bg(t.accent))))
          .child(v_flex().flex_1().min_w(0).child(div().child(o.label))
            .when(Boolean(o.about), (el) => el.child(div().text_size(12).text_color(t.muted).child(o.about)))))))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(this.failed ?? ""))
        .child(button("ask-cancel", "Cancel", (cx) => this.cancel(cx)))
        .child(button("chat-answer", "Answer in the terminal", () => showTerminal(this.address))));
  }

  // A subagent's mark in its color: turning while it works, else a ring.
  dot(t, agent) {
    const color = COLORS[agent.color] ?? t.accent;
    return agent.working ? div().w(10).flex_none().text_color(color).frames(SPINNER, 80)
      : div().w(10).flex_none().child(div().size(8).rounded_full().border_1().border_color(color));
  }

  // The session's subagents, as the terminal lists them under its input: teammates, and the others
  // while they work or are open.
  agentList(t) {
    const listed = this.m.agents.filter((a) => a.teammate || a.working || a.id === this.m.shown);
    if (!listed.length) return div();
    return h_flex().flex_none().justify_center().px(20).pb(12).child(v_flex().id("chat-agents").w_full().max_w(820).max_h(156).overflow_y_scrollbar()
      .children(listed.map((a) => h_flex().id(`agent-${a.id}`).h(26).flex_none().px(10).gap(8).rounded(7).items_center().text_size(12).cursor_pointer()
        .when(a.id === this.m.shown, (el) => el.bg(t.raised))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.show(a.id === this.m.shown ? null : a.id, cx))
        .child(this.dot(t, a))
        .child(div().flex_none().font_semibold().child(a.name))
        .child(div().flex_none().max_w(280).truncate().text_color(t.muted).child(a.about ?? ""))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(a.working ? a.doing || "Working" : "idle")))));
  }

  // The slash commands that fit what is typed, with their arguments and what they do.
  commandList(t) {
    const found = this.matches();
    if (!this.typed()) return div();
    if (!found.length) {
      const known = this.known();
      return div().px(8).text_size(12).text_color(t.dim).child(known === null ? "Reading commands…" : known ? "No command matches" : "");
    }
    return v_flex().pb(6).border_b(1).border_color(t.border).children(found.map((c, i) =>
      h_flex().id(`cmd-${c.name}`).h(30).px(8).gap(10).rounded(7).items_center().cursor_pointer()
        .when(i === this.pick, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.complete(c, cx))
        .child(div().flex_none().font_semibold().child(`/${c.name}`))
        .when(Boolean(c.argumentHint), (el) => el.child(div().flex_none().max_w(300).truncate().text_size(12).text_color(t.muted).child(c.argumentHint)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim)
          .child(c.description.slice(0, c.description.length - (c.descriptionEnding?.length ?? 0))))));
  }

  // A slash command's name, marked out from the text around it.
  chip(t, name) {
    return h_flex().flex_none().px(6).rounded(5).items_center().border_1().border_color(t.accent)
      .text_color(t.accent).font_semibold().child(name);
  }

  // The files attached to the message being typed; a click on one takes it off.
  attached(t) {
    return h_flex().flex_wrap().gap(6).children(this.m.files.map((file, i) => h_flex().id(`file-${i}`).p(5).gap(7).rounded(8).items_center()
      .max_w(260).border_1().border_color(t.border).text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.m.files = this.m.files.filter((f) => f !== file); cx.notify(); })
      .when(Boolean(file.image), (el) => el.child(picture(file.image, 44, 32)))
      .child(div().min_w(0).truncate().child(nameOf(file.path)))
      .child(svg("mods/workspace-chrome/x.svg").size(10).flex_none().text_color(t.dim))));
  }

  // Pictures of the conversation; a click shows one large.
  pictures(t, id, names) {
    return h_flex().flex_wrap().gap(8).children(names.filter(Boolean).map((name, i) => div().id(`${id}-p${i}`).p(4).rounded(8)
      .border_1().border_color(t.border).cursor_pointer().hover((s) => s.border_color(t.muted))
      .on_click(() => openOverlay({ mod: "fathom-image-view", kind: "dialog", frame: "none", width: 1, height: 1, props: { name, image: `${PICTURES}/${name}` } }))
      .child(picture(name, 320, 200))));
  }

  // A message of yours; the command that opens one shows as the input shows it.
  bubble(t, id, { text, images = [] }, opacity = 1) {
    const [, command, rest] = /^(\/[^\s/]+)?([\s\S]*)$/.exec(text);
    return v_flex().w_full().min_w(0).gap(6).items_end().child(v_flex().id(id).min_w(0).max_w(620).px(14).py(9).gap(4).rounded(14)
      .bg(t.raised).border_1().border_color(t.border).opacity(opacity)
      .when(images.length > 0, (el) => el.child(this.pictures(t, id, images)))
      .when(Boolean(command), (el) => el.child(h_flex().child(this.chip(t, command))))
      .when(Boolean(rest.trim()), (el) => el.child(this.selectable(`${id}-text`, literal(rest)))))
      .when(Boolean(text.trim()), (el) => el.child(h_flex().mr(-6).child(this.copyButton(t, id, text.trim()))));
  }

  // Markdown as a text to select. As in the terminal, a selection is copied when the mouse is let go;
  // it may cover several texts, each of which tells of its own part.
  selectable(id, markdown) {
    this.texts.push(id);
    return TextView.markdown(id, markdown).selectable(true).on_selection_change((selection, cx) => {
      if (!selection) { this.selected.delete(id); return; }
      this.selected.set(id, selection.text);
      this.copying ??= cx.timer.after(50, (cx) => {
        this.copying = null;
        cx.write_to_clipboard(this.texts.filter((id) => this.selected.has(id)).map((id) => this.selected.get(id)).join("\n\n"));
      });
    });
  }

  copyButton(t, id, text) {
    const copied = this.copied === id;
    return h_flex().id(`${id}-copy`).h(22).px(6).gap(4).flex_none().items_center().rounded(6).cursor_pointer().text_size(11)
      .text_color(copied ? t.foreground : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.write_to_clipboard(text);
        this.copied = id;
        cx.notify();
        cx.timer.after(1500, (cx) => { if (this.copied === id) { this.copied = null; cx.notify(); } });
      })
      .child(svg(copied ? "mods/workspace-chrome/check.svg" : "mods/fathom-chat/copy.svg").size(12).flex_none())
      .child(copied ? "Copied" : "Copy");
  }

  // A block of code, with its language and a button to copy it in the corner.
  code(t, id, text, language = "") {
    const marks = "`".repeat(12);
    return div().relative().w_full().min_w(0).child(this.selectable(id, `${marks}\n${text}\n${marks}`))
      .child(h_flex().absolute().top(5).right(5).pl(8).items_center().rounded(6).bg(t.raised).text_size(11).text_color(t.dim)
        .child(language).child(this.copyButton(t, id, text)));
  }

  // What Claude wrote; done: with a button to copy all of it, under it.
  written(t, id, text, done) {
    return v_flex().w_full().min_w(0).gap(10)
      .children(parts(text).map((p, i) => (p.text ? this.selectable(`${id}-${i}`, p.text) : this.code(t, `${id}-${i}`, p.code, p.language))))
      .when(done, (el) => el.child(h_flex().ml(-6).mt(-4).child(this.copyButton(t, id, text))));
  }

  // i: its place in the conversation. next: the item under it.
  item(t, item, i, next) {
    if (item.kind === "user") return this.bubble(t, `chat-${i}`, item);
    if (item.kind === "text") return this.written(t, `chat-${i}`, item.text, next ? next.kind === "user" : this.status !== "working");
    if (item.kind === "note") return div().text_size(12).text_color(t.dim).child(item.text);
    if (item.kind === "tools") return this.tools(t, item.tools);
    if (item.answers) return this.answers(t, item);
    return this.tool(t, item);
  }

  // Opens or closes a line, by id.
  toggle(id, cx) {
    this.sticking = false;
    if (!this.m.open.delete(id)) this.m.open.add(id);
    cx.notify();
  }
  chevron(t, open) {
    return svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim);
  }

  // Tools that followed one another, as one line of what they did; open, a line for each.
  tools(t, tools) {
    const id = `group-${tools[0].id}`;
    const open = this.m.open.has(id);
    const counts = new Map();
    for (const { name, input } of tools) {
      const [did, what] = DID[name] ?? ["Used", name.replace(/^mcp__(.+?)__.*$/, "$1")];
      const key = `${did}|${what}`;
      // A file read or edited twice is one.
      counts.set(key, (counts.get(key) ?? new Set()).add((what === "file" && input.file_path) || counts.get(key)?.size || 0));
    }
    const said = [...counts].map(([key, { size }]) => {
      const [did, what] = key.split("|");
      return did === "Used" ? `Used ${what}${size > 1 ? ` ${size} times` : ""}` : `${did} ${size} ${what}${size > 1 ? "s" : ""}`;
    }).map((s, i) => (i ? s[0].toLowerCase() + s.slice(1) : s)).join(", ");
    const failed = tools.filter((tool) => tool.error).length;
    const images = tools.flatMap((tool) => tool.images ?? []);
    return v_flex().gap(8)
      .child(h_flex().id(id).gap(8).items_center().text_size(12.5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => this.toggle(id, cx))
        .child(div().min_w(0).truncate().child(said))
        .when(failed > 0, (el) => el.child(div().flex_none().text_color(t.blocked).child(`${failed} failed`)))
        .child(this.chevron(t, open)))
      .when(open, (el) => el.child(v_flex().ml(12).gap(8).children(tools.map((tool) => this.tool(t, tool)))))
      .when(!open && images.length > 0, (el) => el.child(this.pictures(t, id, images)));
  }

  // Answered questions: each one's heading and the answer; open, the whole question.
  answers(t, item) {
    const open = this.m.open.has(item.id);
    return v_flex().id(`tool-${item.id}`).pl(12).gap(6).border_l(2).border_color(t.border).text_size(13).cursor_pointer()
      .on_click((_e, cx) => this.toggle(item.id, cx))
      .children(item.answers.map((a) => v_flex().gap(2)
        .child(h_flex().gap(10).items_start()
          .child(div().flex_none().text_color(t.dim).child(a.header ?? "Question"))
          .child(div().flex_1().min_w(0).child(a.answer ?? "No answer")))
        .when(open, (el) => el.child(div().text_size(12).text_color(t.muted).child(a.question)))));
  }

  // A tool: its name and gist; open, what went in and what came back.
  tool(t, item) {
    const gist = GIST.map((k) => item.input[k]).find((v) => typeof v === "string") ?? "";
    const open = this.m.open.has(item.id);
    const agent = this.m.agents.find((a) => a.tool === item.id);
    const state = item.result === undefined ? t.working : item.error ? t.blocked : t.done;
    return v_flex().gap(6)
      .child(h_flex().id(`tool-${item.id}`).gap(8).items_center().text_size(12.5).cursor_pointer()
        .on_click((_e, cx) => this.toggle(item.id, cx))
        .child(div().size(7).rounded_full().bg(state).flex_none())
        .child(div().flex_none().font_semibold().text_color(t.muted).child(item.name))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(gist.split("\n")[0]))
        .when(Boolean(agent), (el) => el.child(div().id(`tool-agent-${item.id}`).flex_none().px(6).rounded(5).text_color(t.accent).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); this.show(agent.id, cx); }).child("Open")))
        .child(this.chevron(t, open)))
      .when(open, (el) => el.child(v_flex().ml(15).gap(6).text_size(12)
        .child(div().text_color(t.muted).child(this.code(t, `in-${item.id}`, Object.entries(item.input).map(([k, v]) => `${k}: ${v}`).join("\n"))))
        .when(item.result !== undefined, (el) => el.child(div().text_color(item.error ? t.blocked : t.foreground).child(this.code(t, `out-${item.id}`, item.result || (item.images ? "(a picture)" : "(no output)")))))))
      .when(Boolean(item.images), (el) => el.child(div().ml(15).child(this.pictures(t, `tool-${item.id}`, item.images))));
  }
}
