import { EditorView, ViewPlugin } from "@codemirror/view";
import { blocks } from "../core/markdown.js";
import { chooseAction, type ActionChoice } from "../renderer/menu";
import { ask, follow, notify, type Note } from "../renderer/store";
import { insertCode } from "./codeEntry";
import { insertEquation } from "./equations";
import {
  addImage,
  attachment,
  editing,
  footnote,
  format,
  insert,
  insertTable,
  moveBlock,
  pasteTable,
  revealMarkdown,
  slash,
  styleBlock,
} from "./live";
import { spellcheck } from "./spelling";

type Action = {
  label: string;
  literal?: boolean;
  separatorBefore?: boolean;
  run?: () => unknown;
  children?: Action[];
};
type Point = { x: number; y: number };

async function selectAction(
  actions: Action[],
  point: Point,
  current: () => boolean,
) {
  const commands = new Map<string, () => unknown>();
  let index = 0;
  function entries(group: Action[]): ActionChoice[] {
    return group.map((action) => {
      const value = String(index++);
      if (action.run) {
        commands.set(value, action.run);
      }
      return {
        value,
        label: action.label,
        literal: action.literal,
        separatorBefore: action.separatorBefore,
        children: action.children && entries(action.children),
      };
    });
  }
  const choice = await chooseAction(point, entries(actions));
  if (choice !== null && current()) {
    await commands.get(choice)?.();
  }
}

