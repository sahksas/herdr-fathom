// A Ctrl+click on a Markdown path in a terminal opens it in the markdown-viewer mod
// (github.com/jgrecoarroyo/herdr-markdown) beside that terminal, on whichever machine it is.
import { exec, run } from "herdr";

export async function handleLink({ link, source }) {
  if (link.kind !== "file") return "pass";
  // Herdr resolves local paths; a remote one keeps the text as clicked, with any :line or #L suffix.
  let file = link.path ?? link.raw.replace(/^file:\/\//, "").replace(/(:\d+(:\d+)?|#L\d+.*)$/, "");
  if (file.startsWith("~/")) {
    const home = (await exec("printenv", ["HOME"], { on: source.machine })).stdout.trim();
    file = home + file.slice(1);
  } else if (!file.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(file) && source.cwd) {
    file = `${source.cwd}/${file}`;
  }
  const props = { file, ...(source.machine ? { on: source.machine } : {}) };
  if (source.pane) run("pane.split", { direction: "right", pane: source.pane, mod: "markdown-viewer", props });
  else run("tab.new", { mod: "markdown-viewer", props });
  return "handled";
}
