import { Fragment, Slice, type Node } from "prosemirror-model";
import { closeHistory } from "prosemirror-history";
import {
  AllSelection,
  NodeSelection,
  Plugin,
  Selection,
  TextSelection,
  type Command,
  type EditorState,
  type Transaction,
} from "prosemirror-state";
import {
  ReplaceAroundStep,
  ReplaceStep,
  canJoin,
  replaceStep,
} from "prosemirror-transform";
import { setBlockType } from "prosemirror-commands";
import { liftListItem, sinkListItem } from "prosemirror-schema-list";
import { CellSelection } from "prosemirror-tables";
import type { EditorView } from "prosemirror-view";
import {
  defaultArticleTitle,
  isArticleTitleBlock,
  defaultTableOfContents,
} from "../../core/articleBlocks.js";
import { exampleCircuit } from "../../core/circuit.js";
import { schema } from "../../core/blockSchema.js";
import { importBlock } from "../../core/blockSession.js";
import { customBlocks } from "../../core/extensions";
import { localize } from "../../renderer/i18n";
import { t, get, notify } from "../../renderer/store";
import { chooseAction, type ActionChoice } from "../../renderer/menu";
import { languageMatches } from "../codeLanguages.js";
import { upload } from "../media";
import { openSlashMenu } from "./slashMenu";
import { composeBlock, type ComposerKind } from "./composer";
import {
  GapCursor,
  selectionAfterInsertedBlock,
  selectionBeforeBlock,
} from "./blockNavigation";

// Track freshly inserted in-place math nodes so their editor opens immediately.
export const pendingAutoEdit = new WeakSet<Node>();
export const pendingAutoEditIds = new Set<string>();

export const identities = new Plugin({
  appendTransaction(transactions, previous, state) {
    if (!transactions.some((tr) => tr.docChanged)) {
      return;
    }
    const seen = new Set();
    const tr = state.tr;
    state.doc.forEach((node, pos) => {
      if (!node.attrs.id || seen.has(node.attrs.id)) {
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          id: crypto.randomUUID(),
        });
      }
      seen.add(node.attrs.id);
    });
    return tr.docChanged ? tr : undefined;
  },
});

export function current(view: EditorView) {
  const { selection } = view.state;
  return selection.$from.index(0);
}

// YAML frontmatter only occupies top-level index 0 and must remain fixed there.
export function isLockedFrontmatter(doc: Node, index: number): boolean {
  if (index !== 0 || doc.childCount === 0) {
    return false;
  }
  const node = doc.child(0);
  if (node.type.name !== "special" || typeof node.attrs.source !== "string") {
    return false;
  }
  const source = node.attrs.source;
  if (!/^---\r?\n/.test(source)) {
    return false;
  }
  const match = /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(source);
  return Boolean(match && match[0].length === source.length);
}

function blockStartOffset(doc: Node, index: number): number {
  let position = 0;
  const limit = Math.min(index, doc.childCount - 1);
  for (let i = 0; i < limit; i++) {
    position += doc.child(i).nodeSize;
  }
  return position;
}

// Preserve exact intra-block caret offsets and selection direction when moving
// the active block; fall back to selecting the start of the moved block otherwise.
function mappedMoveSelection(
  oldDoc: Node,
  newDoc: Node,
  selection: EditorState["selection"],
  fromIndex: number,
  toIndex: number,
) {
  const oldStart = blockStartOffset(oldDoc, fromIndex);
  const oldEnd = oldStart + oldDoc.child(fromIndex).nodeSize;
  const newStart = blockStartOffset(newDoc, toIndex);
  const insideMovedBlock =
    selection.anchor >= oldStart &&
    selection.anchor <= oldEnd &&
    selection.head >= oldStart &&
    selection.head <= oldEnd;

  if (insideMovedBlock) {
    if (selection instanceof NodeSelection) {
      return NodeSelection.create(
        newDoc,
        newStart + (selection.from - oldStart),
      );
    }
    const newAnchor = newStart + (selection.anchor - oldStart);
    const newHead = newStart + (selection.head - oldStart);
    const $anchor = newDoc.resolve(newAnchor);
    const $head = newDoc.resolve(newHead);
    if ($anchor.parent.inlineContent && $head.parent.inlineContent) {
      return TextSelection.create(newDoc, newAnchor, newHead);
    }
    return TextSelection.between($anchor, $head);
  }
  return TextSelection.near(newDoc.resolve(newStart + 1));
}

export function createArrangeTransaction(
  state: EditorState,
  index: number,
  action: string,
  target = index,
): Transaction | null {
  const oldDoc = state.doc;
  const nodes: Node[] = [];
  oldDoc.forEach((node) => nodes.push(node));
  const node = nodes[index];
  if (!node || !nodes[target]) {
    return null;
  }
  const lockedSource = isLockedFrontmatter(oldDoc, index);
  if (action === "delete") {
    if (lockedSource) {
      return null;
    }
    nodes.splice(index, 1);
    if (!nodes.length) {
      nodes.push(schema.nodes.paragraph.create());
    }
  } else if (action === "duplicate") {
    if (lockedSource) {
      return null;
    }
    nodes.splice(
      index + 1,
      0,
      node.type.create(
        { ...node.attrs, id: crypto.randomUUID() },
        node.content,
      ),
    );
    target++;
  } else if (action === "move") {
    if (
      index === target ||
      lockedSource ||
      isLockedFrontmatter(oldDoc, target)
    ) {
      return null;
    }
    nodes.splice(index, 1);
    nodes.splice(target, 0, node);
  } else if (action === "below") {
    nodes.splice(index + 1, 0, schema.nodes.paragraph.create());
    target++;
  } else {
    return null;
  }
  const nextDoc = schema.nodes.doc.create(null, nodes);
  const tr = state.tr.replaceWith(0, oldDoc.content.size, nextDoc.content);
  const nextSelection =
    action === "move"
      ? mappedMoveSelection(oldDoc, tr.doc, state.selection, index, target)
      : TextSelection.near(
          tr.doc.resolve(blockStartOffset(tr.doc, target) + 1),
        );
  tr.setSelection(nextSelection);
  return closeHistory(tr);
}

export function arrange(
  view: EditorView,
  index: number,
  action: string,
  target = index,
) {
  if (!view.editable) {
    return false;
  }
  const tr = createArrangeTransaction(view.state, index, action, target);
  if (!tr) {
    return false;
  }
  view.dispatch(tr.scrollIntoView());
  // Keep subsequent typing in its own undo step, separate from the block move.
  view.dispatch(closeHistory(view.state.tr));
  view.focus();
  return true;
}

