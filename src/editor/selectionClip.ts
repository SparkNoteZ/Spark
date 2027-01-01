import { ViewPlugin } from "@codemirror/view";

// CodeMirror extends multi-line selections to the outer content box. Clip
// its layer to the inner column so the page margins stay clear.
export const selectionClip = ViewPlugin.define((view) => {
  const layer = view.scrollDOM.querySelector<HTMLElement>(".cm-selectionLayer");
  if (!layer) {
    return {};
  }
  const measure = {
    read() {
      const content = view.contentDOM.getBoundingClientRect();
      const origin = layer.getBoundingClientRect();
      const style = getComputedStyle(view.contentDOM);
      const left =
        content.left -
        origin.left +
        parseFloat(style.paddingLeft) * view.scaleX;
      const right =
        content.right -
        origin.left -
        parseFloat(style.paddingRight) * view.scaleX;
      const bottom = content.bottom - origin.top;
      return `polygon(${left}px 0px, ${right}px 0px, ${right}px ${bottom}px, ${left}px ${bottom}px)`;
    },
    write(clip: string) {
      layer.style.clipPath = clip;
    },
  };
  view.requestMeasure(measure);
  return {
    update(update) {
      if (
        update.geometryChanged ||
        update.viewportChanged ||
        update.selectionSet
      ) {
        view.requestMeasure(measure);
      }
    },
    destroy() {
      layer.style.removeProperty("clip-path");
    },
  };
});
