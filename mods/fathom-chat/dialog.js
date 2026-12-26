// What Claude Code asks in its terminal (a question, a permission, a plan to approve), read from the
// rows of the screen. All of them look alike:
//
//   ────────────────────────────
//     Ask  Color ✔   Size   Submit         a question's steps
//     Which size?
//     ❯ 1. Small                           ❯ is the cursor; "1. [✔] Small" where several can be taken
//          The least                       what the option means
//       2. Type something else             takes a text typed on it
//          Submit                          a row without a number
//     ↑/↓ to navigate · esc to cancel

// { ask, steps, body, options, cursor, free, sides } or null. options: { n, label, about, checked },
// n and checked null where the screen has none; cursor and free, the option that takes a text, are
// indexes in options; sides: left and right move between the steps.
export function readDialog(rows) {
  const end = rows.findLastIndex((row) => row.trim());
  let foot = end;
  while (foot > end - 4 && foot >= 0 && !/\besc to \w+/.test(rows[foot])) foot -= 1;
  if (foot < 0 || !/\besc to \w+/.test(rows[foot])) return null;

  // Upwards from the foot to option 1, so that a list in the text above is not taken for options.
  const options = [];
  let below = [], top = foot - 1;
  for (; top >= 0; top -= 1) {
    // A preview may stand in a box right of the options.
    const row = rows[top].replace(/\s{2,}[│┌└╭╰├].*$/, "");
    if (/^\s*[─╌]{20,}/.test(row)) return null;
    const plain = /^\s*(❯)?\s*(Submit|Next)\s*$/.exec(row);
    if (plain && !options.length) {
      options.unshift({ n: null, label: plain[2], about: "", checked: null, cursor: Boolean(plain[1]) });
      below = [];
      continue;
    }
    const found = /^\s*(❯)?\s*(\d+)\.\s+(?:\[(.)\]\s+)?(.*)$/.exec(row);
    const next = options.find((o) => o.n !== null)?.n;
    if (!found || (next && Number(found[2]) !== next - 1)) { below.unshift(row.trim()); continue; }
    options.unshift({ n: Number(found[2]), label: found[4].trim(), about: join(below), checked: found[3] === undefined ? null : found[3] !== " ", cursor: Boolean(found[1]) });
    below = [];
    if (found[2] === "1") break;
  }
  const cursor = options.findIndex((o) => o.cursor);
  if (top < 0 || cursor < 0) return null;

  let start = top - 1;
  // A plan stands between lines of its own, set in from the edge.
  while (start >= 0 && !/^[─▔]{20,}/.test(rows[start])) start -= 1;
  const body = rows.slice(start + 1, top).map((row) => row.trimEnd()).filter((row) => !/^\s*[─╌]{20,}/.test(row))
    .filter((row, i, all) => row.trim() || all[i - 1]?.trim());
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body.at(-1).trim()) body.pop();
  const ask = /^\s*Ask\b/.test(body[0] ?? "");
  const steps = ask ? body.shift().trim().replace(/^Ask\s*·?\s*/, "").split(/\s{2,}/) : [];
  const numbered = options.filter((o) => o.n !== null);
  const plan = /^\s*Ready to code\?/.test(body[0] ?? "");
  return {
    ask, steps, cursor, sides: /←\/→/.test(rows[foot]),
    body: body.map((row) => (ask ? row.trim().replace(/^│ ?/, "") : row)),
    free: plan || (ask && numbered[0].label !== "Submit answers") ? options.indexOf(numbered.at(-1)) : -1,
    options: options.map(({ cursor, ...o }) => o),
  };
}

// Lines the terminal broke, as one: Japanese has no spaces to put back.
function join(lines) {
  return lines.filter(Boolean).reduce((all, line) => (!all ? line : /[^\x00-\x7f]$/.test(all) ? all + line : `${all} ${line}`), "");
}

// Whether two readings are the same question, wherever the cursor and the ticks are.
export function same(a, b) {
  const key = (d) => d && JSON.stringify([d.steps.map((s) => s.replace(/\s*✔$/, "")), d.body, d.options.map((o, i) => (i === d.free ? "" : o.label))]);
  return Boolean(a && b) && key(a) === key(b);
}
