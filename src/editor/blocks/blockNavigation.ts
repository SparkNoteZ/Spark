// Native ProseMirror block navigation, virtual GapCursor selection, and block exit commands.
// Keeps untouched documents clean (never inserts spurious trailing paragraphs on open or click)
// while guaranteeing users can always reach, type, press Enter, or invoke `/` before, between,
// and after formulas and any other closed or isolated blocks.
import {
  Fragment,
  Slice,
  type Node,
  type ResolvedPos,
} from "prosemirror-model";
import {
  NodeSelection,
  Plugin,
  Selection,
  TextSelection,
  type Command,
  type EditorState,
  type SelectionBookmark,
  type Transaction,
} from "prosemirror-state";
import type { Mappable } from "prosemirror-transform";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { direction } from "../../core/bidi.js";
import { fallbackDirection, get } from "../../renderer/store";
import { isLockedFrontmatter } from "./commands";

const GAP_CURSOR_JSON_ID = "spark-gapcursor";

export function isPlainTextblock(node: Node): boolean {
  return node.type.name === "paragraph" || node.type.name === "heading";
}

export function isClosedBlock(node: Node): boolean {
  return node.isBlock && !isPlainTextblock(node);
}

function isCollapsedPanel(node: Node | null): boolean {
  return Boolean(node && node.type.name === "panel" && node.attrs.fold === "-");
}

function isSkippableBlock(node: Node | null): boolean {
  return Boolean(node && (node.isLeaf || isCollapsedPanel(node)));
}

function isLockedLeadingPosition($pos: ResolvedPos): boolean {
  return (
    $pos.depth === 0 && $pos.index(0) === 0 && isLockedFrontmatter($pos.doc, 0)
  );
}

function canInsertParagraphAt($pos: ResolvedPos): boolean {
  if ($pos.parent.inlineContent) {
    return false;
  }
  const paragraphType = $pos.parent.type.schema.nodes.paragraph;
  if (!paragraphType) {
    return false;
  }
  const index = $pos.index();
  return $pos.parent.canReplaceWith(index, index, paragraphType);
}

class GapBookmark implements SelectionBookmark {
  readonly pos: number;

  constructor(pos: number) {
    this.pos = pos;
  }

  map(mapping: Mappable): SelectionBookmark {
    return new GapBookmark(mapping.map(this.pos));
  }

  resolve(doc: Node): Selection {
    const clamped = Math.max(0, Math.min(this.pos, doc.content.size));
    const $pos = doc.resolve(clamped);
    if (GapCursor.valid($pos)) {
      return new GapCursor($pos);
    }
    return Selection.near($pos);
  }
}

export class GapCursor extends Selection {
  constructor($pos: ResolvedPos) {
    super($pos, $pos);
  }

  map(doc: Node, mapping: Mappable): Selection {
    const pos = Math.max(0, Math.min(mapping.map(this.head), doc.content.size));
    const $pos = doc.resolve(pos);
    if (GapCursor.valid($pos)) {
      return new GapCursor($pos);
    }
    return Selection.near($pos);
  }

  content(): Slice {
    return Slice.empty;
  }

  eq(other: Selection): boolean {
    return other instanceof GapCursor && other.head === this.head;
  }

  toJSON(): { type: string; pos: number } {
    return { type: GAP_CURSOR_JSON_ID, pos: this.head };
  }

  getBookmark(): SelectionBookmark {
    return new GapBookmark(this.head);
  }

  replace(tr: Transaction, content: Slice = Slice.empty): void {
    if (!content.size) {
      return;
    }
    const pos = this.from;
    const first = content.content.firstChild;
    if (first && first.isInline) {
      const paragraph = tr.doc.type.schema.nodes.paragraph.create(
        null,
        content.content,
      );
      tr.insert(pos, paragraph);
      tr.setSelection(
        TextSelection.create(tr.doc, pos + 1 + content.content.size),
      );
      return;
    }
    tr.replaceRange(pos, pos, content);
    const mapped = tr.mapping.map(pos);
    tr.setSelection(Selection.near(tr.doc.resolve(mapped), -1));
  }

  replaceWith(tr: Transaction, node: Node): void {
    const pos = this.from;
    if (node.isInline) {
      const paragraph = tr.doc.type.schema.nodes.paragraph.create(null, node);
      tr.insert(pos, paragraph);
      tr.setSelection(TextSelection.create(tr.doc, pos + 1 + node.nodeSize));
      return;
    }
    tr.insert(pos, node);
    tr.setSelection(selectionAfterInsertedBlock(tr.doc, pos, node));
  }

