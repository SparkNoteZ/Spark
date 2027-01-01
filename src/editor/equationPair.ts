import {
  EditorSelection,
  EditorState,
  MapMode,
  Prec,
  StateEffect,
  StateField,
  Transaction,
} from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { parser, walk } from "../core/markdown.js";
import { insideCode } from "./codeEntry";

type EquationPair = {
  from: number;
  to: number;
  closed: boolean;
  spaceBefore: boolean;
  spaceAfter: boolean;
};

const setPair = StateEffect.define<EquationPair | null>();

function cursorAfterOpener(selection: EditorSelection, position: number) {
  const { main } = selection;
  if (!main.empty || main.head !== position || main.assoc === -1) {
    return selection;
  }
  // The virtual closer and the following text share this document offset.
  // Anchor caret geometry to the actual character before the closer.
  return selection.replaceRange(EditorSelection.cursor(position, -1));
}

class ClosingDollar extends WidgetType {
  toDOM(view: EditorView) {
    const marker = view.dom.ownerDocument.createElement("span");
    marker.className = "inline-equation-closer";
    marker.textContent = "$";
    marker.setAttribute("aria-hidden", "true");
    return marker;
  }
}

function mappedPair(pair: EquationPair, transaction: Transaction) {
  const from = transaction.changes.mapPos(pair.from, 1, MapMode.TrackAfter);
  const to = transaction.changes.mapPos(
    pair.to,
    1,
    pair.closed ? MapMode.TrackAfter : MapMode.Simple,
  );
  const { main } = transaction.newSelection;
  if (from === null || to === null || main.from <= from || main.to > to) {
    return null;
  }
  const doc = transaction.newDoc;
  if (
    doc.lineAt(from).to < to ||
    doc.sliceString(from, from + 1) !== "$" ||
    (pair.closed && doc.sliceString(to, to + 1) !== "$")
  ) {
    return null;
  }
  return { ...pair, from, to };
}

export const equationPair = StateField.define<EquationPair | null>({
  create: () => null,
  update(pair, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setPair)) {
        return effect.value;
      }
    }
    if (!pair || transaction.reconfigured) {
      return null;
    }
    return mappedPair(pair, transaction);
  },
  provide: (field) =>
    EditorView.decorations.from(field, (pair) => {
      // A raw empty $$ on its own line is a display fence in Markdown.
      // Show the closer as a widget until the expression has content.
      if (pair && !pair.closed) {
        return Decoration.set([
          Decoration.widget({ widget: new ClosingDollar(), side: 1 }).range(
            pair.to,
          ),
        ]);
      }
      return Decoration.none;
    }),
});

function finishPair(view: EditorView, keepLiteral = false) {
  const pair = view.state.field(equationPair);
  if (!pair || view.composing) {
    return false;
  }
  if (pair.closed || keepLiteral) {
    view.dispatch({
      effects: setPair.of(null),
      selection: { anchor: pair.to + Number(pair.closed) },
    });
  } else {
    const from = pair.from - Number(pair.spaceBefore);
    const to = pair.to + Number(pair.spaceAfter);
    view.dispatch({
      changes: { from, to },
      selection: { anchor: from },
      effects: setPair.of(null),
      annotations: Transaction.addToHistory.of(false),
    });
  }
  return true;
}

export const equationPairEditing = [
  equationPair,
  Prec.highest(
    keymap.of(
      ["Tab", "Enter", "Escape"].map((key) => ({
        key,
        run: (view) => finishPair(view),
      })),
    ),
  ),
  EditorState.transactionFilter.of((transaction) => {
    const previous = transaction.startState.field(equationPair);
    if (!previous) {
      return transaction;
    }
    const pair = mappedPair(previous, transaction);
    if (!pair) {
      return transaction;
    }
    if (
      !transaction.docChanged ||
      !(transaction.isUserEvent("input") || transaction.isUserEvent("delete"))
    ) {
      if (!pair.closed && transaction.selection) {
        const selection = cursorAfterOpener(transaction.newSelection, pair.to);
        if (selection !== transaction.newSelection) {
          return [transaction, { selection, sequential: true }];
        }
      }
      return transaction;
    }
    const hasContent = Boolean(
      transaction.newDoc.sliceString(pair.from + 1, pair.to).trim(),
    );
    if (pair.closed === hasContent) {
      if (!pair.closed) {
        const selection = cursorAfterOpener(transaction.newSelection, pair.to);
        if (selection !== transaction.newSelection) {
          return [transaction, { selection, sequential: true }];
        }
      }
      return transaction;
    }
    return [
      transaction,
      {
        changes: {
          from: pair.to,
          to: pair.to + Number(pair.closed),
          insert: hasContent ? "$" : "",
        },
        selection: hasContent
          ? transaction.newSelection
          : cursorAfterOpener(transaction.newSelection, pair.to),
        effects: setPair.of({ ...pair, closed: hasContent }),
        sequential: true,
      },
    ];
  }),
];

function endsInEquation(line: string) {
  let found = false;
  walk(parser.parse(line), (node) => {
    if (
      node.type === "inlineMath" &&
      node.position.end.offset === line.length
    ) {
      found = true;
    }
  });
  return found;
}

export function typeEquationPair(
  view: EditorView,
  from: number,
  to: number,
  text: string,
) {
  if (!/^\$+$/.test(text)) {
    return false;
  }
  const { state } = view;
  const cursor = state.selection.main;
  if (
    from !== to ||
    !cursor.empty ||
    cursor.head !== from ||
    state.readOnly ||
    insideCode(view, from)
  ) {
    return false;
  }
  const { from: lineStart } = state.doc.lineAt(from);
  const before = state.sliceDoc(lineStart, from);
  const escapes = before.match(/\\+$/)?.[0].length ?? 0;
  if (escapes % 2 === 1) {
    return false;
  }
  const current = state.field(equationPair);
  if (current) {
    return finishPair(view, true);
  }
  const adjacent = before.endsWith("$");
  if (adjacent && !endsInEquation(before)) {
    return true;
  }
  if (before.includes("$") && endsInEquation(before + "$")) {
    // Let an existing inline opener close without creating another pair.
    return false;
  }
  const prefix = adjacent ? " " : "";
  const suffix = state.sliceDoc(from, from + 1) === "$" ? " " : "";
  const opener = from + prefix.length;
  view.dispatch({
    changes: { from, insert: prefix + "$" + suffix },
    selection: EditorSelection.create([EditorSelection.cursor(opener + 1, -1)]),
    effects: setPair.of({
      from: opener,
      to: opener + 1,
      closed: false,
      spaceBefore: Boolean(prefix),
      spaceAfter: Boolean(suffix),
    }),
    annotations: isolateHistory.of("before"),
    userEvent: "input.type",
    scrollIntoView: true,
  });
  return true;
}