export function turnInto(view: EditorView, index: number, target: string) {
  if (!view.editable || view.isDestroyed) {
    return false;
  }
  const { doc } = view.state;
  if (index < 0 || index >= doc.childCount || isLockedFrontmatter(doc, index)) {
    return false;
  }
  const node = doc.child(index);
  const start = blockStartOffset(doc, index);
  const end = start + node.nodeSize;
  const { nodes } = schema;
  const baseAttrs = {
    id: node.attrs.id,
    direction: node.attrs.direction,
    alignment: node.attrs.alignment,
    indent: node.attrs.indent ?? null,
  };

  let inlineContent: Fragment = Fragment.empty;
  if (node.isTextblock) {
    inlineContent = node.content;
  } else if (node.textContent) {
    inlineContent = Fragment.from(schema.text(node.textContent));
  }
  const paragraph = nodes.paragraph.create(null, inlineContent);

  let replacement: Node | null = null;
  switch (target) {
    case "paragraph":
      replacement = nodes.paragraph.create(baseAttrs, inlineContent);
      break;
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      replacement = nodes.heading.create(
        { ...baseAttrs, level: Number(target[1]) },
        inlineContent,
      );
      break;
    case "list":
      replacement = nodes.bullet_list.create(
        baseAttrs,
        nodes.list_item.create(null, paragraph),
      );
      break;
    case "ordered":
      replacement = nodes.ordered_list.create(
        baseAttrs,
        nodes.list_item.create(null, paragraph),
      );
      break;
    case "task":
      replacement = nodes.bullet_list.create(
        baseAttrs,
        nodes.list_item.create({ checked: false }, paragraph),
      );
      break;
    case "quote":
      replacement = nodes.blockquote.create(baseAttrs, paragraph);
      break;
    case "callout":
      replacement = nodes.panel.create(
        { ...baseAttrs, kind: "note", accent: "#4388cd" },
        paragraph,
      );
      break;
    case "panel":
      replacement = nodes.panel.create(
        { ...baseAttrs, kind: null, accent: "#4388cd" },
        paragraph,
      );
      break;
    case "code":
      replacement = nodes.code_block.create(
        baseAttrs,
        node.textContent ? schema.text(node.textContent) : null,
      );
      break;
  }
  if (!replacement) {
    return false;
  }
  const tr = view.state.tr.replaceWith(start, end, replacement);
  tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)));
  view.dispatch(closeHistory(tr).scrollIntoView());
  view.focus();
  return true;
}

export async function menu(
  view: EditorView,
  anchor: HTMLElement,
  index: number,
) {
  const doc = view.state.doc;
  if (isLockedFrontmatter(doc, index)) {
    return;
  }
  const blockNode = doc.child(index);
  const convertible = [
    "paragraph",
    "heading",
    "blockquote",
    "bullet_list",
    "ordered_list",
    "panel",
    "code_block",
  ].includes(blockNode.type.name);

  const choices: ActionChoice[] = [
    ...(convertible
      ? [
          {
            value: "turn-into",
            label: t("Turn into", "تبدیل به"),
            literal: true,
            children: [
              { value: "turn:paragraph", label: "Normal text" },
              { value: "turn:h1", label: "Heading 1" },
              { value: "turn:h2", label: "Heading 2" },
              { value: "turn:h3", label: "Heading 3" },
              {
                value: "turn:list",
                label: "List",
                separatorBefore: true,
              },
              { value: "turn:ordered", label: "Numbered list" },
              { value: "turn:task", label: "Task" },
              {
                value: "turn:quote",
                label: "Quote",
                separatorBefore: true,
              },
              { value: "turn:callout", label: "Callout" },
              { value: "turn:panel", label: "Panel" },
              { value: "turn:code", label: "Code" },
            ],
          },
        ]
      : []),
    {
      value: "align-dir",
      label: t("Alignment & direction", "تراز و جهت"),
      literal: true,
      children: [
        {
          value: "align:left",
          label: "Left",
          selected: blockNode.attrs.alignment === "left",
        },
        {
          value: "align:center",
          label: "Center",
          selected: blockNode.attrs.alignment === "center",
        },
        {
          value: "align:right",
          label: "Right",
          selected: blockNode.attrs.alignment === "right",
        },
        {
          value: "dir:rtl",
          label: "Right to left",
          separatorBefore: true,
          selected: blockNode.attrs.direction === "rtl",
        },
        {
          value: "dir:ltr",
          label: "Left to right",
          selected: blockNode.attrs.direction === "ltr",
        },
        {
          value: "dir:auto",
          label: t("Auto direction", "جهت خودکار"),
          literal: true,
          selected: !blockNode.attrs.direction,
        },
      ],
    },
    {
      value: "below",
      label: t("Add paragraph below", "افزودن پاراگراف در زیر"),
      separatorBefore: true,
    },
    { value: "duplicate", label: t("Duplicate block", "تکثیر بلوک") },
    { value: "up", label: t("Move up", "انتقال به بالا") },
    { value: "down", label: t("Move down", "انتقال به پایین") },
    {
      value: "delete",
      label: t("Delete block", "حذف بلوک"),
      separatorBefore: true,
      danger: true,
    },
  ];
  const action = await chooseAction(
    anchor,
    choices.filter(
      (choice) =>
        !(
          (choice.value === "up" &&
            (!index || isLockedFrontmatter(doc, index - 1))) ||
          (choice.value === "down" && index === doc.childCount - 1)
        ),
    ),
  );
  if (!action || view.isDestroyed || view.state.doc !== doc) {
    return;
  }
  if (action.startsWith("turn:")) {
    turnInto(view, index, action.slice(5));
  } else if (action.startsWith("align:") || action.startsWith("dir:")) {
    const start = blockStartOffset(doc, index);
    const [kind, val] = action.split(":");
    const key = kind === "align" ? "alignment" : "direction";
    const nextValue =
      val === "auto" || blockNode.attrs[key] === val ? null : val;
    view.dispatch(
      view.state.tr.setNodeMarkup(start, undefined, {
        ...blockNode.attrs,
        [key]: nextValue,
      }),
    );
    view.focus();
  } else if (action === "up" || action === "down") {
    arrange(view, index, "move", index + (action === "up" ? -1 : 1));
  } else {
    arrange(view, index, action);
  }
}

