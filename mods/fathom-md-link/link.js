// A Ctrl+click on a file's path in a terminal opens it in the markdown-viewer mod
// (github.com/jgrecoarroyo/herdr-markdown) beside that terminal, on whichever machine it is: Markdown
// rendered, any other text as it is. What isn't text up to 1 MiB (a PDF, a folder) goes to the
// system's own opener; Herdr has none for another machine's files, so there a notice says why. Images
// go to fathom-image-view, which the layout lists first.
import { exec, notify, readTextFile, run } from "herdr";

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
  file = file.replace(/^[A-Za-z]:.*/, (path) => path.replace(/\\/g, "/"));
  let problem = "There is no file at this path.";
  const text = await readTextFile(file, { on: source.machine }).catch((e) => { problem = String(e?.message ?? e); return null; });
  if (text === null) {
    if (!source.machine) return "pass";
    notify({ title: `Cannot show ${file.split("/").pop()}`, body: problem, level: "error" });
    return "handled";
  }
  const props = { file, ...(source.machine ? { on: source.machine } : {}), ...(link.line ? { line: link.line } : {}) };
  if (source.pane) run("pane.split", { direction: "right", pane: source.pane, mod: "markdown-viewer", props });
  else run("tab.new", { mod: "markdown-viewer", props });
  return "handled";
}
