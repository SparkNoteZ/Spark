import { decorateCode } from "./syntax";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { EditorState, TextSelection, Selection } from "prosemirror-state";
import { ReplaceStep } from "prosemirror-transform";
import {
  EditorView,
  DecorationSet,
  Decoration,
  type NodeViewConstructor,
} from "prosemirror-view";
import { baseKeymap, toggleMark } from "prosemirror-commands";
import { closeHistory, history, undo, redo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { splitListItem, liftListItem } from "prosemirror-schema-list";
import {
  tableEditing,
  goToNextCell,
  columnResizing,
  isInTable,
} from "prosemirror-tables";
import { blocks } from "../../core/markdown.js";
import { direction } from "../../core/bidi.js";
import { renderBlock } from "../../core/render";
import { project } from "../../core/document.js";
import { richText } from "../../core/richText.js";
import {
  edit,
  fallbackDirection,
  get,
  t,
  follow,
  refresh,
  notify,
  type Note,
} from "../../renderer/store";
import { beginReorder } from "./reorder";
import { showJump, withJumpCue } from "./jump";
import { wireImage } from "../media";
import { objectBlock } from "../objectBlock";
import { codeLabel } from "../codeLanguages.js";
import { clipboardTable } from "../tableClipboard";
import {
  acceptWidgetUpdate,
  composeBlock,
  isComposerOpenFor,
  pickCodeLanguage,
  type ComposerKind,
} from "./composer";
import { BlockSession, importBlock } from "../../core/blockSession.js";
import { schema } from "../../core/blockSchema.js";
import {
  arrange,
  attach,
  backspaceAfterList,
  backspaceOutdent,
  current,
  enterIndentedBlock,
  identities,
  indentCommand,
  insertNode,
  isLockedFrontmatter,
  menu,
  outdentCommand,
  pendingAutoEdit,
  pendingAutoEditIds,
  plainFormulaSelection,
  readIndent,
  selectionHasInlineAtom,
  slash,
  add,
} from "./commands";
import { spellingPlugin } from "./spelling";
import {
  panelView,
  renderYamlProperties,
  mountInPlaceInlineMath,
  mountInPlaceDisplayMath,
  renderInPlaceFootnote,
  mountInPlaceMermaid,
  mountInPlaceHtml,
  mountInPlaceEmbed,
  renderInPlaceLinkDef,
} from "./nativeWidgets";
import {
  columnsView,
  createSparkTableView,
  selectionOverlayPlugin,
  openEditorContextMenu,
} from "./interactions";
import {
  GapCursor,
  arrowHorizontal,
  arrowVertical,
  backspaceFromGap,
  blockNavigationPlugin,
  deleteFromGap,
  exitBlockBelow,
  insertParagraphAfterSelectedBlock,
  insertParagraphAtGap,
  insertParagraphBeforeSelectedBlock,
  insertTextAtGap,
  selectionAfterBlock,
  selectionAtDocumentEnd,
} from "./blockNavigation";
import {
  createMoveBlockRangeTransaction,
  createReplaceBlockRangeTransaction,
  isMarqueeActive,
  marqueeSelectionPlugin,
} from "./marquee";

const sessions = new WeakMap<
  Note,
  { state: EditorState; session: BlockSession; model: Note["nativeDocument"] }
>();
export const editors = new Map<string, EditorView>();

function resolveDirection(explicit: unknown, text: string, fallback: string) {
  if (explicit === "rtl" || explicit === "ltr") {
    return explicit;
  }
  return direction(text, fallback);
}

// Inline image tokens render as inline-block frames rather than block splits,
// so standalone image alignment must apply to the enclosing paragraph container.
function standaloneImageAlign(node: ProseMirrorNode): string | null {
  if (
    node.type.name === "paragraph" &&
    node.childCount === 1 &&
    node.firstChild?.type.name === "image" &&
    ["left", "center", "right"].includes(node.firstChild.attrs.align)
  ) {
    return node.firstChild.attrs.align;
  }
  return null;
}

function controls(
  state: EditorState,
  editable: boolean,
  current: () => EditorView,
) {
  const decorations = [];
  const defaultDir = fallbackDirection();
  const activeIndex = state.selection.$from.depth
    ? state.selection.$from.index(0)
    : -1;
  state.doc.forEach((node, pos, index) => {
    const attrs = node.attrs;
    const locked = isLockedFrontmatter(state.doc, index);
    const isCode = node.type.name === "code_block";
    const showEmptyHint =
      editable &&
      !locked &&
      node.type === schema.nodes.paragraph &&
      !node.content.size;
    const alignment = isCode
      ? "left"
      : ["center", "left", "right"].includes(attrs.alignment)
        ? attrs.alignment
        : (standaloneImageAlign(node) ?? "start");
    const blockDir = isCode
      ? "ltr"
      : resolveDirection(attrs.direction, node.textContent, defaultDir);
    const indent = readIndent(node);
    const style =
      "text-align:" +
      alignment +
      (indent > 0 ? ";--block-indent:" + indent : "");
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        "data-block-id": attrs.id,
        "data-block-type": node.type.name,
        ...(index === activeIndex ? { class: "active-block" } : {}),
        ...(locked ? { "data-block-fixed": "true" } : {}),
        ...(showEmptyHint
          ? {
              "data-empty-hint":
                get().preferences.slash === false
                  ? t("Start typing…", "شروع به تایپ کنید…")
                  : t(
                      "Start typing or press / for blocks…",
                      "شروع به تایپ کنید یا برای انتخاب بلوک / بزنید…",
                    ),
            }
          : {}),
        ...(indent > 0 ? { "data-indent": String(indent) } : {}),
        ...(isCode && attrs.language
          ? { "data-language": String(attrs.language) }
          : {}),
        dir: blockDir,
        style,
      }),
    );
    if (!editable || locked) {
      return;
    }
    decorations.push(
      Decoration.widget(
        pos,
        (view) => {
          const button = document.createElement("button");
          button.className = "block-handle";
          button.type = "button";
          button.title =
            node.type === schema.nodes.table
              ? t(
                  "Table menu · Drag to move",
                  "منوی جدول · برای جابه‌جایی بکشید",
                )
              : t(
                  "Block menu · Drag to move",
                  "منوی بلوک · برای جابه‌جایی بکشید",
                );
          button.setAttribute("aria-label", button.title);
          button.textContent = "⠿";
          button.onclick = () => menu(view, button, index).catch(notify);
          button.onpointerdown = (event) => {
            const blocks = Array.from(
              view.dom.querySelectorAll<HTMLElement>(
                ":scope > [data-block-id]:not([data-block-fixed])",
              ),
            );
            const first = view.state.doc.childCount - blocks.length;
            const items = blocks.map((block) => {
              const parts = [block];
              const handle = block.previousElementSibling;
              if (
                handle instanceof HTMLElement &&
                handle.matches(".block-handle")
              ) {
                parts.push(handle);
              }
              return { bounds: block.getBoundingClientRect(), parts };
            });
            beginReorder(
              event,
              view,
              items,
              index - first,
              false,
              view.dom.closest(".native-surface"),
              (to) => arrange(view, index, "move", to + first),
            );
          };
          return button;
        },
        {
          key: node.type.name + ":" + attrs.id + ":" + index,
          side: -1,
          stopEvent: () => true,
        },
      ),
    );
  });
  state.doc.descendants((node, pos, parent) => {
    if (node.type.name === "code_block") {
      decorateCode(node, pos, decorations, current);
    }
    if (parent && parent !== state.doc) {
      if (node.type.name === "code_block") {
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            dir: "ltr",
            style: "text-align:left",
            ...(node.attrs.language
              ? { "data-language": String(node.attrs.language) }
              : {}),
          }),
        );
      } else if (
        [
          "list_item",
          "table_cell",
          "table_header",
          "paragraph",
          "heading",
          "blockquote",
          "bullet_list",
          "ordered_list",
        ].includes(node.type.name)
      ) {
        const explicit = node.attrs?.direction;
        const parentDir =
          parent.attrs?.direction === "rtl" || parent.attrs?.direction === "ltr"
            ? parent.attrs.direction
            : defaultDir;
        const blockAlign = ["center", "left", "right"].includes(
          node.attrs?.alignment,
        )
          ? node.attrs.alignment
          : standaloneImageAlign(node);
        const indent = readIndent(node);
        const styleParts: string[] = [];
        if (blockAlign) {
          styleParts.push("text-align:" + blockAlign);
        }
        if (indent > 0) {
          styleParts.push("--block-indent:" + indent);
        }
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            dir: resolveDirection(explicit, node.textContent, parentDir),
            ...(indent > 0 ? { "data-indent": String(indent) } : {}),
            ...(styleParts.length ? { style: styleParts.join(";") } : {}),
          }),
        );
      }
    }
    if (
      node.type.name === "list_item" &&
      typeof node.attrs.checked === "boolean"
    ) {
      decorations.push(
        Decoration.widget(
          pos + 1,
          (view) => {
            const input = document.createElement("input");
            input.type = "checkbox";
            input.className = "task-toggle";
            input.checked = node.attrs.checked;
            input.disabled = !editable;
            input.onmousedown = (event) => event.preventDefault();
            input.onchange = () => {
              view.dispatch(
                view.state.tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  checked: input.checked,
                }),
              );
              view.focus();
            };
            return input;
          },
          { stopEvent: () => true },
        ),
      );
    }
  });
  return DecorationSet.create(state.doc, decorations);
}