export function insertNode(view: EditorView, node: Node) {
  if (!view.editable || view.isDestroyed) {
    return;
  }
  const { state } = view;
  const { $from } = state.selection;
  const tr = state.tr;
  if (node.isInline) {
    if (state.selection instanceof CellSelection) {
      let targetPos = -1;
      let cellText = "";
      state.selection.forEachCell((cell, pos) => {
        if (targetPos >= 0) {
          return;
        }
        cell.forEach((child, offset) => {
          if (child.isTextblock) {
            targetPos = pos + 1 + offset + 1 + child.content.size;
            cellText = child.textContent;
          }
        });
      });
      if (targetPos >= 0) {
        const needsSpace = cellText.length > 0 && !/\s$/.test(cellText);
        if (needsSpace) {
          tr.insertText(" ", targetPos);
          targetPos += 1;
        }
        tr.insert(targetPos, node);
        tr.setSelection(
          TextSelection.create(tr.doc, targetPos + node.nodeSize),
        );
      } else {
        tr.replaceSelectionWith(node);
      }
    } else {
      tr.replaceSelectionWith(node);
    }
  } else if (state.selection instanceof GapCursor) {
    const pos = state.selection.from;
    tr.insert(pos, node);
    tr.setSelection(selectionAfterInsertedBlock(tr.doc, pos, node));
  } else if (
    $from.depth > 1 &&
    ["column", "panel", "table_cell", "table_header"].includes(
      $from.node(-1).type.name,
    ) &&
    $from.parent.isTextblock
  ) {
    const start = $from.before();
    const end = $from.after();
    const position = $from.parent.content.size ? end : start;
    tr.replaceWith(position, end, node);
    tr.setSelection(selectionAfterInsertedBlock(tr.doc, position, node));
  } else if ($from.depth === 1 && !$from.parent.content.size) {
    tr.replaceWith($from.before(), $from.after(), node);
    tr.setSelection(selectionAfterInsertedBlock(tr.doc, $from.before(), node));
  } else {
    const pos = $from.depth ? $from.after(1) : state.selection.to;
    tr.insert(pos, node);
    tr.setSelection(selectionAfterInsertedBlock(tr.doc, pos, node));
  }
  if (node.isBlock && node.isLeaf && tr.doc.lastChild === node) {
    const end = tr.doc.content.size;
    tr.insert(end, schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, end + 1));
  }
  view.dispatch(tr.scrollIntoView());
  if (view.dom.isConnected) {
    view.focus();
  }
}

export function table(rows = 3, cols = 3) {
  const content = Array.from({ length: rows }, (_, row) =>
    schema.nodes.table_row.create(
      null,
      Array.from({ length: cols }, () => {
        const cell = row ? schema.nodes.table_cell : schema.nodes.table_header;
        return cell.create(null, schema.nodes.paragraph.create());
      }),
    ),
  );
  return schema.nodes.table.create(null, content);
}

export function insertObject(view: EditorView, value: string) {
  const match = /^`{3}spark-object\n(.*)\n`{3}$/.exec(value);
  insertNode(
    view,
    match
      ? schema.nodes.object.create({ data: JSON.parse(match[1]) })
      : importBlock(value),
  );
}

export async function attach(view: EditorView, file: File, name: string) {
  const path = await upload(file, name);
  if (file.type.startsWith("image/")) {
    insertNode(view, schema.nodes.image.create({ src: path, alt: file.name }));
  } else if (!view.isDestroyed && view.editable) {
    view.dispatch(
      view.state.tr.replaceSelectionWith(
        schema.text(file.name, [schema.marks.link.create({ href: path })]),
        false,
      ),
    );
  }
}

// Return true if the current non-empty selection intersects any inline non-text
// leaf (inline formula, token, image, footnote, embed, or hard break).
export function selectionHasInlineAtom(state: EditorState): boolean {
  const { selection, doc } = state;
  if (selection.empty) {
    return false;
  }
  let found = false;
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (found || pos + node.nodeSize <= selection.from || pos >= selection.to) {
      return false;
    }
    if (node.isInline && !node.isText) {
      found = true;
      return false;
    }
  });
  return found;
}

// Only pure single-line text within one non-code textblock (with no inline
// atoms or inline code marks) may be converted directly into a math expression.
export function plainFormulaSelection(state: EditorState): string | null {
  const { selection, doc } = state;
  if (
    selection.empty ||
    !(selection instanceof TextSelection) ||
    !selection.$from.sameParent(selection.$to) ||
    selection.$from.parent.type.spec.code ||
    selectionHasInlineAtom(state)
  ) {
    return null;
  }
  let hasCodeMark = false;
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (
      hasCodeMark ||
      pos + node.nodeSize <= selection.from ||
      pos >= selection.to
    ) {
      return false;
    }
    if (node.isText && node.marks.some((mark) => mark.type.name === "code")) {
      hasCodeMark = true;
      return false;
    }
  });
  if (hasCodeMark) {
    return null;
  }
  const value = doc.textBetween(selection.from, selection.to);
  if (!value.trim() || value.includes("\n")) {
    return null;
  }
  return value;
}

