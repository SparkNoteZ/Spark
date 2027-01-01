// Native ProseMirror multi-block marquee selection (translucent selection rectangle).
// Dragging from the empty page margin, bottom padding, or vertical gaps between blocks
// selects whole top-level blocks with live preview, edge auto-scroll, copy/cut/delete/replace,
// group Alt+Arrow reordering, and Escape cancellation, while preserving normal text drag
// selection, block-handle reordering, locked YAML frontmatter, and click-to-GapCursor behavior.
import { DOMSerializer, Fragment, Slice, type Node } from "prosemirror-model";
import { closeHistory } from "prosemirror-history";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { richText } from "../../core/richText.js";
import { schema } from "../../core/blockSchema.js";
import { isLockedFrontmatter } from "./commands";
import {
  GapCursor,
  findPointerGapPosition,
  isPlainTextblock,
} from "./blockNavigation";

export interface BlockRange {
  fromIndex: number;
  toIndex: number;
}

interface MarqueeState {
  selected: BlockRange | null;
  preview: BlockRange | null;
}

type MarqueeMeta =
  | BlockRange
  | null
  | { preview: BlockRange | null }
  | { selected: BlockRange | null; preview?: BlockRange | null };

export const marqueePluginKey = new PluginKey<MarqueeState>("spark-marquee");

export function selectedBlockRange(state: EditorState): BlockRange | null {
  return marqueePluginKey.getState(state)?.selected ?? null;
}

export function isMarqueeActive(state: EditorState): boolean {
  return selectedBlockRange(state) !== null;
}

function sameRange(a: BlockRange | null, b: BlockRange | null): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  return a.fromIndex === b.fromIndex && a.toIndex === b.toIndex;
}

export function blockOffset(doc: Node, index: number): number {
  let pos = 0;
  const limit = Math.max(0, Math.min(index, doc.childCount));
  for (let i = 0; i < limit; i++) {
    pos += doc.child(i).nodeSize;
  }
  return pos;
}

export function blockRangeOffsets(
  doc: Node,
  range: BlockRange,
): { from: number; to: number; nodes: Node[] } | null {
  if (
    range.fromIndex < 0 ||
    range.toIndex < range.fromIndex ||
    range.toIndex >= doc.childCount
  ) {
    return null;
  }
  const from = blockOffset(doc, range.fromIndex);
  let to = from;
  const nodes: Node[] = [];
  for (let i = range.fromIndex; i <= range.toIndex; i++) {
    const child = doc.child(i);
    nodes.push(child);
    to += child.nodeSize;
  }
  return { from, to, nodes };
}

function clampBlockRange(doc: Node, range: BlockRange): BlockRange | null {
  if (!doc.childCount) {
    return null;
  }
  const minIndex = isLockedFrontmatter(doc, 0) ? 1 : 0;
  const fromIndex = Math.max(minIndex, range.fromIndex);
  const toIndex = Math.min(doc.childCount - 1, range.toIndex);
  if (fromIndex > toIndex) {
    return null;
  }
  return { fromIndex, toIndex };
}

export function selectionForBlockRange(
  doc: Node,
  range: BlockRange,
): Selection {
  const span = blockRangeOffsets(doc, range);
  if (!span) {
    return Selection.atStart(doc);
  }
  if (range.fromIndex === range.toIndex) {
    const node = span.nodes[0];
    if (node.isLeaf && NodeSelection.isSelectable(node)) {
      return NodeSelection.create(doc, span.from);
    }
  }
  const start = Selection.findFrom(doc.resolve(span.from), 1, true);
  const end = Selection.findFrom(doc.resolve(span.to), -1, true);
  if (
    start &&
    end &&
    start.from >= span.from &&
    end.to <= span.to &&
    start.from <= end.to
  ) {
    return TextSelection.create(doc, start.from, end.to);
  }
  const first = span.nodes[0];
  if (NodeSelection.isSelectable(first)) {
    return NodeSelection.create(doc, span.from);
  }
  return Selection.near(doc.resolve(span.from));
}