function codeBlockView(note: Note): NodeViewConstructor {
  return (initialNode, view, getPos) => {
    let current = initialNode;
    const editable = note.mode === "Live";
    const dom = document.createElement("div");
    dom.className = "code-block-card";

    const header = document.createElement("div");
    header.className = "code-block-header";
    header.contentEditable = "false";

    const langButton = document.createElement("button");
    langButton.type = "button";
    langButton.className = "code-language";
    langButton.title = t("Code language", "زبان کد");
    langButton.disabled = !editable;
    langButton.onmousedown = (event) => event.preventDefault();

    const updateLabel = (lang: string) => {
      langButton.textContent =
        codeLabel(lang) || lang || t("Plain text", "متن ساده");
    };
    updateLabel(current.attrs.language ?? "");

    langButton.onclick = async (event) => {
      event.stopPropagation();
      if (!editable || view.isDestroyed) {
        return;
      }
      const pos = getPos();
      if (pos === undefined) {
        return;
      }
      const chosen = await pickCodeLanguage(
        view,
        langButton,
        current.attrs.language ?? "",
      );
      if (
        chosen === null ||
        view.isDestroyed ||
        !view.editable ||
        view.state.doc.nodeAt(pos) !== current
      ) {
        return;
      }
      view.dispatch(
        view.state.tr.setNodeMarkup(pos, undefined, {
          ...current.attrs,
          language: chosen,
        }),
      );
      view.focus();
    };

    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "code-copy";
    copyButton.textContent = t("Copy", "کپی");
    copyButton.onmousedown = (event) => event.preventDefault();
    copyButton.onclick = async (event) => {
      event.stopPropagation();
      await navigator.clipboard.writeText(current.textContent);
      copyButton.textContent = t("Copied", "کپی شد");
      window.setTimeout(() => {
        copyButton.textContent = t("Copy", "کپی");
      }, 1400);
    };

    header.append(langButton, copyButton);
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    pre.append(code);
    dom.append(header, pre);

    return {
      dom,
      contentDOM: code,
      update(nextNode) {
        if (nextNode.type !== current.type) {
          return false;
        }
        current = nextNode;
        updateLabel(current.attrs.language ?? "");
        return true;
      },
      stopEvent(event) {
        return header.contains(event.target as Node);
      },
      ignoreMutation(mutation) {
        return header.contains(mutation.target);
      },
    };
  };
}

