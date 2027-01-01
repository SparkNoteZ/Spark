import { Decoration, type EditorView } from "prosemirror-view";
import type { Node } from "prosemirror-model";
import { tokensFor, type SyntaxToken } from "../../core/syntax";

// Immutable ProseMirror nodes make stale results unreachable after edits.
const cache = new WeakMap<Node, Promise<SyntaxToken[]> | SyntaxToken[]>();
const scheduled = new WeakSet<EditorView>();
export function decorateCode(
  node: Node,
  pos: number,
  decorations: Decoration[],
  current: () => EditorView,
) {
  let tokens = cache.get(node);
  if (!tokens) {
    tokens = tokensFor(node.textContent, node.attrs.language ?? "").catch(
      () => [],
    );
    cache.set(node, tokens);
  }
  if (tokens instanceof Promise) {
    tokens.then((result) => {
      cache.set(node, result);
      const view = current();
      if (!view || view.isDestroyed || !result.length || scheduled.has(view)) {
        return;
      }
      scheduled.add(view);
      requestAnimationFrame(() => {
        scheduled.delete(view);
        if (!view.isDestroyed) {
          view.setProps({});
        }
      });
    });
    return;
  }
  for (const { offset, content, light, dark } of tokens) {
    if (!content.length) {
      continue;
    }
    const start = pos + 1 + offset;
    decorations.push(
      Decoration.inline(start, start + content.length, {
        class: "syntax-token",
        style: "--syntax-light:" + light + ";--syntax-dark:" + dark,
      }),
    );
  }
}