export function createSelectBlockRangeTransaction(
  state: EditorState,
  rawRange: BlockRange,
): Transaction | null {
  const range = clampBlockRange(state.doc, rawRange);
  if (!range) {
    return null;
  }
  const selection = selectionForBlockRange(state.doc, range);
  return state.tr
    .setSelection(selection)
    .setMeta(marqueePluginKey, { selected: range, preview: null })
    .setMeta("pointer", true);
}

export function clearMarqueeTransaction(
  state: EditorState,
): Transaction | null {
  const range = selectedBlockRange(state);
  if (!range) {
    return null;
  }
  const span = blockRangeOffsets(state.doc, range);
  const pos = span ? span.to : state.doc.content.size;
  const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
  const nextSelection = GapCursor.valid($pos)
    ? new GapCursor($pos)
    : Selection.near($pos, -1);
  return state.tr
    .setSelection(nextSelection)
    .setMeta(marqueePluginKey, { selected: null, preview: null });
}

export function createReplaceBlockRangeTransaction(
  state: EditorState,
  replacement?: Node | Fragment | Slice,
): Transaction | null {
  const range = selectedBlockRange(state);
  if (!range) {
    return null;
  }
  const clamped = clampBlockRange(state.doc, range);
  if (!clamped) {
    return null;
  }
  const span = blockRangeOffsets(state.doc, clamped);
  if (!span) {
    return null;
  }
  const paragraphType = state.schema.nodes.paragraph;
  const remaining =
    state.doc.childCount - (clamped.toIndex - clamped.fromIndex + 1);
  const tr = state.tr;

  if (!replacement) {
    if (remaining <= 0) {
      tr.replaceWith(span.from, span.to, paragraphType.create());
      tr.setSelection(TextSelection.create(tr.doc, span.from + 1));
    } else {
      tr.delete(span.from, span.to);
      const pos = Math.min(span.from, tr.doc.content.size);
      const $pos = tr.doc.resolve(pos);
      tr.setSelection(
        GapCursor.valid($pos) ? new GapCursor($pos) : Selection.near($pos),
      );
    }
  } else if (replacement instanceof Slice) {
    tr.replaceRange(span.from, span.to, replacement);
    const mapped = tr.mapping.map(span.to);
    tr.setSelection(Selection.near(tr.doc.resolve(mapped), -1));
  } else {
    tr.replaceWith(span.from, span.to, replacement);
    const endPos =
      replacement instanceof Fragment
        ? span.from + replacement.size
        : span.from + replacement.nodeSize;
    tr.setSelection(TextSelection.near(tr.doc.resolve(endPos), -1));
  }

  tr.setMeta(marqueePluginKey, { selected: null, preview: null });
  return closeHistory(tr).scrollIntoView();
}

export function createMoveBlockRangeTransaction(
  state: EditorState,
  delta: -1 | 1,
): Transaction | null {
  const range = selectedBlockRange(state);
  if (!range) {
    return null;
  }
  const clamped = clampBlockRange(state.doc, range);
  if (!clamped) {
    return null;
  }
  const { fromIndex, toIndex } = clamped;
  const minIndex = isLockedFrontmatter(state.doc, 0) ? 1 : 0;
  if (delta < 0 && fromIndex <= minIndex) {
    return null;
  }
  if (delta > 0 && toIndex >= state.doc.childCount - 1) {
    return null;
  }

  const nodes: Node[] = [];
  state.doc.forEach((node) => nodes.push(node));
  const count = toIndex - fromIndex + 1;
  const moved = nodes.splice(fromIndex, count);
  const nextFrom = fromIndex + delta;
  nodes.splice(nextFrom, 0, ...moved);

  const nextDoc = state.schema.nodes.doc.create(null, nodes);
  const nextRange: BlockRange = {
    fromIndex: nextFrom,
    toIndex: nextFrom + count - 1,
  };
  const tr = state.tr.replaceWith(0, state.doc.content.size, nextDoc.content);
  tr.setSelection(selectionForBlockRange(tr.doc, nextRange));
  tr.setMeta(marqueePluginKey, { selected: nextRange, preview: null });
  return closeHistory(tr).scrollIntoView();
}