function focusFootnoteById(view: EditorView, id: string) {
  if (view.isDestroyed) {
    return;
  }
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(id)
      : id.replace(/["\\]/g, "\\$&");
  const def = view.dom.querySelector<HTMLElement>(
    `.native-footnote[data-definition="${escaped}"]`,
  );
  if (!def) {
    return;
  }
  def.scrollIntoView({ behavior: "smooth", block: "center" });
  const input = def.querySelector<HTMLTextAreaElement>(".fn-inline-input");
  if (input && !input.disabled) {
    requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }
}

function footnoteBadgeNumber(source: string, footId: string) {
  const seen: string[] = [];
  for (const match of source.matchAll(/\[\^([^\]]+)\]/g)) {
    const id = match[1];
    if (!seen.includes(id)) {
      seen.push(id);
    }
  }
  const idx = seen.indexOf(footId);
  return idx >= 0 ? String(idx + 1) : footId;
}

function detectEditableSpec(
  node,
  source: string,
): {
  kind: ComposerKind;
  initial: string;
  singleClick: boolean;
  customTitle?: string;
  buildUpdate: (value: string) => Record<string, unknown>;
} | null {
  if (node.attrs.kind === "Inline formula") {
    return {
      kind: "inline",
      initial: String(node.attrs.value ?? ""),
      singleClick: true,
      buildUpdate: (value) => ({ value }),
    };
  }
  if (node.attrs.kind === "Formula") {
    return {
      kind: "math",
      initial: String(node.attrs.value ?? ""),
      singleClick: true,
      buildUpdate: (value) => ({ value }),
    };
  }
  if (node.attrs.kind === "Diagram") {
    return {
      kind: "diagram",
      initial: String(node.attrs.value ?? ""),
      singleClick: false,
      buildUpdate: (value) => ({ value }),
    };
  }
  if (node.attrs.kind === "HTML") {
    return {
      kind: "html",
      initial: String(node.attrs.value ?? ""),
      singleClick: false,
      buildUpdate: (value) => ({ value }),
    };
  }
  if (node.attrs.kind === "Embed") {
    return {
      kind: "embed",
      initial: String(node.attrs.value ?? ""),
      singleClick: false,
      buildUpdate: (value) => ({ value }),
    };
  }
  if (node.type.name === "token" && typeof node.attrs.source === "string") {
    const trimmed = node.attrs.source.trim();
    if (/^\[\^[^\]]+\]$/.test(trimmed)) {
      return null;
    }
    const mathMatch = /^(\$\$?)([\s\S]+?)\1$/.exec(trimmed);
    if (mathMatch) {
      const marker = mathMatch[1];
      return {
        kind: "inline",
        initial: mathMatch[2].trim(),
        singleClick: true,
        buildUpdate: (value) => ({ source: marker + value + marker }),
      };
    }
  }
  if (node.type.name === "special" && typeof node.attrs.source === "string") {
    const trimmed = node.attrs.source.trim();
    if (/^(?:```|~~~)[ \t]*spark-(?:db|query|object)\b/i.test(trimmed)) {
      return null;
    }
    const displayMatch = /^(\$\$+)[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*\1$/.exec(
      trimmed,
    );
    if (displayMatch) {
      const marker = displayMatch[1];
      return {
        kind: "math",
        initial: displayMatch[2].trim(),
        singleClick: true,
        buildUpdate: (value) => ({
          source: marker + "\n" + value + "\n" + marker,
        }),
      };
    }
    const footMatch = /^\[\^([^\]]+)\]:[ \t]*([\s\S]*)$/.exec(trimmed);
    if (footMatch) {
      const footId = footMatch[1];
      return {
        kind: "foot",
        initial: footMatch[2].replace(/\n    /g, "\n"),
        singleClick: true,
        buildUpdate: (value) => ({
          source: /^\[\^[^\]]+\]:/.test(value)
            ? value
            : "[^" + footId + "]: " + value.replaceAll("\n", "\n    "),
        }),
      };
    }
    if (/^>\s*\[!/.test(trimmed)) {
      return {
        kind: "callout",
        initial: node.attrs.source,
        singleClick: false,
        buildUpdate: (value) => ({ source: value }),
      };
    }
    if (/^(?:```|~~~)\s*mermaid\b/i.test(trimmed)) {
      const body = trimmed
        .replace(/^(?:```|~~~)[^\n]*\r?\n/, "")
        .replace(/\r?\n(?:```|~~~)\s*$/, "");
      return {
        kind: "diagram",
        initial: body,
        singleClick: false,
        buildUpdate: (value) => ({ source: "```mermaid\n" + value + "\n```" }),
      };
    }
    return {
      kind: "block",
      initial: node.attrs.source,
      singleClick: false,
      buildUpdate: (value) => ({ source: value }),
    };
  }
  if (typeof node.attrs.value === "string") {
    return {
      kind: "block",
      initial: node.attrs.value,
      singleClick: false,
      customTitle: node.attrs.kind,
      buildUpdate: (value) => ({ value }),
    };
  }
  if (node.attrs.source) {
    return {
      kind: "block",
      initial: source,
      singleClick: false,
      buildUpdate: (value) => ({ source: value }),
    };
  }
  return null;
}