export async function add(view: EditorView, rawChoice: string) {
  const separator = rawChoice.indexOf("\0");
  const choice = separator >= 0 ? rawChoice.slice(0, separator) : rawChoice;
  const arg = separator >= 0 ? rawChoice.slice(separator + 1).trim() : "";
  if (customBlocks.has(choice)) {
    insertObject(view, customBlocks.get(choice));
    return;
  }
  const { nodes } = schema;
  const paragraph = nodes.paragraph.create();
  const item = nodes.list_item.create(null, paragraph);
  if (choice === "Table" && arg) {
    const match = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(arg);
    if (match) {
      const rows = Math.min(20, Math.max(1, Number(match[1])));
      const cols = Math.min(12, Math.max(1, Number(match[2])));
      insertNode(view, table(rows, cols));
      return;
    }
  }
  if (choice === "Code" && arg) {
    const candidate = languageMatches(arg)[0] || arg;
    const language = candidate.replace(/[^a-zA-Z0-9_+#.-]/g, "") || null;
    insertNode(view, nodes.code_block.create({ language }));
    return;
  }
  if (choice === "Callout" && arg) {
    const kinds: Record<string, string> = {
      note: "#4388cd",
      info: "#4388cd",
      abstract: "#4388cd",
      todo: "#4388cd",
      tip: "#2c9f6b",
      success: "#2c9f6b",
      important: "#7c5cd6",
      example: "#7c5cd6",
      warning: "#d08a24",
      caution: "#d08a24",
      question: "#d08a24",
      danger: "#d14b5a",
      bug: "#d14b5a",
      quote: "#6e7a8a",
    };
    const [first, ...rest] = arg.split(/\s+/);
    const key = first.toLowerCase();
    const kind = Object.hasOwn(kinds, key) ? key : "note";
    const title = Object.hasOwn(kinds, key) ? rest.join(" ") || null : arg;
    insertNode(
      view,
      nodes.panel.create({ kind, title, accent: kinds[kind] }, paragraph),
    );
    return;
  }
  if (
    choice === "Article title" &&
    view.state.doc.content.content.some(
      (node) =>
        node.type === nodes.object && isArticleTitleBlock(node.attrs.data),
    )
  ) {
    notify(
      t(
        "This note already has an article title.",
        "این یادداشت از قبل بلوک عنوان دارد.",
      ),
    );
    return;
  }
  const standard = {
    Paragraph: paragraph,
    Heading: nodes.heading.create({ level: 1 }),
    "Heading 2": nodes.heading.create({ level: 2 }),
    "Heading 3": nodes.heading.create({ level: 3 }),
    List: nodes.bullet_list.create(null, item),
    "Numbered list": nodes.ordered_list.create(null, item),
    Task: nodes.bullet_list.create(
      null,
      nodes.list_item.create({ checked: false }, paragraph),
    ),
    Quote: nodes.blockquote.create(null, paragraph),
    Callout: nodes.panel.create({ kind: "note", accent: "#4388cd" }, paragraph),
    Divider: nodes.horizontal_rule.create(),
    Table: table(),
    Code: nodes.code_block.create(),
    Columns: nodes.columns.create(null, [
      nodes.column.create(null, paragraph),
      nodes.column.create(null, paragraph),
    ]),
    Gallery: nodes.object.create({
      data: { type: "gallery", version: 1, images: [] },
    }),
    "Article title": nodes.object.create({
      data: defaultArticleTitle(),
    }),
    "Table of contents": nodes.object.create({
      data: defaultTableOfContents(),
    }),
    Panel: nodes.panel.create({ kind: null, accent: "#4388cd" }, paragraph),
    Diagram: nodes.component.create({
      kind: "Diagram",
      value: "flowchart LR\n  A --> B",
    }),
  };
  if (Object.hasOwn(standard, choice)) {
    insertNode(view, standard[choice]);
    return;
  }
  if (choice === "Image / file") {
    const picker = document.createElement("input");
    picker.type = "file";
    const name = get().active;
    picker.onchange = () => attach(view, picker.files[0], name).catch(notify);
    picker.click();
    return;
  }
  if (choice === "Database" || choice === "Vault query") {
    const value =
      choice === "Database"
        ? {
            columns: [{ name: "Name", type: "text" }],
            rows: [{ Name: "Item" }],
          }
        : { path: "", columns: [{ name: "status", type: "text" }] };
    insertNode(view, nodes.component.create({ kind: choice, value }));
    return;
  }
  const circuit = choice === "CircuitikZ";
  if (choice === "Inline formula" || choice === "Formula" || circuit) {
    const selection = view.state.selection;
    const plain = plainFormulaSelection(view.state);
    const initial = circuit ? exampleCircuit : (plain ?? "");
    const inline = choice === "Inline formula";
    let committed = false;
    const commitFormula = (value: string) => {
      if (committed || !value || view.isDestroyed || !view.editable) {
        return;
      }
      committed = true;
      const node = inline
        ? nodes.inline_component.create({ kind: choice, value })
        : nodes.component.create({ kind: "Formula", value });
      if (inline && !selection.empty && plain === null) {
        // Never overwrite mixed inline atoms (images, formulas, footnotes, embeds).
        view.dispatch(
          view.state.tr.insert(view.state.selection.to, node).scrollIntoView(),
        );
        if (view.dom.isConnected) {
          view.focus();
        }
        return;
      }
      insertNode(view, node);
    };
    const value = await composeBlock(
      view,
      inline ? "inline" : "math",
      initial,
      selection.from,
      circuit ? "CircuitikZ" : undefined,
      commitFormula,
    );
    if (value) {
      commitFormula(value);
    }
    return;
  }
  if (choice === "Footnote") {
    const id = "fn-" + crypto.randomUUID().slice(0, 8);
    const tr = view.state.tr.replaceSelectionWith(
      nodes.inline_component.create({ kind: "Footnote", value: { id } }),
    );
    tr.insert(
      tr.doc.content.size,
      nodes.special.create({
        source: "[^" + id + "]: ",
      }),
    );
    view.dispatch(tr.scrollIntoView());
    requestAnimationFrame(() => {
      const target = view.dom.querySelector<HTMLTextAreaElement>(
        `section[data-definition="${id}"] .fn-inline-input`,
      );
      target?.scrollIntoView({ block: "nearest" });
      target?.focus();
    });
    return;
  }
  if (choice === "HTML") {
    const id = crypto.randomUUID();
    const htmlNode = nodes.component.create({ id, kind: "HTML", value: "" });
    pendingAutoEdit.add(htmlNode);
    pendingAutoEditIds.add(id);
    insertNode(view, htmlNode);
    return;
  }
  if (choice === "Embed") {
    const embedNode = nodes.inline_component.create({
      kind: "Embed",
      value: "",
    });
    pendingAutoEdit.add(embedNode);
    insertNode(view, embedNode);
    return;
  }
  const composerKinds: Record<string, ComposerKind> = {
    Embed: "embed",
    HTML: "html",
  };
  const kind = composerKinds[choice] ?? "block";
  let committed = false;
  const commitBlock = (value: string) => {
    if (committed || !value || view.isDestroyed || !view.editable) {
      return;
    }
    committed = true;
    const inline = choice === "Embed";
    const type = inline ? nodes.inline_component : nodes.component;
    insertNode(view, type.create({ kind: choice, value }));
  };
  const value = await composeBlock(
    view,
    kind,
    "",
    view.state.selection.from,
    composerKinds[choice] ? undefined : choice,
    commitBlock,
  );
  if (value) {
    commitBlock(value);
  }
}

export async function slash(view: EditorView, anchor?: HTMLElement) {
  const choice = await openSlashMenu(view, [...customBlocks.keys()], anchor);
  if (!view.isDestroyed) {
    view.focus();
    if (choice === "/") {
      view.dispatch(view.state.tr.insertText("/"));
    } else if (choice) {
      await add(view, choice);
    }
  }
}

export function appendCapture(view: EditorView, text: string) {
  if (!view.editable) {
    return;
  }
  const node = importBlock(text);
  view.dispatch(
    view.state.tr.insert(view.state.doc.content.size, Fragment.from(node)),
  );
}

export type ListKind = "bullet" | "ordered" | "task";

function isListNode(node: Node | null | undefined): boolean {
  return Boolean(
    node &&
    (node.type.name === "bullet_list" || node.type.name === "ordered_list"),
  );
}

function listTypeForKind(docSchema: typeof schema, kind: ListKind) {
  return kind === "ordered"
    ? docSchema.nodes.ordered_list
    : docSchema.nodes.bullet_list;
}

function itemKind(listNode: Node, itemNode: Node): ListKind {
  if (listNode.type.name === "ordered_list") {
    return "ordered";
  }
  return typeof itemNode.attrs.checked === "boolean" ? "task" : "bullet";
}

function findEnclosingListDepth(
  $pos: ReturnType<Node["resolve"]>,
): number | null {
  for (let depth = $pos.depth; depth >= 1; depth--) {
    if (isListNode($pos.node(depth))) {
      return depth;
    }
  }
  return null;
}

function effectiveSelectionBounds(state: EditorState) {
  const { selection, doc } = state;
  if (selection instanceof AllSelection) {
    const first = Selection.findFrom(doc.resolve(0), 1, true);
    const last = Selection.findFrom(doc.resolve(doc.content.size), -1, true);
    if (first && last) {
      return { $from: first.$from, $to: last.$to };
    }
  }
  return { $from: selection.$from, $to: selection.$to };
}

export function activeListKind(state: EditorState): ListKind | null {
  const { $from, $to } = effectiveSelectionBounds(state);
  const fromDepth = findEnclosingListDepth($from);
  if (fromDepth !== null) {
    const toDepth = findEnclosingListDepth($to);
    if (
      toDepth === fromDepth &&
      $from.before(fromDepth) === $to.before(fromDepth)
    ) {
      const listNode = $from.node(fromDepth);
      const startIndex = $from.index(fromDepth);
      const endIndex = $to.index(fromDepth);
      let kind: ListKind | null = null;
      for (let i = startIndex; i <= endIndex && i < listNode.childCount; i++) {
        const currentKind = itemKind(listNode, listNode.child(i));
        if (kind === null) {
          kind = currentKind;
        } else if (kind !== currentKind) {
          return null;
        }
      }
      return kind;
    }
  }
  return null;
}

export function activeBlockLabel(state: EditorState): string {
  const { $from } = effectiveSelectionBounds(state);
  const listKind = activeListKind(state);
  if (listKind === "ordered") {
    return localize("Numbered list");
  }
  if (listKind === "task") {
    return localize("Task");
  }
  if (listKind === "bullet") {
    return localize("List");
  }
  const parent = $from.parent;
  if (parent.type.name === "heading") {
    return localize("Heading " + parent.attrs.level);
  }
  if (parent.type.name === "code_block") {
    return localize("Code");
  }
  if ($from.depth > 0) {
    const top = $from.node(1).type.name;
    if (top === "table") {
      return localize("Table");
    }
    if (top === "blockquote") {
      return localize("Quote");
    }
    if (top === "panel") {
      return localize($from.node(1).attrs.kind ? "Callout" : "Panel");
    }
    if (top === "columns") {
      return localize("Columns");
    }
    if (top === "bullet_list" || top === "ordered_list") {
      return localize(top === "ordered_list" ? "Numbered list" : "List");
    }
  }
  return localize("Normal text");
}

function joinAdjacentLists(tr: Transaction, joinPos: number) {
  if (joinPos <= 0 || joinPos >= tr.doc.content.size) {
    return;
  }
  const $join = tr.doc.resolve(joinPos);
  if (
    $join.nodeBefore &&
    $join.nodeAfter &&
    isListNode($join.nodeBefore) &&
    $join.nodeBefore.type === $join.nodeAfter.type &&
    canJoin(tr.doc, joinPos)
  ) {
    tr.join(joinPos);
  }
}

// Prevent ProseMirror's base deleteBarrier from re-wrapping a paragraph after a
// list back into a new list_item (which causes Backspace to ping-pong endlessly
// between "List" and "Normal text").
export const backspaceAfterList: Command = (state, dispatch, view) => {
  const { selection, doc } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) {
    return false;
  }
  const $from = selection.$from;
  if (view ? !view.endOfTextblock("backward", state) : $from.parentOffset > 0) {
    return false;
  }
  if ($from.parent.type.spec.isolating) {
    return false;
  }
  let $cut: ReturnType<Node["resolve"]> | null = null;
  for (let depth = $from.depth - 1; depth >= 0; depth--) {
    if ($from.index(depth) > 0) {
      $cut = doc.resolve($from.before(depth + 1));
      break;
    }
    if ($from.node(depth).type.spec.isolating) {
      break;
    }
  }
  if (!$cut || $cut.depth !== $from.depth - 1) {
    return false;
  }
  const before = $cut.nodeBefore;
  const after = $cut.nodeAfter;
  if (
    !before ||
    !after ||
    !isListNode(before) ||
    (after.type.name !== "paragraph" && after.type.name !== "heading")
  ) {
    return false;
  }

  let beforeLast = before;
  let beforeEnd = $cut.pos - 1;
  while (
    !beforeLast.isTextblock &&
    !beforeLast.isLeaf &&
    beforeLast.childCount > 0
  ) {
    if (beforeLast.type.spec.isolating) {
      break;
    }
    beforeLast = beforeLast.lastChild;
    beforeEnd -= 1;
  }

  const afterStart = $cut.pos + 1;
  const afterEnd = $cut.pos + after.nodeSize;

  if (
    beforeLast.isTextblock &&
    !beforeLast.type.spec.code &&
    beforeLast.canReplace(
      beforeLast.childCount,
      beforeLast.childCount,
      after.content,
    )
  ) {
    const step = replaceStep(doc, beforeEnd, afterStart, Slice.empty);
    if (
      step &&
      (step instanceof ReplaceStep || step instanceof ReplaceAroundStep) &&
      step.from === beforeEnd &&
      !(
        step instanceof ReplaceStep && step.slice.size >= afterStart - beforeEnd
      )
    ) {
      if (dispatch) {
        const tr = state.tr.step(step);
        tr.setSelection(TextSelection.create(tr.doc, beforeEnd));
        const nextBoundary = tr.mapping.map(afterEnd, 1);
        joinAdjacentLists(tr, nextBoundary);
        dispatch(tr.scrollIntoView());
      }
      return true;
    }
  }

  if (after.content.size === 0) {
    if (dispatch) {
      const tr = state.tr.delete($cut.pos, afterEnd);
      const target =
        Selection.findFrom(tr.doc.resolve($cut.pos), -1, true) ??
        selectionBeforeBlock(tr.doc, $cut.pos) ??
        Selection.near(tr.doc.resolve($cut.pos), -1);
      tr.setSelection(target);
      joinAdjacentLists(tr, $cut.pos);
      dispatch(tr.scrollIntoView());
    }
    return true;
  }

  // Non-empty paragraph after a list ending in code/leaf: consume so
  // baseKeymap's deleteBarrier never re-wraps it into a list item.
  return true;
};

function convertListItemForKind(itemNode: Node, kind: ListKind): Node {
  const nextChecked =
    kind === "task"
      ? typeof itemNode.attrs.checked === "boolean"
        ? itemNode.attrs.checked
        : false
      : null;
  if (itemNode.attrs.checked === nextChecked) {
    return itemNode;
  }
  return itemNode.type.create(
    { ...itemNode.attrs, checked: nextChecked },
    itemNode.content,
  );
}

function blockToListItems(
  docSchema: typeof schema,
  node: Node,
  kind: ListKind,
): Node[] | null {
  const { nodes } = docSchema;
  const checked = kind === "task" ? false : null;
  if (isListNode(node)) {
    const items: Node[] = [];
    node.forEach((child) => {
      items.push(convertListItemForKind(child, kind));
    });
    return items;
  }
  if (node.type.name === "paragraph" || node.type.name === "heading") {
    return [
      nodes.list_item.create(
        { checked },
        nodes.paragraph.create(null, node.content),
      ),
    ];
  }
  if (node.type.name === "blockquote" || node.type.name === "panel") {
    const items: Node[] = [];
    node.forEach((child) => {
      if (child.isTextblock) {
        items.push(
          nodes.list_item.create(
            { checked },
            nodes.paragraph.create(null, child.content),
          ),
        );
      } else if (isListNode(child)) {
        child.forEach((listChild) => {
          items.push(convertListItemForKind(listChild, kind));
        });
      }
    });
    return items.length
      ? items
      : [nodes.list_item.create({ checked }, nodes.paragraph.create())];
  }
  if (node.type.name === "code_block") {
    const lines = node.textContent ? node.textContent.split("\n") : [""];
    return lines.map((line) =>
      nodes.list_item.create(
        { checked },
        nodes.paragraph.create(null, line ? docSchema.text(line) : null),
      ),
    );
  }
  return null;
}

export function createToggleListTransaction(
  state: EditorState,
  kind: ListKind,
): Transaction | null {
  const { selection, doc } = state;
  const docSchema = doc.type.schema as typeof schema;
  const { $from, $to } = effectiveSelectionBounds(state);
  const targetListType = listTypeForKind(docSchema, kind);

  // 1. Selection entirely inside a single enclosing list: toggle off or switch kind in place.
  const fromListDepth = findEnclosingListDepth($from);
  const toListDepth = findEnclosingListDepth($to);
  if (
    fromListDepth !== null &&
    toListDepth === fromListDepth &&
    $from.before(fromListDepth) === $to.before(fromListDepth)
  ) {
    const listNode = $from.node(fromListDepth);
    const listStart = $from.before(fromListDepth);
    const startIndex = $from.index(fromListDepth);
    const endIndex = $to.index(fromListDepth);

    let allMatch = true;
    for (let i = startIndex; i <= endIndex && i < listNode.childCount; i++) {
      if (itemKind(listNode, listNode.child(i)) !== kind) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      const liftState =
        selection instanceof AllSelection
          ? state.apply(
              state.tr.setSelection(
                TextSelection.create(doc, $from.pos, $to.pos),
              ),
            )
          : state;
      let liftedTr: Transaction | null = null;
      liftListItem(docSchema.nodes.list_item)(liftState, (tr) => {
        liftedTr = closeHistory(tr);
      });
      return liftedTr;
    }

    const updatedItems: Node[] = [];
    listNode.forEach((child) => {
      updatedItems.push(convertListItemForKind(child, kind));
    });
    const replacement = targetListType.create(
      {
        id: listNode.attrs.id,
        direction: listNode.attrs.direction,
        alignment: listNode.attrs.alignment,
        indent: listNode.attrs.indent ?? null,
      },
      updatedItems,
    );
    const tr = state.tr.replaceWith(
      listStart,
      listStart + listNode.nodeSize,
      replacement,
    );
    if (selection instanceof TextSelection) {
      const clampedAnchor = Math.min(selection.anchor, tr.doc.content.size);
      const clampedHead = Math.min(selection.head, tr.doc.content.size);
      tr.setSelection(TextSelection.create(tr.doc, clampedAnchor, clampedHead));
    } else if (selection instanceof AllSelection) {
      tr.setSelection(new AllSelection(tr.doc));
    }
    return closeHistory(tr);
  }

  // 2. Wrap/convert one or more blocks inside their shared container.
  const range = $from.blockRange($to);
  if (!range) {
    return null;
  }
  const containerDepth = range.depth;
  const container = range.parent;
  let startIndex = range.startIndex;
  const endIndex = range.endIndex;
  if (containerDepth === 0 && startIndex === 0 && isLockedFrontmatter(doc, 0)) {
    startIndex = 1;
  }
  if (startIndex >= endIndex) {
    return null;
  }
  if (!container.canReplaceWith(startIndex, endIndex, targetListType)) {
    return null;
  }

  let rangeStart = containerDepth === 0 ? 0 : $from.start(containerDepth);
  for (let i = 0; i < startIndex; i++) {
    rangeStart += container.child(i).nodeSize;
  }
  let rangeEnd = rangeStart;
  const selectedBlocks: Node[] = [];
  for (let i = startIndex; i < endIndex; i++) {
    const child = container.child(i);
    selectedBlocks.push(child);
    rangeEnd += child.nodeSize;
  }

  const outputNodes: Node[] = [];
  let pendingItems: Node[] = [];
  let pendingAttrs: Record<string, unknown> | null = null;
  let convertedAny = false;

  const flushPending = () => {
    if (!pendingItems.length) {
      return;
    }
    outputNodes.push(targetListType.create(pendingAttrs, pendingItems));
    pendingItems = [];
    pendingAttrs = null;
  };

  for (const block of selectedBlocks) {
    const items = blockToListItems(docSchema, block, kind);
    if (items) {
      convertedAny = true;
      if (!pendingAttrs) {
        pendingAttrs = {
          id: block.attrs.id ?? null,
          direction: block.attrs.direction ?? null,
          alignment: block.attrs.alignment ?? null,
          indent: block.attrs.indent ?? null,
        };
      }
      pendingItems.push(...items);
    } else {
      flushPending();
      outputNodes.push(block);
    }
  }
  flushPending();

  if (!convertedAny) {
    return null;
  }

  const replacement = Fragment.from(outputNodes);
  const tr = state.tr.replaceWith(rangeStart, rangeEnd, replacement);
  const newEnd = rangeStart + replacement.size;

  if (
    selection.empty &&
    selectedBlocks.length === 1 &&
    $from.parent.isTextblock
  ) {
    const targetOffset = Math.min(
      rangeStart + 3 + $from.parentOffset,
      Math.max(rangeStart + 1, newEnd - 1),
    );
    tr.setSelection(TextSelection.near(tr.doc.resolve(targetOffset)));
  } else {
    const firstSel = Selection.findFrom(tr.doc.resolve(rangeStart), 1, true);
    const lastSel = Selection.findFrom(tr.doc.resolve(newEnd), -1, true);
    if (
      firstSel instanceof TextSelection &&
      lastSel instanceof TextSelection &&
      firstSel.from <= lastSel.to
    ) {
      tr.setSelection(TextSelection.create(tr.doc, firstSel.from, lastSel.to));
    } else if (firstSel) {
      tr.setSelection(firstSel);
    }
  }

  return closeHistory(tr);
}

export function toggleListSelection(view: EditorView, kind: ListKind): boolean {
  if (!view.editable || view.isDestroyed) {
    return false;
  }
  const tr = createToggleListTransaction(view.state, kind);
  if (!tr) {
    return false;
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

export function turnSelectionInto(view: EditorView, target: string): boolean {
  if (!view.editable || view.isDestroyed) {
    return false;
  }
  if (target === "list") {
    return toggleListSelection(view, "bullet");
  }
  if (target === "ordered") {
    return toggleListSelection(view, "ordered");
  }
  if (target === "task") {
    return toggleListSelection(view, "task");
  }

  const { state } = view;
  const { selection } = state;

  if (target === "paragraph" || /^h[1-6]$/.test(target)) {
    const level = target === "paragraph" ? 0 : Number(target[1]);
    // If inside a list, lift out of the list first before applying heading/paragraph.
    if (activeListKind(state) !== null) {
      const { $from, $to } = effectiveSelectionBounds(state);
      const liftState =
        selection instanceof AllSelection
          ? state.apply(
              state.tr.setSelection(
                TextSelection.create(state.doc, $from.pos, $to.pos),
              ),
            )
          : state;
      let lifted = false;
      liftListItem(schema.nodes.list_item)(liftState, (tr) => {
        lifted = true;
        view.dispatch(closeHistory(tr).scrollIntoView());
      });
      if (!lifted) {
        return false;
      }
      if (level > 0) {
        setBlockType(schema.nodes.heading, { level })(
          view.state,
          view.dispatch,
        );
      }
      view.focus();
      return true;
    }

    const { $from, $to } = effectiveSelectionBounds(state);
    const singleBlock =
      $from.depth > 0 &&
      $from.sameParent($to) &&
      ["paragraph", "heading"].includes($from.parent.type.name);
    if (
      singleBlock ||
      selection instanceof AllSelection ||
      ["paragraph", "heading"].includes($from.parent.type.name)
    ) {
      const attrs = singleBlock
        ? {
            id: $from.parent.attrs.id,
            direction: $from.parent.attrs.direction,
            alignment: $from.parent.attrs.alignment,
            indent: $from.parent.attrs.indent ?? null,
          }
        : {};
      const ok = setBlockType(
        level ? schema.nodes.heading : schema.nodes.paragraph,
        level ? { ...attrs, level } : attrs,
      )(state, (tr) => view.dispatch(closeHistory(tr).scrollIntoView()));
      if (ok) {
        view.focus();
        return true;
      }
    }
    return turnInto(view, current(view), target);
  }

  const { $from: effFrom, $to: effTo } = effectiveSelectionBounds(state);
  const fromIdx = effFrom.depth ? effFrom.index(0) : 0;
  const toIdx = effTo.depth ? effTo.index(0) : fromIdx;
  if (
    fromIdx !== toIdx &&
    ["quote", "callout", "panel", "code"].includes(target)
  ) {
    const startIdx =
      fromIdx === 0 && isLockedFrontmatter(state.doc, 0) ? 1 : fromIdx;
    if (startIdx > toIdx) {
      return false;
    }
    const startPos = blockStartOffset(state.doc, startIdx);
    let endPos = startPos;
    const selected: Node[] = [];
    for (let i = startIdx; i <= toIdx && i < state.doc.childCount; i++) {
      const child = state.doc.child(i);
      selected.push(child);
      endPos += child.nodeSize;
    }
    const baseAttrs = {
      id: selected[0].attrs.id ?? null,
      direction: selected[0].attrs.direction ?? null,
      alignment: selected[0].attrs.alignment ?? null,
      indent: selected[0].attrs.indent ?? null,
    };
    let replacement: Node | null = null;
    if (target === "code") {
      const joined = selected.map((node) => node.textContent).join("\n");
      replacement = schema.nodes.code_block.create(
        baseAttrs,
        joined ? schema.text(joined) : null,
      );
    } else {
      const innerParagraphs = selected.flatMap((node) => {
        if (node.isTextblock) {
          return [schema.nodes.paragraph.create(null, node.content)];
        }
        return [
          schema.nodes.paragraph.create(
            null,
            node.textContent ? schema.text(node.textContent) : null,
          ),
        ];
      });
      if (target === "quote") {
        replacement = schema.nodes.blockquote.create(
          baseAttrs,
          innerParagraphs,
        );
      } else if (target === "callout") {
        replacement = schema.nodes.panel.create(
          { ...baseAttrs, kind: "note", accent: "#4388cd" },
          innerParagraphs,
        );
      } else if (target === "panel") {
        replacement = schema.nodes.panel.create(
          { ...baseAttrs, kind: null, accent: "#4388cd" },
          innerParagraphs,
        );
      }
    }
    if (replacement) {
      const tr = state.tr.replaceWith(startPos, endPos, replacement);
      tr.setSelection(TextSelection.near(tr.doc.resolve(startPos + 1)));
      view.dispatch(closeHistory(tr).scrollIntoView());
      view.focus();
      return true;
    }
  }

  return turnInto(view, current(view), target);
}

export function applyBlockStyle(
  view: EditorView,
  key: "alignment" | "direction",
  value: string | null,
): boolean {
  if (!view.editable || view.isDestroyed) {
    return false;
  }
  const { state } = view;
  const { selection, doc } = state;
  let fromIndex = 0;
  let toIndex = doc.childCount - 1;
  if (!(selection instanceof AllSelection)) {
    const { $from, $to } = selection;
    if (!$from.depth) {
      return false;
    }
    fromIndex = $from.index(0);
    toIndex = $to.depth ? $to.index(0) : fromIndex;
  }
  const indices: number[] = [];
  for (let i = fromIndex; i <= toIndex && i < doc.childCount; i++) {
    if (!isLockedFrontmatter(doc, i)) {
      indices.push(i);
    }
  }
  if (!indices.length) {
    return false;
  }
  const allMatch =
    value !== null &&
    indices.every((idx) => state.doc.child(idx).attrs[key] === value);
  const nextValue = allMatch ? null : value;
  const tr = state.tr;
  for (const idx of indices) {
    const pos = blockStartOffset(state.doc, idx);
    const node = state.doc.child(idx);
    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      [key]: nextValue,
    });
  }
  if (tr.docChanged) {
    view.dispatch(closeHistory(tr));
  }
  view.focus();
  return true;
}

export const MAX_INDENT_LEVEL = 8;

const INDENTABLE_BLOCKS = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "bullet_list",
  "ordered_list",
]);

