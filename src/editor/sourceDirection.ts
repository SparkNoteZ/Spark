import { StateField, type EditorState } from "@codemirror/state";
import { Decoration, Direction, EditorView } from "@codemirror/view";
import { direction, latinRuns } from "../core/bidi.js";
import { fallbackDirection } from "../renderer/store";

// Source mode keeps all delimiters visible. A fence is always LTR and
// directive markers inside a code example never affect later paragraphs.
function decorate(state: EditorState) {
  const lines = [];
  const isolates = [];
  let fence = "";
  let forced = "";
  const fallback = fallbackDirection();
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const marker = line.text.match(/^\s*(\x60{3,}|~{3,})/);
    const code = Boolean(fence || marker);
    if (marker && !fence) {
      fence = marker[1];
    } else if (
      fence &&
      marker?.[1].startsWith(fence) &&
      line.text.trim() === marker[1]
    ) {
      fence = "";
    }
    const directive = !code && /^\s*:::/.test(line.text);
    if (directive) {
      forced = line.text.match(/\bdir=["']?(rtl|ltr)\b/)?.[1] ?? "";
    }
    const dir =
      code || directive ? "ltr" : forced || direction(line.text, fallback);
    lines.push(
      Decoration.line({
        attributes: { dir, style: "direction:" + dir + ";text-align:start" },
      }).range(line.from),
    );
    if (dir === "rtl") {
      for (const run of latinRuns(line.text)) {
        isolates.push(
          Decoration.mark({
            bidiIsolate: Direction.LTR,
            attributes: { dir: "ltr", class: "technical-run" },
          }).range(line.from + run.from, line.from + run.to),
        );
      }
    }
  }
  return {
    rendered: Decoration.set([...lines, ...isolates], true),
    isolates: Decoration.set(isolates, true),
  };
}
export const sourceDirection = StateField.define({
  create: decorate,
  update(value, tr) {
    return tr.docChanged ? decorate(tr.state) : value;
  },
  provide: (field) => [
    EditorView.perLineTextDirection.of(true),
    EditorView.decorations.from(field, (value) => value.rendered),
    EditorView.bidiIsolatedRanges.from(field, (value) => value.isolates),
  ],
});