  static fromJSON(doc: Node, json: { pos: number }): GapCursor {
    if (typeof json.pos !== "number") {
      throw new RangeError("Invalid input for GapCursor.fromJSON");
    }
    return new GapCursor(doc.resolve(json.pos));
  }

  static valid($pos: ResolvedPos): boolean {
    if (!canInsertParagraphAt($pos) || isLockedLeadingPosition($pos)) {
      return false;
    }
    const before = $pos.nodeBefore;
    const after = $pos.nodeAfter;
    if (!before && !after) {
      return false;
    }
    if (before && isPlainTextblock(before)) {
      return false;
    }
    if (after && isPlainTextblock(after)) {
      return false;
    }
    return true;
  }
}

GapCursor.prototype.visible = false;

try {
  Selection.jsonID(GAP_CURSOR_JSON_ID, GapCursor);
} catch {
  // Ignore duplicate registration when test runners reset modules in-process.
}

export function selectionAfterInsertedBlock(
  doc: Node,
  blockPos: number,
  node: Node,
): Selection {
  if (!isSkippableBlock(node)) {
    return TextSelection.near(doc.resolve(blockPos + 1));
  }
  return selectionAfterBlock(doc, blockPos + node.nodeSize);
}

export function selectionAfterBlock(doc: Node, afterPos: number): Selection {
  const clamped = Math.max(0, Math.min(afterPos, doc.content.size));
  const $pos = doc.resolve(clamped);
  if (GapCursor.valid($pos)) {
    return new GapCursor($pos);
  }
  const next = $pos.nodeAfter;
  if (next && next.isTextblock) {
    return TextSelection.create(doc, clamped + 1);
  }
  if (next && isSkippableBlock(next)) {
    return selectionAfterBlock(doc, clamped + next.nodeSize);
  }
  const found = Selection.findFrom($pos, 1, true);
  if (found) {
    return found;
  }
  return Selection.near($pos, -1);
}

export function selectionBeforeBlock(
  doc: Node,
  beforePos: number,
): Selection | null {
  const clamped = Math.max(0, Math.min(beforePos, doc.content.size));
  const $pos = doc.resolve(clamped);
  if (GapCursor.valid($pos)) {
    return new GapCursor($pos);
  }
  const prev = $pos.nodeBefore;
  if (prev && prev.isTextblock) {
    return TextSelection.create(doc, clamped - 1);
  }
  if (prev && isSkippableBlock(prev)) {
    const prevStart = clamped - prev.nodeSize;
    if (prevStart === 0 && isLockedFrontmatter(doc, 0)) {
      return null;
    }
    return selectionBeforeBlock(doc, prevStart);
  }
  return Selection.findFrom($pos, -1, true);
}

export function selectionAtDocumentEnd(doc: Node): Selection {
  const $end = doc.resolve(doc.content.size);
  if (GapCursor.valid($end)) {
    return new GapCursor($end);
  }
  return Selection.atEnd(doc);
}

