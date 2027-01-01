import React, { useState } from "react";
import { toggleMark, setBlockType } from "prosemirror-commands";
import { undo, redo } from "prosemirror-history";
import {
  addRowAfter,
  addColumnAfter,
  deleteRow,
  deleteColumn,
  deleteTable,
  mergeCells,
  splitCell,
  isInTable,
  setCellAttr,
} from "prosemirror-tables";
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Code,
  Link2,
  ImagePlus,
  Table2,
  Plus,
  Undo2,
  Redo2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  PilcrowLeft,
  PilcrowRight,
  Radical,
  Sigma,
  TextQuote,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Baseline,
  Highlighter,
  Palette,
  Columns2,
  Code2,
  List,
  ListOrdered,
  ListTodo,
  IndentIncrease,
  IndentDecrease,
} from "lucide-react";
import { localize } from "../../renderer/i18n";
import { chooseAction } from "../../renderer/menu";
import { notify, useShell, t } from "../../renderer/store";
import { schema } from "../../core/blockSchema.js";
import { codeLabel } from "../codeLanguages.js";
import { editors } from "./view";
import {
  activeBlockLabel,
  activeListKind,
  add,
  applyBlockStyle,
  indentSelection,
  outdentSelection,
  slash,
  toggleListSelection,
  turnSelectionInto,
  type ListKind,
} from "./commands";
import { pickCodeLanguage } from "./composer";
import { openLinkBar } from "./interactions";

// Measure the full strip independently of its viewport so revealing the
// navigation buttons cannot change the overflow decision.
function ToolbarStrip({ children }: { children: React.ReactNode }) {
  const host = React.useRef<HTMLDivElement>(null);
  const viewport = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({
    overflow: false,
    start: true,
    end: false,
  });
  function measure() {
    const bar = host.current;
    const scroller = viewport.current;
    if (!bar || !scroller) {
      return;
    }
    const width = scroller.firstElementChild.getBoundingClientRect().width;
    const style = getComputedStyle(bar);
    const available =
      bar.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    const offset = Math.abs(scroller.scrollLeft);
    setEdges({
      overflow: width > available + 1,
      start: offset < 1,
      end: offset + scroller.clientWidth >= width - 1,
    });
  }
  React.useLayoutEffect(() => {
    // A previous contextual action may have scrolled the strip to its end.
    // Re-anchor it when the pane resizes, unless a tool has keyboard focus.
    let lastWidth = host.current.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = host.current.clientWidth;
      if (
        width !== lastWidth &&
        !host.current.contains(document.activeElement)
      ) {
        viewport.current.scrollLeft = 0;
      }
      lastWidth = width;
      measure();
    });
    observer.observe(host.current);
    observer.observe(viewport.current);
    observer.observe(viewport.current.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, []);
  function step(direction: number) {
    const el = viewport.current;
    const sign = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({ left: sign * direction * Math.max(32, el.clientWidth - 32) });
  }
  return (
    <div
      ref={host}
      className="row toolbar"
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) {
          event.preventDefault();
        }
      }}
    >
      {edges.overflow && (
        <button
          className="toolbar-step"
          title={t("Previous tools", "ابزارهای قبلی")}
          disabled={edges.start}
          onClick={() => step(-1)}
        >
          <ChevronLeft />
        </button>
      )}
      <div
        className="toolbar-viewport"
        ref={viewport}
        onScroll={measure}
        data-start={edges.start}
        data-end={edges.end}
      >
        <div className="toolbar-strip">{children}</div>
      </div>
      {edges.overflow && (
        <button
          className="toolbar-step"
          title={t("More tools", "ابزارهای بیشتر")}
          disabled={edges.end}
          onClick={() => step(1)}
        >
          <ChevronRight />
        </button>
      )}
    </div>
  );
}

