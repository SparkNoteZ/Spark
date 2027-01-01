// A Live view reconciles DOM attributes, so keep the cue in ProseMirror's
// decoration layer. Each mounted view gets its own timer, outside undo history.
import {
  Decoration,
  type DecorationSet,
  type EditorView,
} from "prosemirror-view";
import type { EditorState } from "prosemirror-state";
import { jumpDuration } from "../../renderer/jumpHighlight";

const cues = new WeakMap<EditorView, { id: string; timer: number }>();

export function withJumpCue(
  view: EditorView | undefined,
  state: EditorState,
  decorations: DecorationSet,
) {
  const cue = view && cues.get(view);
  if (!cue) {
    return decorations;
  }
  const targets: Decoration[] = [];
  state.doc.forEach((node, pos) => {
    if (node.attrs.id === cue.id) {
      targets.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: "jump-destination",
          style: "--jump-duration:" + jumpDuration + "ms;--jump-delay:0ms",
        }),
      );
    }
  });
  return decorations.add(state.doc, targets);
}

export function showJump(view: EditorView, position: number) {
  const target = view.state.doc.nodeAt(position);
  if (!target) {
    return;
  }
  const previous = cues.get(view);
  if (previous) {
    clearTimeout(previous.timer);
    cues.delete(view);
    view.updateState(view.state);
    view.dom.getBoundingClientRect();
  }
  const timer = window.setTimeout(() => {
    cues.delete(view);
    if (!view.isDestroyed) {
      view.updateState(view.state);
    }
  }, jumpDuration);
  cues.set(view, { id: target.attrs.id, timer });
  view.updateState(view.state);
  const element = view.nodeDOM(position);
  if (element instanceof HTMLElement) {
    element.scrollIntoView({ block: "center", inline: "nearest" });
  }
}
