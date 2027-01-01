import {
  paragraphBreak,
  changeNativeBlock,
  arrangeNative,
} from "./nativeDocument";
import { objectSource } from "../core/objectBlocks.js";
import { selectedEquation } from "./equationText.js";
import { CodeLanguage, insertCode, insideCode } from "./codeEntry";
import { fenceLanguage } from "./codeLanguages.js";
import { insertEquation, wireEquations } from "./equations";
import { equationPair } from "./equationPair";
import { insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { estimatedBlockHeight, observeBlock, stopObserving } from "./measure";
import { blockSelection, marqueeSelection } from "./blockSelection";
import { blockGrip, settleBlock } from "./drag";
import { slashMenu } from "./slash";
import { newGrid } from "./tableModel.js";
import { clipboardTable } from "./tableClipboard";
import { blockAt, documentBlocks } from "./blockContext";
import { deleteVisibleBoundary, preserveMarkdownEdit } from "./markdownEdit";
import { visualBlock } from "./visual";
import { compose } from "./popover";
import { chooseGrid, wireTable } from "./table";
import { wireImage, upload, pickImage } from "./media";
import { customBlocks } from "../core/extensions";
import {
  Prec,
  EditorState,
  StateField,
  StateEffect,
  Facet,
} from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap } from "@codemirror/view";
import { blocks, wrap, referenceDefinitions } from "../core/markdown.js";
import { renderBlock, footnotes as collectFootnotes } from "../core/render";
import {
  fallbackDirection,
  get,
  notify,
  api,
  follow,
  t,
  type Note,
} from "../renderer/store";
import { move, toggle } from "./commands.js";

const visualMode = Facet.define<boolean, boolean>({
  combine: (values) => values.includes(true),
});
export const editing = StateEffect.define<boolean>();
export const revealMarkdown = StateEffect.define<{
  from: number;
  to: number;
}>();
const revealedMarkdown = StateField.define<{ from: number; to: number } | null>(
  {
    create: () => null,
    update(value, transaction) {
      for (const effect of transaction.effects) {
        if (effect.is(revealMarkdown)) {
          return effect.value;
        }
        if (effect.is(editing) && !effect.value) {
          return null;
        }
      }
      if (!value) {
        return null;
      }
      const from = transaction.changes.mapPos(value.from, -1);
      const to = transaction.changes.mapPos(value.to, 1);
      const head = transaction.newSelection.main.head;
      return head >= from && head <= to ? { from, to } : null;
    },
  },
);
export const editingField = StateField.define<boolean>({
  create: () => false,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(editing)) {
        return effect.value;
      }
    }
    return (
      value ||
      transaction.isUserEvent("undo") ||
      transaction.isUserEvent("redo") ||
      transaction.isUserEvent("input") ||
      transaction.isUserEvent("select")
    );
  },
});

export function moveBlock(
  view: EditorView,
  index: number,
  destination: number,
  preserveSelection: boolean,
) {
  const { state } = view;
  if (state.readOnly || view.composing) {
    return false;
  }
  const source = state.doc.toString();
  if (arrangeNative(view, index, "move", destination)) {
    settleBlock(view, destination);
    return true;
  }
  const items = blocks(source);
  const edit = move(source, items, index, destination);
  if (edit === null) {
    notify(
      t(
        "Moving here would change the Markdown block structure.",
        "جابه‌جایی به این جایگاه ساختار بلوک‌های مارک‌داون را تغییر می‌دهد.",
      ),
    );
    return true;
  }
  if (!edit) {
    return false;
  }
  const { from, to } = items[index];
  const range = state.selection.main;
  const keepEditing =
    preserveSelection &&
    range.from >= state.doc.lineAt(from).from &&
    range.to <= to;
  const { blockStart, ...changes } = edit;
  const offset = blockStart - from;
  view.dispatch({
    changes,
    selection: keepEditing
      ? { anchor: range.anchor + offset, head: range.head + offset }
      : undefined,
    effects: editing.of(keepEditing),
    scrollIntoView: keepEditing,
  });
  if (keepEditing) {
    view.focus();
  }
  settleBlock(view, destination);
  return true;
}

class ActiveBlockGrip extends WidgetType {
  constructor(readonly index: number) {
    super();
  }
  eq(other: ActiveBlockGrip) {
    return this.index === other.index;
  }
  toDOM(view: EditorView) {
    return blockGrip(view, this.index, (destination) => {
      moveBlock(view, this.index, destination, true);
    });
  }
}