export function SharedToolbar() {
  const shell = useShell();
  const [paint, setPaint] = useState({
    text: "#6651d8",
    highlight: "#ffd670",
  });
  const view = editors.get(shell.active);
  if (
    !view ||
    view.isDestroyed ||
    !view.editable ||
    shell.surface ||
    shell.preferences.toolbar !== true
  ) {
    return null;
  }
  const { state } = view;
  const { $from } = state.selection;
  const topBlock = $from.depth > 0 ? $from.node(1) : null;
  const currentAlignment = topBlock?.attrs.alignment ?? null;
  const currentDirection = topBlock?.attrs.direction ?? null;
  const currentHeading =
    $from.parent.type.name === "heading" ? $from.parent.attrs.level : 0;
  const currentList = activeListKind(state);
  const headingLabel = activeBlockLabel(state);
  const canSetHeading =
    currentList !== null ||
    $from.parent.type.name === "paragraph" ||
    $from.parent.type.name === "heading" ||
    setBlockType(schema.nodes.heading, { level: 1 })(state) ||
    setBlockType(schema.nodes.paragraph)(state);

  const run = (command) => {
    if (view.isDestroyed || !view.editable) {
      return;
    }
    command(view.state, view.dispatch, view);
    view.focus();
  };
  const mark = (type, attrs = {}) => run(toggleMark(schema.marks[type], attrs));
  function style(key: string, value: unknown) {
    if (key === "alignment" || key === "direction") {
      applyBlockStyle(view, key, value as string | null);
      return;
    }
    if (!$from.depth) {
      return;
    }
    const node = $from.node(1);
    view.dispatch(
      state.tr.setNodeMarkup($from.before(1), undefined, {
        ...node.attrs,
        [key]: node.attrs[key] === value ? null : value,
      }),
    );
    view.focus();
  }

  const listButtons: [string, typeof List, ListKind][] = [
    ["List", List, "bullet"],
    ["Numbered list", ListOrdered, "ordered"],
    ["Task", ListTodo, "task"],
  ];

  const formatButtons = [
    ["Bold", Bold, "strong"],
    ["Italic", Italic, "em"],
    ["Underline", Underline, "underline"],
    ["Strike", Strikethrough, "strike"],
    ["Code", Code, "code"],
  ] as const;

  const insertActions = [
    [
      "Link",
      Link2,
      (trigger: HTMLButtonElement) => {
        openLinkBar(view, trigger);
      },
    ],
    ["Image / file", ImagePlus, () => add(view, "Image / file")],
    ["Table", Table2, () => add(view, "Table")],
    ["Inline formula", Radical, () => add(view, "Inline formula")],
    ["Formula", Sigma, () => add(view, "Formula")],
    ["Footnote", TextQuote, () => add(view, "Footnote")],
  ] as const;

  const layoutActions = [
    ["Left", AlignLeft, "alignment", "left"],
    ["Center", AlignCenter, "alignment", "center"],
    ["Right", AlignRight, "alignment", "right"],
    ["Left to right", PilcrowRight, "direction", "ltr"],
    ["Right to left", PilcrowLeft, "direction", "rtl"],
  ] as const;

  async function openHeadingMenu(trigger: HTMLButtonElement) {
    const choice = await chooseAction(trigger, [
      {
        value: "paragraph",
        label: "Normal text",
        selected: currentList === null && currentHeading === 0,
      },
      ...Array.from({ length: 6 }, (_, index) => ({
        value: "h" + (index + 1),
        label: "Heading " + (index + 1),
        selected: currentHeading === index + 1,
      })),
      {
        value: "list",
        label: "List",
        separatorBefore: true,
        selected: currentList === "bullet",
      },
      {
        value: "ordered",
        label: "Numbered list",
        selected: currentList === "ordered",
      },
      {
        value: "task",
        label: "Task",
        selected: currentList === "task",
      },
      {
        value: "quote",
        label: "Quote",
        separatorBefore: true,
        selected: topBlock?.type.name === "blockquote",
      },
      {
        value: "callout",
        label: "Callout",
        selected:
          topBlock?.type.name === "panel" && Boolean(topBlock.attrs.kind),
      },
      {
        value: "code",
        label: "Code",
        selected: $from.parent.type.name === "code_block",
      },
    ]);
    if (choice === null || view.isDestroyed || !view.editable) {
      return;
    }
    turnSelectionInto(view, choice);
  }

  async function openTableMenu(trigger: HTMLButtonElement) {
    const commands = {
      addRow: addRowAfter,
      addCol: addColumnAfter,
      merge: mergeCells,
      split: splitCell,
      alignLeft: setCellAttr("align", "left"),
      alignCenter: setCellAttr("align", "center"),
      alignRight: setCellAttr("align", "right"),
      delRow: deleteRow,
      delCol: deleteColumn,
      delTable: deleteTable,
    };
    const choice = await chooseAction(trigger, [
      {
        value: "addRow",
        label: t("Add row", "افزودن سطر"),
        literal: true,
        disabled: !commands.addRow(state),
      },
      {
        value: "addCol",
        label: t("Add column", "افزودن ستون"),
        literal: true,
        disabled: !commands.addCol(state),
      },
      {
        value: "merge",
        label: t("Merge cells", "ادغام سلول‌ها"),
        literal: true,
        separatorBefore: true,
        disabled: !commands.merge(state),
      },
      {
        value: "split",
        label: t("Split cell", "تفکیک سلول"),
        literal: true,
        disabled: !commands.split(state),
      },
      {
        value: "alignLeft",
        label: t("Align cell left", "چپ‌چین سلول"),
        literal: true,
        separatorBefore: true,
        disabled: !commands.alignLeft(state),
      },
      {
        value: "alignCenter",
        label: t("Center cell", "وسط‌چین سلول"),
        literal: true,
        disabled: !commands.alignCenter(state),
      },
      {
        value: "alignRight",
        label: t("Align cell right", "راست‌چین سلول"),
        literal: true,
        disabled: !commands.alignRight(state),
      },
      {
        value: "delRow",
        label: t("Delete row", "حذف سطر"),
        literal: true,
        separatorBefore: true,
        danger: true,
        disabled: !commands.delRow(state),
      },
      {
        value: "delCol",
        label: t("Delete column", "حذف ستون"),
        literal: true,
        danger: true,
        disabled: !commands.delCol(state),
      },
      {
        value: "delTable",
        label: t("Delete table", "حذف جدول"),
        literal: true,
        danger: true,
        disabled: !commands.delTable(state),
      },
    ]);
    if (choice && Object.hasOwn(commands, choice)) {
      run(commands[choice]);
    }
  }

  return (
    <ToolbarStrip>
      <button
        className="toolbar-icon"
        title={localize("Insert block")}
        aria-label={localize("Insert block")}
        onClick={(event) => slash(view, event.currentTarget).catch(notify)}
      >
        <Plus />
      </button>
      <button
        className="heading-menu"
        title={localize("Heading") + " · " + headingLabel}
        aria-label={localize("Heading") + " · " + headingLabel}
        aria-haspopup="menu"
        aria-expanded={false}
        disabled={!canSetHeading}
        onClick={(event) => openHeadingMenu(event.currentTarget).catch(notify)}
      >
        <span>{headingLabel}</span>
        <ChevronDown aria-hidden="true" />
      </button>

      {listButtons.map(([label, Icon, kind], index) => (
        <button
          key={kind}
          className={"toolbar-icon" + (index === 0 ? " group-start" : "")}
          title={localize(label)}
          aria-label={localize(label)}
          aria-pressed={currentList === kind}
          onClick={() => toggleListSelection(view, kind)}
        >
          <Icon />
        </button>
      ))}

      <button
        className="toolbar-icon"
        title={localize("Decrease indent")}
        aria-label={localize("Decrease indent")}
        onClick={() => outdentSelection(view)}
      >
        <IndentDecrease />
      </button>
      <button
        className="toolbar-icon"
        title={localize("Increase indent")}
        aria-label={localize("Increase indent")}
        onClick={() => indentSelection(view)}
      >
        <IndentIncrease />
      </button>

      {formatButtons.map(([label, Icon, name], index) => (
        <button
          key={name}
          className={"toolbar-icon" + (index === 0 ? " group-start" : "")}
          title={localize(label)}
          aria-label={localize(label)}
          aria-pressed={
            !!schema.marks[name].isInSet(state.storedMarks ?? $from.marks())
          }
          onClick={() => mark(name)}
        >
          <Icon />
        </button>
      ))}

      {([false, true] as const).map((highlight) => {
        const key = highlight ? "highlight" : "text";
        const label = localize(highlight ? "Highlight" : "Text color");
        return (
          <label key={key} className="paint-tool" title={label}>
            {highlight ? <Highlighter /> : <Baseline />}
            <span
              className="paint-swatch"
              style={{ backgroundColor: paint[key] }}
              aria-hidden="true"
            />
            <input
              type="color"
              aria-label={label}
              value={paint[key]}
              onChange={(event) => {
                const color = event.target.value;
                setPaint((previous) => ({ ...previous, [key]: color }));
                mark("paint", { highlight, color });
              }}
            />
          </label>
        );
      })}

      {insertActions.map(([label, Icon, action], index) => (
        <button
          key={label}
          className={"toolbar-icon" + (index === 0 ? " group-start" : "")}
          title={localize(label)}
          aria-label={localize(label)}
          onClick={(event) =>
            Promise.resolve(action(event.currentTarget)).catch(notify)
          }
        >
          <Icon />
        </button>
      ))}

      {layoutActions.map(([label, Icon, attr, value], index) => {
        const pressed =
          attr === "alignment"
            ? currentAlignment === value
            : currentDirection === value;
        return (
          <button
            key={label}
            className={"toolbar-icon" + (index === 0 ? " group-start" : "")}
            title={localize(label)}
            aria-label={localize(label)}
            aria-pressed={pressed}
            onClick={() => style(attr, value)}
          >
            <Icon />
          </button>
        );
      })}

      <button
        className="toolbar-icon group-start"
        title={localize("Undo")}
        aria-label={localize("Undo")}
        disabled={!undo(state)}
        onClick={() => run(undo)}
      >
        <Undo2 />
      </button>
      <button
        className="toolbar-icon"
        title={localize("Redo")}
        aria-label={localize("Redo")}
        disabled={!redo(state)}
        onClick={() => run(redo)}
      >
        <Redo2 />
      </button>

      {topBlock?.type.name === "columns" && (
        <button
          className="toolbar-pill group-start"
          aria-haspopup="menu"
          aria-expanded={false}
          title={t("First column", "ستون اول")}
          onClick={async (event) => {
            const value = await chooseAction(
              event.currentTarget,
              [30, 40, 50, 60, 70].map((ratio) => ({
                value: String(ratio),
                label: ratio + "% / " + (100 - ratio) + "%",
                literal: true,
                selected: topBlock.attrs.split === ratio,
              })),
            );
            if (value) {
              style("split", Number(value));
            }
          }}
        >
          <Columns2 />
          <span>{topBlock.attrs.split}%</span>
          <ChevronDown />
        </button>
      )}

      {topBlock?.type.name === "panel" && (
        <label
          className="paint-tool group-start"
          title={t("Panel accent", "رنگ کادر")}
        >
          <Palette />
          <span
            className="paint-swatch"
            style={{ backgroundColor: topBlock.attrs.accent }}
            aria-hidden="true"
          />
          <input
            type="color"
            aria-label={t("Panel accent", "رنگ کادر")}
            value={topBlock.attrs.accent}
            onChange={(event) => style("accent", event.target.value)}
          />
        </label>
      )}

      {$from.parent.type.name === "code_block" && (
        <button
          className="toolbar-pill group-start"
          onClick={async (event) => {
            const language = await pickCodeLanguage(
              view,
              event.currentTarget,
              $from.parent.attrs.language ?? "",
            );
            if (
              language !== null &&
              !view.isDestroyed &&
              view.state.doc === state.doc
            ) {
              view.dispatch(
                view.state.tr.setNodeMarkup($from.before(), undefined, {
                  ...$from.parent.attrs,
                  language: language.replace(/[^a-zA-Z0-9_+#.-]/g, ""),
                }),
              );
              view.focus();
            }
          }}
        >
          <Code2 />
          <span>
            {codeLabel($from.parent.attrs.language ?? "") ||
              $from.parent.attrs.language ||
              t("Code language", "زبان کد")}
          </span>
        </button>
      )}

      {isInTable(state) && (
        <button
          className="toolbar-pill group-start"
          aria-haspopup="menu"
          aria-expanded={false}
          title={t("Table actions", "عملیات جدول")}
          onClick={(event) => openTableMenu(event.currentTarget).catch(notify)}
        >
          <Table2 />
          <span>{t("Edit table", "ویرایش جدول")}</span>
          <ChevronDown />
        </button>
      )}
    </ToolbarStrip>
  );
}