function widget(note: Note): NodeViewConstructor {
  return (node, view, getPos) => {
    const dom = document.createElement(node.isInline ? "span" : "div");
    dom.className = node.isInline ? "spark-token" : "spark-widget";
    dom.contentEditable = "false";
    const editable = note.mode === "Live";
    const cleanups: (() => void)[] = [];
    let destroyed = false;
    function addCleanup(fn?: (() => void) | void) {
      if (!fn) {
        return;
      }
      if (destroyed) {
        fn();
      } else {
        cleanups.push(fn);
      }
    }
    function moveAfterNode() {
      const pos = getPos();
      if (view.isDestroyed || !view.editable || pos === undefined) {
        return;
      }
      const currentNode = view.state.doc.nodeAt(pos);
      if (!currentNode) {
        return;
      }
      const nextSelection = selectionAfterBlock(
        view.state.doc,
        pos + currentNode.nodeSize,
      );
      view.dispatch(view.state.tr.setSelection(nextSelection).scrollIntoView());
      if (
        view.dom.isConnected &&
        get().active === note.name &&
        !get().switching
      ) {
        view.focus();
      }
    }
    function update(attrs, options?: { moveAfter?: boolean }) {
      const pos = getPos();
      if (
        view.isDestroyed ||
        !view.editable ||
        pos === undefined ||
        view.state.doc.nodeAt(pos) !== node
      ) {
        return;
      }
      const tr = view.state.tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        ...attrs,
      });
      if (options?.moveAfter) {
        tr.setSelection(
          selectionAfterBlock(tr.doc, pos + node.nodeSize),
        ).scrollIntoView();
      } else if (view.hasFocus()) {
        // Preserve a native caret move that Chromium has not yet flushed via selectionchange.
        const liveSelection =
          view.dom.ownerDocument.defaultView?.getSelection();
        if (
          liveSelection?.anchorNode &&
          liveSelection.focusNode &&
          view.dom.contains(liveSelection.anchorNode) &&
          view.dom.contains(liveSelection.focusNode) &&
          !dom.contains(liveSelection.anchorNode) &&
          !dom.contains(liveSelection.focusNode)
        ) {
          try {
            const anchor = view.posAtDOM(
              liveSelection.anchorNode,
              liveSelection.anchorOffset,
            );
            const head = view.posAtDOM(
              liveSelection.focusNode,
              liveSelection.focusOffset,
            );
            const synced = TextSelection.create(
              tr.doc,
              tr.mapping.map(anchor),
              tr.mapping.map(head),
            );
            if (!synced.eq(tr.selection)) {
              tr.setSelection(synced);
            }
          } catch {
            // Keep the existing ProseMirror selection if DOM offsets are mid-transition.
          }
        }
      }
      view.dispatch(tr);
      acceptWidgetUpdate(view, tr, pos, dom);
      // Replacing the control can leave focus on the document body. Give
      // subsequent typing and history shortcuts back to this note.
      if (
        (options?.moveAfter || document.activeElement === document.body) &&
        get().active === note.name &&
        !get().switching
      ) {
        view.focus();
      }
    }
    function removeSelf() {
      const pos = getPos();
      if (
        view.isDestroyed ||
        !view.editable ||
        pos === undefined ||
        view.state.doc.nodeAt(pos) !== node
      ) {
        return;
      }
      view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
      view.focus();
    }
    async function render() {
      if (node.type.name === "object") {
        dom.append(
          await objectBlock(node.attrs.data, editable, {
            noteName: note.name,
            getSource: () => note.text,
            getModifiedAt: () => note.modifiedAt,
            onCleanup: addCleanup,
          }),
        );
        return;
      }
      const nodeId = typeof node.attrs.id === "string" ? node.attrs.id : "";
      const autoEdit =
        pendingAutoEdit.has(node) ||
        (Boolean(nodeId) && pendingAutoEditIds.has(nodeId));
      if (autoEdit) {
        pendingAutoEdit.delete(node);
        if (nodeId) {
          pendingAutoEditIds.delete(nodeId);
        }
      }

      // 1. Native in-place Inline Math
      if (node.attrs.kind === "Inline formula") {
        addCleanup(
          mountInPlaceInlineMath(
            dom,
            String(node.attrs.value ?? ""),
            editable,
            (value) => update({ value }),
            removeSelf,
            autoEdit,
          ),
        );
        return;
      }
      if (node.type.name === "token" && typeof node.attrs.source === "string") {
        const trimmedToken = node.attrs.source.trim();
        const mathMatch = /^(\$\$?)([\s\S]+?)\1$/.exec(trimmedToken);
        if (mathMatch) {
          const marker = mathMatch[1];
          addCleanup(
            mountInPlaceInlineMath(
              dom,
              mathMatch[2].trim(),
              editable,
              (value) => update({ source: marker + value + marker }),
              removeSelf,
              autoEdit,
            ),
          );
          return;
        }
        const embedMatch = /^!\[\[([^|\]]+)(?:\|([^\]]*))?\]\]$/.exec(
          trimmedToken,
        );
        if (
          embedMatch &&
          !/\.(png|jpe?g|gif|webp|svg)$/i.test(
            embedMatch[1].trim().split("#", 1)[0],
          )
        ) {
          addCleanup(
            mountInPlaceEmbed(
              dom,
              embedMatch[1].trim(),
              note.name,
              note.text,
              editable,
              (target) =>
                update({
                  source:
                    "![[" +
                    target +
                    (embedMatch[2] ? "|" + embedMatch[2] : "") +
                    "]]",
                }),
              removeSelf,
              autoEdit,
            ),
          );
          return;
        }
      }

      // 2. Native in-place Display Math
      if (node.attrs.kind === "Formula") {
        addCleanup(
          mountInPlaceDisplayMath(
            dom,
            String(node.attrs.value ?? ""),
            editable,
            (value, interactive) =>
              update({ value }, { moveAfter: interactive }),
            autoEdit,
            () => {
              const pos = getPos();
              if (
                view.isDestroyed ||
                !view.editable ||
                pos === undefined ||
                view.state.doc.nodeAt(pos) !== node
              ) {
                return;
              }
              const replacement = schema.nodes.paragraph.create({
                id: node.attrs.id ?? crypto.randomUUID(),
              });
              const tr = view.state.tr.replaceWith(
                pos,
                pos + node.nodeSize,
                replacement,
              );
              tr.setSelection(TextSelection.create(tr.doc, pos + 1));
              view.dispatch(tr);
              view.focus();
            },
            moveAfterNode,
          ),
        );
        return;
      }

      // 3. Native in-place Mermaid Diagram, HTML, and Embed components
      if (node.attrs.kind === "Diagram") {
        addCleanup(
          mountInPlaceMermaid(
            dom,
            String(node.attrs.value ?? ""),
            editable,
            (value) => update({ value }),
          ),
        );
        return;
      }
      if (node.attrs.kind === "HTML") {
        addCleanup(
          mountInPlaceHtml(
            dom,
            String(node.attrs.value ?? ""),
            editable,
            (value) => update({ value }),
            autoEdit,
          ),
        );
        return;
      }
      if (node.attrs.kind === "Embed") {
        addCleanup(
          mountInPlaceEmbed(
            dom,
            String(node.attrs.value ?? ""),
            note.name,
            note.text,
            editable,
            (value) => update({ value }),
            removeSelf,
            autoEdit,
          ),
        );
        return;
      }

      // 4. Native in-place Special blocks (YAML Properties, Display Math, Footnote, Link Def, Mermaid, HTML)
      if (
        node.type.name === "special" &&
        typeof node.attrs.source === "string"
      ) {
        const rawSource = node.attrs.source;
        const trimmed = rawSource.trim();
        if (/^---\r?\n(?:[\s\S]*?\r?\n)?---\s*$/.test(trimmed)) {
          const card = renderYamlProperties(
            rawSource,
            editable,
            (next) => update({ source: next }),
            addCleanup,
          );
          if (card) {
            dom.append(card);
            return;
          }
        }
        const displayMatch =
          /^(\$\$+)[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*\1$/.exec(trimmed);
        if (displayMatch) {
          const marker = displayMatch[1];
          addCleanup(
            mountInPlaceDisplayMath(
              dom,
              displayMatch[2].trim(),
              editable,
              (value, interactive) =>
                update(
                  { source: marker + "\n" + value + "\n" + marker },
                  { moveAfter: interactive },
                ),
              autoEdit,
              undefined,
              moveAfterNode,
            ),
          );
          return;
        }
        const footMatch = /^\[\^([^\]]+)\]:[ \t]*([\s\S]*)$/.exec(trimmed);
        if (footMatch) {
          const footId = footMatch[1];
          const badge = footnoteBadgeNumber(note.text, footId);
          const body = footMatch[2].replace(/\n    /g, "\n");
          const footEl = renderInPlaceFootnote(
            footId,
            badge,
            body,
            editable,
            (nextSource, interactive) =>
              update({ source: nextSource }, { moveAfter: interactive }),
            () => {
              const escaped =
                typeof CSS !== "undefined" && typeof CSS.escape === "function"
                  ? CSS.escape(footId)
                  : footId.replace(/["\\]/g, "\\$&");
              const ref = view.dom.querySelector<HTMLElement>(
                `sup[data-foot="${escaped}"]:not(.fn-badge)`,
              );
              ref?.scrollIntoView({ behavior: "smooth", block: "center" });
            },
            addCleanup,
            moveAfterNode,
          );
          dom.append(footEl);
          if (autoEdit && editable) {
            const input =
              footEl.querySelector<HTMLTextAreaElement>(".fn-inline-input");
            requestAnimationFrame(() => input?.focus({ preventScroll: true }));
          }
          return;
        }
        const linkDefMatch =
          /^[ \t]{0,3}\[(?!\^)([^\]]+)\]:[ \t]*(?:<([^>\r\n]+)>|([^\s\r\n]+))(?:[ \t]+(?:"([^"\r\n]*)"|'([^'\r\n]*)'|\(([^)\r\n]*)\)))?[ \t]*$/.exec(
            trimmed,
          );
        if (linkDefMatch) {
          const refId = linkDefMatch[1];
          const refUrl = linkDefMatch[2] ?? linkDefMatch[3] ?? "";
          const refTitle =
            linkDefMatch[4] ?? linkDefMatch[5] ?? linkDefMatch[6] ?? "";
          dom.append(
            renderInPlaceLinkDef(
              refId,
              refUrl,
              refTitle,
              editable,
              (next, interactive) =>
                update({ source: next }, { moveAfter: interactive }),
              addCleanup,
              moveAfterNode,
            ),
          );
          return;
        }
        if (/^(?:```|~~~)\s*mermaid\b/i.test(trimmed)) {
          const code = trimmed
            .replace(/^(?:```|~~~)[^\n]*\r?\n/, "")
            .replace(/\r?\n(?:```|~~~)\s*$/, "");
          addCleanup(
            mountInPlaceMermaid(dom, code, editable, (value) =>
              update({ source: "```mermaid\n" + value + "\n```" }),
            ),
          );
          return;
        }
        if (/^(?:<!--[\s\S]*|<[a-zA-Z!/][\s\S]*)$/.test(trimmed)) {
          addCleanup(
            mountInPlaceHtml(
              dom,
              rawSource,
              editable,
              (value) => update({ source: value }),
              autoEdit,
            ),
          );
          return;
        }
      }

      const source = node.attrs.source ?? richText(node.toJSON());
      const item = blocks(source)[0];
      if (!item) {
        dom.textContent = source;
        return;
      }
      if (node.type.name === "special" && blocks(source).length > 1) {
        dom.textContent = source;
        return;
      }
      const rendered = await renderBlock(item, {
        source: note.text,
        origin: note.name,
        live: editable,
        editFoot: editable ? (id) => focusFootnoteById(view, id) : undefined,
      });
      dom.append(rendered);
      if (
        rendered.querySelector("img") &&
        (node.type.name === "image" || node.type.name === "token")
      ) {
        if (node.type.name === "image") {
          const currentPos = getPos();
          const blockAlign =
            currentPos !== undefined
              ? view.state.doc.resolve(currentPos).parent?.attrs.alignment
              : null;
          const effectiveAlign = ["left", "center", "right"].includes(
            blockAlign,
          )
            ? blockAlign
            : node.attrs.align;
          if (["left", "center", "right"].includes(effectiveAlign)) {
            item.attrs.align = effectiveAlign;
          }
          rendered.style.textAlign = "inherit";
        } else {
          const currentPos = getPos();
          const blockAlign =
            currentPos !== undefined
              ? view.state.doc.resolve(currentPos).node(1)?.attrs.alignment
              : null;
          if (["left", "center", "right"].includes(blockAlign)) {
            item.attrs.align = blockAlign;
          }
          // Inherit text-align from the enclosing block so wiki image alignment
          // updates immediately on click, toolbar edits and Undo/Redo.
          rendered.style.textAlign = "inherit";
        }
        const updateImage = (nextAttrs: {
          src: string;
          alt: string;
          width: number;
          align: string;
        }) => {
          const pos = getPos();
          if (
            view.isDestroyed ||
            !view.editable ||
            pos === undefined ||
            view.state.doc.nodeAt(pos) !== node
          ) {
            return;
          }
          const tr = view.state.tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            ...nextAttrs,
          });
          // Clear a conflicting paragraph-level alignment so the image's own
          // alignment controls immediately govern the enclosing block.
          const $pos = view.state.doc.resolve(pos);
          if (
            $pos.depth >= 1 &&
            $pos.parent.type.name === "paragraph" &&
            $pos.parent.childCount === 1 &&
            ["left", "center", "right"].includes(nextAttrs.align) &&
            $pos.parent.attrs.alignment &&
            $pos.parent.attrs.alignment !== nextAttrs.align
          ) {
            tr.setNodeMarkup($pos.before(), undefined, {
              ...$pos.parent.attrs,
              alignment: null,
            });
          }
          view.dispatch(tr);
          acceptWidgetUpdate(view, tr, pos, dom);
          if (
            document.activeElement === document.body &&
            get().active === note.name &&
            !get().switching
          ) {
            view.focus();
          }
        };
        const updateBlockAlign = (align: string) => {
          const pos = getPos();
          if (
            view.isDestroyed ||
            !view.editable ||
            pos === undefined ||
            view.state.doc.nodeAt(pos) !== node ||
            !["left", "center", "right"].includes(align)
          ) {
            return;
          }
          const $pos = view.state.doc.resolve(pos);
          if ($pos.depth < 1) {
            return;
          }
          const blockPos = $pos.before(1);
          const blockNode = $pos.node(1);
          if (blockNode.attrs.alignment === align) {
            return;
          }
          view.dispatch(
            view.state.tr.setNodeMarkup(blockPos, undefined, {
              ...blockNode.attrs,
              alignment: align,
            }),
          );
          if (
            document.activeElement === document.body &&
            get().active === note.name &&
            !get().switching
          ) {
            view.focus();
          }
        };
        wireImage(
          view,
          rendered,
          item,
          editable,
          (nextSource) => update({ source: nextSource }),
          node.type.name === "image" ? updateImage : undefined,
          node.type.name === "token" ? updateBlockAlign : undefined,
        );
      }
      const hasNativeHost = Boolean(
        rendered.querySelector(".database, .spark-object"),
      );
      const spec =
        editable && !hasNativeHost ? detectEditableSpec(node, source) : null;
      if (spec) {
        const openEditor = async (event: MouseEvent) => {
          if (
            event.shiftKey ||
            (event.target as HTMLElement).closest(
              "input,button,select,textarea,a,sup[data-foot],.media-frame,.database,.spark-object,.embed-card,.html-card,.native-ref-def",
            )
          ) {
            return;
          }
          if (isComposerOpenFor(dom)) {
            return;
          }
          event.stopPropagation();
          let committed = false;
          const commitSpec = (next: string) => {
            if (committed) {
              return;
            }
            committed = true;
            update(spec.buildUpdate(next));
          };
          const value = await composeBlock(
            view,
            spec.kind,
            spec.initial,
            dom,
            spec.customTitle,
            commitSpec,
          );
          if (value !== null) {
            commitSpec(value);
          }
        };
        if (spec.singleClick) {
          dom.onclick = (event) => {
            if (window.getSelection()?.isCollapsed) {
              void openEditor(event);
            }
          };
        }
        dom.ondblclick = (event) => {
          void openEditor(event);
        };
      }
    }
    dom.addEventListener("database", (event: CustomEvent) => {
      event.stopPropagation();
      if (
        node.type.name === "component" &&
        ["Database", "Vault query"].includes(node.attrs.kind)
      ) {
        update({ value: JSON.parse(event.detail) });
      } else if (node.type.name === "object") {
        update({ data: JSON.parse(event.detail) });
      } else if (/^\x60{3}spark-(?:db|query)\b/.test(node.attrs.source)) {
        update({
          source:
            node.attrs.source.split("\n")[0] + "\n" + event.detail + "\n```",
        });
      }
    });
    render().catch((error) => {
      dom.textContent = node.attrs.source ?? node.type.name;
      notify(error);
    });
    return {
      dom,
      stopEvent: () => true,
      ignoreMutation: () => true,
      destroy() {
        destroyed = true;
        while (cleanups.length) {
          cleanups.pop()?.();
        }
      },
    };
  };
}

