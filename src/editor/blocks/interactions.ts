import { DOMParser as ProseDOMParser } from "prosemirror-model";
import {
  AllSelection,
  Plugin,
  Selection,
  TextSelection,
} from "prosemirror-state";
import type { EditorView, NodeViewConstructor } from "prosemirror-view";
import { toggleMark } from "prosemirror-commands";
import {
  TableView,
  addColumnAfter,
  addRowAfter,
  deleteColumn,
  deleteRow,
  deleteTable,
  isInTable,
  mergeCells,
  setCellAttr,
  splitCell,
} from "prosemirror-tables";
import { schema } from "../../core/blockSchema.js";
import { chooseAction, type ActionChoice } from "../../renderer/menu";
import {
  follow,
  get,
  notify,
  registerWidgetFlusher,
  t,
} from "../../renderer/store";
import { TableGrips } from "./tableReorder";
import {
  activeBlockLabel,
  activeListKind,
  applyBlockStyle,
  attach,
  indentSelection,
  insertNode,
  outdentSelection,
  plainFormulaSelection,
  slash,
  toggleListSelection,
  turnSelectionInto,
  type ListKind,
} from "./commands";
import { localize } from "../../renderer/i18n";
import { spellingCorrections } from "./spelling";
import { clipboardTable } from "../tableClipboard";
import { importBlock } from "../../core/blockSession.js";
import { isMarqueeActive } from "./marquee";

const linkBarOpeners = new WeakMap<
  EditorView,
  (anchor?: HTMLElement) => void
>();

export function openLinkBar(view: EditorView, anchor?: HTMLElement) {
  linkBarOpeners.get(view)?.(anchor);
}

// Extend prosemirror-tables TableView with direct + row and + column strips.
export function createSparkTableView(
  resolveView: (dom: HTMLElement) => EditorView | undefined,
) {
  return class SparkTableView extends TableView {
    private controls: HTMLElement[] = [];
    private grips: TableGrips;

    constructor(node, cellMinWidth: number) {
      super(node, cellMinWidth);
      this.dom.classList.add("has-table-controls");

      const addRowBtn = document.createElement("button");
      addRowBtn.type = "button";
      addRowBtn.className = "table-add-row";
      addRowBtn.contentEditable = "false";
      addRowBtn.title = t("Add row", "افزودن سطر");
      addRowBtn.setAttribute("aria-label", addRowBtn.title);
      addRowBtn.textContent = "+";
      addRowBtn.onmousedown = (event) => event.preventDefault();
      addRowBtn.onclick = (event) => {
        event.stopPropagation();
        this.appendEdge("row");
      };

      const addColBtn = document.createElement("button");
      addColBtn.type = "button";
      addColBtn.className = "table-add-col";
      addColBtn.contentEditable = "false";
      addColBtn.title = t("Add column", "افزودن ستون");
      addColBtn.setAttribute("aria-label", addColBtn.title);
      addColBtn.textContent = "+";
      addColBtn.onmousedown = (event) => event.preventDefault();
      addColBtn.onclick = (event) => {
        event.stopPropagation();
        this.appendEdge("col");
      };

      this.controls = [addRowBtn, addColBtn];
      this.dom.append(addRowBtn, addColBtn);
      this.grips = new TableGrips(this, () => resolveView(this.dom));
      this.controls.push(this.grips.layer);
    }

    update(node) {
      if (!super.update(node)) {
        return false;
      }
      this.grips.refresh();
      return true;
    }

    destroy() {
      this.grips.destroy();
    }

    stopEvent(event: Event) {
      return this.grips.layer.contains(event.target as Node);
    }

    private appendEdge(kind: "row" | "col") {
      const view = resolveView(this.dom);
      if (!view || view.isDestroyed || !view.editable) {
        return;
      }
      const rows = this.table.querySelectorAll("tr");
      const targetCell =
        kind === "row"
          ? rows[rows.length - 1]?.querySelector("td, th")
          : rows[0]?.querySelector("th:last-child, td:last-child");
      if (!targetCell) {
        return;
      }
      const pos = view.posAtDOM(targetCell, 0);
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.near(view.state.doc.resolve(pos)),
        ),
      );
      const command = kind === "row" ? addRowAfter : addColumnAfter;
      command(view.state, view.dispatch);
      view.focus();
    }

    ignoreMutation(mutation) {
      if (this.controls.some((el) => el.contains(mutation.target))) {
        return true;
      }
      return super.ignoreMutation(mutation);
    }
  };
}

