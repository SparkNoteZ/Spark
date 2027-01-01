// Match parsed offsets so repeated formulas in RTL paragraphs remain independent.
import type { EditorView } from "@codemirror/view";
import { parser, walk } from "../core/markdown.js";
import { t } from "../renderer/store";
import { compose } from "./popover";

export async function insertEquation(
  view: EditorView,
  kind: "inline" | "math",
) {
  const { state } = view;
  if (state.readOnly) {
    return;
  }
  const selection = state.selection.main;
  const { to } = selection;
  const selected = state.sliceDoc(selection.from, to);
  // Never implicitly replace multiple blocks.
  const initial = selected.includes("\n") ? "" : selected;
  const from = initial ? selection.from : to;
  const value = await compose(view, kind, initial, selection.head);
  if (
    !value ||
    !view.dom.isConnected ||
    view.state.doc !== state.doc ||
    view.state.readOnly
  ) {
    return;
  }
  // Adjacent dollar runs would be parsed as a single delimiter.
  const left = from > 0 && state.sliceDoc(from - 1, from) === "$" ? " " : "";
  const right = state.sliceDoc(to, to + 1) === "$" ? " " : "";
  let advance = 0;
  let insert = left + "$" + value + "$" + right;
  if (kind === "math") {
    const before = state.sliceDoc(state.doc.lineAt(from).from, from);
    const prefix = before ? "\n\n" : "";
    // A block-only document has no native text caret in Chromium. Leave an
    // editable paragraph after the fence, reusing existing blank lines.
    const following = state.sliceDoc(to, to + 2);
    const suffix = following.startsWith("\n\n") ? "" : "\n\n";
    if (!suffix) {
      advance = 2;
    }
    insert = prefix + "$$\n" + value + "\n$$" + suffix;
  }
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length + advance },
    userEvent: "input.equation",
    scrollIntoView: true,
  });
  view.focus();
}

export function wireEquations(
  view: EditorView,
  host: HTMLElement,
  body: string,
  position: number | (() => number),
) {
  const offset = typeof position === "number" ? position : position();
  const elements = Array.from(
    host.querySelectorAll<HTMLElement>(".inline-math,.equation"),
  ).filter((element) => !element.closest(".embedded"));
  if (
    !elements.length ||
    offset < 0 ||
    view.state.sliceDoc(offset, offset + body.length) !== body
  ) {
    return;
  }
  const nodes = [];
  walk(parser.parse(body), (node) => {
    if (node.type === "inlineMath" || node.type === "math") {
      nodes.push(node);
    }
  });
  // Raw HTML or a nested embed must never redirect an edit to another range.
  if (nodes.length !== elements.length) {
    return;
  }
  elements.forEach((element, index) => {
    const node = nodes[index];
    const inline = node.type === "inlineMath";
    if (
      element.dataset.tex?.trim() !== node.value.trim() ||
      inline !== element.classList.contains("inline-math")
    ) {
      return;
    }
    const original = body.slice(
      node.position.start.offset,
      node.position.end.offset,
    );
    const marker = original.match(/^\$+/)?.[0];
    if (!marker) {
      return;
    }
    element.title = t("Edit equation", "ویرایش فرمول");
    element.tabIndex = 0;
    element.setAttribute("role", "button");
    element.setAttribute("aria-label", element.title + " " + node.value);
    async function edit() {
      const current = typeof position === "number" ? position : position();
      const from = current + node.position.start.offset;
      const to = current + node.position.end.offset;
      if (view.state.readOnly || view.state.sliceDoc(from, to) !== original) {
        return;
      }
      const value = await compose(
        view,
        inline ? "inline" : "math",
        node.value,
        element,
      );
      if (
        value === null ||
        view.state.readOnly ||
        view.state.sliceDoc(from, to) !== original
      ) {
        return;
      }
      // Preserve the delimiter width and any existing display-fence metadata.
      let insert = original;
      if (value !== node.value.trim()) {
        if (inline) {
          insert = marker + value + marker;
        } else {
          const opening = original.split("\n")[0];
          const closing =
            original.match(/\n[ \t]*\$\$+[ \t]*$/)?.[0] ?? "\n" + marker;
          insert = opening + "\n" + value + closing;
        }
      }
      // Resume in the paragraph after a display block, not on its closing fence.
      let advance = 0;
      if (!inline && view.state.sliceDoc(to, to + 2) === "\n\n") {
        advance = 2;
      } else if (
        !inline &&
        to === view.state.doc.length &&
        insert !== original
      ) {
        insert += "\n\n";
      }
      view.dispatch({
        changes: insert === original ? undefined : { from, to, insert },
        selection: { anchor: from + insert.length + advance },
        userEvent: "input.equation",
      });
      view.focus();
    }
    element.onclick = (event) => {
      event.stopPropagation();
      if (!event.shiftKey && window.getSelection()?.isCollapsed) {
        void edit();
      }
    };
    element.onkeydown = (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        void edit();
      }
    };
  });
}