export function readIndent(node: Node | null | undefined): number {
  const raw = Number(node?.attrs?.indent);
  return Number.isInteger(raw) && raw > 0 ? Math.min(MAX_INDENT_LEVEL, raw) : 0;
}

function nextIndentAttr(level: number): number | null {
  return level > 0 ? Math.min(MAX_INDENT_LEVEL, level) : null;
}

function adjustCodeIndentation(
  state: EditorState,
  delta: 1 | -1,
): Transaction | null {
  const { $from, $to, empty } = state.selection;
  if (!$from.sameParent($to) || !$from.parent.type.spec.code) {
    return null;
  }
  const blockStart = $from.start();
  const text = $from.parent.textContent;
  const fromOffset = $from.parentOffset;
  const toOffset = $to.parentOffset;
  const selectedText = text.slice(fromOffset, toOffset);

  if (delta === 1 && (empty || !selectedText.includes("\n"))) {
    return state.tr.insertText("\t");
  }

  const firstLineStart = text.lastIndexOf("\n", fromOffset - 1) + 1;
  const effectiveEnd =
    !empty && toOffset > fromOffset && text[toOffset - 1] === "\n"
      ? toOffset - 1
      : toOffset;
  const lineStarts: number[] = [firstLineStart];
  let cursor = text.indexOf("\n", firstLineStart);
  while (cursor !== -1 && cursor < effectiveEnd) {
    lineStarts.push(cursor + 1);
    cursor = text.indexOf("\n", cursor + 1);
  }

  const tr = state.tr;
  for (let i = lineStarts.length - 1; i >= 0; i--) {
    const start = lineStarts[i];
    if (delta === 1) {
      tr.insertText("\t", blockStart + start);
    } else {
      let remove = 0;
      if (text[start] === "\t") {
        remove = 1;
      } else if (text.startsWith("  ", start)) {
        remove = 2;
      } else if (text[start] === " ") {
        remove = 1;
      }
      if (remove > 0) {
        tr.delete(blockStart + start, blockStart + start + remove);
      }
    }
  }
  return tr.docChanged ? tr : null;
}

