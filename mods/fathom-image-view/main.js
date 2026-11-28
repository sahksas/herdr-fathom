// The overlay link.js opens: the window darkened, the copied image as large as fits in the middle,
// and its path small under it. Esc or a click anywhere closes it.
import { div, image, View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";

export default class ImageView extends View {
  render() {
    const t = theme(), p = props() ?? {};
    return v_flex().id("fathom-image-view").size_full().min_h(0).px(48).pt(64).pb(36).gap(14).items_center()
      .bg("#00000066").cursor_pointer().on_click(() => closeOverlay(p.overlay))
      .child(div().flex_1().min_h(0).w_full().flex().items_center().justify_center()
        .when(Boolean(p.image), (el) => el.child(image(p.image).size_full()))
        .when(Boolean(p.error), (el) => el.child(div().text_size(13).text_color(t.blocked).child(`Cannot show it: ${p.error}`))))
      .child(div().flex_none().max_w_full().truncate().text_size(11.5).text_color("#ffffff99").child(p.name ?? ""));
  }
}