export const insertParagraphAtGap: Command = (state, dispatch, view) => {
  if ((view && !view.editable) || !(state.selection instanceof GapCursor)) {
    return false;
  }
  const pos = state.selection.from;
  if (dispatch) {
    const tr = state.tr.insert(pos, state.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

export const insertParagraphAfterSelectedBlock: Command = (
  state,
  dispatch,
  view,
) => {
  if (
    (view && !view.editable) ||
    !(state.selection instanceof NodeSelection) ||
    !state.selection.node.isBlock
  ) {
    return false;
  }
  const $to = state.selection.$to;
  if (!canInsertParagraphAt($to)) {
    return false;
  }
  if (dispatch) {
    const pos = $to.pos;
    const tr = state.tr.insert(pos, state.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

export const insertParagraphBeforeSelectedBlock: Command = (
  state,
  dispatch,
  view,
) => {
  if (
    (view && !view.editable) ||
    !(state.selection instanceof NodeSelection) ||
    !state.selection.node.isBlock
  ) {
    return false;
  }
  const $from = state.selection.$from;
  if (!canInsertParagraphAt($from) || isLockedLeadingPosition($from)) {
    return false;
  }
  if (dispatch) {
    const pos = $from.pos;
    const tr = state.tr.insert(pos, state.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

// Universal Mod-Enter escape: always inserts a new paragraph immediately after
// the active block (code block, table, columns, panel, blockquote, list, or atom).
export const exitBlockBelow: Command = (state, dispatch, view) => {
  if (view && !view.editable) {
    return false;
  }
  const { selection } = state;
  if (selection instanceof GapCursor) {
    return insertParagraphAtGap(state, dispatch, view);
  }
  if (selection instanceof NodeSelection && selection.node.isBlock) {
    return insertParagraphAfterSelectedBlock(state, dispatch, view);
  }
  const { $from } = selection;
  if ($from.depth < 1) {
    return false;
  }
  const topAfter = $from.after(1);
  if (dispatch) {
    const tr = state.tr.insert(topAfter, state.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, topAfter + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

export const backspaceFromGap: Command = (state, dispatch) => {
  if (!(state.selection instanceof GapCursor)) {
    return false;
  }
  const $pos = state.selection.$from;
  const before = $pos.nodeBefore;
  if (!before) {
    if ($pos.depth > 0) {
      const target = selectionBeforeBlock(state.doc, $pos.before());
      if (target && dispatch) {
        dispatch(state.tr.setSelection(target).scrollIntoView());
      }
      return Boolean(target);
    }
    return true;
  }
  const beforeStart = $pos.pos - before.nodeSize;
  if (
    $pos.depth === 0 &&
    beforeStart === 0 &&
    isLockedFrontmatter(state.doc, 0)
  ) {
    return true;
  }
  if (isSkippableBlock(before) && NodeSelection.isSelectable(before)) {
    if (dispatch) {
      dispatch(
        state.tr
          .setSelection(NodeSelection.create(state.doc, beforeStart))
          .scrollIntoView(),
      );
    }
    return true;
  }
  const inside = Selection.findFrom($pos, -1, true);
  if (inside) {
    if (dispatch) {
      dispatch(state.tr.setSelection(inside).scrollIntoView());
    }
    return true;
  }
  if (NodeSelection.isSelectable(before)) {
    if (dispatch) {
      dispatch(
        state.tr
          .setSelection(NodeSelection.create(state.doc, beforeStart))
          .scrollIntoView(),
      );
    }
    return true;
  }
  return true;
};

export const deleteFromGap: Command = (state, dispatch) => {
  if (!(state.selection instanceof GapCursor)) {
    return false;
  }
  const $pos = state.selection.$from;
  const after = $pos.nodeAfter;
  if (!after) {
    return true;
  }
  if (isSkippableBlock(after) && NodeSelection.isSelectable(after)) {
    if (dispatch) {
      dispatch(
        state.tr
          .setSelection(NodeSelection.create(state.doc, $pos.pos))
          .scrollIntoView(),
      );
    }
    return true;
  }
  const inside = Selection.findFrom($pos, 1, true);
  if (inside) {
    if (dispatch) {
      dispatch(state.tr.setSelection(inside).scrollIntoView());
    }
    return true;
  }
  if (NodeSelection.isSelectable(after)) {
    if (dispatch) {
      dispatch(
        state.tr
          .setSelection(NodeSelection.create(state.doc, $pos.pos))
          .scrollIntoView(),
      );
    }
    return true;
  }
  return true;
};

function stepOutOfGap(
  state: EditorState,
  dir: -1 | 1,
  dispatch?: (tr: Transaction) => void,
): boolean {
  if (!(state.selection instanceof GapCursor)) {
    return false;
  }
  const { doc } = state;
  const $pos = state.selection.$from;
  let next: Selection | null = null;

  if (dir > 0) {
    const after = $pos.nodeAfter;
    if (after) {
      if (isSkippableBlock(after)) {
        next = selectionAfterBlock(doc, $pos.pos + after.nodeSize);
      } else {
        next = Selection.findFrom($pos, 1, true);
        if (!next) {
          next = selectionAfterBlock(doc, $pos.pos + after.nodeSize);
        }
      }
    } else if ($pos.depth > 0) {
      next = selectionAfterBlock(doc, $pos.after());
    }
  } else {
    const before = $pos.nodeBefore;
    if (before) {
      const beforeStart = $pos.pos - before.nodeSize;
      if (isSkippableBlock(before)) {
        if (
          $pos.depth === 0 &&
          beforeStart === 0 &&
          isLockedFrontmatter(doc, 0)
        ) {
          return true;
        }
        next = selectionBeforeBlock(doc, beforeStart);
      } else {
        next = Selection.findFrom($pos, -1, true);
        if (!next) {
          next = selectionBeforeBlock(doc, beforeStart);
        }
      }
    } else if ($pos.depth > 0) {
      next = selectionBeforeBlock(doc, $pos.before());
    }
  }

  if (next && !next.eq(state.selection)) {
    if (dispatch) {
      dispatch(state.tr.setSelection(next).scrollIntoView());
    }
    return true;
  }
  // Consume at document edges so Chromium never snaps the hidden selection back inside an earlier block.
  return true;
}

function isAtContainerEdge(
  $pos: ResolvedPos,
  depth: number,
  dir: -1 | 1,
  vertical: boolean,
): boolean {
  if (depth <= 0) {
    return false;
  }
  const parent = $pos.node(depth - 1);
  if (
    vertical &&
    (parent.type.name === "columns" || parent.type.name === "table_row")
  ) {
    // Columns and table cells sit side by side: vertical exit leaves the row/columns block directly.
    return true;
  }
  const index = $pos.index(depth - 1);
  return dir < 0 ? index === 0 : index === parent.childCount - 1;
}

function moveFromEdge(
  state: EditorState,
  dir: -1 | 1,
  vertical: boolean,
  view: EditorView | undefined,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { selection, doc } = state;
  if (selection instanceof GapCursor) {
    return stepOutOfGap(state, dir, dispatch);
  }
  if (selection instanceof NodeSelection && selection.node.isBlock) {
    const target =
      dir > 0
        ? selectionAfterBlock(doc, selection.to)
        : selectionBeforeBlock(doc, selection.from);
    if (target) {
      if (dispatch) {
        dispatch(state.tr.setSelection(target).scrollIntoView());
      }
      return true;
    }
    return false;
  }
  if (!(selection instanceof TextSelection) || !selection.empty) {
    return false;
  }

  const edgeDir = vertical
    ? dir < 0
      ? "up"
      : "down"
    : dir < 0
      ? "backward"
      : "forward";
  if (view) {
    if (!view.endOfTextblock(edgeDir, state)) {
      return false;
    }
  } else {
    const $cursor = selection.$from;
    const atEdge =
      dir < 0
        ? $cursor.parentOffset === 0
        : $cursor.parentOffset === $cursor.parent.content.size;
    if (!atEdge) {
      return false;
    }
  }

  const $cursor = selection.$from;
  for (let depth = $cursor.depth; depth >= 1; depth--) {
    const boundaryPos = dir > 0 ? $cursor.after(depth) : $cursor.before(depth);
    const $boundary = doc.resolve(boundaryPos);
    const adjacent = dir > 0 ? $boundary.nodeAfter : $boundary.nodeBefore;

    if (adjacent && isSkippableBlock(adjacent)) {
      const target =
        dir > 0
          ? selectionAfterBlock(doc, boundaryPos + adjacent.nodeSize)
          : selectionBeforeBlock(doc, boundaryPos - adjacent.nodeSize);
      if (target && !target.eq(selection)) {
        if (dispatch) {
          dispatch(state.tr.setSelection(target).scrollIntoView());
        }
        return true;
      }
      return false;
    }

    if (GapCursor.valid($boundary)) {
      if (dispatch) {
        dispatch(
          state.tr.setSelection(new GapCursor($boundary)).scrollIntoView(),
        );
      }
      return true;
    }

    if (!isAtContainerEdge($cursor, depth, dir, vertical)) {
      return false;
    }
  }
  return false;
}

function horizontalLogicalDirection(
  view: EditorView | undefined,
  key: "left" | "right",
): -1 | 1 {
  let rtl = false;
  if (view) {
    const { selection } = view.state;
    let element: Element | null = view.dom;
    try {
      const domPos = view.domAtPos(selection.head);
      const node = domPos.node;
      if (node instanceof Element) {
        element = node;
      } else if (node.parentElement) {
        element = node.parentElement;
      }
    } catch {
      element = view.dom;
    }
    const dirAttr = element?.closest("[dir]")?.getAttribute("dir");
    if (dirAttr === "rtl") {
      rtl = true;
    } else if (dirAttr === "ltr") {
      rtl = false;
    } else if (element && typeof getComputedStyle === "function") {
      rtl = getComputedStyle(element).direction === "rtl";
    }
  }
  if (key === "right") {
    return rtl ? -1 : 1;
  }
  return rtl ? 1 : -1;
}

export function arrowVertical(dir: -1 | 1): Command {
  return (state, dispatch, view) =>
    moveFromEdge(state, dir, true, view, dispatch);
}

export function arrowHorizontal(key: "left" | "right"): Command {
  return (state, dispatch, view) => {
    const logicalDir = horizontalLogicalDirection(view, key);
    return moveFromEdge(state, logicalDir, false, view, dispatch);
  };
}

// Materialize a new paragraph at the active GapCursor with typed text (respecting auto-pairing).
export function insertTextAtGap(
  view: EditorView,
  text: string,
  autoPairs: Record<string, string>,
): boolean {
  const { state } = view;
  if (!(state.selection instanceof GapCursor) || !text) {
    return false;
  }
  const pos = state.selection.from;
  const pairEnabled = get().preferences.autoPair !== false;
  const closing = pairEnabled ? autoPairs[text] : undefined;
  const inserted = closing ? text + closing : text;
  const paragraph = state.schema.nodes.paragraph.create(
    null,
    Fragment.from(state.schema.text(inserted)),
  );
  const tr = state.tr.insert(pos, paragraph);
  tr.setSelection(TextSelection.create(tr.doc, pos + 1 + text.length));
  view.dispatch(tr.scrollIntoView());
  return true;
}

function resolveGapDirection(state: EditorState): "rtl" | "ltr" {
  const fallback = fallbackDirection();
  const $pos = state.selection.$from;
  const parent = $pos.parent;
  const index = $pos.index();
  const candidates: Node[] = [];
  for (let i = index - 1; i >= 0; i--) {
    candidates.push(parent.child(i));
  }
  for (let i = index; i < parent.childCount; i++) {
    candidates.push(parent.child(i));
  }
  for (const candidate of candidates) {
    const explicit = candidate.attrs?.direction;
    if (explicit === "rtl" || explicit === "ltr") {
      return explicit;
    }
    if (candidate.type.name !== "code_block" && candidate.textContent.trim()) {
      return direction(candidate.textContent, fallback) === "rtl"
        ? "rtl"
        : "ltr";
    }
  }
  return fallback === "rtl" ? "rtl" : "ltr";
}

function topLevelBlockOffset(doc: Node, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) {
    pos += doc.child(i).nodeSize;
  }
  return pos;
}

export function findPointerGapPosition(
  view: EditorView,
  event: MouseEvent,
): number | null {
  const { doc } = view.state;
  if (!doc.childCount) {
    return null;
  }
  const blocks = Array.from(
    view.dom.querySelectorAll<HTMLElement>(":scope > [data-block-id]"),
  );
  if (!blocks.length || blocks.length !== doc.childCount) {
    return null;
  }

  const firstRect = blocks[0].getBoundingClientRect();
  if (event.clientY < firstRect.top) {
    const $start = doc.resolve(0);
    return GapCursor.valid($start) ? 0 : null;
  }

  const lastRect = blocks[blocks.length - 1].getBoundingClientRect();
  if (event.clientY > lastRect.bottom) {
    const $end = doc.resolve(doc.content.size);
    return GapCursor.valid($end) ? doc.content.size : null;
  }

  // Click in the vertical margin between two adjacent closed blocks (e.g. two formulas).
  for (let i = 0; i < blocks.length - 1; i++) {
    const upper = blocks[i].getBoundingClientRect();
    const lower = blocks[i + 1].getBoundingClientRect();
    if (event.clientY > upper.bottom && event.clientY < lower.top) {
      const boundaryPos = topLevelBlockOffset(doc, i + 1);
      const $boundary = doc.resolve(boundaryPos);
      if (GapCursor.valid($boundary)) {
        return boundaryPos;
      }
      return null;
    }
  }

  return null;
}

export function blockNavigationPlugin(
  autoPairs: Record<string, string>,
): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        if (!(state.selection instanceof GapCursor)) {
          return null;
        }
        const dir = resolveGapDirection(state);
        const widget = Decoration.widget(
          state.selection.from,
          () => {
            const marker = document.createElement("div");
            marker.className = "spark-gapcursor";
            marker.dir = dir;
            marker.contentEditable = "false";
            marker.setAttribute("aria-hidden", "true");
            return marker;
          },
          { key: "spark-gapcursor" },
        );
        return DecorationSet.create(state.doc, [widget]);
      },
      handleDOMEvents: {
        mousedown(view, event) {
          if (
            !view.editable ||
            event.button !== 0 ||
            event.shiftKey ||
            event.target !== view.dom
          ) {
            return false;
          }
          const gapPos = findPointerGapPosition(view, event);
          if (gapPos === null) {
            return false;
          }
          event.preventDefault();
          const $pos = view.state.doc.resolve(gapPos);
          view.dispatch(
            view.state.tr
              .setSelection(new GapCursor($pos))
              .setMeta("pointer", true),
          );
          view.focus();
          return true;
        },
        beforeinput(view, event) {
          if (
            !view.editable ||
            !(view.state.selection instanceof GapCursor) ||
            event.inputType !== "insertText" ||
            !event.data
          ) {
            return false;
          }
          event.preventDefault();
          return insertTextAtGap(view, event.data, autoPairs);
        },
        compositionstart(view) {
          if (!view.editable || !(view.state.selection instanceof GapCursor)) {
            return false;
          }
          // Materialize a real paragraph synchronously so IME composition runs inside a textblock.
          insertParagraphAtGap(view.state, view.dispatch);
          return false;
        },
      },
    },
  });
}
