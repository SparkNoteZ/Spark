import { EditorState, StateField, type Transaction } from "@codemirror/state";
import { isolateHistory, undo, redo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";

// CodeMirror normally joins adjacent insertions and deletions within 500 ms.
// Keep runs of typing or backspaces together, but separate changes of intent.
function editKind(transaction: Transaction) {
  if (transaction.isUserEvent("input.type")) {
    return "typing";
  }
  if (transaction.isUserEvent("delete.backward")) {
    return "backspace";
  }
  if (transaction.isUserEvent("delete.forward")) {
    return "delete";
  }
  return "command";
}

const previousEdit = StateField.define<string>({
  create: () => "",
  update(previous, transaction) {
    if (transaction.docChanged) {
      return editKind(transaction);
    }
    return previous;
  },
});

export const historyBoundaries = [
  previousEdit,
  EditorState.transactionExtender.of((transaction) => {
    if (
      !transaction.docChanged ||
      transaction.isUserEvent("undo") ||
      transaction.isUserEvent("redo")
    ) {
      return null;
    }
    const kind = editKind(transaction);
    if (kind === "command") {
      return { annotations: isolateHistory.of("full") };
    }
    if (
      kind !== transaction.startState.field(previousEdit) ||
      !transaction.startState.selection.main.empty
    ) {
      return { annotations: isolateHistory.of("before") };
    }
    return null;
  }),
];

// Use physical keys as a fallback for non-Latin layouts. A handled editor
// shortcut must never reach the shell a second time.
export function historyShortcut(event: KeyboardEvent, view?: EditorView) {
  if (
    !view ||
    view.state.readOnly ||
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    !(event.ctrlKey || event.metaKey)
  ) {
    return;
  }
  if (event.code !== "KeyZ" && event.code !== "KeyY") {
    return;
  }
  event.preventDefault();
  const command = event.shiftKey || event.code === "KeyY" ? redo : undo;
  command(view);
  view.focus();
}
