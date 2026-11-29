// Fills the spacers beside a lone pane. A press on empty space leaves no element with the keyboard,
// so the pane went inactive; a press here gives the focus back to the focused pane or terminal.
import { View, div } from "gpui-kit";
import { focused, run } from "herdr";

export default class FathomGap extends View {
  render() {
    return div().size_full().on_mouse_down("left", () => {
      const f = focused();
      if (f?.pane) run("pane.focus", { pane: f.pane });
      else if (f?.terminal) run("pane.focus", { terminal: f.terminal });
    });
  }
}