export function previewContextMenu(note: Note) {
  return ViewPlugin.define((view) => {
    async function show(event: MouseEvent) {
      const target = event.target as HTMLElement;
      if (
        event.defaultPrevented ||
        view.composing ||
        target.closest(
          "input,textarea,select,.grid-area,.database,button:not(.grip)",
        )
      ) {
        return;
      }
      event.preventDefault();
      const point = { x: event.clientX, y: event.clientY };
      const original = view.state.doc;
      const mode = note.mode;
      const readOnly = view.state.readOnly;
      const current = () =>
        view.state.doc === original &&
        note.mode === mode &&
        view.state.readOnly === readOnly &&
        view.dom.isConnected &&
        !view.dom.closest("[inert]") &&
        !!view.dom.getClientRects().length;
      const owner = view.contentDOM.ownerDocument;
      const selection = owner.getSelection();
      const visibleText =
        selection &&
        view.contentDOM.contains(selection.anchorNode) &&
        view.contentDOM.contains(selection.focusNode)
          ? selection.toString()
          : "";
      const link = target.closest<HTMLElement>("a[data-destination]")?.dataset
        .destination;
      const image = target.closest<HTMLImageElement>("img[data-media-target]");
      const actions: Action[] = [];
      const correction = view.plugin(spellcheck)?.corrections(event);
      for (const word of correction?.suggestions.slice(0, 6) ?? []) {
        actions.push({
          label: word,
          literal: true,
          run: () => correction.replace(word),
        });
      }
      if (link) {
        actions.push(
          { label: "Open link", run: () => follow(link, note.name) },
          {
            label: "Copy link",
            run: () => navigator.clipboard.writeText(link),
          },
        );
      }
      if (image) {
        actions.push(
          { label: "Open image", run: () => image.click() },
          {
            label: "Copy image path",
            run: () => navigator.clipboard.writeText(image.dataset.mediaTarget),
          },
        );
      }
      if (readOnly) {
        if (visibleText) {
          actions.push({
            label: "Copy",
            run: () => navigator.clipboard.writeText(visibleText),
          });
        }
        actions.push({
          label: "Select all",
          run: () => selection.selectAllChildren(view.contentDOM),
        });
        return selectAction(actions, point, current);
      }

      const items = blocks(original.toString());
      const row = target.closest<HTMLElement>("[data-block-index]");
      const existing = view.state.selection.main;
      const position = row?.classList.contains("block")
        ? (items[Number(row.dataset.blockIndex)]?.from ?? existing.head)
        : (view.posAtCoords(point) ?? existing.head);
      const index = row
        ? Number(row.dataset.blockIndex)
        : items.findIndex(
            (item) => item.from <= position && position <= item.to,
          );
      const item = items[index];
      const range =
        position >= existing.from && position <= existing.to
          ? existing
          : { anchor: position, head: position };
      const hasSelection = range.anchor !== range.head;
      function select(anchor = range.anchor, head = range.head) {
        view.dispatch({
          selection: { anchor, head },
          effects: editing.of(true),
        });
        view.focus();
      }
      function editAction(label: string, run: () => unknown): Action {
        return {
          label,
          run: () => {
            select();
            return run();
          },
        };
      }
      async function copy(cut: boolean) {
        select();
        const { state } = view;
        const { from, to } = state.selection.main;
        const text = state
          .facet(EditorView.clipboardOutputFilter)
          .reduce(
            (value, filter) => filter(value, state),
            state.sliceDoc(from, to),
          );
        await navigator.clipboard.writeText(text);
        if (cut && current() && view.state.selection.eq(state.selection)) {
          view.dispatch({ changes: { from, to }, userEvent: "delete.cut" });
        }
      }
      async function paste(plain: boolean) {
        select();
        const initial = view.state.selection;
        const stillSelected = () =>
          current() && view.state.selection.eq(initial);
        let text = "";
        if (!plain) {
          const entries = await navigator.clipboard
            .read()
            .catch((): ClipboardItem[] => []);
          const htmlEntry = entries.find((entry) =>
            entry.types.includes("text/html"),
          );
          const textEntry = entries.find((entry) =>
            entry.types.includes("text/plain"),
          );
          if (textEntry) {
            text = await (await textEntry.getType("text/plain")).text();
          }
          const html = htmlEntry
            ? await (await htmlEntry.getType("text/html")).text()
            : "";
          if (!stillSelected()) {
            return;
          }
          if ((html || text) && pasteTable(view, html, text)) {
            return;
          }
          for (const entry of entries) {
            const type = entry.types.find((value) =>
              value.startsWith("image/"),
            );
            if (type) {
              const blob = await entry.getType(type);
              if (stillSelected()) {
                await attachment(
                  view,
                  new File([blob], "clipboard." + type.split("/")[1], { type }),
                );
              }
              return;
            }
          }
        }
        text ||= await navigator.clipboard.readText();
        if (text && stillSelected()) {
          if (!plain && pasteTable(view, "", text)) {
            return;
          }
          const { from, to } = initial.main;
          view.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: from + text.replace(/\r\n?/g, "\n").length },
            userEvent: "input.paste",
          });
        }
      }
      if (hasSelection) {
        actions.push(
          { label: "Cut", run: () => copy(true) },
          { label: "Copy", run: () => copy(false) },
        );
      }
      actions.push(
        { label: "Paste", run: () => paste(false) },
        { label: "Paste as plain text", run: () => paste(true) },
        { label: "Select all", run: () => select(0, original.length) },
      );
      if (item && item.type !== "yaml") {
        actions.push({
          label: "Select block",
          separatorBefore: true,
          run: () => select(item.from, item.to),
        });
        if (row?.classList.contains("block")) {
          actions.push({
            label: "Edit Markdown",
            run: () => {
              const from = original.lineAt(item.from).from;
              view.dispatch({
                selection: { anchor: item.from },
                effects: revealMarkdown.of({ from, to: item.to }),
              });
              view.focus();
            },
          });
        }
        if (items[index - 1] && items[index - 1].type !== "yaml") {
          actions.push(
            editAction("Move block up", () =>
              moveBlock(view, index, index - 1, true),
            ),
          );
        }
        if (items[index + 1]) {
          actions.push(
            editAction("Move block down", () =>
              moveBlock(view, index, index + 1, true),
            ),
          );
        }
      }
      const marks = [
        ["Bold", "**", "**"],
        ["Italic", "*", "*"],
        ["Underline", "<u>", "</u>"],
        ["Strike", "~~", "~~"],
        ["Inline code", "`", "`"],
      ];
      const paragraph = [
        editAction("Normal text", () => styleBlock(view, "heading", "0")),
      ];
      for (let level = 1; level <= 6; level++) {
        paragraph.push(
          editAction("Heading " + level, () =>
            styleBlock(view, "heading", String(level)),
          ),
        );
      }
      paragraph.push(
        editAction("Right to left", () => styleBlock(view, "dir", "rtl")),
        editAction("Left to right", () => styleBlock(view, "dir", "ltr")),
      );
      if (item?.type === "paragraph") {
        for (const [label, prefix] of [
          ["List", "- "],
          ["Numbered list", "1. "],
          ["Task", "- [ ] "],
          ["Quote", "> "],
        ]) {
          paragraph.push({
            label,
            run: () => {
              select(item.from + item.bodyOffset, item.from + item.bodyOffset);
              insert(view, prefix);
            },
          });
        }
      }
      const insertBelow = (text: string) => {
        const at = item?.to ?? range.head;
        select(at, at);
        const prefix = item ? "\n\n" : "";
        const suffix = original.sliceString(at).startsWith("\n\n")
          ? ""
          : "\n\n";
        insert(view, prefix + text + suffix);
      };
      actions.push(
        {
          label: "Format",
          separatorBefore: true,
          children: marks.map(([label, left, right]) =>
            editAction(label, () => format(view, left, right)),
          ),
        },
        { label: "Paragraph", children: paragraph },
        {
          label: "Callout",
          children: ["Note", "Tip", "Important", "Warning", "Caution"].map(
            (label) => ({
              label,
              run: () => insertBelow("> [!" + label.toLowerCase() + "]\n> "),
            }),
          ),
        },
        {
          label: "Insert",
          children: [
            editAction("Link", async () => {
              const initial = view.state.selection;
              const target = await ask("URL or note");
              if (target && current() && view.state.selection.eq(initial)) {
                format(view, "[", "](" + target + ")");
              }
            }),
            editAction("Table", () => insertTable(view)),
            editAction("Footnote", () => footnote(view)),
            editAction("Inline formula", () => insertEquation(view, "inline")),
            editAction("Formula", () => insertEquation(view, "math")),
            editAction("Code", () => insertCode(view)),
            editAction("Image / file", () => addImage(view)),
            { label: "Divider", run: () => insertBelow("---") },
            editAction("Insert block", () => slash(view)),
          ],
        },
      );
      return selectAction(actions, point, current);
    }
    const open = (event: MouseEvent) => void show(event).catch(notify);
    view.contentDOM.addEventListener("contextmenu", open);
    return {
      destroy: () => view.contentDOM.removeEventListener("contextmenu", open),
    };
  });
}