// Native ProseMirror NodeView for two-column blocks with draggable center split grip.
export function columnsView(editable: boolean): NodeViewConstructor {
  return (initialNode, view, getPos) => {
    let current = initialNode;
    const dom = document.createElement("div");
    dom.className = "native-columns-wrap";

    const grid = document.createElement("div");
    grid.className = "native-columns";

    const applySplit = (value: number) => {
      const clamped = Math.min(70, Math.max(30, Math.round(value)));
      dom.style.setProperty("--left", clamped + "%");
      grid.style.setProperty("--left", clamped + "%");
    };
    applySplit(Number(current.attrs.split ?? 50));

    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "column-split-grip";
    grip.contentEditable = "false";
    grip.title = t("Drag to resize columns", "برای تغییر عرض ستون‌ها بکشید");
    grip.setAttribute("aria-label", grip.title);
    if (!editable) {
      grip.hidden = true;
    }

    grip.onpointerdown = (event) => {
      if (!editable || event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const rect = grid.getBoundingClientRect();
      if (rect.width < 120) {
        return;
      }
      let nextSplit = Number(current.attrs.split ?? 50);
      grip.setPointerCapture(event.pointerId);
      const onMove = (move: PointerEvent) => {
        const rtl = getComputedStyle(grid).direction === "rtl";
        const ratio = rtl
          ? ((rect.right - move.clientX) / rect.width) * 100
          : ((move.clientX - rect.left) / rect.width) * 100;
        nextSplit = Math.min(70, Math.max(30, Math.round(ratio)));
        applySplit(nextSplit);
      };
      const onUp = () => {
        grip.onpointermove = null;
        grip.onpointerup = null;
        const pos = getPos();
        if (
          !view.isDestroyed &&
          view.editable &&
          pos !== undefined &&
          view.state.doc.nodeAt(pos) === current &&
          nextSplit !== current.attrs.split
        ) {
          view.dispatch(
            view.state.tr.setNodeMarkup(pos, undefined, {
              ...current.attrs,
              split: nextSplit,
            }),
          );
        }
      };
      grip.onpointermove = onMove;
      grip.onpointerup = onUp;
    };

    dom.append(grid, grip);

    return {
      dom,
      contentDOM: grid,
      update(nextNode) {
        if (nextNode.type !== current.type) {
          return false;
        }
        current = nextNode;
        applySplit(Number(current.attrs.split ?? 50));
        return true;
      },
      stopEvent(event) {
        return grip.contains(event.target as Node);
      },
      ignoreMutation(mutation) {
        return grip.contains(mutation.target);
      },
    };
  };
}

function activeLinkRange(state) {
  const { $from, empty } = state.selection;
  if (!empty) {
    return null;
  }
  const linkMark = schema.marks.link.isInSet($from.marks());
  if (!linkMark) {
    return null;
  }
  const parent = $from.parent;
  // Formatting may split one link into several adjacent inline nodes.
  let index = $from.index();
  let start = $from.pos - $from.textOffset;
  let end = start;
  while (
    index < parent.childCount &&
    linkMark.isInSet(parent.child(index).marks)
  ) {
    end += parent.child(index++).nodeSize;
  }
  let previous = $from.index() - 1;
  while (previous >= 0 && linkMark.isInSet(parent.child(previous).marks)) {
    start -= parent.child(previous--).nodeSize;
  }
  return { mark: linkMark, from: start, to: end };
}

const SVG_NS = "http://www.w3.org/2000/svg";

const BUBBLE_ICONS: Record<string, string[]> = {
  chevron: ["M6 9l6 6 6-6"],
  bullet: [
    "M8 6h13",
    "M8 12h13",
    "M8 18h13",
    "M3 6h.01",
    "M3 12h.01",
    "M3 18h.01",
  ],
  ordered: [
    "M10 6h11",
    "M10 12h11",
    "M10 18h11",
    "M4 6h1v4",
    "M4 10h2",
    "M6 18H4c0-1 2-2 2-3s-1-1.5-2-1",
  ],
  task: [
    "M3 6l1.5 1.5L7 5",
    "M3 12l1.5 1.5L7 11",
    "M3 18l1.5 1.5L7 17",
    "M11 6h10",
    "M11 12h10",
    "M11 18h10",
  ],
  strong: ["M6 4h8a4 4 0 0 1 0 8H6z", "M6 12h9a4 4 0 0 1 0 8H6z"],
  em: ["M19 4h-9", "M14 20H5", "M15 4L9 20"],
  underline: ["M6 3v7a6 6 0 0 0 12 0V3", "M4 21h16"],
  strike: ["M16 4H9a3 3 0 0 0-2.83 4", "M14 12a4 4 0 0 1 0 8H6", "M4 12h16"],
  code: ["M16 18l6-6-6-6", "M8 6l-6 6 6 6"],
  color: ["M4 20h16", "M6 16l6-12 6 12", "M8 12h8"],
  link: ["M9 17H7A5 5 0 0 1 7 7h2", "M15 7h2a5 5 0 1 1 0 10h-2", "M8 12h8"],
  math: ["M3 12h3l3 9 4-18h8"],
  align: ["M3 6h18", "M3 12h12", "M3 18h16"],
  indent: ["M3 8l4 4-4 4", "M21 12H11", "M21 6H11", "M21 18H11"],
  outdent: ["M7 8l-4 4 4 4", "M21 12H11", "M21 6H11", "M21 18H11"],
};

function makeBubbleIcon(name: keyof typeof BUBBLE_ICONS) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of BUBBLE_ICONS[name]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

const TEXT_COLOR_SWATCHES = [
  "#6b7280",
  "#9a5b32",
  "#d97706",
  "#15803d",
  "#2563eb",
  "#7c3aed",
  "#dc2626",
];

const HIGHLIGHT_COLOR_SWATCHES = [
  "#e5e7eb",
  "#fde68a",
  "#fed7aa",
  "#bbf7d0",
  "#bfdbfe",
  "#e9d5ff",
  "#fecaca",
];

// Floating selection bubble toolbar + native inline link editor bar.
export function selectionOverlayPlugin(noteName: string) {
  return new Plugin({
    view(editorView) {
      const bubble = document.createElement("div");
      bubble.className = "selection-toolbar";
      bubble.setAttribute("role", "toolbar");
      bubble.setAttribute("aria-label", t("Text formatting", "قالب‌بندی متن"));
      bubble.hidden = true;
      bubble.onmousedown = (event) => {
        if (!(event.target as HTMLElement).closest('input[type="color"]')) {
          event.preventDefault();
        }
      };

      const addDivider = () => {
        const divider = document.createElement("span");
        divider.className = "selection-divider";
        divider.setAttribute("aria-hidden", "true");
        bubble.append(divider);
      };

      // 1. Turn into block type pill menu
      const turnIntoBtn = document.createElement("button");
      turnIntoBtn.type = "button";
      turnIntoBtn.className = "selection-turn-into";
      turnIntoBtn.setAttribute("aria-haspopup", "menu");
      turnIntoBtn.setAttribute("aria-expanded", "false");
      const turnIntoLabel = document.createElement("span");
      turnIntoBtn.append(turnIntoLabel, makeBubbleIcon("chevron"));
      turnIntoBtn.onclick = async () => {
        if (!editorView.editable || editorView.isDestroyed) {
          return;
        }
        closeColorPopover();
        const { state } = editorView;
        const listKind = activeListKind(state);
        const parent = state.selection.$from.parent;
        const headingLevel =
          parent.type.name === "heading" ? parent.attrs.level : 0;
        const topType =
          state.selection.$from.depth > 0
            ? state.selection.$from.node(1).type.name
            : "";
        const choice = await chooseAction(turnIntoBtn, [
          {
            value: "paragraph",
            label: "Normal text",
            selected:
              !listKind &&
              headingLevel === 0 &&
              parent.type.name === "paragraph" &&
              topType === "paragraph",
          },
          { value: "h1", label: "Heading 1", selected: headingLevel === 1 },
          { value: "h2", label: "Heading 2", selected: headingLevel === 2 },
          { value: "h3", label: "Heading 3", selected: headingLevel === 3 },
          {
            value: "list",
            label: "List",
            separatorBefore: true,
            selected: listKind === "bullet",
          },
          {
            value: "ordered",
            label: "Numbered list",
            selected: listKind === "ordered",
          },
          { value: "task", label: "Task", selected: listKind === "task" },
          {
            value: "quote",
            label: "Quote",
            separatorBefore: true,
            selected: topType === "blockquote",
          },
          {
            value: "callout",
            label: "Callout",
            selected:
              topType === "panel" &&
              Boolean(state.selection.$from.node(1).attrs.kind),
          },
          {
            value: "code",
            label: "Code",
            selected: parent.type.name === "code_block",
          },
        ]);
        if (choice && !editorView.isDestroyed && editorView.editable) {
          turnSelectionInto(editorView, choice);
        }
      };
      bubble.append(turnIntoBtn);

      // 2. Direct List toggles (single or multi-paragraph selection)
      addDivider();
      const listDefs: [ListKind, keyof typeof BUBBLE_ICONS, string][] = [
        ["bullet", "bullet", localize("List")],
        ["ordered", "ordered", localize("Numbered list")],
        ["task", "task", localize("Task")],
      ];
      const listButtons = listDefs.map(([kind, iconName, label]) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.title = label;
        btn.setAttribute("aria-label", label);
        btn.append(makeBubbleIcon(iconName));
        btn.onclick = () => {
          if (!editorView.editable || editorView.isDestroyed) {
            return;
          }
          closeColorPopover();
          toggleListSelection(editorView, kind);
        };
        bubble.append(btn);
        return { kind, btn };
      });

      const outdentBtn = document.createElement("button");
      outdentBtn.type = "button";
      outdentBtn.title = localize("Decrease indent");
      outdentBtn.setAttribute("aria-label", outdentBtn.title);
      outdentBtn.append(makeBubbleIcon("outdent"));
      outdentBtn.onclick = () => {
        if (!editorView.editable || editorView.isDestroyed) {
          return;
        }
        closeColorPopover();
        outdentSelection(editorView);
      };

      const indentBtn = document.createElement("button");
      indentBtn.type = "button";
      indentBtn.title = localize("Increase indent");
      indentBtn.setAttribute("aria-label", indentBtn.title);
      indentBtn.append(makeBubbleIcon("indent"));
      indentBtn.onclick = () => {
        if (!editorView.editable || editorView.isDestroyed) {
          return;
        }
        closeColorPopover();
        indentSelection(editorView);
      };
      bubble.append(outdentBtn, indentBtn);

      // 3. Inline text formatting marks
      addDivider();
      const formatDefs = [
        ["strong", "strong", localize("Bold")],
        ["em", "em", localize("Italic")],
        ["underline", "underline", localize("Underline")],
        ["strike", "strike", localize("Strike")],
        ["code", "code", localize("Code")],
      ] as const;

      const formatButtons = formatDefs.map(([markName, iconName, label]) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.title = label;
        btn.setAttribute("aria-label", label);
        btn.append(makeBubbleIcon(iconName));
        btn.onclick = () => {
          if (!editorView.editable || editorView.isDestroyed) {
            return;
          }
          closeColorPopover();
          toggleMark(schema.marks[markName])(
            editorView.state,
            editorView.dispatch,
          );
          editorView.focus();
        };
        bubble.append(btn);
        return { markName, btn };
      });

      // 4. Text color & Highlight popover
      addDivider();
      const colorBtn = document.createElement("button");
      colorBtn.type = "button";
      colorBtn.className = "selection-color-btn";
      colorBtn.title = t("Text color & highlight", "رنگ متن و پس‌زمینه");
      colorBtn.setAttribute("aria-label", colorBtn.title);
      colorBtn.setAttribute("aria-expanded", "false");
      colorBtn.append(makeBubbleIcon("color"));

      const colorPopover = document.createElement("div");
      colorPopover.className = "selection-color-popover";
      colorPopover.hidden = true;
      colorPopover.onmousedown = (event) => event.preventDefault();

      function applyPaintMark(highlight: boolean, color: string | null) {
        if (!editorView.editable || editorView.isDestroyed) {
          return;
        }
        const { state } = editorView;
        const { from, to } = state.selection;
        if (from === to) {
          return;
        }
        const tr = state.tr;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!node.isText) {
            return;
          }
          for (const mark of node.marks) {
            if (
              mark.type === schema.marks.paint &&
              Boolean(mark.attrs.highlight) === highlight
            ) {
              tr.removeMark(
                Math.max(from, pos),
                Math.min(to, pos + node.nodeSize),
                mark,
              );
            }
          }
        });
        if (color) {
          tr.addMark(from, to, schema.marks.paint.create({ highlight, color }));
        }
        editorView.dispatch(tr.scrollIntoView());
        editorView.focus();
      }

      const buildSwatchSection = (
        titleText: string,
        swatches: string[],
        highlight: boolean,
      ) => {
        const section = document.createElement("div");
        section.className = "selection-color-section";
        const label = document.createElement("div");
        label.className = "selection-color-label";
        label.textContent = titleText;
        const row = document.createElement("div");
        row.className = "selection-color-row";

        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "selection-swatch reset";
        resetBtn.title = localize("Default color");
        resetBtn.setAttribute("aria-label", resetBtn.title);
        resetBtn.textContent = "∅";
        resetBtn.onclick = () => {
          applyPaintMark(highlight, null);
          closeColorPopover();
        };
        row.append(resetBtn);

        for (const hex of swatches) {
          const swatch = document.createElement("button");
          swatch.type = "button";
          swatch.className =
            "selection-swatch" + (highlight ? " highlight" : "");
          swatch.style.setProperty("--swatch", hex);
          swatch.title = hex;
          swatch.setAttribute(
            "aria-label",
            (highlight ? localize("Highlight") : localize("Text color")) +
              " " +
              hex,
          );
          if (!highlight) {
            swatch.textContent = "A";
          }
          swatch.onclick = () => {
            applyPaintMark(highlight, hex);
            closeColorPopover();
          };
          row.append(swatch);
        }
        section.append(label, row);
        return section;
      };

      colorPopover.append(
        buildSwatchSection(localize("Text color"), TEXT_COLOR_SWATCHES, false),
        buildSwatchSection(
          localize("Highlight"),
          HIGHLIGHT_COLOR_SWATCHES,
          true,
        ),
      );

      function closeColorPopover() {
        colorPopover.hidden = true;
        colorBtn.setAttribute("aria-expanded", "false");
        if (colorPopover.isConnected) {
          colorPopover.remove();
        }
      }

      colorBtn.onclick = () => {
        if (!colorPopover.hidden) {
          closeColorPopover();
          return;
        }
        colorPopover.dir = t("ltr", "rtl");
        if (!colorPopover.isConnected) {
          document.body.append(colorPopover);
        }
        colorPopover.hidden = false;
        colorBtn.setAttribute("aria-expanded", "true");
        const rect = colorBtn.getBoundingClientRect();
        const width = colorPopover.offsetWidth || 230;
        const height = colorPopover.offsetHeight || 110;
        const margin = 8;
        colorPopover.style.left =
          Math.max(
            margin,
            Math.min(
              rect.left + rect.width / 2 - width / 2,
              window.innerWidth - width - margin,
            ),
          ) + "px";
        const below = rect.bottom + 6;
        colorPopover.style.top =
          (below + height <= window.innerHeight - margin
            ? below
            : Math.max(margin, rect.top - height - 6)) + "px";
      };
      bubble.append(colorBtn);

      // 5. Link & Inline formula
      addDivider();
      const linkBtn = document.createElement("button");
      linkBtn.type = "button";
      linkBtn.title = localize("Link");
      linkBtn.setAttribute("aria-label", linkBtn.title);
      linkBtn.append(makeBubbleIcon("link"));
      linkBtn.onclick = () => {
        if (!editorView.editable || editorView.isDestroyed) {
          return;
        }
        closeColorPopover();
        openInsertLinkBar(linkBtn);
      };

      const mathBtn = document.createElement("button");
      mathBtn.type = "button";
      mathBtn.title = localize("Inline formula");
      mathBtn.setAttribute("aria-label", mathBtn.title);
      mathBtn.append(makeBubbleIcon("math"));
      mathBtn.onclick = () => {
        if (!editorView.editable || editorView.isDestroyed) {
          return;
        }
        closeColorPopover();
        const selected = plainFormulaSelection(editorView.state)?.trim();
        if (selected) {
          editorView.dispatch(
            editorView.state.tr.replaceSelectionWith(
              schema.nodes.inline_component.create({
                kind: "Inline formula",
                value: selected,
              }),
            ),
          );
          editorView.focus();
        }
      };
      bubble.append(linkBtn, mathBtn);

      // 6. Alignment & RTL/LTR direction menu
      addDivider();
      const alignBtn = document.createElement("button");
      alignBtn.type = "button";
      alignBtn.className = "selection-align-btn";
      alignBtn.title = localize("Alignment & direction");
      alignBtn.setAttribute("aria-label", alignBtn.title);
      alignBtn.setAttribute("aria-haspopup", "menu");
      alignBtn.setAttribute("aria-expanded", "false");
      alignBtn.append(makeBubbleIcon("align"));
      alignBtn.onclick = async () => {
        if (!editorView.editable || editorView.isDestroyed) {
          return;
        }
        closeColorPopover();
        const { $from } = editorView.state.selection;
        const top = $from.depth > 0 ? $from.node(1) : null;
        const choice = await chooseAction(alignBtn, [
          {
            value: "align:left",
            label: "Left",
            selected: top?.attrs.alignment === "left",
          },
          {
            value: "align:center",
            label: "Center",
            selected: top?.attrs.alignment === "center",
          },
          {
            value: "align:right",
            label: "Right",
            selected: top?.attrs.alignment === "right",
          },
          {
            value: "dir:rtl",
            label: "Right to left",
            separatorBefore: true,
            selected: top?.attrs.direction === "rtl",
          },
          {
            value: "dir:ltr",
            label: "Left to right",
            selected: top?.attrs.direction === "ltr",
          },
          {
            value: "dir:auto",
            label: t("Auto direction", "جهت خودکار"),
            literal: true,
            selected: !top?.attrs.direction,
          },
        ]);
        if (!choice || editorView.isDestroyed || !editorView.editable) {
          return;
        }
        const [kind, val] = choice.split(":");
        applyBlockStyle(
          editorView,
          kind === "align" ? "alignment" : "direction",
          val === "auto" ? null : val,
        );
      };
      bubble.append(alignBtn);

      const linkBar = document.createElement("div");
      linkBar.className = "link-bar";
      linkBar.dir = t("ltr", "rtl");
      linkBar.hidden = true;

      const linkRow = document.createElement("div");
      linkRow.className = "link-bar-row";

      const linkInput = document.createElement("input");
      linkInput.dir = "ltr";
      linkInput.placeholder = t("URL or note", "نشانی یا یادداشت");
      linkInput.setAttribute("aria-label", linkInput.placeholder);

      const applyLinkBtn = document.createElement("button");
      applyLinkBtn.type = "button";
      applyLinkBtn.className = "primary";
      applyLinkBtn.textContent = t("Apply", "تأیید");
      applyLinkBtn.hidden = true;

      const openLinkBtn = document.createElement("button");
      openLinkBtn.type = "button";
      openLinkBtn.textContent = t("Open", "باز کردن");
      openLinkBtn.title = t("Open link", "باز کردن پیوند");

      const copyLinkBtn = document.createElement("button");
      copyLinkBtn.type = "button";
      copyLinkBtn.textContent = t("Copy", "کپی");

      const unlinkBtn = document.createElement("button");
      unlinkBtn.type = "button";
      unlinkBtn.className = "danger";
      unlinkBtn.textContent = t("Unlink", "حذف پیوند");

      const linkSuggestions = document.createElement("div");
      linkSuggestions.className = "link-bar-suggestions";
      linkSuggestions.hidden = true;

      linkRow.append(
        linkInput,
        applyLinkBtn,
        openLinkBtn,
        copyLinkBtn,
        unlinkBtn,
      );
      linkBar.append(linkRow, linkSuggestions);

      let unregisterLinkFlush: (() => void) | null = null;
      const showOverlay = (el: HTMLElement) => {
        if (!el.isConnected) {
          document.body.append(el);
        }
        el.hidden = false;
        if (el === linkBar && !unregisterLinkFlush) {
          unregisterLinkFlush = registerWidgetFlusher(editorView.dom, () => {
            if (!linkBar.hidden && (currentLink || insertTarget)) {
              applyLinkDestination();
            }
          });
        }
      };
      const hideOverlay = (el: HTMLElement) => {
        el.hidden = true;
        if (el === bubble) {
          closeColorPopover();
        }
        if (el === linkBar) {
          unregisterLinkFlush?.();
          unregisterLinkFlush = null;
        }
        if (el.isConnected) {
          el.remove();
        }
      };

      let currentLink: ReturnType<typeof activeLinkRange> = null;
      let insertTarget: { from: number; to: number } | null = null;

      function positionLinkBar(rect: {
        left: number;
        top: number;
        bottom: number;
      }) {
        showOverlay(linkBar);
        const width = linkBar.offsetWidth || 340;
        const height = linkBar.offsetHeight || 38;
        const margin = 8;
        linkBar.style.left =
          Math.max(
            margin,
            Math.min(rect.left, window.innerWidth - width - margin),
          ) + "px";
        const below = rect.bottom + 8;
        linkBar.style.top =
          (below + height <= window.innerHeight - margin
            ? below
            : Math.max(margin, rect.top - height - 8)) + "px";
      }

      function renderLinkSuggestions() {
        const query = linkInput.value.trim().toLowerCase();
        linkSuggestions.replaceChildren();
        if (!insertTarget || /^https?:/i.test(query)) {
          linkSuggestions.hidden = true;
          return;
        }
        const matches = get()
          .snapshot.entries.filter(
            (entry) =>
              !entry.directory && entry.name.toLowerCase().includes(query),
          )
          .slice(0, 6);
        for (const entry of matches) {
          const item = document.createElement("button");
          item.type = "button";
          item.className = "link-bar-suggestion";
          item.textContent = entry.name.replace(/\.md$/i, "");
          item.title = entry.name;
          item.onmousedown = (event) => event.preventDefault();
          item.onclick = () => {
            linkInput.value = entry.name;
            applyLinkDestination();
            editorView.focus();
          };
          linkSuggestions.append(item);
        }
        linkSuggestions.hidden = !linkSuggestions.children.length;
      }

      function openInsertLinkBar(anchor?: HTMLElement) {
        if (!editorView.editable || editorView.isDestroyed) {
          return;
        }
        const existing = activeLinkRange(editorView.state);
        if (existing) {
          insertTarget = null;
          currentLink = existing;
          applyLinkBtn.hidden = true;
          openLinkBtn.hidden = false;
          copyLinkBtn.hidden = false;
          unlinkBtn.hidden = false;
          linkSuggestions.hidden = true;
          linkInput.value = String(existing.mark.attrs.href ?? "");
          positionLinkBar(editorView.coordsAtPos(existing.from));
          linkInput.focus();
          linkInput.select();
          return;
        }
        const { from, to } = editorView.state.selection;
        insertTarget = { from, to };
        currentLink = null;
        applyLinkBtn.hidden = false;
        openLinkBtn.hidden = true;
        copyLinkBtn.hidden = true;
        unlinkBtn.hidden = true;
        linkInput.value = "";
        hideOverlay(bubble);
        const rect = anchor
          ? anchor.getBoundingClientRect()
          : editorView.coordsAtPos(from);
        positionLinkBar(rect);
        renderLinkSuggestions();
        linkInput.focus();
      }

      linkBarOpeners.set(editorView, openInsertLinkBar);

      function applyLinkDestination() {
        const nextHref = linkInput.value.trim();
        if (editorView.isDestroyed || !editorView.editable) {
          return;
        }
        if (insertTarget) {
          const target = insertTarget;
          insertTarget = null;
          linkSuggestions.hidden = true;
          hideOverlay(linkBar);
          if (!nextHref) {
            return;
          }
          const attrs = { href: nextHref, wiki: !/^https?:/i.test(nextHref) };
          if (target.from === target.to) {
            const linkNode = schema.text(nextHref.replace(/\.md$/i, ""), [
              schema.marks.link.create(attrs),
            ]);
            const $target = editorView.state.doc.resolve(target.from);
            if ($target.parent.inlineContent) {
              editorView.dispatch(
                editorView.state.tr.insert(target.from, linkNode),
              );
            } else {
              const paragraph = schema.nodes.paragraph.create(null, linkNode);
              const tr = editorView.state.tr.insert(target.from, paragraph);
              tr.setSelection(
                TextSelection.create(
                  tr.doc,
                  target.from + 1 + linkNode.nodeSize,
                ),
              );
              editorView.dispatch(tr);
            }
          } else {
            editorView.dispatch(
              editorView.state.tr.addMark(
                target.from,
                target.to,
                schema.marks.link.create(attrs),
              ),
            );
          }
          return;
        }
        if (!currentLink || !nextHref) {
          return;
        }
        if (nextHref === currentLink.mark.attrs.href) {
          return;
        }
        const { from, to } = currentLink;
        const wiki = !/^https?:/i.test(nextHref);
        const tr = editorView.state.tr
          .removeMark(from, to, schema.marks.link)
          .addMark(
            from,
            to,
            schema.marks.link.create({
              ...currentLink.mark.attrs,
              href: nextHref,
              wiki,
            }),
          );
        editorView.dispatch(tr);
      }

      linkInput.oninput = renderLinkSuggestions;
      linkInput.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          applyLinkDestination();
          editorView.focus();
        } else if (event.key === "Escape") {
          event.preventDefault();
          insertTarget = null;
          linkSuggestions.hidden = true;
          linkInput.value = currentLink?.mark.attrs.href ?? "";
          hideOverlay(linkBar);
          editorView.focus();
        }
      };
      linkInput.onblur = () => {
        if (insertTarget) {
          window.setTimeout(() => {
            if (insertTarget && !linkBar.contains(document.activeElement)) {
              insertTarget = null;
              linkSuggestions.hidden = true;
              hideOverlay(linkBar);
            }
          }, 80);
          return;
        }
        applyLinkDestination();
      };
      applyLinkBtn.onmousedown = (event) => event.preventDefault();
      applyLinkBtn.onclick = () => {
        applyLinkDestination();
        editorView.focus();
      };
      openLinkBtn.onmousedown = (event) => event.preventDefault();
      openLinkBtn.onclick = () => {
        const href = linkInput.value.trim() || currentLink?.mark.attrs.href;
        if (href) {
          follow(href, noteName).catch(notify);
        }
      };
      copyLinkBtn.onmousedown = (event) => event.preventDefault();
      copyLinkBtn.onclick = () => {
        const href = linkInput.value.trim() || currentLink?.mark.attrs.href;
        if (href) {
          navigator.clipboard.writeText(href).catch(notify);
        }
      };
      unlinkBtn.onmousedown = (event) => event.preventDefault();
      unlinkBtn.onclick = () => {
        if (!currentLink || editorView.isDestroyed || !editorView.editable) {
          return;
        }
        editorView.dispatch(
          editorView.state.tr.removeMark(
            currentLink.from,
            currentLink.to,
            schema.marks.link,
          ),
        );
        hideOverlay(linkBar);
        editorView.focus();
      };

      const scrollHost =
        editorView.dom.closest<HTMLElement>(".native-surface") ??
        editorView.dom.parentElement;

      function update(view: EditorView) {
        if (
          !view.editable ||
          view.isDestroyed ||
          !view.dom.isConnected ||
          document.querySelector(
            "dialog[open], .action-list:not([hidden]), .slash-menu",
          )
        ) {
          hideOverlay(bubble);
          if (!linkBar.contains(document.activeElement)) {
            hideOverlay(linkBar);
          }
          return;
        }
        const { state } = view;
        const { selection } = state;

        // Floating selection toolbar for non-empty text or Select-All selections.
        const showBubble =
          !selection.empty &&
          (selection instanceof TextSelection ||
            selection instanceof AllSelection) &&
          !selection.$from.parent.type.spec.code &&
          !isMarqueeActive(state) &&
          view.hasFocus();

        if (showBubble) {
          bubble.dir = t("ltr", "rtl");
          const blockLabel = activeBlockLabel(state);
          turnIntoLabel.textContent = blockLabel;
          turnIntoBtn.title = localize("Turn into") + " · " + blockLabel;
          turnIntoBtn.setAttribute("aria-label", turnIntoBtn.title);
          const currentList = activeListKind(state);
          for (const { kind, btn } of listButtons) {
            btn.setAttribute("aria-pressed", String(currentList === kind));
          }
          for (const { markName, btn } of formatButtons) {
            const active = state.doc.rangeHasMark(
              selection.from,
              selection.to,
              schema.marks[markName],
            );
            btn.setAttribute("aria-pressed", String(active));
          }
          mathBtn.hidden = plainFormulaSelection(state) === null;

          const coordFrom =
            selection instanceof AllSelection
              ? (Selection.findFrom(state.doc.resolve(0), 1, true)?.from ??
                selection.from)
              : selection.from;
          const coordTo =
            selection instanceof AllSelection
              ? (Selection.findFrom(
                  state.doc.resolve(state.doc.content.size),
                  -1,
                  true,
                )?.to ?? selection.to)
              : selection.to;
          const start = view.coordsAtPos(coordFrom);
          const end = view.coordsAtPos(coordTo);
          showOverlay(bubble);
          const surface = view.dom
            .closest(".native-surface")
            ?.getBoundingClientRect();
          const minLeft = (surface?.left ?? 0) + 8;
          const maxRight = (surface?.right ?? window.innerWidth) - 8;
          bubble.style.maxWidth = Math.max(1, maxRight - minLeft) + "px";
          bubble.style.flexWrap = "wrap";
          const width = bubble.offsetWidth || 360;
          const height = bubble.offsetHeight || 36;
          const midX = (start.left + end.right) / 2 - width / 2;
          const margin = 8;
          bubble.style.left =
            Math.max(minLeft, Math.min(midX, maxRight - width)) + "px";
          const topEdge = Math.min(start.top, end.top);
          const bottomEdge = Math.max(start.bottom, end.bottom);
          const above = topEdge - height - 8;
          const top =
            above >= margin
              ? above
              : Math.min(window.innerHeight - height - margin, bottomEdge + 8);
          bubble.style.top = Math.max(margin, top) + "px";
        } else {
          hideOverlay(bubble);
        }

        // Native inline link bar when caret sits inside a link mark.
        if (insertTarget && linkBar.contains(document.activeElement)) {
          return;
        }
        const link = activeLinkRange(state);
        if (
          link &&
          (view.hasFocus() || linkBar.contains(document.activeElement))
        ) {
          insertTarget = null;
          currentLink = link;
          applyLinkBtn.hidden = true;
          openLinkBtn.hidden = false;
          copyLinkBtn.hidden = false;
          unlinkBtn.hidden = false;
          linkSuggestions.hidden = true;
          if (document.activeElement !== linkInput) {
            linkInput.value = String(link.mark.attrs.href ?? "");
          }
          positionLinkBar(view.coordsAtPos(link.from));
        } else if (!linkBar.contains(document.activeElement)) {
          currentLink = null;
          insertTarget = null;
          linkSuggestions.hidden = true;
          hideOverlay(linkBar);
        }
      }

      const hideOnScroll = () => {
        hideOverlay(bubble);
        if (!linkBar.contains(document.activeElement)) {
          hideOverlay(linkBar);
        }
      };
      const hideOnBlur = (event: FocusEvent) => {
        const next = event.relatedTarget as Node | null;
        if (!next || (!bubble.contains(next) && !colorPopover.contains(next))) {
          hideOverlay(bubble);
        }
        if (!next || !linkBar.contains(next)) {
          hideOverlay(linkBar);
        }
      };
      const hideColorOnKey = (event: KeyboardEvent) => {
        if (event.key === "Escape" && !colorPopover.hidden) {
          closeColorPopover();
        }
      };
      const hideColorOnPointer = (event: PointerEvent) => {
        if (
          !colorPopover.hidden &&
          !colorPopover.contains(event.target as Node) &&
          !colorBtn.contains(event.target as Node)
        ) {
          closeColorPopover();
        }
      };
      scrollHost?.addEventListener("scroll", hideOnScroll, { passive: true });
      editorView.dom.addEventListener("blur", hideOnBlur);
      window.addEventListener("keydown", hideColorOnKey, true);
      window.addEventListener("pointerdown", hideColorOnPointer, true);

      return {
        update,
        destroy() {
          linkBarOpeners.delete(editorView);
          scrollHost?.removeEventListener("scroll", hideOnScroll);
          editorView.dom.removeEventListener("blur", hideOnBlur);
          window.removeEventListener("keydown", hideColorOnKey, true);
          window.removeEventListener("pointerdown", hideColorOnPointer, true);
          unregisterLinkFlush?.();
          unregisterLinkFlush = null;
          closeColorPopover();
          bubble.remove();
          linkBar.remove();
        },
      };
    },
  });
}

