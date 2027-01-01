import {
  ChangeSet,
  EditorSelection,
  findClusterBreak,
  type EditorState,
  type Transaction,
} from "@codemirror/state";
import type { DecorationSet, EditorView } from "@codemirror/view";
import { replaceVisible } from "./selection.js";

type Span = { from: number; to: number; start: number; end: number };
type Alias = { from: number; to: number; target: string };

function deletionEnd(
  state: EditorState,
  position: number,
  forward: boolean,
  word: boolean,
) {
  const line = state.doc.lineAt(position);
  const boundary = forward ? line.to : line.from;
  if (position === boundary) {
    return forward
      ? Math.min(position + 1, state.doc.length)
      : Math.max(0, position - 1);
  }
  const category = state.charCategorizer(position);
  let end = position;
  let group: ReturnType<typeof category> | undefined;
  do {
    const next =
      line.from +
      findClusterBreak(line.text, end - line.from, forward, !word && forward);
    const glyph = state.sliceDoc(Math.min(end, next), Math.max(end, next));
    const kind = category(glyph);
    if (group !== undefined && group !== kind) {
      break;
    }
    if (glyph !== " " || end !== position) {
      group = kind;
    }
    end = next;
  } while (word && end !== boundary);
  return end;
}

// At a visual boundary, a Markdown delimiter can occupy several source
// positions at the same horizontal coordinate. Delete the next visible
// grapheme, or the whole object when the next thing is an inline widget.
export function deleteVisibleBoundary(
  view: EditorView,
  hidden: DecorationSet,
  forward: boolean,
  word = false,
) {
  const { state } = view;
  const cursor = state.selection.main;
  if (
    state.readOnly ||
    view.composing ||
    !cursor.empty ||
    state.selection.ranges.length !== 1
  ) {
    return false;
  }
  let position = cursor.head;
  let changes: { from: number; to: number } | undefined;
  let skipped = false;
  for (;;) {
    let edge = position;
    hidden.between(position, position, (from, to, decoration) => {
      const adjacent = forward
        ? from <= position && position < to
        : from < position && position <= to;
      if (!adjacent) {
        return;
      }
      if (
        decoration.spec.markdownObject ||
        (!forward && decoration.spec.markdownStructure)
      ) {
        changes = { from, to };
        return false;
      }
      edge = forward ? Math.max(edge, to) : Math.min(edge, from);
    });
    if (changes || edge === position) {
      break;
    }
    skipped = true;
    position = edge;
  }
  if (!changes && !skipped) {
    return false;
  }
  if (!changes) {
    const end = deletionEnd(state, position, forward, word);
    if (end === position) {
      return true;
    }
    changes = { from: Math.min(position, end), to: Math.max(position, end) };
  }
  view.dispatch({
    changes,
    selection: { anchor: changes.from },
    scrollIntoView: true,
    userEvent: forward ? "delete.forward" : "delete.backward",
  });
  return true;
}

// Apply syntax housekeeping to the source edit itself. A sequential
// correction keeps the original transaction's effects, provenance and Undo.
export function preserveMarkdownEdit(
  transaction: Transaction,
  spans: Span[],
  aliases: Alias[],
) {
  if (
    !transaction.docChanged ||
    !(transaction.isUserEvent("input") || transaction.isUserEvent("delete"))
  ) {
    return transaction;
  }
  const ranges = [];
  transaction.changes.iterChanges((from, to, _, __, text) => {
    ranges.push({ from, to, insert: text.toString() });
  });
  if (ranges.length !== 1) {
    return transaction;
  }
  const state = transaction.startState;
  const input = ranges[0];
  const touched = spans.some(
    (span) => input.from < span.to && input.to > span.from,
  );
  const edit = touched
    ? replaceVisible(
        state.doc.toString(),
        input.from,
        input.to,
        input.insert,
        spans,
      )
    : null;
  const adjusted =
    edit &&
    (edit.changes.from !== input.from ||
      edit.changes.to !== input.to ||
      edit.changes.insert !== input.insert);
  let changes = adjusted ? state.changes(edit.changes) : transaction.changes;
  let selection = adjusted
    ? EditorSelection.single(edit.selection.anchor)
    : transaction.newSelection;
  const replaced = adjusted ? edit.changes : input;
  const alias = aliases.find(
    (item) =>
      replaced.from >= item.from &&
      replaced.to <= item.to &&
      (replaced.from !== item.from ||
        replaced.to !== item.to ||
        replaced.insert),
  );
  if (!adjusted && !alias) {
    return transaction;
  }
  if (alias) {
    const prefix = ChangeSet.of(
      { from: changes.mapPos(alias.from, -1), insert: alias.target + "|" },
      changes.newLength,
      state.lineBreak,
    );
    changes = changes.compose(prefix);
    selection = selection.map(prefix, 1);
  }
  return [
    transaction,
    {
      changes: transaction.changes.invert(state.doc).compose(changes),
      selection,
      sequential: true,
    },
  ];
}
