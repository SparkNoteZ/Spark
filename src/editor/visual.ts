import { CodeLanguage } from "./codeEntry";
import { wireEquations } from "./equations";
import { equationPair } from "./equationPair";
import { latinRuns } from "../core/bidi.js";
// Markdown stays in the document for history and saving. Only the text between
// delimiters is editable. Complex objects keep their normal rendered controls.
import {
  Direction,
  Decoration,
  WidgetType,
  EditorView,
} from "@codemirror/view";
import type { EditorState, Range } from "@codemirror/state";
import { parser, direction, withDefinitions } from "../core/markdown.js";
import { renderBlock } from "../core/render";
import { fallbackDirection } from "../renderer/store";

type EditFoot = (view: EditorView, id: string, anchor: HTMLElement) => void;

class SourceCharacter extends WidgetType {
  constructor(readonly value: string) {
    super();
  }
  eq(other: SourceCharacter) {
    return other.value === this.value;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "visual-object";
    span.textContent = this.value;
    return span;
  }
}

class InlineObject extends WidgetType {
  constructor(
    readonly body: string,
    readonly from: number,
    readonly origin: string,
    readonly editFoot: EditFoot,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const host = document.createElement("span");
    host.className = "visual-object";
    const source = view.state.doc.toString();
    renderBlock(
      { body: this.body, attrs: {} },
      {
        source,
        origin: this.origin,
        live: true,
        editFoot: (id, anchor) => this.editFoot(view, id, anchor),
      },
    )
      .then((section) => {
        const content = section.querySelector("p") ?? section;
        host.replaceChildren(...content.childNodes);
        if (this.body.startsWith("$") && host.isConnected) {
          wireEquations(view, host, this.body, this.from);
        }
        view.requestMeasure();
      })
      .catch(() => {
        host.textContent = "…";
      });
    return host;
  }
}

class TaskBox extends WidgetType {
  constructor(
    readonly position: number,
    readonly done: boolean,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.done;
    box.onchange = () => {
      view.dispatch({
        changes: {
          from: this.position,
          to: this.position + 1,
          insert: box.checked ? "x" : " ",
        },
      });
    };
    return box;
  }
}