// Unified right-click context menu for ProseMirror text, links, and tables.
export async function openEditorContextMenu(
  view: EditorView,
  event: MouseEvent,
  noteName: string,
) {
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea, select, .spark-object, .database")) {
    return false;
  }
  event.preventDefault();
  const { state } = view;
  const editable = view.editable;
  const linkElement = target.closest<HTMLElement>("a[data-destination]");
  const inTable = editable && isInTable(state);

  const choices: ActionChoice[] = [];
  const correction = editable ? spellingCorrections(view, event) : undefined;
  if (correction) {
    correction.suggestions.forEach((word, index) => {
      choices.push({
        value: "spell:" + index,
        label: word,
        literal: true,
      });
    });
  }
  if (linkElement) {
    choices.push(
      {
        value: "open-link",
        label: "Open link",
        separatorBefore: choices.length > 0,
      },
      { value: "copy-link", label: "Copy link" },
    );
    if (editable) {
      choices.push({
        value: "unlink",
        label: t("Unlink", "حذف پیوند"),
        literal: true,
        danger: true,
      });
    }
  }

  if (inTable) {
    choices.push({
      value: "table-menu",
      label: "Table",
      separatorBefore: choices.length > 0,
      children: [
        {
          value: "tbl-add-row",
          label: "Add row",
          disabled: !addRowAfter(state),
        },
        {
          value: "tbl-add-col",
          label: "Add column",
          disabled: !addColumnAfter(state),
        },
        {
          value: "tbl-align-left",
          label: t("Align cell left", "چپ‌چین سلول"),
          literal: true,
          separatorBefore: true,
        },
        {
          value: "tbl-align-center",
          label: t("Center cell", "وسط‌چین سلول"),
          literal: true,
        },
        {
          value: "tbl-align-right",
          label: t("Align cell right", "راست‌چین سلول"),
          literal: true,
        },
        {
          value: "tbl-merge",
          label: t("Merge cells", "ادغام سلول‌ها"),
          literal: true,
          separatorBefore: true,
          disabled: !mergeCells(state),
        },
        {
          value: "tbl-split",
          label: t("Split cell", "تفکیک سلول"),
          literal: true,
          disabled: !splitCell(state),
        },
        {
          value: "tbl-del-row",
          label: t("Delete row", "حذف سطر"),
          literal: true,
          separatorBefore: true,
          danger: true,
          disabled: !deleteRow(state),
        },
        {
          value: "tbl-del-col",
          label: t("Delete column", "حذف ستون"),
          literal: true,
          danger: true,
          disabled: !deleteColumn(state),
        },
        {
          value: "tbl-del-table",
          label: t("Delete table", "حذف جدول"),
          literal: true,
          danger: true,
          disabled: !deleteTable(state),
        },
      ],
    });
  }

  const hasSelection = !state.selection.empty;
  choices.push(
    ...(editable
      ? [
          {
            value: "cut",
            label: "Cut",
            separatorBefore: choices.length > 0,
            disabled: !hasSelection,
          },
        ]
      : []),
    {
      value: "copy",
      label: "Copy",
      separatorBefore: !editable && choices.length > 0,
      disabled: !hasSelection,
    },
    ...(editable
      ? [
          { value: "paste", label: "Paste" },
          { value: "paste-plain", label: "Paste as plain text" },
        ]
      : []),
    { value: "select-all", label: "Select all", separatorBefore: true },
  );

  if (editable) {
    choices.push(
      {
        value: "turn-into-menu",
        label: t("Turn into", "تبدیل به"),
        literal: true,
        separatorBefore: true,
        children: [
          { value: "turn:paragraph", label: "Normal text" },
          { value: "turn:h1", label: "Heading 1" },
          { value: "turn:h2", label: "Heading 2" },
          { value: "turn:h3", label: "Heading 3" },
          { value: "turn:list", label: "List", separatorBefore: true },
          { value: "turn:ordered", label: "Numbered list" },
          { value: "turn:task", label: "Task" },
          { value: "turn:quote", label: "Quote", separatorBefore: true },
          { value: "turn:callout", label: "Callout" },
          { value: "turn:code", label: "Code" },
        ],
      },
      {
        value: "format-menu",
        label: "Format",
        children: [
          { value: "mark-strong", label: "Bold" },
          { value: "mark-em", label: "Italic" },
          { value: "mark-underline", label: "Underline" },
          { value: "mark-strike", label: "Strike" },
          { value: "mark-code", label: "Inline code" },
          {
            value: "indent-increase",
            label: "Increase indent",
            separatorBefore: true,
          },
          { value: "indent-decrease", label: "Decrease indent" },
        ],
      },
      { value: "insert-block", label: "Insert block" },
    );
  }

  const choice = await chooseAction(
    { x: event.clientX, y: event.clientY },
    choices,
  );
  if (!choice || view.isDestroyed) {
    return true;
  }

  const runTable = (cmd) => {
    cmd(view.state, view.dispatch);
    view.focus();
  };

  if (choice.startsWith("spell:") && correction) {
    const word = correction.suggestions[Number(choice.slice(6))];
    if (word) {
      correction.replace(word);
    }
    return true;
  }

  switch (choice) {
    case "open-link":
      if (linkElement?.dataset.destination) {
        await follow(linkElement.dataset.destination, noteName);
      }
      break;
    case "copy-link":
      if (linkElement?.dataset.destination) {
        await navigator.clipboard.writeText(linkElement.dataset.destination);
      }
      break;
    case "unlink": {
      const linkRange = activeLinkRange(view.state);
      if (linkRange) {
        view.dispatch(
          view.state.tr.removeMark(
            linkRange.from,
            linkRange.to,
            schema.marks.link,
          ),
        );
      }
      break;
    }
    case "cut":
      document.execCommand("cut");
      break;
    case "copy":
      document.execCommand("copy");
      break;
    case "paste": {
      if (!view.editable) {
        break;
      }
      let html = "";
      let text = "";
      let imageFile: File | null = null;
      if (typeof navigator.clipboard?.read === "function") {
        try {
          const items = await navigator.clipboard.read();
          for (const item of items) {
            const imgType = item.types.find((type) =>
              type.startsWith("image/"),
            );
            if (imgType && !imageFile) {
              const blob = await item.getType(imgType);
              imageFile = new File([blob], "clipboard.png", { type: imgType });
            }
            if (item.types.includes("text/html") && !html) {
              html = await (await item.getType("text/html")).text();
            }
            if (item.types.includes("text/plain") && !text) {
              text = await (await item.getType("text/plain")).text();
            }
          }
        } catch {
          // Fall back to readText below.
        }
      }
      if (imageFile) {
        await attach(view, imageFile, noteName);
        break;
      }
      if (
        !text &&
        !html &&
        typeof navigator.clipboard?.readText === "function"
      ) {
        text = await navigator.clipboard.readText();
      }
      const inCodeBlock = view.state.selection.$from.parent.type.spec.code;
      if (
        html &&
        /<table[\s>]/i.test(html) &&
        !inCodeBlock &&
        !isInTable(view.state)
      ) {
        const template = view.dom.ownerDocument.createElement("template");
        template.innerHTML = html;
        template.content
          .querySelectorAll("script,style,noscript,head,title")
          .forEach((el) => el.remove());
        const container = view.dom.ownerDocument.createElement("div");
        container.append(template.content);
        const parsed = ProseDOMParser.fromSchema(schema).parse(container);
        const tableNode =
          parsed.childCount === 1 &&
          parsed.firstChild.type === schema.nodes.table
            ? parsed.firstChild
            : null;
        if (tableNode) {
          insertNode(view, tableNode);
          break;
        }
        const slice = ProseDOMParser.fromSchema(schema).parseSlice(container);
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
        view.focus();
        break;
      }
      if (text && !inCodeBlock && !isInTable(view.state)) {
        const mdTable = clipboardTable("", text, view.dom.ownerDocument);
        if (mdTable) {
          const tableNode = importBlock(mdTable);
          if (tableNode.type === schema.nodes.table) {
            insertNode(view, tableNode);
            break;
          }
        }
      }
      if (text) {
        view.dispatch(view.state.tr.insertText(text));
        view.focus();
      }
      break;
    }
    case "paste-plain": {
      const text = await navigator.clipboard.readText();
      if (text && view.editable) {
        view.dispatch(view.state.tr.insertText(text));
        view.focus();
      }
      break;
    }
    case "select-all":
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, 0, view.state.doc.content.size),
        ),
      );
      view.focus();
      break;
    case "insert-block":
      await slash(view);
      break;
    case "indent-increase":
      indentSelection(view);
      break;
    case "indent-decrease":
      outdentSelection(view);
      break;
    case "tbl-add-row":
      runTable(addRowAfter);
      break;
    case "tbl-add-col":
      runTable(addColumnAfter);
      break;
    case "tbl-align-left":
      runTable(setCellAttr("align", "left"));
      break;
    case "tbl-align-center":
      runTable(setCellAttr("align", "center"));
      break;
    case "tbl-align-right":
      runTable(setCellAttr("align", "right"));
      break;
    case "tbl-merge":
      runTable(mergeCells);
      break;
    case "tbl-split":
      runTable(splitCell);
      break;
    case "tbl-del-row":
      runTable(deleteRow);
      break;
    case "tbl-del-col":
      runTable(deleteColumn);
      break;
    case "tbl-del-table":
      runTable(deleteTable);
      break;
    default:
      if (choice.startsWith("turn:")) {
        turnSelectionInto(view, choice.slice(5));
      } else if (choice.startsWith("mark-")) {
        const markName = choice.slice(5);
        toggleMark(schema.marks[markName])(view.state, view.dispatch);
        view.focus();
      }
  }
  return true;
}