const SparkTableView = createSparkTableView((tableDom) => {
  for (const view of editors.values()) {
    if (view.dom.contains(tableDom)) {
      return view;
    }
  }
  return undefined;
});

const AUTO_PAIRS: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "«": "»",
  '"': '"',
};

function inCode(state: EditorState) {
  const { $from } = state.selection;
  return Boolean(
    $from.parent.type.spec.code ||
    schema.marks.code.isInSet(state.storedMarks ?? $from.marks()),
  );
}

function createState(session: BlockSession, noteName: string) {
  const item = schema.nodes.list_item;
  return EditorState.create({
    doc: session.doc,
    plugins: [
      identities,
      history(),
      marqueeSelectionPlugin(),
      keymap({
        "Mod-z": undo,
        "Mod-y": redo,
        "Mod-Shift-z": redo,
        "Mod-b": toggleMark(schema.marks.strong),
        "Mod-i": toggleMark(schema.marks.em),
        "Mod-u": toggleMark(schema.marks.underline),
        "Mod-]": indentCommand,
        "Mod-[": outdentCommand,
        Enter: (state, dispatch, view) => {
          if (insertParagraphAtGap(state, dispatch, view)) {
            return true;
          }
          if (insertParagraphAfterSelectedBlock(state, dispatch, view)) {
            return true;
          }
          const { $from } = state.selection;
          const task =
            $from.depth > 1 &&
            typeof $from.node(-1).attrs.checked === "boolean";
          if (
            splitListItem(item, task ? { checked: false } : undefined)(
              state,
              dispatch,
            )
          ) {
            return true;
          }
          return enterIndentedBlock(state, dispatch, view);
        },
        "Shift-Enter": insertParagraphBeforeSelectedBlock,
        "Mod-Enter": exitBlockBelow,
        ArrowDown: arrowVertical(1),
        ArrowUp: arrowVertical(-1),
        ArrowRight: arrowHorizontal("right"),
        ArrowLeft: arrowHorizontal("left"),
        Delete: deleteFromGap,
        Backspace: (state, dispatch, view) => {
          if (backspaceFromGap(state, dispatch, view)) {
            return true;
          }
          const { selection, doc } = state;
          if (!selection.empty) {
            return false;
          }
          const { $from } = selection;
          if (
            get().preferences.autoPair !== false &&
            !inCode(state) &&
            $from.parentOffset > 0 &&
            $from.parentOffset < $from.parent.content.size
          ) {
            const before = doc.textBetween(selection.from - 1, selection.from);
            const after = doc.textBetween(selection.from, selection.from + 1);
            if (AUTO_PAIRS[before] === after) {
              dispatch?.(
                state.tr.delete(selection.from - 1, selection.from + 1),
              );
              return true;
            }
          }
          if (
            $from.parentOffset === 0 &&
            $from.depth >= 2 &&
            $from.node(-1).type === item &&
            $from.index(-1) === 0
          ) {
            return liftListItem(item)(state, dispatch);
          }
          if (backspaceOutdent(state, dispatch, view)) {
            return true;
          }
          if (backspaceAfterList(state, dispatch, view)) {
            return true;
          }
          return false;
        },
        Tab: (state, dispatch, view) => {
          if (state.selection.$from.parent.type.spec.code) {
            indentCommand(state, dispatch, view);
            return true;
          }
          if (goToNextCell(1)(state, dispatch)) {
            return true;
          }
          indentCommand(state, dispatch, view);
          // Keep Tab inside the document rather than letting browser focus jump to chrome.
          return true;
        },
        "Shift-Tab": (state, dispatch, view) => {
          if (state.selection.$from.parent.type.spec.code) {
            outdentCommand(state, dispatch, view);
            return true;
          }
          if (goToNextCell(-1)(state, dispatch)) {
            return true;
          }
          outdentCommand(state, dispatch, view);
          return true;
        },
      }),
      keymap(baseKeymap),
      blockNavigationPlugin(AUTO_PAIRS),
      columnResizing({ View: SparkTableView }),
      tableEditing(),
      selectionOverlayPlugin(noteName),
      spellingPlugin(),
    ],
  });
}

