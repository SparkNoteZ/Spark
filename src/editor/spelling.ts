import { syntaxTree } from "@codemirror/language";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { chooseAction } from "../renderer/menu";
import { api } from "../renderer/store";

const highlightName = "spark-spelling";
const ignoredElements =
  "pre,code,button,input,textarea,select,svg,math,sup,.equation,.inline-math,.visual-object,.embedded,.grid-area,.database,.media-frame";
const ignoredSyntax =
  /^(?:FencedCode|CodeBlock|InlineCode|URL|Autolink|HTMLTag|HTMLBlock|LinkReference|LinkLabel)$/;
const words = /\p{L}[\p{L}\p{M}]*(?:['’\u200c]\p{L}[\p{L}\p{M}]*)*/gu;

function sourceWord(view: EditorView, node: Text, from: number, to: number) {
  const start = view.posAtDOM(node, from);
  const end = view.posAtDOM(node, to);
  for (
    let syntax = syntaxTree(view.state).resolveInner(start, 1);
    syntax;
    syntax = syntax.parent
  ) {
    if (ignoredSyntax.test(syntax.name)) {
      return;
    }
  }
  return { from: start, to: end };
}

// Only source-backed lines can be corrected. Widget labels are display text.
export const spellcheck = ViewPlugin.define((view) => {
  const ranges: Range[] = [];
  const checked = new Map<string, boolean>();
  let marked = new WeakMap<Text, Range[]>();
  let frame: number;
  function removeMarks() {
    const highlight = CSS.highlights.get(highlightName);
    for (const range of ranges) {
      highlight?.delete(range);
    }
    ranges.length = 0;
    marked = new WeakMap();
    if (!highlight?.size) {
      CSS.highlights.delete(highlightName);
    }
  }
  function scan() {
    removeMarks();
    if (view.state.readOnly || !view.dom.isConnected) {
      return;
    }
    const document = view.contentDOM.ownerDocument;
    const walker = document.createTreeWalker(
      view.contentDOM,
      NodeFilter.SHOW_TEXT,
    );
    for (let next = walker.nextNode(); next; next = walker.nextNode()) {
      const node = next as Text;
      const parent = node.parentElement;
      if (parent.closest(ignoredElements)) {
        continue;
      }
      if (!parent.closest(".cm-line")) {
        continue;
      }
      for (const match of node.data.matchAll(words)) {
        const word = match[0];
        if (word.length > 80) {
          continue;
        }
        let misspelled = checked.get(word);
        if (misspelled === undefined) {
          if (checked.size >= 4096) {
            checked.clear();
          }
          misspelled = Boolean(api.isWordMisspelled(word));
          checked.set(word, misspelled);
        }
        if (!misspelled) {
          continue;
        }
        const from = match.index;
        const to = from + word.length;
        // Source mode may show a Markdown destination or fenced code.
        if (!sourceWord(view, node, from, to)) {
          continue;
        }
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
        if (!marked.has(node)) {
          marked.set(node, []);
        }
        marked.get(node).push(range);
        ranges.push(range);
      }
    }
    if (ranges.length) {
      let highlight = CSS.highlights.get(highlightName);
      if (!highlight) {
        highlight = new Highlight();
        CSS.highlights.set(highlightName, highlight);
      }
      for (const range of ranges) {
        highlight.add(range);
      }
    }
  }
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(scan);
  }
  function corrections(event: MouseEvent) {
    if (view.state.readOnly || view.composing) {
      return;
    }
    const caret = view.contentDOM.ownerDocument.caretPositionFromPoint(
      event.clientX,
      event.clientY,
    );
    if (
      !(caret?.offsetNode instanceof Text) ||
      !view.contentDOM.contains(caret.offsetNode)
    ) {
      return;
    }
    const node = caret.offsetNode;
    const range = marked
      .get(node)
      ?.find((mark) =>
        Array.from(mark.getClientRects()).some(
          (rect) =>
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom,
        ),
      );
    if (!range) {
      return;
    }
    const word = range.toString();
    const original = view.state.doc;
    const source = sourceWord(view, node, range.startOffset, range.endOffset);
    if (!source || original.sliceString(source.from, source.to) !== word) {
      return;
    }
    const suggestions: string[] = api.spellingSuggestions(word);
    if (!suggestions.length) {
      return;
    }
    return {
      suggestions,
      replace(replacement: string) {
        if (
          view.dom.isConnected &&
          !view.dom.closest("[inert]") &&
          view.plugin(spellcheck) &&
          !view.state.readOnly &&
          view.state.doc === original
        ) {
          view.dispatch({
            changes: { ...source, insert: replacement },
            selection: { anchor: source.from + replacement.length },
            userEvent: "input.spellcheck",
          });
          view.focus();
        }
      },
    };
  }
  const observer = new MutationObserver(schedule);
  observer.observe(view.contentDOM, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  const unlisten = api.listen(({ event }) => {
    if (event === "spelling-ready") {
      checked.clear();
      schedule();
    }
  });
  schedule();
  return {
    corrections,
    update(update) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.startState.readOnly !== update.state.readOnly
      ) {
        schedule();
      }
    },
    destroy() {
      unlisten();
      observer.disconnect();
      cancelAnimationFrame(frame);
      removeMarks();
    },
  };
});

export const sourceSpellingMenu = EditorView.domEventHandlers({
  contextmenu(event, view) {
    const correction = view.plugin(spellcheck)?.corrections(event);
    if (!correction) {
      return false;
    }
    event.preventDefault();
    void chooseAction(
      { x: event.clientX, y: event.clientY },
      correction.suggestions,
      true,
    ).then((choice) => {
      if (choice) {
        correction.replace(choice);
      }
    });
    return true;
  },
});