export function createIndentTransaction(
  state: EditorState,
  delta: 1 | -1,
): Transaction | null {
  const { selection, doc } = state;
  const itemType = state.schema.nodes.list_item;
  const { $from, $to } = effectiveSelectionBounds(state);

  if ($from.sameParent($to) && $from.parent.type.spec.code) {
    return adjustCodeIndentation(state, delta);
  }

  const selState =
    selection instanceof AllSelection
      ? state.apply(
          state.tr.setSelection(TextSelection.create(doc, $from.pos, $to.pos)),
        )
      : state;

  const listRange = $from.blockRange(
    $to,
    (node) => node.childCount > 0 && node.firstChild?.type === itemType,
  );

  if (listRange) {
    const isNestedList =
      listRange.depth >= 2 && $from.node(listRange.depth - 1).type === itemType;
    const continuationParagraph =
      $from.sameParent($to) &&
      $from.depth >= 2 &&
      $from.node(-1).type === itemType &&
      $from.index(-1) > 0 &&
      INDENTABLE_BLOCKS.has($from.parent.type.name);

    if (delta === 1) {
      let sunkTr: Transaction | null = null;
      if (
        sinkListItem(itemType)(selState, (tr) => {
          sunkTr = closeHistory(tr);
        }) &&
        sunkTr
      ) {
        return sunkTr;
      }
      if (continuationParagraph) {
        const currentLevel = readIndent($from.parent);
        if (currentLevel < MAX_INDENT_LEVEL) {
          return closeHistory(
            state.tr.setNodeMarkup($from.before(), undefined, {
              ...$from.parent.attrs,
              indent: nextIndentAttr(currentLevel + 1),
            }),
          );
        }
        return null;
      }
      if (!isNestedList && listRange.startIndex === 0) {
        const listNode = listRange.parent;
        const currentLevel = readIndent(listNode);
        if (currentLevel < MAX_INDENT_LEVEL) {
          const listPos = $from.before(listRange.depth);
          return closeHistory(
            state.tr.setNodeMarkup(listPos, undefined, {
              ...listNode.attrs,
              indent: nextIndentAttr(currentLevel + 1),
            }),
          );
        }
      }
      return null;
    }

    // delta === -1 (outdent inside a list)
    if (isNestedList) {
      let liftedTr: Transaction | null = null;
      if (
        liftListItem(itemType)(selState, (tr) => {
          liftedTr = closeHistory(tr);
        }) &&
        liftedTr
      ) {
        return liftedTr;
      }
      return null;
    }

    if (continuationParagraph && readIndent($from.parent) > 0) {
      return closeHistory(
        state.tr.setNodeMarkup($from.before(), undefined, {
          ...$from.parent.attrs,
          indent: nextIndentAttr(readIndent($from.parent) - 1),
        }),
      );
    }

    const listNode = listRange.parent;
    const currentLevel = readIndent(listNode);
    if (currentLevel > 0) {
      const listPos = $from.before(listRange.depth);
      return closeHistory(
        state.tr.setNodeMarkup(listPos, undefined, {
          ...listNode.attrs,
          indent: nextIndentAttr(currentLevel - 1),
        }),
      );
    }

    let liftedTr: Transaction | null = null;
    if (
      liftListItem(itemType)(selState, (tr) => {
        liftedTr = closeHistory(tr);
      }) &&
      liftedTr
    ) {
      return liftedTr;
    }
    return null;
  }

  // Non-list blocks or multi-block selections (paragraphs, headings, quotes, lists).
  const range = $from.blockRange($to);
  if (!range) {
    return null;
  }
  const containerDepth = range.depth;
  const container = range.parent;
  let startIndex = range.startIndex;
  const endIndex = range.endIndex;
  if (containerDepth === 0 && startIndex === 0 && isLockedFrontmatter(doc, 0)) {
    startIndex = 1;
  }
  if (startIndex >= endIndex) {
    return null;
  }

  let pos = containerDepth === 0 ? 0 : $from.start(containerDepth);
  for (let i = 0; i < startIndex; i++) {
    pos += container.child(i).nodeSize;
  }

  const tr = state.tr;
  for (let i = startIndex; i < endIndex; i++) {
    const child = container.child(i);
    if (INDENTABLE_BLOCKS.has(child.type.name)) {
      const currentLevel = readIndent(child);
      const nextLevel = Math.max(
        0,
        Math.min(MAX_INDENT_LEVEL, currentLevel + delta),
      );
      if (nextLevel !== currentLevel) {
        tr.setNodeMarkup(pos, undefined, {
          ...child.attrs,
          indent: nextIndentAttr(nextLevel),
        });
      }
    }
    pos += child.nodeSize;
  }
  return tr.docChanged ? closeHistory(tr) : null;
}