export function visualBlock(
  state: EditorState,
  item: any,
  origin: string,
  editFoot: EditFoot,
  blockIndex: number,
  source: string,
) {
  const body: string = item.body;
  const tree =
    item.tree && !source.includes("]:")
      ? { children: [item.tree] }
      : parser.parse(withDefinitions(body, source));
  const references = new Map();
  for (const node of tree.children) {
    if (node.type === "definition" && !references.has(node.identifier)) {
      references.set(node.identifier, node.url);
    }
  }
  tree.children = tree.children.filter(
    (node) => node.position.start.offset < body.length,
  );
  const first = tree.children[0];
  if (
    !first ||
    tree.children.some(
      (node) =>
        !["paragraph", "heading", "list", "blockquote", "code"].includes(
          node.type,
        ),
    ) ||
    /^!\[\[[^\]\n]+\]\]$/.test(body) ||
    (first.type === "paragraph" &&
      first.children.length === 1 &&
      first.children[0].type === "image") ||
    (first.type === "code" && first.lang?.match(/^(mermaid|spark-)/))
  ) {
    return null;
  }
  const offset = item.from + item.bodyOffset;
  const ranges: Range<Decoration>[] = [];
  const hidden: Range<Decoration>[] = [];
  const lines = new Map<number, Record<string, string>>();
  const classes = new Map<number, string[]>();
  function lineStyle(position: number, name: string, extra = {}) {
    const start = state.doc.lineAt(position).from;
    classes.set(start, [...(classes.get(start) ?? []), name]);
    lines.set(start, { ...lines.get(start), ...extra });
  }
  function hide(
    from: number,
    to: number,
    widget?: WidgetType,
    markdownObject = false,
    markdownStructure = false,
  ) {
    if (to <= from) {
      return;
    }
    const range = Decoration.replace({
      widget,
      markdownObject,
      markdownStructure,
    }).range(from, to);
    hidden.push(range);
    ranges.push(range);
  }
  function mark(from: number, to: number, tagName: string, attributes = {}) {
    if (to > from) {
      ranges.push(Decoration.mark({ tagName, attributes }).range(from, to));
    }
  }
  function object(from: number, to: number) {
    hide(
      from,
      to,
      new InlineObject(state.sliceDoc(from, to), from, origin, editFoot),
      true,
    );
  }
  const tags = {
    strong: "strong",
    emphasis: "em",
    delete: "s",
    link: "a",
    linkReference: "a",
  };
  const aliases = [];
  const spans = [];
  const htmlStack = [];
  const pair = state.field(equationPair, false);
  function visit(node: any) {
    const from = offset + node.position.start.offset;
    const to = offset + node.position.end.offset;
    const raw = state.sliceDoc(from, to);
    const children = node.children ?? [];
    // Keep the new expression editable until the caret leaves its pair.
    if (node.type === "inlineMath" && pair && from === pair.from) {
      return;
    }
    if (tags[node.type] && children.length) {
      const start = offset + children[0].position.start.offset;
      const end = offset + children.at(-1).position.end.offset;
      spans.push({ from, to, start, end });
      hide(from, start);
      const attributes =
        node.type === "link" || node.type === "linkReference"
          ? { "data-destination": node.url ?? references.get(node.identifier) }
          : {};
      mark(start, end, tags[node.type], attributes);
      hide(end, to);
    } else if (node.type === "inlineCode") {
      const ticks = raw.match(/^\x60+/)[0].length;
      spans.push({ from, to, start: from + ticks, end: to - ticks });
      hide(from, from + ticks);
      mark(from + ticks, to - ticks, "code");
      hide(to - ticks, to);
    } else if (
      ["inlineMath", "image", "imageReference", "footnoteReference"].includes(
        node.type,
      )
    ) {
      object(from, to);
    } else if (node.type === "html") {
      if (/^<img\b/i.test(raw)) {
        object(from, to);
        return;
      }
      hide(from, to);
      // Reapply only the typography attributes emitted by the toolbar.
      const tag = raw.match(/^<(\/?)(u|span|b|i|em|strong|s|sub|sup|mark)\b/i);
      if (!tag) {
        return;
      }
      if (!tag[1]) {
        const style = raw.match(
          /style="((?:font-family|font-size|color|background-color):[\w# -]+)"/i,
        );
        htmlStack.push({
          from,
          start: to,
          name: tag[2],
          style: style?.[1] ?? "",
        });
      } else if (htmlStack.at(-1)?.name === tag[2]) {
        const opening = htmlStack.pop();
        spans.push({ from: opening.from, to, start: opening.start, end: from });
        mark(opening.start, from, opening.name, { style: opening.style });
      }
    } else if (node.type === "text") {
      for (const token of raw.matchAll(
        /(!?)\[\[([^|\]\n]+)(?:\|([^\]\n]*))?\]\]|\[\^([^\]\n]+)\]|\\([!-/:-@\[-`{-~])|(&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});)/g,
      )) {
        const start = from + token.index;
        const end = start + token[0].length;
        if (token[5] || token[6]) {
          let character = token[5];
          if (token[6]) {
            const decoder = document.createElement("textarea");
            decoder.innerHTML = token[6];
            character = decoder.value;
          }
          if (character !== token[0]) {
            hide(start, end, new SourceCharacter(character), true);
          }
        } else if (token[1] || token[4]) {
          object(start, end);
        } else {
          const label = token[3] ?? token[2];
          const labelStart = end - 2 - label.length;
          if (token[3] === undefined) {
            aliases.push({ from: labelStart, to: end - 2, target: token[2] });
          }
          spans.push({ from: start, to: end, start: labelStart, end: end - 2 });
          hide(start, labelStart);
          mark(labelStart, end - 2, "a", { "data-destination": token[2] });
          hide(end - 2, end);
        }
      }
    } else if (node.type === "heading") {
      lineStyle(from, "visual-h" + node.depth);
      const opening = /^#{1,6}(?:[ \t]|$)/.exec(raw);
      if (opening) {
        // Keep extra spaces editable. The parser omits them from its text
        // children even though they occupy positions in the source.
        const contentStart = from + opening[0].length;
        hide(from, contentStart, undefined, false, true);
        const closing = /[ \t]#+(?=[ \t]*$)/.exec(raw);
        const textEnd = children.length
          ? offset + children.at(-1).position.end.offset
          : contentStart - 1;
        if (closing && from + closing.index >= textEnd) {
          hide(
            Math.max(contentStart, from + closing.index),
            from + closing.index + closing[0].length,
          );
        }
        children.forEach(visit);
        return;
      }
      hide(
        from,
        children.length ? offset + children[0].position.start.offset : to,
        undefined,
        false,
        true,
      );
      if (children.length) {
        const textEnd = offset + children.at(-1).position.end.offset;
        const underline = state.doc.lineAt(to);
        if (underline.from > textEnd) {
          // A line of dashes can become a Setext heading as soon as it is
          // typed. Keep the newline outside the atomic decoration so the
          // caret can reach the marker and edit it like ordinary text.
          const cursor = state.selection.main;
          if (cursor.from >= underline.from && cursor.to <= underline.to) {
            lineStyle(underline.from, "visual-setext-marker");
          } else {
            hide(underline.from, to);
            lineStyle(underline.from, "visual-boundary");
          }
        } else {
          hide(textEnd, to);
        }
      }
    } else if (node.type === "list") {
      children.forEach((child, index) => {
        const start = offset + child.position.start.offset;
        const prefix = state.doc
          .sliceString(start, state.doc.lineAt(start).to)
          .match(/^([-+*]|\d+[.)])(?:[ \t]+(?:\[([ xX])\](?:[ \t]+|$))?|$)/);
        if (!prefix) {
          return;
        }
        // Markdown consumes indentation on continuation lines.
        for (const part of child.children) {
          if (part.type !== "paragraph") {
            continue;
          }
          const last = state.doc.lineAt(
            offset + part.position.end.offset,
          ).number;
          const begin = state.doc.lineAt(
            offset + part.position.start.offset,
          ).number;
          for (
            let n = Math.max(begin, state.doc.lineAt(start).number + 1);
            n <= last;
            n++
          ) {
            const line = state.doc.line(n);
            hide(line.from, line.from + line.text.match(/^\s*/)[0].length);
            lineStyle(line.from, "visual-continuation");
          }
        }
        let marker = "•";
        if (node.ordered) {
          marker = String(node.start + index) + ".";
        }
        if (prefix[2]) {
          const done = prefix[2] !== " ";
          lineStyle(start, done ? "visual-task done" : "visual-task");
          hide(
            start,
            start + prefix[0].length,
            new TaskBox(start + prefix[0].indexOf("[") + 1, done),
          );
        } else {
          lineStyle(start, "visual-list", { "data-bullet": marker });
          hide(start, start + prefix[0].length);
        }
      });
    } else if (node.type === "code") {
      if (!/^([~\x60])\1\1/.test(raw)) {
        return;
      }
      const opening = state.doc.lineAt(from);
      const closing = state.doc.lineAt(to);
      const header = new CodeLanguage(from, state.sliceDoc(from, opening.to));
      hide(from, opening.to, header);
      lineStyle(from, "visual-code-header");
      if (
        closing.from > from &&
        /^\s*(?:\x60{3,}|~{3,})\s*$/.test(closing.text)
      ) {
        hide(closing.from, to);
        lineStyle(to, "visual-boundary");
      }
    }
    children.forEach(visit);
  }
  hide(state.doc.lineAt(item.from).from, item.from);
  if (offset > item.from) {
    hide(item.from, offset - 1);
    lineStyle(item.from, "visual-boundary");
    hide(offset + body.length + 1, item.to);
    lineStyle(item.to, "visual-boundary");
  }
  tree.children.forEach(visit);
  const delimiters = [...hidden].sort((a, b) => a.from - b.from);
  const fallback = fallbackDirection();
  const paragraphDir = direction(body, fallback);
  const callout =
    first.type === "blockquote"
      ? /^>[ \t]*\[!([\w-]+)\][ \t]*([^\n]*)/i.exec(body)
      : null;
  const calloutMarkers = {
    warning: "⚠",
    danger: "⨯",
    note: "ⓘ",
    tip: "✦",
    success: "✓",
    info: "ⓘ",
  };
  const isolates: Range<Decoration>[] = [];
  const isolate = Decoration.mark({
    bidiIsolate: Direction.LTR,
    attributes: { dir: "ltr", class: "technical-run" },
  });

  for (
    let number = state.doc.lineAt(item.from).number;
    number <= state.doc.lineAt(item.to).number;
    number++
  ) {
    const line = state.doc.line(number);
    if (first.type === "blockquote") {
      const prefix = line.text.match(/^(?:> ?)+(?:\[![\w-]+\] *)?/);
      if (prefix) {
        hide(line.from, line.from + prefix[0].length, undefined, false, true);
      }
      lineStyle(line.from, "visual-quote");
      if (callout) {
        const label = callout[1].toLowerCase();
        const kind =
          label === "attention"
            ? "warning"
            : label === "error"
              ? "danger"
              : label;
        lineStyle(line.from, "visual-callout", { "data-callout-kind": kind });
        if (line.from === state.doc.lineAt(offset).from) {
          const icon = calloutMarkers[kind] ?? calloutMarkers.note;
          lineStyle(line.from, "visual-callout-title", {
            "data-callout-prefix": callout[2]
              ? icon
              : icon + " " + (kind in calloutMarkers ? kind : "note"),
          });
        }
      }
    }
    const code = first.type === "code";
    let dir = paragraphDir;
    if (first.type === "list") {
      dir = direction(line.text, paragraphDir);
    }
    if (item.attrs.dir) {
      dir = item.attrs.dir;
    }
    if (code) {
      dir = "ltr";
    }
    if (dir === "rtl") {
      // Hidden Markdown delimiters must break runs just like HTML tags do.
      let cursor = line.from;
      function isolateUntil(end: number) {
        if (end <= cursor) {
          return;
        }
        for (const run of latinRuns(state.sliceDoc(cursor, end))) {
          const range = isolate.range(cursor + run.from, cursor + run.to);
          isolates.push(range);
          ranges.push(range);
        }
      }
      for (const span of delimiters) {
        if (span.from >= line.to) {
          break;
        }
        if (span.to <= cursor) {
          continue;
        }
        isolateUntil(span.from);
        cursor = span.to;
      }
      isolateUntil(line.to);
    }
    const align = item.attrs.align ?? "start";
    lineStyle(line.from, code ? "visual-code" : "visual-text");
    ranges.push(
      Decoration.line({
        attributes: {
          ...lines.get(line.from),
          "data-block-index": String(blockIndex),
          ...(item.id ? { "data-block-id": item.id } : {}),
          class: ["live-block-line", ...classes.get(line.from)].join(" "),
          dir,
          style: "direction:" + dir + ";text-align:" + align,
        },
      }).range(line.from),
    );
  }
  return { ranges, hidden, aliases, spans, isolates };
}