export function insert(view: EditorView, value: string) {
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert: value },
    selection: { anchor: from + value.length },
    effects: editing.of(true),
    userEvent: "input.command",
  });
  view.focus();
}
export function format(view: EditorView, left: string, right = left) {
  const { from, to } = view.state.selection.main;
  if (from === to && !view.state.readOnly && view.state.facet(visualMode)) {
    // Select a real label instead of inserting an empty pair of delimiters.
    const label = get().preferences.language === "fa" ? "متن" : "Text";
    const anchor = from + left.length;
    view.dispatch({
      changes: { from, insert: left + label + right },
      selection: { anchor, head: anchor + label.length },
      effects: editing.of(true),
    });
    view.focus();
    return;
  }
  view.dispatch({
    ...toggle(view.state.doc.toString(), from, to, left, right),
    effects: editing.of(true),
  });
  view.focus();
}
export function styleBlock(view: EditorView, key: string, value: string) {
  const text = view.state.doc.toString();
  const { from, to } = view.state.selection.main;
  const changes = [];
  for (const item of blocks(text)) {
    if (item.to < from || item.from > to) {
      continue;
    }
    if (key === "heading") {
      const prefix = "#".repeat(Number(value));
      const previous = item.body.match(/^#{1,6}(?= )/)?.[0];
      item.body = item.body.replace(/^#{1,6} /, "");
      if (prefix && previous !== prefix) {
        item.body = prefix + " " + item.body;
      }
    } else {
      item.attrs[key] = item.attrs[key] === value ? "" : value;
    }
    changes.push({
      from: item.from,
      to: item.to,
      insert: wrap(item.body, item.attrs),
    });
  }
  if (!changes.length && key === "heading") {
    insert(view, "#".repeat(Number(value)) + " ");
  } else {
    view.dispatch({ changes, effects: editing.of(false) });
  }
}
export async function attachment(view: EditorView, file: File) {
  const name = await upload(
    file,
    view.dom.closest<HTMLElement>("[data-note-path]")?.dataset.notePath,
  );
  const line = view.state.doc.lineAt(view.state.selection.main.from);
  insert(view, (line.text ? "\n\n" : "") + "![[" + name + "]]\n\n");
  view.dispatch({ effects: editing.of(false) });
}
export function addImage(view: EditorView) {
  pickImage((file) => attachment(view, file));
}

export function pasteTable(view: EditorView, html: string, text: string) {
  const { state } = view;
  const range = state.selection.main;
  if (
    (!html && !text) ||
    state.readOnly ||
    !state.facet(visualMode) ||
    view.composing ||
    state.field(revealedMarkdown)
  ) {
    return false;
  }
  const markdown = clipboardTable(html, text, view.dom.ownerDocument);
  if (!markdown) {
    return false;
  }
  const block = blockAt(state, range.from);
  if (block && range.to < block.to && insideCode(view, range.from)) {
    return false;
  }
  // A block paste at a caret goes after the containing block. This keeps
  // list continuations, links and inline formatting together.
  let { from, to } = range;
  if (range.empty && block && from > block.from) {
    from = to = block.to;
  }
  const before = state.sliceDoc(Math.max(0, from - 2), from);
  const after = state.sliceDoc(to, Math.min(state.doc.length, to + 2));
  const prefix = before
    ? "\n".repeat(2 - (before.match(/\n*$/)?.[0].length ?? 0))
    : "";
  const suffix = "\n".repeat(2 - (after.match(/^\n*/)?.[0].length ?? 0));
  const insert = prefix + markdown + suffix;
  view.dispatch({
    changes: { from, to, insert },
    selection: {
      anchor: from + prefix.length + markdown.length + 2,
    },
    scrollIntoView: true,
    userEvent: "input.paste.table",
  });
  return true;
}

export async function footnote(
  view: EditorView,
  id?: string,
  anchor?: HTMLElement,
) {
  const text = view.state.doc.toString();
  const key = id ?? "ref-" + crypto.randomUUID().slice(0, 6);
  const marker = "[^" + key + "]:";
  const definition = blocks(text).find(
    (item) =>
      item.type === "footnoteDefinition" && item.body.startsWith(marker),
  );
  const previous =
    definition?.body
      .slice(marker.length)
      .trim()
      .replace(/\n {4}/g, "\n") ?? "";
  const value = await compose(view, "foot", previous, anchor);
  if (value === null) {
    return;
  }
  const body = marker + " " + value.replaceAll("\n", "\n    ");
  const edits = [];
  // Move past the reference only. The definition may be appended at the same offset.
  const reference = "[^" + key + "]";
  const selection = id
    ? undefined
    : { anchor: view.state.selection.main.to + reference.length };
  if (definition) {
    edits.push({ from: definition.from, to: definition.to, insert: body });
  } else {
    const at = view.state.selection.main.to;
    if (!id) {
      edits.push({ from: at, insert: reference });
    }
    edits.push({ from: text.length, insert: "\n\n" + body });
  }
  view.dispatch({ changes: edits, selection, effects: editing.of(false) });
}
export async function insertTable(view: EditorView) {
  const value = await chooseGrid(view);
  if (!value) {
    return;
  }
  const position = view.state.selection.main.to;
  const line = view.state.doc.lineAt(position);
  const prefix = position > line.from ? "\n\n" : "";
  const following = view.state.sliceDoc(position, position + 2);
  const suffix = following.startsWith("\n\n") ? "" : "\n\n";
  const addition = prefix + value + suffix;
  view.dispatch({
    changes: { from: position, insert: addition },
    selection: { anchor: position + addition.length },
    effects: editing.of(false),
  });
  view.focus();
}
const fence = "\x60\x60\x60";
export const templates = {
  Paragraph: "",
  Heading: "# ",
  "Heading 2": "## ",
  "Heading 3": "### ",
  List: "- ",
  "Numbered list": "1. ",
  Task: "- [ ] ",
  Quote: "> ",
  Callout: "> [!note] Note\n> ",
  Table: "| Name | Value |\n| --- | --- |\n| A | B |",
  Divider: "---",
  Columns: objectSource({
    type: "columns",
    version: 1,
    split: 50,
    children: [
      { type: "paragraph", text: "First column" },
      { type: "paragraph", text: "Second column" },
    ],
  }),
  Gallery: objectSource({ type: "gallery", version: 1, images: [] }),
  Panel: objectSource({ type: "panel", version: 1, text: "Note" }),

  Diagram: fence + "mermaid\nflowchart LR\n A --> B\n" + fence,
  Database:
    fence +
    'spark-db\n{"columns":[{"name":"Name","type":"text"}],"rows":[{"Name":"Item"}]}\n' +
    fence,
  "Vault query":
    fence +
    'spark-query\n{"path":"","columns":[{"name":"status","type":"text"}]}\n' +
    fence,
};
export async function slash(view: EditorView) {
  const result = await slashMenu(view, [
    ...Object.keys(templates),
    "Date",
    ...customBlocks.keys(),
    "Formula",
    "Inline formula",
    "Image / file",
    "Embed",
    "Code",
    "Footnote",
  ]);
  if (!result) {
    return;
  }
  const { name: choice, argument } = result;
  if (choice === "/") {
    return insert(view, "/");
  }
  if (choice === "Date") {
    return insert(view, new Date().toLocaleDateString("sv-SE"));
  }
  let value = customBlocks.get(choice) ?? templates[choice];
  if (choice === "Footnote") {
    return footnote(view);
  }
  if (choice === "Image / file") {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.onchange = () => attachment(view, picker.files[0]);
    picker.click();
    return;
  }
  if (choice === "Formula") {
    return insertEquation(view, "math");
  }
  if (choice === "Inline formula") {
    return insertEquation(view, "inline");
  }
  if (choice === "Table") {
    const size = argument.match(/^(\d+)\s*[x× ]\s*(\d+)$/i);
    if (!size) {
      return insertTable(view);
    }
    value = newGrid(
      Math.max(1, Math.min(50, Number(size[1]))),
      Math.max(1, Math.min(20, Number(size[2]))),
    );
  }
  if (choice === "Heading" && /^[1-6]$/.test(argument)) {
    value = "#".repeat(Number(argument)) + " ";
  }
  if (choice === "Callout" && argument) {
    const [type, ...words] = argument.split(" ");
    if (/^[\w-]+$/.test(type)) {
      value = "> [!" + type + "] " + (words.join(" ") || type) + "\n> ";
    }
  }
  if (choice === "Embed") {
    const files = get()
      .snapshot.entries.filter((entry) => !entry.directory)
      .map((entry) => entry.name);
    const path = argument || (await slashMenu(view, [], files))?.name;
    if (!path) {
      return;
    }
    value = "![[" + path + "]]";
  }
  const line = view.state.doc.lineAt(view.state.selection.main.from);
  const prefix = line.text ? "\n\n" : "";
  if (choice === "Code") {
    const language = argument.replace(/[^a-zA-Z0-9_+#.-]/g, "");
    return insertCode(view, language);
  }
  if (
    [
      "Heading",
      "Heading 2",
      "Heading 3",
      "Numbered list",
      "List",
      "Task",
      "Quote",
      "Callout",
      "Paragraph",
    ].includes(choice)
  ) {
    insert(view, prefix + value);
    return;
  }
  insert(view, prefix + value + "\n\n");
  view.dispatch({ effects: editing.of(false) });
}
// CodeMirror can keep an unchanged rendered block when the surrounding
// document changes. Rebind its event handlers to the new source coordinates.
const rebindBlock = new WeakMap<HTMLElement, (next: BlockWidget) => void>();

// The source range is replaced visually only. Dragging moves the original bytes.
class BlockWidget extends WidgetType {
  constructor(
    readonly item: any,
    readonly index: number,
    readonly note: Note,
    readonly source: string,
    readonly selected: boolean,
    readonly footnotes: string,
    readonly mode = note.mode,
  ) {
    super();
  }
  get estimatedHeight() {
    return estimatedBlockHeight(this.note, this.index, this.item.body);
  }
  destroy(element: HTMLElement) {
    rebindBlock.delete(element);
    stopObserving(element);
  }
  updateDOM(element: HTMLElement, _view: EditorView, previous: BlockWidget) {
    const rebind = rebindBlock.get(element);
    if (
      !rebind ||
      this.note !== previous.note ||
      this.mode !== previous.mode ||
      this.index !== previous.index ||
      this.selected !== previous.selected ||
      this.item.id !== previous.item.id ||
      this.item.type !== previous.item.type ||
      this.item.body !== previous.item.body ||
      this.source.slice(this.item.from, this.item.to) !==
        previous.source.slice(previous.item.from, previous.item.to)
    ) {
      return false;
    }
    // A reference's number or hover preview can change in another block.
    if (this.item.body.includes("[") && this.footnotes !== previous.footnotes) {
      return false;
    }
    rebind(this);
    return true;
  }
  eq(other: BlockWidget) {
    return (
      this.item.id === other.item.id &&
      this.source === other.source &&
      this.index === other.index &&
      this.selected === other.selected &&
      this.mode === other.mode
    );
  }
  toDOM(view: EditorView) {
    const wrapper = document.createElement("div");
    wrapper.className = this.selected ? "block block-selected" : "block";
    const { index, note } = this;
    if (note.mode === "Live") {
      wrapper.dataset.blockIndex = String(index);
      if (this.item.id) {
        wrapper.dataset.blockId = this.item.id;
      }
      if (this.item.type === "yaml") {
        wrapper.dataset.blockFixed = "";
      }
    }
    // Keep a per-DOM copy. Mutating a widget in the editor state would
    // also change the offsets retained by older transactions.
    const item = { ...this.item };
    let source = this.source;
    rebindBlock.set(wrapper, (next) => {
      item.from = next.item.from;
      item.to = next.item.to;
      source = next.source;
    });
    const live = note.mode === "Live";
    if (this.estimatedHeight > 0) {
      wrapper.style.minHeight = this.estimatedHeight + "px";
    }
    observeBlock(view, wrapper, note, index, item.body);
    const change = (body: string, data?: object) => {
      if (!live || view.state.doc.toString() !== source) {
        return;
      }
      if (changeNativeBlock(view, index, body, data)) {
        return;
      }
      view.dispatch({
        changes: {
          from: item.from,
          to: item.to,
          insert: wrap(body, item.attrs),
        },
        effects: editing.of(false),
      });
    };
    const startEditing = (offset = 0) => {
      view.dispatch({
        selection: { anchor: Math.min(item.to, item.from + offset) },
        effects: editing.of(true),
      });
      view.focus();
    };
    if (live) {
      if (item.type !== "yaml") {
        wrapper.append(
          blockGrip(view, index, (destination) => {
            if (view.state.doc.toString() === source) {
              moveBlock(view, index, destination, false);
            }
          }),
        );
      }
      // Fenced code can be previewed as a highlighted block until it is
      // edited. Its code contents have a known source origin.
      if (item.type === "code") {
        wrapper.onclick = (event) => {
          const target = event.target as HTMLElement;
          const code = target.closest("pre")?.querySelector("code");
          if (
            !code ||
            event.shiftKey ||
            !wrapper.contains(code) ||
            view.state.doc.toString() !== source
          ) {
            return;
          }
          const caret = wrapper.ownerDocument.caretPositionFromPoint(
            event.clientX,
            event.clientY,
          );
          const opening = item.body.indexOf("\n");
          if (opening < 0) {
            return;
          }
          let row = 0;
          let column = 0;
          if (
            caret &&
            caret.offsetNode !== code &&
            code.contains(caret.offsetNode)
          ) {
            const visible = wrapper.ownerDocument.createRange();
            visible.selectNodeContents(code);
            visible.setEnd(caret.offsetNode, caret.offset);
            const before = visible.toString().split("\n");
            row = before.length - 1;
            column = before.at(-1).length;
          } else {
            // A click on the preview's padding belongs to the rendered row,
            // even when the browser does not supply a text caret there.
            const lines = Array.from(code.children).filter((child) =>
              child.classList.contains("line"),
            );
            row = Math.max(
              0,
              lines.findIndex(
                (line) => line.getBoundingClientRect().bottom >= event.clientY,
              ),
            );
          }
          const firstLine = view.state.doc.lineAt(
            item.from + item.bodyOffset + opening + 1,
          );
          const lineNumber = Math.min(
            firstLine.number + row,
            view.state.doc.lineAt(item.to).number,
          );
          const line = view.state.doc.line(lineNumber);
          const indent = item.body.match(/^ */)[0].length;
          const removedIndent = Math.min(
            indent,
            line.text.match(/^ */)[0].length,
          );
          startEditing(
            Math.min(line.to, line.from + removedIndent + column) - item.from,
          );
        };
      }
      wrapper.addEventListener("database", (event: CustomEvent) => {
        const owner = event.target as HTMLElement;
        if (
          owner.closest(".embedded") ||
          item.type !== "code" ||
          view.state.readOnly
        ) {
          return;
        }
        const opening = item.body.match(
          /^((?:\x60{3,}|~{3,})[ \t]*spark-(?:db|query|object)\b[^\n]*\n)/,
        );
        if (!opening) {
          return;
        }
        const closing =
          item.body.match(/\n[ \t]*(?:\x60{3,}|~{3,})[ \t]*$/)?.[0] ?? "";
        change(
          opening[0] + event.detail + closing,
          item.object ? JSON.parse(event.detail) : undefined,
        );
      });
    }
    const toggleTask = (offset: number) => {
      const mark = item.body[offset];
      if (![" ", "x", "X"].includes(mark)) {
        return;
      }
      const from = item.from + item.bodyOffset + offset;
      if (
        !live ||
        view.state.readOnly ||
        view.state.doc.toString() !== source
      ) {
        return;
      }
      view.dispatch({
        changes: { from, to: from + 1, insert: mark === " " ? "x" : " " },
        effects: editing.of(false),
      });
    };
    renderBlock(item, {
      source,
      origin: note.name,
      live,
      toggle: live ? toggleTask : undefined,
      editFoot: live ? (id, anchor) => footnote(view, id, anchor) : undefined,
    })
      .then((element) => {
        if (!wrapper.isConnected) {
          return;
        }
        wrapper.style.minHeight = "";
        wrapper.append(element);
        if (live && element.querySelector("pre") && item.type === "code") {
          const opening = item.body.split("\n")[0];
          if (fenceLanguage(opening)) {
            const header = new CodeLanguage(
              () => item.from + item.bodyOffset,
              opening,
            );
            element.prepend(header.toDOM(view));
          }
        }
        if (live && item.body.includes("$")) {
          wireEquations(
            view,
            element,
            item.body,
            () => item.from + item.bodyOffset,
          );
        }
        wireImage(view, element, item, live, change);
        const table = element.querySelector("table");
        if (live && table && item.type === "table") {
          wireTable(view, table, item.body, note.name, change);
        }
        view.requestMeasure();
      })
      .catch((error) => {
        wrapper.style.minHeight = "";
        wrapper.append("…");
        notify(error);
      });
    return wrapper;
  }
}
// Only the start of a rendered ATX heading accepts more heading markers.
// Checking the decoration also excludes literal examples inside code fences.
function headingAtCaret(
  view: EditorView,
  rendered: ReturnType<typeof Decoration.set>,
) {
  const { state } = view;
  const cursor = state.selection.main;
  if (state.readOnly || !cursor.empty) {
    return;
  }
  const line = state.doc.lineAt(cursor.head);
  const marker = line.text.match(/^ {0,3}(#{1,6}) /);
  if (!marker || cursor.head !== line.from + marker[0].length) {
    return;
  }
  const level = marker[1].length;
  let active = false;
  rendered.between(line.from, line.from, (_, __, decoration) => {
    if (
      decoration.spec.attributes?.class?.split(" ").includes("visual-h" + level)
    ) {
      active = true;
    }
  });
  if (active) {
    return { level, space: cursor.head - 1, empty: cursor.head === line.to };
  }
}

// A selected expression needs no draft. Handle the keystroke before the
// browser can replace the selected range with a single literal dollar.
function convertEquationSelection(
  view: EditorView,
  hidden: ReturnType<typeof Decoration.set>,
) {
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  if (empty || state.readOnly || view.composing || insideCode(view, from)) {
    return false;
  }
  const ranges = [];
  hidden.between(from, to, (start, end) => {
    ranges.push({ from: start, to: end });
  });
  const edit = selectedEquation(state.doc.toString(), from, to, ranges);
  if (edit) {
    view.dispatch({
      ...edit,
      userEvent: "input.equation",
      scrollIntoView: true,
    });
  } else {
    notify(
      t(
        "Select a single line of plain text for inline math.",
        "برای فرمول درون‌خطی، متن ساده را در یک سطر انتخاب کنید.",
      ),
    );
  }
  // An unsupported selection must not be overwritten by the shortcut.
  return true;
}

function listPrefix(text: string) {
  return text.match(
    /^([ \t]*)([-+*]|(\d+)[.)])(?:[ \t]+(\[[ xX]\](?=[ \t]|$))?[ \t]*|$)/,
  );
}

function listAtCaret(
  view: EditorView,
  rendered: ReturnType<typeof Decoration.set>,
) {
  const { state } = view;
  const cursor = state.selection.main;
  if (state.readOnly || view.composing || !cursor.empty) {
    return;
  }
  const line = state.doc.lineAt(cursor.head);
  const prefix = listPrefix(line.text);
  if (!prefix) {
    return;
  }
  let isListItem = false;
  rendered.between(line.from, line.from, (_, __, decoration) => {
    const classes = decoration.spec.attributes?.class?.split(" ");
    isListItem ||=
      classes?.includes("visual-list") ||
      classes?.includes("visual-task") ||
      false;
  });
  if (isListItem) {
    return {
      line,
      prefix,
      end: line.from + prefix[0].length,
      empty: line.text.length === prefix[0].length,
    };
  }
}

function removeListMarker(
  view: EditorView,
  item: NonNullable<ReturnType<typeof listAtCaret>>,
) {
  const { line, prefix, end, empty } = item;
  const doc = view.state.doc;
  const indentation = prefix[1];
  // Keep an empty top-level item as a place to type ordinary text. A
  // single newline after the previous item makes that text a continuation.
  const before =
    empty &&
    !indentation &&
    line.number > 1 &&
    doc.line(line.number - 1).text.trim()
      ? "\n"
      : "";
  const after =
    empty &&
    !indentation &&
    line.number < doc.lines &&
    doc.line(line.number + 1).text.trim()
      ? "\n"
      : "";
  const from = line.from + indentation.length;
  view.dispatch({
    changes: { from, to: end, insert: before + after },
    selection: { anchor: from + before.length },
    effects: editing.of(true),
    userEvent: "format.list",
  });
}

export function liveField(note: Note) {
  let currentDocument: EditorState["doc"];
  let source = "";
  let items: ReturnType<typeof blocks>;
  let direction: string;
  const projections = new Map<
    number,
    { key: string; value: ReturnType<typeof visualBlock> }
  >();

  function decorations(state: EditorState) {
    if (state.doc !== currentDocument) {
      currentDocument = state.doc;
      source = state.doc.toString();
      items = documentBlocks(state.doc);
      projections.clear();
    }
    if (direction !== fallbackDirection()) {
      direction = fallbackDirection();
      projections.clear();
    }
    const selection = state.selection.main;
    const ranges = [];
    const hidden = [];
    const isolates = [];
    const aliases = [];
    const spans = [];
    let activeIndex = -1;
    // Numbering also depends on the order of references, not just definitions.
    let footnotes = "";
    if (source.includes("[^")) {
      const { definitions, numbers } = collectFootnotes(source);
      footnotes = JSON.stringify([
        Array.from(definitions),
        Array.from(numbers),
      ]);
    }
    if (source.includes("]:")) {
      footnotes += referenceDefinitions(source);
    }
    const live = note.mode === "Live";
    const explicitBlocks =
      live && state.field(marqueeSelection) && !selection.empty;
    const editingText = live && !explicitBlocks && state.field(editingField);
    const revealed = state.field(revealedMarkdown);
    const pair = state.field(equationPair, false);
    items.forEach((item, index) => {
      const lineStart = state.doc.lineAt(item.from).from;
      const active =
        editingText && selection.head >= lineStart && selection.head <= item.to;
      const selected =
        explicitBlocks && item.from < selection.to && item.to > selection.from;
      if (
        live &&
        revealed &&
        item.from < revealed.to &&
        item.to > revealed.from
      ) {
        const first = state.doc.lineAt(item.from).number;
        const last = state.doc.lineAt(item.to).number;
        for (let number = first; number <= last; number++) {
          ranges.push(
            Decoration.line({
              attributes: {
                class: selected
                  ? "live-block-line block-selected"
                  : "live-block-line live-block-active",
                "data-block-index": String(index),
              },
            }).range(state.doc.line(number).from),
          );
        }
        ranges.push(
          Decoration.widget({
            widget: new ActiveBlockGrip(index),
            side: -1,
          }).range(lineStart),
        );
        activeIndex = index;
        return;
      }
      if (live && (item.type !== "code" || active)) {
        // Typing and selection use the same source-backed lines. Only
        // caret-sensitive decorations need recomputing while the caret moves.
        const key = active
          ? selection.from + ":" + selection.to + ":" + (pair?.from ?? "")
          : "";
        let projection = projections.get(index);
        if (!projection || projection.key !== key) {
          projection = {
            key,
            value: visualBlock(state, item, note.name, footnote, index, source),
          };
          projections.set(index, projection);
        }
        const visual = projection.value;
        if (visual) {
          if (active) {
            activeIndex = index;
          }
          isolates.push(...visual.isolates);
          ranges.push(...visual.ranges);
          const start = state.doc.lineAt(item.from + item.bodyOffset).from;
          ranges.push(
            Decoration.widget({
              widget: new ActiveBlockGrip(index),
              side: -1,
            }).range(start),
          );
          const className = active
            ? "live-block-active"
            : selected
              ? "block-selected"
              : "";
          if (className) {
            const first = state.doc.lineAt(item.from).number;
            const last = state.doc.lineAt(item.to).number;
            for (let number = first; number <= last; number++) {
              ranges.push(
                Decoration.line({ class: className }).range(
                  state.doc.line(number).from,
                ),
              );
            }
          }
          hidden.push(...visual.hidden);
          aliases.push(...visual.aliases);
          spans.push(...visual.spans);
          return;
        }
      }
      const widget = Decoration.replace({
        block: true,
        markdownObject: true,
        widget: new BlockWidget(item, index, note, source, selected, footnotes),
      }).range(lineStart, item.to);
      ranges.push(widget);
      if (live) {
        hidden.push(widget);
      }
    });
    return {
      activeIndex,
      aliases,
      spans,
      isolates: Decoration.set(isolates, true),
      rendered: Decoration.set(ranges, true),
      hidden: Decoration.set(hidden, true),
    };
  }
  return StateField.define({
    create: decorations,
    update(value, transaction) {
      if (
        transaction.docChanged ||
        transaction.reconfigured ||
        transaction.selection ||
        transaction.effects.some(
          (effect) => effect.is(editing) || effect.is(revealMarkdown),
        )
      ) {
        return decorations(transaction.state);
      }
      return value;
    },
    provide: (field) => [
      blockSelection,
      revealedMarkdown,
      EditorView.inputHandler.of((view, from, to, text) => {
        if (text === "$" && !view.state.selection.main.empty) {
          return convertEquationSelection(view, view.state.field(field).hidden);
        }
        if (
          text !== "#" ||
          from !== to ||
          from !== view.state.selection.main.head
        ) {
          return false;
        }
        const heading = headingAtCaret(view, view.state.field(field).rendered);
        if (!heading || heading.level === 6) {
          return false;
        }
        view.dispatch({
          changes: { from: heading.space, insert: "#" },
          selection: { anchor: from + 1 },
          userEvent: "format.heading",
        });
        return true;
      }),
      // Use the physical key so the same shortcuts work in Persian layouts.
      Prec.high(
        EditorView.domEventHandlers({
          keydown(event, view) {
            if (
              event.key === "$" &&
              !event.isComposing &&
              !event.ctrlKey &&
              !event.metaKey
            ) {
              return convertEquationSelection(
                view,
                view.state.field(field).hidden,
              );
            }
            if (
              event.code !== "KeyM" ||
              !(event.ctrlKey || event.metaKey) ||
              event.altKey ||
              event.isComposing ||
              view.state.readOnly
            ) {
              return false;
            }
            event.preventDefault();
            void insertEquation(view, event.shiftKey ? "math" : "inline");
            return true;
          },
        }),
      ),
      // The Markdown language supplies its own high-precedence Enter and
      // Backspace commands. Handle the rendered markers before those run.
      Prec.highest(
        keymap.of([
          ...[-1, 1].map((step) => ({
            key: step < 0 ? "Alt-ArrowUp" : "Alt-ArrowDown",
            run(view: EditorView) {
              const { activeIndex } = view.state.field(field);
              return (
                activeIndex >= 0 &&
                moveBlock(view, activeIndex, activeIndex + step, true)
              );
            },
          })),
          {
            key: "Backspace",
            run(view) {
              const { state } = view;
              const cursor = state.selection.main;
              const rendered = state.field(field).rendered;
              const list = listAtCaret(view, rendered);
              if (list && cursor.head <= list.end) {
                removeListMarker(view, list);
                return true;
              }
              if (
                !state.readOnly &&
                cursor.empty &&
                get().preferences.autoPair !== false &&
                cursor.head > 0 &&
                state.sliceDoc(cursor.head - 1, cursor.head + 1) ===
                  "\x60\x60" &&
                !insideCode(view, cursor.head)
              ) {
                view.dispatch({
                  changes: { from: cursor.head - 1, to: cursor.head + 1 },
                  selection: { anchor: cursor.head - 1 },
                  userEvent: "delete.backward",
                });
                return true;
              }
              const heading = headingAtCaret(view, rendered);
              if (!heading?.empty) {
                return deleteVisibleBoundary(
                  view,
                  state.field(field).hidden,
                  false,
                );
              }
              // Reopen the shortcut so the user can remove or add hashes.
              view.dispatch({
                changes: { from: heading.space, to: heading.space + 1 },
                selection: { anchor: heading.space },
                userEvent: "format.heading",
              });
              return true;
            },
          },
          {
            key: "Delete",
            run(view) {
              return deleteVisibleBoundary(
                view,
                view.state.field(field).hidden,
                true,
              );
            },
          },
          ...[false, true].map((forward) => ({
            key: forward ? "Mod-Delete" : "Mod-Backspace",
            mac: forward ? "Alt-Delete" : "Alt-Backspace",
            run(view: EditorView) {
              return deleteVisibleBoundary(
                view,
                view.state.field(field).hidden,
                forward,
                true,
              );
            },
          })),
          {
            key: "Enter",
            run(view) {
              const { state } = view;
              const list = listAtCaret(view, state.field(field).rendered);
              if (!list) {
                return (
                  paragraphBreak(view) || insertNewlineContinueMarkup(view)
                );
              }
              if (list.empty) {
                removeListMarker(view, list);
                return true;
              }
              if (state.selection.main.head < list.end) {
                return false;
              }
              const [, indent, marker, number, task] = list.prefix;
              const next = number
                ? String(Number(number) + 1) + marker.at(-1)
                : marker;
              insert(view, "\n" + indent + next + " " + (task ? "[ ] " : ""));
              return true;
            },
          },
        ]),
      ),
      EditorView.bidiIsolatedRanges.from(field, (value) => value.isolates),
      EditorView.decorations.from(field, (value) => value.rendered),
      visualMode.of(true),
      EditorView.perLineTextDirection.of(true),
      EditorView.clipboardOutputFilter.of((text, state) => {
        const selection = state.selection.main;
        if (selection.empty || state.field(marqueeSelection)) {
          return text;
        }
        const skip = [];
        state
          .field(field)
          .hidden.between(
            selection.from,
            selection.to,
            (from, to, decoration) => {
              // Math, embeds and references carry content, unlike delimiters.
              if (decoration.spec.widget) {
                return;
              }
              skip.push({
                from: Math.max(from - selection.from, 0),
                to: Math.min(to, selection.to) - selection.from,
              });
            },
          );
        for (const range of skip.sort((a, b) => b.from - a.from)) {
          text = text.slice(0, range.from) + text.slice(range.to);
        }
        return text;
      }),
      EditorView.atomicRanges.of((view) => view.state.field(field).hidden),
      EditorState.transactionFilter.of((transaction) => {
        const { spans, aliases } = transaction.startState.field(field);
        return preserveMarkdownEdit(transaction, spans, aliases);
      }),
    ],
  });
}
export function liveEvents(note: Note) {
  return EditorView.domEventHandlers({
    click(event, view) {
      if (
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        !view.state.selection.main.empty
      ) {
        return;
      }
      const link = (event.target as Element).closest<HTMLElement>(
        "a[data-destination]",
      );
      if (link) {
        event.preventDefault();
        follow(link.dataset.destination, note.name);
        return true;
      }
    },
    paste(event, view) {
      const clipboard = event.clipboardData;
      if (view.state.readOnly || !clipboard) {
        return false;
      }
      if (
        pasteTable(
          view,
          clipboard.getData("text/html"),
          clipboard.getData("text/plain"),
        )
      ) {
        return true;
      }
      const file = clipboard.files[0];
      if (!file) {
        return false;
      }
      event.preventDefault();
      attachment(view, file);
      return true;
    },
    drop(event, view) {
      if (view.state.readOnly) {
        return false;
      }
      const file = event.dataTransfer.files[0];
      if (!file) {
        return false;
      }
      event.preventDefault();
      attachment(view, file);
      return true;
    },
  });
}