export function mount(parent: HTMLElement, note: Note) {
  let cached = sessions.get(note);
  if (!cached || cached.model !== note.nativeDocument) {
    const session = new BlockSession(note.nativeDocument);
    cached = {
      session,
      state: createState(session, note.name),
      model: note.nativeDocument,
    };
    sessions.set(note, cached);
  }
  const editable = note.mode === "Live";
  const atom = widget(note);
  let lastEditKind: "" | "insert" | "delete" | "other" = "";
  let view: EditorView;
  view = new EditorView(parent, {
    state: cached.state,
    editable: () => editable,
    attributes: {
      class: "spark-page prose",
      spellcheck: String(!!get().preferences.spellcheck),
      role: "textbox",
      "aria-label": note.name,
    },
    decorations(state) {
      return withJumpCue(
        view,
        state,
        controls(state, editable, () => view),
      );
    },
    clipboardTextSerializer(slice) {
      return slice.content.textBetween(
        0,
        slice.content.size,
        "\n\n",
        (leaf) => {
          if (leaf.type.name === "hard_break") {
            return leaf.attrs.softEnding ?? "\n";
          }
          if (
            [
              "inline_component",
              "token",
              "image",
              "component",
              "special",
              "object",
            ].includes(leaf.type.name)
          ) {
            return richText(leaf.toJSON());
          }
          return "";
        },
      );
    },
    nodeViews: {
      code_block: codeBlockView(note),
      panel: panelView(editable),
      columns: columnsView(editable),
      object: atom,
      special: atom,
      image: atom,
      token: atom,
      component: atom,
      inline_component: atom,
    },
    dispatchTransaction(tr) {
      if (
        tr.docChanged &&
        (!editable || get().switching || note.mode !== "Live")
      ) {
        return;
      }
      if (tr.getMeta("history$")) {
        lastEditKind = "";
      } else if (tr.docChanged && tr.getMeta("addToHistory") !== false) {
        const isInsert =
          tr.steps.length > 0 &&
          tr.steps.every(
            (step) =>
              step instanceof ReplaceStep &&
              step.slice.size > 0 &&
              step.slice.openStart === 0 &&
              step.slice.openEnd === 0,
          );
        const isDelete =
          tr.steps.length > 0 &&
          tr.steps.every(
            (step) =>
              step instanceof ReplaceStep &&
              step.from < step.to &&
              step.slice.size === 0,
          );
        const kind = isInsert ? "insert" : isDelete ? "delete" : "other";
        if (lastEditKind && (kind !== lastEditKind || kind === "other")) {
          closeHistory(tr);
        }
        lastEditKind = kind;
      }
      const state = view.state.apply(tr);
      cached.state = state;
      if (tr.docChanged) {
        const model = cached.session.snapshot(state.doc);
        note.nativeDocument = model;
        cached.model = model;
        edit(note, project(model));
      }
      view.updateState(state);
      if (tr.selectionSet || tr.storedMarksSet) {
        refresh();
      }
    },
    handleClick(view, pos, event) {
      const link = (event.target as HTMLElement).closest<HTMLElement>(
        "a[data-destination]",
      );
      if (link && (!editable || event.ctrlKey || event.metaKey)) {
        follow(link.dataset.destination, note.name).catch(notify);
        return true;
      }
      return false;
    },
    handleKeyDown(view, event) {
      if (!editable || event.isComposing) {
        return false;
      }
      const { state } = view;
      if (
        (event.ctrlKey || event.metaKey) &&
        ["Home", "End"].includes(event.key)
      ) {
        if (event.key === "End" && !event.shiftKey) {
          const endSelection = selectionAtDocumentEnd(state.doc);
          view.dispatch(state.tr.setSelection(endSelection).scrollIntoView());
          return true;
        }
        const edge =
          event.key === "Home"
            ? Selection.atStart(state.doc)
            : Selection.atEnd(state.doc);
        const selection = event.shiftKey
          ? TextSelection.between(state.selection.$anchor, edge.$head)
          : edge;
        view.dispatch(state.tr.setSelection(selection).scrollIntoView());
        return true;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (event.code === "KeyM") {
          add(view, event.shiftKey ? "Formula" : "Inline formula").catch(
            notify,
          );
          return true;
        }
        // Physical-key fallback for non-Latin layouts such as Persian.
        if (!/^[a-z\[\]]$/i.test(event.key)) {
          const command =
            event.code === "KeyZ"
              ? event.shiftKey
                ? redo
                : undo
              : event.code === "KeyY"
                ? redo
                : event.code === "KeyB"
                  ? toggleMark(schema.marks.strong)
                  : event.code === "KeyI"
                    ? toggleMark(schema.marks.em)
                    : event.code === "KeyU"
                      ? toggleMark(schema.marks.underline)
                      : !event.shiftKey && event.code === "BracketRight"
                        ? indentCommand
                        : !event.shiftKey && event.code === "BracketLeft"
                          ? outdentCommand
                          : null;
          if (command) {
            event.preventDefault();
            command(state, view.dispatch, view);
            return true;
          }
        }
      }
      if (
        event.key === "$" &&
        !state.selection.empty &&
        state.selection.$from.sameParent(state.selection.$to) &&
        !inCode(state)
      ) {
        const value = plainFormulaSelection(state);
        if (value !== null) {
          event.preventDefault();
          view.dispatch(
            state.tr.replaceSelectionWith(
              schema.nodes.inline_component.create({
                kind: "Inline formula",
                value,
              }),
            ),
          );
          return true;
        }
        if (selectionHasInlineAtom(state)) {
          event.preventDefault();
          return true;
        }
      }
      if (
        event.key === "`" &&
        get().preferences.autoPair !== false &&
        !state.selection.empty &&
        state.selection.$from.sameParent(state.selection.$to) &&
        !state.selection.$from.parent.type.spec.code
      ) {
        event.preventDefault();
        toggleMark(schema.marks.code)(state, view.dispatch);
        return true;
      }
      if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
        if (isMarqueeActive(state)) {
          event.preventDefault();
          const tr = createMoveBlockRangeTransaction(
            state,
            event.key === "ArrowUp" ? -1 : 1,
          );
          if (tr) {
            view.dispatch(tr);
            return true;
          }
          return false;
        }
        const index = current(view);
        return arrange(
          view,
          index,
          "move",
          index + (event.key === "ArrowUp" ? -1 : 1),
        );
      }
      const { selection } = view.state;
      if (
        event.key === "/" &&
        get().preferences.slash !== false &&
        selection instanceof GapCursor
      ) {
        event.preventDefault();
        insertParagraphAtGap(view.state, view.dispatch, view);
        slash(view).catch(notify);
        return true;
      }
      const { $from } = selection;
      if (
        event.key === "/" &&
        get().preferences.slash !== false &&
        !$from.parent.content.size &&
        !$from.parent.type.spec.code
      ) {
        slash(view).catch(notify);
        return true;
      }
      return false;
    },
    handleTextInput(view, from, to, text) {
      if (!editable || view.composing) {
        return false;
      }
      if (isMarqueeActive(view.state)) {
        const paragraph = schema.nodes.paragraph.create(
          null,
          schema.text(text),
        );
        const tr = createReplaceBlockRangeTransaction(view.state, paragraph);
        if (tr) {
          view.dispatch(tr);
          return true;
        }
      }
      if (view.state.selection instanceof GapCursor) {
        return insertTextAtGap(view, text, AUTO_PAIRS);
      }
      if (inCode(view.state)) {
        return false;
      }
      const { state } = view;
      // Native `$...$` inline math and `$$` display equation trigger while typing.
      if (text === "$" && from === to) {
        const $pos = state.doc.resolve(from);
        const blockStart = $pos.start();
        // Leaf nodes occupy one document position and delimit math expressions.
        const before = state.doc.textBetween(blockStart, from, "", "\n");
        if (
          before === "$" &&
          $pos.depth === 1 &&
          $pos.parent.type === schema.nodes.paragraph &&
          $pos.parent.content.size === 1
        ) {
          const id = crypto.randomUUID();
          const formulaNode = schema.nodes.component.create({
            id,
            kind: "Formula",
            value: "",
          });
          pendingAutoEdit.add(formulaNode);
          pendingAutoEditIds.add(id);
          view.dispatch(
            state.tr.replaceWith($pos.before(1), $pos.after(1), formulaNode),
          );
          return true;
        }
        const inlineMatch = /(?:^|([^\\$]))\$([^$\n]+)$/.exec(before);
        if (inlineMatch && inlineMatch[2].trim()) {
          const leadLen = inlineMatch[1] ? inlineMatch[1].length : 0;
          const matchStart = blockStart + inlineMatch.index + leadLen;
          const formulaNode = schema.nodes.inline_component.create({
            kind: "Inline formula",
            value: inlineMatch[2].trim(),
          });
          view.dispatch(state.tr.replaceWith(matchStart, to, formulaNode));
          return true;
        }
      }
      if (get().preferences.autoPair === false) {
        return false;
      }
      // Typing ``` or ~~~ on an empty paragraph creates a code block and opens the language picker.
      if ((text === "`" || text === "~") && from === to) {
        const $pos = state.doc.resolve(from);
        const before = state.doc.textBetween($pos.start(), from, "", "\n");
        if (
          $pos.depth === 1 &&
          $pos.parent.type === schema.nodes.paragraph &&
          $pos.parent.content.size === 2 &&
          before === text.repeat(2)
        ) {
          const id = $pos.parent.attrs.id ?? crypto.randomUUID();
          const codeNode = schema.nodes.code_block.create({
            id,
            language: null,
          });
          const blockPos = $pos.before(1);
          const tr = state.tr.replaceWith(blockPos, $pos.after(1), codeNode);
          tr.setSelection(TextSelection.create(tr.doc, blockPos + 1));
          view.dispatch(tr);
          const anchor =
            (
              view.nodeDOM(blockPos) as HTMLElement | null
            )?.querySelector<HTMLElement>(".code-language") ?? blockPos + 1;
          void pickCodeLanguage(view, anchor, "").then((language) => {
            if (
              language === null ||
              view.isDestroyed ||
              !view.editable ||
              view.state.doc.nodeAt(blockPos)?.attrs.id !== id
            ) {
              return;
            }
            const currentNode = view.state.doc.nodeAt(blockPos);
            view.dispatch(
              view.state.tr.setNodeMarkup(blockPos, undefined, {
                ...currentNode.attrs,
                language: language || null,
              }),
            );
            view.focus();
          });
          return true;
        }
      }
      const closing = AUTO_PAIRS[text];
      if (
        from === to &&
        Object.values(AUTO_PAIRS).includes(text) &&
        state.doc.textBetween(to, Math.min(to + 1, state.doc.content.size)) ===
          text
      ) {
        view.dispatch(
          state.tr.setSelection(TextSelection.create(state.doc, to + 1)),
        );
        return true;
      }
      if (!closing || from !== to) {
        return false;
      }
      const tr = state.tr.insertText(text + closing, from, to);
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)));
      return true;
    },
    handlePaste(view, event) {
      if (!editable) {
        return false;
      }
      const file = event.clipboardData?.files[0];
      if (file) {
        attach(view, file, note.name).catch(notify);
        return true;
      }
      if (!inCode(view.state) && !isInTable(view.state)) {
        const html = event.clipboardData?.getData("text/html") ?? "";
        const text = event.clipboardData?.getData("text/plain") ?? "";
        if (!/<table[\s>]/i.test(html) && text) {
          const markdownTable = clipboardTable(
            "",
            text,
            view.dom.ownerDocument,
          );
          if (markdownTable) {
            const node = importBlock(markdownTable);
            if (node.type === schema.nodes.table) {
              insertNode(view, node);
              return true;
            }
          }
        }
      }
      return false;
    },
    handleDOMEvents: {
      contextmenu(view, event) {
        void openEditorContextMenu(view, event, note.name).catch(notify);
        return !(event.target as HTMLElement).closest(
          "input, textarea, select, .spark-object, .database",
        );
      },
      mousedown(view, event) {
        if (
          !editable ||
          event.button !== 0 ||
          (event.target as HTMLElement).closest(
            "button,input,select,textarea,.spark-widget",
          )
        ) {
          return false;
        }
        const { doc } = view.state;
        if (
          doc.childCount === 1 &&
          doc.firstChild.type === schema.nodes.paragraph &&
          !doc.firstChild.content.size
        ) {
          event.preventDefault();
          view.focus();
          view.dispatch(
            view.state.tr.setSelection(TextSelection.create(doc, 1)),
          );
          return true;
        }
        return false;
      },
      drop(view, event) {
        if (!editable) {
          return false;
        }
        const file = event.dataTransfer.files[0];
        if (file) {
          event.preventDefault();
          attach(view, file, note.name).catch(notify);
          return true;
        }
        return false;
      },
    },
  });
  editors.set(note.name, view);
  return view;
}

export function jumpTo(view: EditorView, note: Note) {
  let length = 0;
  let position = 0;
  view.state.doc.forEach((node, pos, index) => {
    const block = note.nativeDocument.blocks[index];
    if (!block) {
      return;
    }
    length += block.before.length;
    if (length <= note.jump.offset) {
      position = pos;
    }
    length += project({
      blocks: [{ ...block, before: "" }],
      trailing: "",
    }).length;
  });
  note.jump = undefined;
  if (view.editable) {
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.near(view.state.doc.resolve(position + 1)),
      ),
    );
  }
  showJump(view, position);
}