export function serializeSelectedBlocksText(
  doc: Node,
  range: BlockRange,
): string {
  const span = blockRangeOffsets(doc, range);
  if (!span) {
    return "";
  }
  return span.nodes
    .map((node) => {
      if (node.isTextblock && !node.type.spec.code) {
        return node.textBetween(0, node.content.size, "\n", (leaf) => {
          if (leaf.type.name === "hard_break") {
            return leaf.attrs.softEnding ?? "\n";
          }
          if (["inline_component", "token", "image"].includes(leaf.type.name)) {
            return richText(leaf.toJSON());
          }
          return "";
        });
      }
      return richText(node.toJSON());
    })
    .join("\n\n");
}

function serializeSelectedBlocksHtml(
  doc: Node,
  range: BlockRange,
  ownerDocument: Document,
): string {
  const span = blockRangeOffsets(doc, range);
  if (!span) {
    return "";
  }
  const fragment = Fragment.from(span.nodes);
  const serializer = DOMSerializer.fromSchema(schema);
  const container = ownerDocument.createElement("div");
  container.append(
    serializer.serializeFragment(fragment, { document: ownerDocument }),
  );
  return container.innerHTML;
}

function handleSingleMarginClick(
  view: EditorView,
  event: PointerEvent,
  x: number,
  y: number,
): void {
  const { doc } = view.state;
  const gapPos = findPointerGapPosition(view, event);
  if (gapPos !== null) {
    const $pos = doc.resolve(gapPos);
    view.dispatch(
      view.state.tr
        .setSelection(new GapCursor($pos))
        .setMeta(marqueePluginKey, null)
        .setMeta("pointer", true),
    );
    view.focus();
    return;
  }

  if (
    doc.childCount === 1 &&
    doc.firstChild &&
    doc.firstChild.type.name === "paragraph" &&
    !doc.firstChild.content.size
  ) {
    view.dispatch(
      view.state.tr
        .setSelection(TextSelection.create(doc, 1))
        .setMeta(marqueePluginKey, null)
        .setMeta("pointer", true),
    );
    view.focus();
    return;
  }

  const blocks = Array.from(
    view.dom.querySelectorAll<HTMLElement>(":scope > [data-block-id]"),
  );
  const lastEl = blocks[blocks.length - 1];
  if (
    lastEl &&
    y > lastEl.getBoundingClientRect().bottom &&
    doc.lastChild &&
    isPlainTextblock(doc.lastChild)
  ) {
    view.dispatch(
      view.state.tr
        .setSelection(Selection.atEnd(doc))
        .setMeta(marqueePluginKey, null)
        .setMeta("pointer", true),
    );
    view.focus();
    return;
  }

  const found = view.posAtCoords({ left: x, top: y });
  const targetPos = found ? found.pos : doc.content.size;
  view.dispatch(
    view.state.tr
      .setSelection(Selection.near(doc.resolve(targetPos)))
      .setMeta(marqueePluginKey, null)
      .setMeta("pointer", true),
  );
  view.focus();
}

