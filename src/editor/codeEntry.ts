import { EditorView, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { anchored, button } from "./popover";
import { codeLabel, fenceLanguage, languageMatches } from "./codeLanguages.js";
import { t } from "../renderer/store";

function languagePicker(
  view: EditorView,
  anchor: number | HTMLElement,
  current = "",
) {
  return new Promise<string | null>((resolve) => {
    const { panel, close, position, original } = anchored(
      view,
      anchor,
      "slash-menu code-picker",
      () => resolve(null),
    );
    const label = t("Code language", "زبان کد");
    panel.setAttribute("aria-label", label);
    const input = document.createElement("input");
    input.dir = "ltr";
    input.placeholder = t("Search languages…", "جستجوی زبان…");
    input.setAttribute("aria-label", label);
    input.value = current;
    const header = document.createElement("label");
    header.append("</>", input);
    const list = document.createElement("div");
    list.className = "slash-results";
    list.dir = "ltr";
    list.setAttribute("role", "listbox");
    panel.append(header, list);
    let selected = 0;
    function select(index: number) {
      const count = list.children.length;
      if (!count) {
        return;
      }
      selected = (index + count) % count;
      Array.from(list.children).forEach((row, i) =>
        row.setAttribute("aria-selected", String(i === selected)),
      );
      list.children[selected].scrollIntoView({ block: "nearest" });
    }
    function render() {
      list.replaceChildren();
      for (const id of languageMatches(input.value).slice(0, 60)) {
        const name = codeLabel(id) || t("Plain text", "متن ساده");
        const row = button(name, "", () => {
          close();
          if (
            view.state.doc !== original ||
            view.state.readOnly ||
            !view.dom.isConnected
          ) {
            resolve(null);
            return;
          }
          view.focus();
          resolve(id);
        });
        row.setAttribute("role", "option");
        const title = document.createElement("span");
        title.textContent = name;
        const tag = document.createElement("small");
        tag.textContent = id;
        row.append(title, tag);
        row.onmousedown = (event) => event.preventDefault();
        list.append(row);
      }
      position();
      select(0);
    }
    input.oninput = render;
    input.onkeydown = (event) => {
      event.stopPropagation();
      if (event.isComposing) {
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        select(selected + (event.key === "ArrowUp" ? -1 : 1));
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        (list.children[selected] as HTMLElement)?.click();
      }
    };
    render();
    input.focus({ preventScroll: true });
    input.select();
  });
}

export async function insertCode(
  view: EditorView,
  language?: string,
  starter?: { from: number; fence: string },
) {
  const { state } = view;
  const selection = state.selection.main;
  const from = starter?.from ?? selection.from;
  const to = selection.to;
  const id = language || (await languagePicker(view, selection.head));
  if (
    id === null ||
    view.state.doc !== state.doc ||
    view.state.readOnly ||
    !view.dom.isConnected
  ) {
    return;
  }
  const fence = starter?.fence ?? "\x60\x60\x60";
  const prefix = from === state.doc.lineAt(from).from ? "" : "\n\n";
  const opening = prefix + fence + id + "\n";
  const body = state.sliceDoc(selection.from, to);
  const suffix = state.sliceDoc(to, to + 2) === "\n\n" ? "" : "\n\n";
  view.dispatch({
    changes: { from, to, insert: opening + body + "\n" + fence + suffix },
    selection: { anchor: from + opening.length + body.length },
    userEvent: "input.code",
    scrollIntoView: true,
  });
  view.focus();
}

// Share the control between rendered blocks and the editable opening line.
export class CodeLanguage extends WidgetType {
  constructor(
    readonly position: number | (() => number),
    readonly line: string,
  ) {
    super();
  }
  eq(other: CodeLanguage) {
    return this.position === other.position && this.line === other.line;
  }
  toDOM(view: EditorView) {
    const token = fenceLanguage(this.line);
    const label = t("Code language", "زبان کد");
    const control = button(
      label,
      codeLabel(token.id) || t("Plain text", "متن ساده"),
      async () => {
        const doc = view.state.doc;
        const id = await languagePicker(view, control, token.id);
        if (
          id === null ||
          id === token.id ||
          doc !== view.state.doc ||
          view.state.readOnly
        ) {
          return;
        }
        const position =
          typeof this.position === "number" ? this.position : this.position();
        if (
          doc.sliceString(position, position + this.line.length) !== this.line
        ) {
          return;
        }
        const from = position + token.start;
        view.dispatch({
          changes: { from, to: from + token.id.length, insert: id },
          userEvent: "format.language",
        });
      },
    );
    control.className = "code-language";
    control.dir = "ltr";
    control.onmousedown = (event) => event.preventDefault();
    return control;
  }
}

export function insideCode(view: EditorView, position: number) {
  let node = syntaxTree(view.state).resolveInner(position, -1);
  while (node) {
    if (
      node.name === "FencedCode" ||
      node.name === "CodeBlock" ||
      (node.name === "InlineCode" && position < node.to)
    ) {
      return true;
    }
    node = node.parent;
  }
  return false;
}

// A second backtick crosses the closing partner. A third on its own
// line starts a fence. Never interpret examples inside code as commands.
export function codeInput(
  view: EditorView,
  from: number,
  to: number,
  text: string,
) {
  if (!/^(\x60|~)\1{0,2}$/.test(text)) {
    return false;
  }
  const { state } = view;
  const cursor = state.selection.main;
  if (
    state.readOnly ||
    cursor.from !== from ||
    cursor.to !== to ||
    view.composing
  ) {
    return false;
  }
  const line = state.doc.lineAt(from);
  const before = state.sliceDoc(line.from, from);
  const next = state.sliceDoc(to, to + 1);
  if ((before.match(/\\+$/)?.[0].length ?? 0) % 2) {
    return false;
  }
  if (insideCode(view, from)) {
    if (
      text === "\x60" &&
      next === text &&
      cursor.empty &&
      syntaxTree(state).resolveInner(from, -1).name === "InlineCode"
    ) {
      view.dispatch({ selection: { anchor: from + 1 } });
      return true;
    }
    return false;
  }
  // Some input methods send the entire three-character fence at once.
  const fence = text[0].repeat(3);
  if (cursor.empty && before + text === fence && from === line.to) {
    void insertCode(view, undefined, { from: line.from, fence });
    return true;
  }
  if (text !== "\x60" || state.doc.lineAt(to).number !== line.number) {
    return false;
  }
  if (cursor.empty && next === text && before.endsWith(text)) {
    view.dispatch({ selection: { anchor: from + 1 } });
    return true;
  }
  if (cursor.empty && /[\p{L}\p{N}]/u.test(next)) {
    return false;
  }
  view.dispatch({
    changes: { from, to, insert: text + state.sliceDoc(from, to) + text },
    selection: { anchor: from + 1, head: to + 1 },
    userEvent: "input.type",
  });
  return true;
}