export const indentCommand: Command = (state, dispatch) => {
  const tr = createIndentTransaction(state, 1);
  if (!tr) {
    return false;
  }
  dispatch?.(tr.scrollIntoView());
  return true;
};

export const outdentCommand: Command = (state, dispatch) => {
  const tr = createIndentTransaction(state, -1);
  if (!tr) {
    return false;
  }
  dispatch?.(tr.scrollIntoView());
  return true;
};

export function indentSelection(view: EditorView): boolean {
  if (!view.editable || view.isDestroyed) {
    return false;
  }
  const ok = indentCommand(view.state, view.dispatch, view);
  view.focus();
  return ok;
}

export function outdentSelection(view: EditorView): boolean {
  if (!view.editable || view.isDestroyed) {
    return false;
  }
  const ok = outdentCommand(view.state, view.dispatch, view);
  view.focus();
  return ok;
}

export const backspaceOutdent: Command = (state, dispatch) => {
  const { selection } = state;
  if (!selection.empty) {
    return false;
  }
  const { $from } = selection;
  if (
    $from.parentOffset !== 0 ||
    !["paragraph", "heading"].includes($from.parent.type.name)
  ) {
    return false;
  }
  const currentLevel = readIndent($from.parent);
  if (currentLevel <= 0) {
    return false;
  }
  if (dispatch) {
    dispatch(
      closeHistory(
        state.tr.setNodeMarkup($from.before(), undefined, {
          ...$from.parent.attrs,
          indent: nextIndentAttr(currentLevel - 1),
        }),
      ).scrollIntoView(),
    );
  }
  return true;
};

export const enterIndentedBlock: Command = (state, dispatch) => {
  const { selection } = state;
  if (!selection.empty) {
    return false;
  }
  const { $from } = selection;
  if ($from.parent.type.name !== "paragraph") {
    return false;
  }
  const currentLevel = readIndent($from.parent);
  if (currentLevel <= 0) {
    return false;
  }
  if ($from.parent.content.size === 0) {
    if (dispatch) {
      dispatch(
        closeHistory(
          state.tr.setNodeMarkup($from.before(), undefined, {
            ...$from.parent.attrs,
            indent: nextIndentAttr(currentLevel - 1),
          }),
        ).scrollIntoView(),
      );
    }
    return true;
  }
  if (dispatch) {
    const tr = state.tr.split($from.pos, 1, [
      {
        type: state.schema.nodes.paragraph,
        attrs: {
          ...$from.parent.attrs,
          id: null,
        },
      },
    ]);
    dispatch(tr.scrollIntoView());
  }
  return true;
};