export function marqueeSelectionPlugin(): Plugin<MarqueeState> {
  return new Plugin<MarqueeState>({
    key: marqueePluginKey,
    state: {
      init() {
        return { selected: null, preview: null };
      },
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(marqueePluginKey) as MarqueeMeta | undefined;
        if (meta !== undefined) {
          if (meta === null) {
            return { selected: null, preview: null };
          }
          if ("fromIndex" in meta) {
            return {
              selected: clampBlockRange(newState.doc, meta),
              preview: null,
            };
          }
          const nextSelected =
            "selected" in meta
              ? meta.selected
                ? clampBlockRange(newState.doc, meta.selected)
                : null
              : prev.selected;
          const nextPreview =
            "preview" in meta
              ? meta.preview
                ? clampBlockRange(newState.doc, meta.preview)
                : null
              : prev.preview;
          return { selected: nextSelected, preview: nextPreview };
        }
        if (tr.docChanged || tr.selectionSet) {
          return { selected: null, preview: null };
        }
        return prev;
      },
    },
    props: {
      decorations(state) {
        const pluginState = marqueePluginKey.getState(state);
        if (!pluginState) {
          return null;
        }
        const { selected, preview } = pluginState;
        if (!selected && !preview) {
          return null;
        }
        const decorations: Decoration[] = [];
        state.doc.forEach((node, pos, index) => {
          const isPreview =
            preview !== null &&
            index >= preview.fromIndex &&
            index <= preview.toIndex;
          const isSelected =
            selected !== null &&
            index >= selected.fromIndex &&
            index <= selected.toIndex;
          if (isPreview) {
            decorations.push(
              Decoration.node(pos, pos + node.nodeSize, {
                class: "block-preview",
              }),
            );
          } else if (isSelected) {
            decorations.push(
              Decoration.node(pos, pos + node.nodeSize, {
                class: "block-selected",
              }),
            );
          }
        });
        return DecorationSet.create(state.doc, decorations);
      },
      handleKeyDown(view, event) {
        const range = selectedBlockRange(view.state);
        if (!range || !view.editable || event.isComposing) {
          return false;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          const tr = clearMarqueeTransaction(view.state);
          if (tr) {
            view.dispatch(tr);
          }
          return true;
        }
        if (event.key === "Backspace" || event.key === "Delete") {
          event.preventDefault();
          const tr = createReplaceBlockRangeTransaction(view.state);
          if (tr) {
            view.dispatch(tr);
          }
          return true;
        }
        if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          const tr = createReplaceBlockRangeTransaction(
            view.state,
            view.state.schema.nodes.paragraph.create(),
          );
          if (tr) {
            view.dispatch(tr);
          }
          return true;
        }
        if (
          event.altKey &&
          (event.key === "ArrowUp" || event.key === "ArrowDown")
        ) {
          event.preventDefault();
          const tr = createMoveBlockRangeTransaction(
            view.state,
            event.key === "ArrowUp" ? -1 : 1,
          );
          if (tr) {
            view.dispatch(tr);
          }
          return true;
        }
        return false;
      },
      handleTextInput(view, _from, _to, text) {
        if (!view.editable || !isMarqueeActive(view.state) || !text) {
          return false;
        }
        const paragraph = view.state.schema.nodes.paragraph.create(
          null,
          Fragment.from(view.state.schema.text(text)),
        );
        const tr = createReplaceBlockRangeTransaction(view.state, paragraph);
        if (tr) {
          view.dispatch(tr);
          return true;
        }
        return false;
      },
      handlePaste(view, _event, slice) {
        if (!view.editable || !isMarqueeActive(view.state)) {
          return false;
        }
        const tr = createReplaceBlockRangeTransaction(view.state, slice);
        if (tr) {
          view.dispatch(tr);
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        copy(view, event) {
          const range = selectedBlockRange(view.state);
          if (!range || !event.clipboardData) {
            return false;
          }
          event.preventDefault();
          event.clipboardData.setData(
            "text/plain",
            serializeSelectedBlocksText(view.state.doc, range),
          );
          event.clipboardData.setData(
            "text/html",
            serializeSelectedBlocksHtml(
              view.state.doc,
              range,
              view.dom.ownerDocument,
            ),
          );
          return true;
        },
        cut(view, event) {
          const range = selectedBlockRange(view.state);
          if (!range || !event.clipboardData) {
            return false;
          }
          event.preventDefault();
          event.clipboardData.setData(
            "text/plain",
            serializeSelectedBlocksText(view.state.doc, range),
          );
          event.clipboardData.setData(
            "text/html",
            serializeSelectedBlocksHtml(
              view.state.doc,
              range,
              view.dom.ownerDocument,
            ),
          );
          if (view.editable) {
            const tr = createReplaceBlockRangeTransaction(view.state);
            if (tr) {
              view.dispatch(tr);
            }
          }
          return true;
        },
        beforeinput(view, event) {
          if (
            !view.editable ||
            !isMarqueeActive(view.state) ||
            event.inputType !== "insertText" ||
            !event.data
          ) {
            return false;
          }
          event.preventDefault();
          const paragraph = view.state.schema.nodes.paragraph.create(
            null,
            Fragment.from(view.state.schema.text(event.data)),
          );
          const tr = createReplaceBlockRangeTransaction(view.state, paragraph);
          if (tr) {
            view.dispatch(tr);
          }
          return true;
        },
      },
    },
    view(editorView) {
      const scrollHost =
        editorView.dom.closest<HTMLElement>(".native-surface") ??
        editorView.dom.parentElement;
      if (!scrollHost) {
        return {};
      }
      const doc = scrollHost.ownerDocument;
      const win = doc.defaultView;
      if (!win) {
        return {};
      }
      let cancel: (() => void) | undefined;

      function start(event: PointerEvent) {
        const target = event.target as HTMLElement | null;
        if (!target || !editorView.editable || editorView.composing) {
          return;
        }
        const area = scrollHost.getBoundingClientRect();
        if (
          event.button !== 0 ||
          !event.isPrimary ||
          event.pointerType !== "mouse" ||
          event.shiftKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.clientX >= area.left + scrollHost.clientWidth ||
          event.clientY >= area.top + scrollHost.clientHeight ||
          target.closest(
            "[data-block-id],button,input,textarea,select,.block-handle,.spark-widget",
          ) ||
          (target !== scrollHost && target !== editorView.dom)
        ) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        cancel?.();

        const original = editorView.state.doc;
        const pointerId = event.pointerId;
        const originX = event.clientX - area.left + scrollHost.scrollLeft;
        const originY = event.clientY - area.top + scrollHost.scrollTop;
        const layer = doc.createElement("div");
        layer.className = "block-marquee";
        layer.setAttribute("aria-hidden", "true");

        const controller = new AbortController();
        const { signal } = controller;
        let x = event.clientX;
        let y = event.clientY;
        let frame = 0;
        let dragging = false;
        let first = 0;
        let last = -1;

        try {
          scrollHost.setPointerCapture(pointerId);
        } catch {
          // Synthetic pointer events in tests may not have an active pointer ID.
        }

        let lastPreview: BlockRange | null = null;

        function setPreview(nextPreview: BlockRange | null) {
          if (sameRange(lastPreview, nextPreview)) {
            return;
          }
          lastPreview = nextPreview;
          if (!editorView.isDestroyed && editorView.state.doc === original) {
            editorView.dispatch(
              editorView.state.tr.setMeta(marqueePluginKey, {
                preview: nextPreview,
              }),
            );
          }
        }

        function close() {
          controller.abort();
          win.cancelAnimationFrame(frame);
          if (scrollHost.hasPointerCapture(pointerId)) {
            scrollHost.releasePointerCapture(pointerId);
          }
          layer.remove();
          setPreview(null);
          cancel = undefined;
        }
        cancel = close;

        function schedule() {
          if (!frame) {
            frame = win.requestAnimationFrame(() => draw(true));
          }
        }

        function draw(autoScroll: boolean) {
          frame = 0;
          if (
            !editorView.dom.isConnected ||
            editorView.state.doc !== original
          ) {
            close();
            return;
          }
          if (!dragging) {
            if (Math.hypot(x - event.clientX, y - event.clientY) < 4) {
              return;
            }
            dragging = true;
            doc.body.append(layer);
          }

          const viewport = scrollHost.getBoundingClientRect();
          const rightEdge = viewport.left + scrollHost.clientWidth;
          const bottomEdge = viewport.top + scrollHost.clientHeight;
          const anchorX = viewport.left + originX - scrollHost.scrollLeft;
          const anchorY = viewport.top + originY - scrollHost.scrollTop;
          const pointerX = Math.max(viewport.left, Math.min(x, rightEdge));
          const pointerY = Math.max(viewport.top, Math.min(y, bottomEdge));
          const left = Math.min(anchorX, pointerX);
          const right = Math.max(anchorX, pointerX);
          const top = Math.min(anchorY, pointerY);
          const bottom = Math.max(anchorY, pointerY);
          const clipLeft = Math.max(left, viewport.left);
          const clipTop = Math.max(top, viewport.top);

          layer.style.left = clipLeft + "px";
          layer.style.top = clipTop + "px";
          layer.style.width =
            Math.max(1, Math.min(right, rightEdge) - clipLeft) + "px";
          layer.style.height =
            Math.max(1, Math.min(bottom, bottomEdge) - clipTop) + "px";

          const pageRect = editorView.dom.getBoundingClientRect();
          const pageStyle = win.getComputedStyle(editorView.dom);
          const columnLeft = pageRect.left + parseFloat(pageStyle.paddingLeft);
          const columnRight =
            pageRect.right - parseFloat(pageStyle.paddingRight);
          const blockElements = Array.from(
            editorView.dom.querySelectorAll<HTMLElement>(
              ":scope > [data-block-id]",
            ),
          );
          const lockedLeading = isLockedFrontmatter(original, 0);

          first = blockElements.length;
          last = -1;
          if (right >= columnLeft && left <= columnRight) {
            for (let i = 0; i < blockElements.length; i++) {
              if (i === 0 && lockedLeading) {
                continue;
              }
              const rect = blockElements[i].getBoundingClientRect();
              if (rect.bottom > top && rect.top < bottom) {
                if (i < first) {
                  first = i;
                }
                if (i > last) {
                  last = i;
                }
              }
            }
          }

          setPreview(
            first <= last ? { fromIndex: first, toIndex: last } : null,
          );

          if (autoScroll) {
            const previous = scrollHost.scrollTop;
            if (y < viewport.top + 24) {
              scrollHost.scrollTop -= 12;
            } else if (y > bottomEdge - 24) {
              scrollHost.scrollTop += 12;
            }
            if (scrollHost.scrollTop !== previous) {
              schedule();
            }
          }
        }

        const onMove = (moveEvent: PointerEvent) => {
          if (moveEvent.pointerId === pointerId) {
            x = moveEvent.clientX;
            y = moveEvent.clientY;
            win.cancelAnimationFrame(frame);
            draw(true);
          }
        };
        const onUp = (upEvent: PointerEvent) => {
          if (upEvent.pointerId !== pointerId) {
            return;
          }
          x = upEvent.clientX;
          y = upEvent.clientY;
          win.cancelAnimationFrame(frame);
          draw(false);
          const didDrag = dragging;
          const selectedFirst = first;
          const selectedLast = last;
          close();
          if (editorView.isDestroyed || editorView.state.doc !== original) {
            return;
          }
          if (didDrag) {
            editorView.focus();
            if (selectedFirst <= selectedLast) {
              const tr = createSelectBlockRangeTransaction(editorView.state, {
                fromIndex: selectedFirst,
                toIndex: selectedLast,
              });
              if (tr) {
                editorView.dispatch(tr);
              }
            } else {
              const clearTr = clearMarqueeTransaction(editorView.state);
              if (clearTr) {
                editorView.dispatch(clearTr);
              }
            }
          } else {
            handleSingleMarginClick(editorView, upEvent, x, y);
          }
        };

        win.addEventListener("pointermove", onMove, { signal });
        win.addEventListener("pointerup", onUp, { signal });
        scrollHost.addEventListener("lostpointercapture", close, { signal });
        win.addEventListener("pointercancel", close, { signal });
        scrollHost.addEventListener("scroll", schedule, { signal });
        win.addEventListener("blur", close, { signal });
        doc.addEventListener(
          "keydown",
          (keyEvent) => {
            if (keyEvent.key === "Escape") {
              keyEvent.preventDefault();
              keyEvent.stopPropagation();
              close();
            }
          },
          { capture: true, signal },
        );
      }

      scrollHost.addEventListener("pointerdown", start, true);
      return {
        update(_view, prevState) {
          if (editorView.state.doc !== prevState.doc) {
            cancel?.();
          }
        },
        destroy() {
          cancel?.();
          scrollHost.removeEventListener("pointerdown", start, true);
        },
      };
    },
  });
}
