import { it, expect } from "vitest";
import { Annotation, EditorState, StateEffect } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { Decoration } from "@codemirror/view";
import {
  deleteVisibleBoundary,
  preserveMarkdownEdit,
} from "../../src/editor/markdownEdit";
import { replaceVisible } from "../../src/editor/selection.js";
import { cellRange } from "../../src/editor/tableModel.js";
import { spreadsheetRows } from "../../src/editor/tableClipboard";
import {
  blockLabel,
  pointAtWidget,
  widgetPosition,
} from "../../src/editor/blockContext";
const text = "one **bold** two";
function replace(from, to, value) {
  const { changes } = replaceVisible(text, from, to, value, [
    { from: 4, start: 6, end: 10, to: 12 },
  ]);
  return text.slice(0, changes.from) + changes.insert + text.slice(changes.to);
}
it("preserves the unselected part of a marked run", () => {
  expect(replace(0, 8, "New ")).toBe("New **ld** two");
  expect(replace(8, 16, "!")).toBe("one **bo**!");
  expect(replace(6, 10, "")).toBe("one  two");
  expect(replace(0, 10, "New")).toBe("New two");
  expect(replace(6, 10, "new")).toBe("one **new** two");
});
it("locates cell labels outside style attributes and destinations", () => {
  for (const [source, label] of [
    ['<span style="color:red">red</span>', "red"],
    ["[link](link)", "link"],
    ["**bold**", "bold"],
  ]) {
    const range = cellRange(source, label);
    expect(source.slice(range.from, range.to)).toBe(label);
    expect(range.from).toBe(
      source.indexOf(">" + label) + 1 || source.indexOf(label),
    );
  }
});

it("reads pasted spreadsheet records with empty and multiline cells", () => {
  expect(spreadsheetRows('A\tB\t\n"x\ny"\t"a ""quote"""\n')).toEqual([
    ["A", "B", ""],
    ["x\ny", 'a "quote"'],
  ]);
  expect(spreadsheetRows("plain\nprose")).toBeNull();
  expect(spreadsheetRows('A\t"unterminated')).toBeNull();
});

it("tracks the selected widget until the editor selection moves", () => {
  const source = "# Title\n\n| A |\n| --- |\n\nText";
  let state = EditorState.create({ doc: source, extensions: widgetPosition });
  expect(blockLabel(state)).toBe("Heading 1");
  state = state.update({
    effects: pointAtWidget.of(source.indexOf("|")),
  }).state;
  expect(blockLabel(state)).toBe("Table");
  state = state.update({ changes: { from: 0, insert: "\n\n" } }).state;
  expect(blockLabel(state)).toBe("Table");
  state = state.update({ selection: { anchor: state.doc.length } }).state;
  expect(blockLabel(state)).toBe("Normal text");
});

it("edits a visible grapheme at either side of hidden Markdown delimiters", () => {
  for (const [caret, forward, expected] of [
    [6, false, "**a**"],
    [0, true, "**b**"],
  ]) {
    const hidden = Decoration.set([
      Decoration.replace({}).range(0, 2),
      Decoration.replace({}).range(4, 6),
    ]);
    const view = {
      state: EditorState.create({
        doc: "**ab**",
        selection: { anchor: caret },
      }),
      dispatch(spec) {
        this.state = this.state.update(spec).state;
      },
    };
    expect(deleteVisibleBoundary(view, hidden, forward)).toBe(true);
    expect(view.state.doc.toString()).toBe(expected);
  }
});

it("preserves transaction effects and restores the exact range on Undo", () => {
  const effect = StateEffect.define();
  const provenance = Annotation.define();
  let state = EditorState.create({
    doc: text,
    selection: { anchor: 0, head: 8 },
    extensions: [
      history(),
      EditorState.transactionFilter.of((transaction) =>
        preserveMarkdownEdit(
          transaction,
          [{ from: 4, start: 6, end: 10, to: 12 }],
          [],
        ),
      ),
    ],
  });
  const transaction = state.update({
    changes: { from: 0, to: 8, insert: "New " },
    effects: effect.of(true),
    annotations: provenance.of("test"),
    userEvent: "input.type",
  });
  expect(transaction.effects.some((item) => item.is(effect))).toBe(true);
  expect(transaction.annotation(provenance)).toBe("test");
  state = transaction.state;
  expect(state.doc.toString()).toBe("New **ld** two");
  expect(
    undo({
      state,
      dispatch: (transaction) => {
        state = transaction.state;
      },
    }),
  ).toBe(true);
  expect(state.doc.toString()).toBe(text);
  expect([state.selection.main.from, state.selection.main.to]).toEqual([0, 8]);
});
