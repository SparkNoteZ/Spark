// CodeMirror owns input, composition and selection. Native transactions own
// block identity. Source, history and the workspace share one projection.
import {
  StateEffect,
  StateField,
  type Transaction,
  type Text,
} from "@codemirror/state";
import { invertedEffects } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import {
  arrange,
  describeDocument,
  editTextRun,
  contentRecord,
} from "../core/blockModel.js";
import { project, reconcileDocument } from "../core/document.js";
import { blocks } from "../core/markdown.js";
import { chooseAction } from "../renderer/menu";
import { t, type NativeDocument } from "../renderer/store";
import { documents } from "./blockContext";

const restore = StateEffect.define<NativeDocument>();

function bind(doc: Text, model: NativeDocument) {
  const items = describeDocument(model);
  for (const item of items) {
    if (item.body.startsWith("::: {")) {
      const wrapped = blocks(item.body)[0];
      if (wrapped) {
        Object.assign(item, {
          body: wrapped.body,
          bodyOffset: wrapped.bodyOffset,
          attrs: wrapped.attrs,
          type: wrapped.type,
        });
      }
    }
  }
  documents.set(doc, items);
  return model;
}

function update(model: NativeDocument, transaction: Transaction) {
  const text = transaction.newDoc.toString();
  for (const effect of transaction.effects) {
    if (effect.is(restore) && project(effect.value) === text) {
      return effect.value;
    }
  }
  let count = 0;
  let edited;
  transaction.changes.iterChanges((from, to, _start, _end, insert) => {
    count++;
    if (count === 1) {
      edited = editTextRun(model, from, to, insert.toString());
      // Keep punctuation and inline shortcuts local to their paragraph.
      if (!edited && insert.lines === 1) {
        const items = documents.get(transaction.startState.doc);
        const index = items.findIndex(
          (item) => item.from <= from && item.to >= to,
        );
        const item = items[index];
        if (
          item?.type === "paragraph" &&
          !item.bodyOffset &&
          !item.body.includes("\n")
        ) {
          const body =
            item.body.slice(0, from - item.from) +
            insert.toString() +
            item.body.slice(to - item.from);
          const replacement = contentRecord(body, "paragraph");
          if (replacement.content && !body.startsWith(":::")) {
            const records = model.blocks.slice();
            const { id, version, type, before } = records[index];
            records[index] = { id, version, type, before, ...replacement };
            edited = { ...model, blocks: records };
          }
        }
      }
    }
  });
  if (count === 1 && edited) {
    return edited;
  }
  return reconcileDocument(text, model);
}

export const nativeField = StateField.define<NativeDocument>({
  create: (state) => bind(state.doc, reconcileDocument(state.doc.toString())),
  update(model, transaction) {
    if (
      !transaction.docChanged &&
      !transaction.effects.some((effect) => effect.is(restore))
    ) {
      return model;
    }
    return bind(transaction.newDoc, update(model, transaction));
  },
});

export function nativeExtensions(document?: NativeDocument) {
  if (!document) {
    return [];
  }
  return [
    nativeField.init((state) => {
      const text = state.doc.toString();
      const model =
        document.version === 2 && project(document) === text
          ? document
          : reconcileDocument(text, document);
      return bind(state.doc, model);
    }),
    invertedEffects.of((transaction) => {
      if (
        !transaction.docChanged &&
        !transaction.effects.some((effect) => effect.is(restore))
      ) {
        return [];
      }
      return [restore.of(transaction.startState.field(nativeField))];
    }),
  ];
}

export function changeNativeBlock(
  view: EditorView,
  index: number,
  body: string,
  data?: object,
) {
  const model = view.state.field(nativeField, false);
  if (!model || view.state.readOnly) {
    return false;
  }
  const record = model.blocks[index];
  const item = documents.get(view.state.doc)[index];
  if (!record || !item || item.bodyOffset || (!data && item.type !== "table")) {
    return false;
  }
  const replacement = data ? { data } : contentRecord(body, record.type);
  if (!data && (!("content" in replacement) || !replacement.content)) {
    return false;
  }
  const records = model.blocks.slice();
  records[index] = {
    id: record.id,
    version: record.version,
    before: record.before,
    type: record.type,
    ...replacement,
  };
  const next = { ...model, blocks: records };
  view.dispatch({
    changes: { from: item.from, to: item.to, insert: body },
    effects: restore.of(next),
  });
  return true;
}

export function arrangeNative(
  view: EditorView,
  index: number,
  action: string,
  target = index,
) {
  const model = view.state.field(nativeField, false);
  if (!model || view.state.readOnly) {
    return false;
  }
  const next = arrange(model, index, action, target);
  if (!next) {
    return false;
  }
  const position = action === "duplicate" ? index + 1 : target;
  const items = describeDocument(next);
  const anchor = items[Math.min(position, items.length - 1)]?.from ?? 0;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: project(next) },
    selection: { anchor },
    effects: restore.of(next),
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

export async function blockMenu(
  view: EditorView,
  handle: HTMLElement,
  index: number,
) {
  const original = view.state.field(nativeField, false);
  if (!original) {
    return;
  }
  const choices = [
    {
      value: "below",
      label: t("Add paragraph below", "افزودن پاراگراف در زیر"),
    },
    { value: "duplicate", label: t("Duplicate block", "تکثیر بلوک") },
    { value: "up", label: t("Move up", "انتقال به بالا") },
    { value: "down", label: t("Move down", "انتقال به پایین") },
    {
      value: "delete",
      label: t("Delete block", "حذف بلوک"),
      separatorBefore: true,
    },
  ].filter(({ value }) => {
    if (value === "up") {
      return index > 0 && original.blocks[index - 1].type !== "yaml";
    }
    return value !== "down" || index + 1 < original.blocks.length;
  });
  const action = await chooseAction(handle, choices, true);
  if (
    !action ||
    !view.dom.isConnected ||
    view.state.field(nativeField, false) !== original
  ) {
    return;
  }
  if (action === "below") {
    const item = documents.get(view.state.doc)[index];
    view.dispatch({
      changes: { from: item.to, insert: "\n\n" },
      selection: { anchor: item.to + 2 },
      scrollIntoView: true,
    });
    view.focus();
    return;
  }
  if (action === "up" || action === "down") {
    arrangeNative(view, index, "move", index + (action === "up" ? -1 : 1));
  } else {
    arrangeNative(view, index, action);
  }
}

// Preserve the two-line table shortcut and the ordinary continuation rules for
// lists, code and quotes. Shift+Enter remains available for soft line breaks.
export function paragraphBreak(view: EditorView) {
  const { state } = view;
  const range = state.selection.main;
  if (
    !state.field(nativeField, false) ||
    state.readOnly ||
    !range.empty ||
    state.selection.ranges.length !== 1
  ) {
    return false;
  }
  const item = documents
    .get(state.doc)
    .find((block) => block.from <= range.head && block.to === range.head);
  if (
    !item ||
    item.bodyOffset ||
    !["paragraph", "heading"].includes(item.type) ||
    item.body.includes("|") ||
    item.body.startsWith(":::") ||
    item.body.endsWith("\\")
  ) {
    return false;
  }
  view.dispatch({
    changes: { from: range.head, insert: "\n\n" },
    selection: { anchor: range.head + 2 },
    scrollIntoView: true,
    userEvent: "input.paragraph",
  });
  return true;
}
