import { closeHistory } from "prosemirror-history";
import { Plugin, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { schema } from "../../core/blockSchema.js";
import { api, get } from "../../renderer/store";

const highlightName = "spark-spelling";
const ignoredElements =
  "pre,code,button,input,textarea,select,svg,math,sup,.equation,.inline-math,.spark-widget,.spark-token,.code-block-header,.panel-header,.block-handle,.table-grips,.database,.media-frame";
const words = /\p{L}[\p{L}\p{M}]*(?:['’\u200c]\p{L}[\p{L}\p{M}]*)*/gu;

export const DEFAULT_SPELL_CACHE_LIMIT = 8192;

// Bounded LRU cache so large documents never wipe all cached dictionary lookups.
export class BoundedWordCache {
  private readonly entries = new Map<string, boolean>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_SPELL_CACHE_LIMIT) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get size() {
    return this.entries.size;
  }

  get(word: string): boolean | undefined {
    const value = this.entries.get(word);
    if (value !== undefined) {
      this.entries.delete(word);
      this.entries.set(word, value);
    }
    return value;
  }

  set(word: string, value: boolean) {
    if (this.entries.has(word)) {
      this.entries.delete(word);
    } else if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) {
        this.entries.delete(oldest);
      }
    }
    this.entries.set(word, value);
  }

  clear() {
    this.entries.clear();
  }
}

export type SpellingCorrection = {
  suggestions: string[];
  replace: (replacement: string) => void;
};

const correctionResolvers = new WeakMap<
  EditorView,
  (event: MouseEvent) => SpellingCorrection | undefined
>();

export function spellingCorrections(
  view: EditorView,
  event: MouseEvent,
): SpellingCorrection | undefined {
  return correctionResolvers.get(view)?.(event);
}

function resolveWordRange(
  view: EditorView,
  node: Text,
  startOffset: number,
  endOffset: number,
  expectedWord: string,
) {
  let from: number;
  let to: number;
  try {
    from = view.posAtDOM(node, startOffset);
    to = view.posAtDOM(node, endOffset);
  } catch {
    return null;
  }
  if (from >= to || to > view.state.doc.content.size) {
    return null;
  }
  const $inside = view.state.doc.resolve(from + 1);
  if (
    $inside.parent.type.spec.code ||
    schema.marks.code.isInSet($inside.marks())
  ) {
    return null;
  }
  if (view.state.doc.textBetween(from, to) !== expectedWord) {
    return null;
  }
  return { from, to, marks: $inside.marks() };
}

// Highlight misspelled prose words incrementally using Electron's local
// spellchecker and expose right-click replacement actions preserving marks.
export function spellingPlugin() {
  return new Plugin({
    view(editorView) {
      const checked = new BoundedWordCache(DEFAULT_SPELL_CACHE_LIMIT);
      const marked = new Map<Text, Range[]>();
      const dirtyNodes = new Set<Node>();
      const removedNodes = new Set<Node>();
      let fullScanPending = true;
      let frame = 0;
      let wasVisible = false;
      let lastSpellcheck = Boolean(get().preferences.spellcheck);

      function cleanupEmptyHighlight() {
        if (typeof CSS === "undefined" || !CSS.highlights) {
          return;
        }
        const highlight = CSS.highlights.get(highlightName);
        if (highlight && !highlight.size) {
          CSS.highlights.delete(highlightName);
        }
      }

      function clearNodeMarks(node: Text, highlight: Highlight | undefined) {
        const existing = marked.get(node);
        if (!existing) {
          return;
        }
        if (highlight) {
          for (const range of existing) {
            highlight.delete(range);
          }
        }
        marked.delete(node);
      }

      function pruneNode(node: Node, highlight: Highlight | undefined) {
        if (node instanceof Text) {
          clearNodeMarks(node, highlight);
          return;
        }
        if (node instanceof Element) {
          const walker = editorView.dom.ownerDocument.createTreeWalker(
            node,
            NodeFilter.SHOW_TEXT,
          );
          for (let next = walker.nextNode(); next; next = walker.nextNode()) {
            clearNodeMarks(next as Text, highlight);
          }
        }
      }

      function removeMarks() {
        if (typeof CSS === "undefined" || !CSS.highlights) {
          marked.clear();
          return;
        }
        const highlight = CSS.highlights.get(highlightName);
        for (const list of marked.values()) {
          for (const range of list) {
            highlight?.delete(range);
          }
        }
        marked.clear();
        cleanupEmptyHighlight();
      }

      function isVisible() {
        if (!editorView.dom.isConnected) {
          return false;
        }
        if (typeof editorView.dom.checkVisibility === "function") {
          return editorView.dom.checkVisibility({ checkVisibilityCSS: true });
        }
        return editorView.dom.getClientRects().length > 0;
      }

      function getOrCreateHighlight() {
        let highlight = CSS.highlights.get(highlightName);
        if (!highlight) {
          highlight = new Highlight();
          CSS.highlights.set(highlightName, highlight);
        }
        return highlight;
      }

      function scanTextNode(node: Text, scanned: Set<Text>) {
        if (scanned.has(node)) {
          return;
        }
        scanned.add(node);
        const existingHighlight = CSS.highlights.get(highlightName);
        clearNodeMarks(node, existingHighlight);
        if (!node.isConnected || !editorView.dom.contains(node)) {
          return;
        }
        const parent = node.parentElement;
        if (!parent || parent.closest(ignoredElements)) {
          return;
        }
        const doc = editorView.dom.ownerDocument;
        const nextRanges: Range[] = [];
        for (const match of node.data.matchAll(words)) {
          const word = match[0];
          if (word.length > 80) {
            continue;
          }
          let misspelled = checked.get(word);
          if (misspelled === undefined) {
            misspelled = Boolean(api.isWordMisspelled(word));
            checked.set(word, misspelled);
          }
          if (!misspelled) {
            continue;
          }
          const start = match.index ?? 0;
          const end = start + word.length;
          if (!resolveWordRange(editorView, node, start, end, word)) {
            continue;
          }
          const range = doc.createRange();
          range.setStart(node, start);
          range.setEnd(node, end);
          nextRanges.push(range);
        }
        if (nextRanges.length) {
          const highlight = getOrCreateHighlight();
          marked.set(node, nextRanges);
          for (const range of nextRanges) {
            highlight.add(range);
          }
        }
      }

      function scanSubtree(root: Node, scanned: Set<Text>) {
        if (root instanceof Text) {
          scanTextNode(root, scanned);
          return;
        }
        if (!(root instanceof Element)) {
          return;
        }
        if (!root.isConnected || !editorView.dom.contains(root)) {
          pruneNode(root, CSS.highlights.get(highlightName));
          return;
        }
        if (root.closest(ignoredElements)) {
          pruneNode(root, CSS.highlights.get(highlightName));
          return;
        }
        const walker = editorView.dom.ownerDocument.createTreeWalker(
          root,
          NodeFilter.SHOW_TEXT,
        );
        for (let next = walker.nextNode(); next; next = walker.nextNode()) {
          scanTextNode(next as Text, scanned);
        }
      }

      function scan() {
        frame = 0;
        const visible = isVisible();
        const spellcheckOn = Boolean(get().preferences.spellcheck);
        wasVisible = visible;
        lastSpellcheck = spellcheckOn;
        if (
          editorView.isDestroyed ||
          !editorView.editable ||
          !visible ||
          !spellcheckOn ||
          typeof CSS === "undefined" ||
          !CSS.highlights ||
          typeof api.isWordMisspelled !== "function"
        ) {
          dirtyNodes.clear();
          removedNodes.clear();
          fullScanPending = true;
          removeMarks();
          return;
        }

        const scanned = new Set<Text>();
        if (fullScanPending) {
          fullScanPending = false;
          dirtyNodes.clear();
          removedNodes.clear();
          removeMarks();
          scanSubtree(editorView.dom, scanned);
          cleanupEmptyHighlight();
          return;
        }

        const highlight = CSS.highlights.get(highlightName);
        for (const removed of removedNodes) {
          if (!removed.isConnected || !editorView.dom.contains(removed)) {
            pruneNode(removed, highlight);
          }
        }
        removedNodes.clear();

        const targets = [...dirtyNodes];
        dirtyNodes.clear();
        for (const target of targets) {
          scanSubtree(target, scanned);
        }
        cleanupEmptyHighlight();
      }

      function schedule(full = false) {
        if (full) {
          fullScanPending = true;
        }
        if (!frame) {
          frame = requestAnimationFrame(scan);
        }
      }

      function corrections(event: MouseEvent): SpellingCorrection | undefined {
        if (
          editorView.isDestroyed ||
          !editorView.editable ||
          editorView.composing ||
          !get().preferences.spellcheck ||
          typeof api.spellingSuggestions !== "function"
        ) {
          return undefined;
        }
        const caret = editorView.dom.ownerDocument.caretPositionFromPoint?.(
          event.clientX,
          event.clientY,
        );
        if (
          !(caret?.offsetNode instanceof Text) ||
          !editorView.dom.contains(caret.offsetNode)
        ) {
          return undefined;
        }
        const node = caret.offsetNode;
        const range = marked
          .get(node)
          ?.find((mark) =>
            Array.from(mark.getClientRects()).some(
              (rect) =>
                event.clientX >= rect.left &&
                event.clientX <= rect.right &&
                event.clientY >= rect.top &&
                event.clientY <= rect.bottom,
            ),
          );
        if (!range) {
          return undefined;
        }
        const word = range.toString();
        const original = editorView.state.doc;
        const resolved = resolveWordRange(
          editorView,
          node,
          range.startOffset,
          range.endOffset,
          word,
        );
        if (!resolved) {
          return undefined;
        }
        const suggestions: string[] = api.spellingSuggestions(word) ?? [];
        if (!suggestions.length) {
          return undefined;
        }
        return {
          suggestions,
          replace(replacement: string) {
            if (
              editorView.isDestroyed ||
              !editorView.dom.isConnected ||
              !editorView.editable ||
              editorView.dom.closest("[inert]") ||
              editorView.state.doc !== original
            ) {
              return;
            }
            const tr = editorView.state.tr.replaceWith(
              resolved.from,
              resolved.to,
              schema.text(replacement, resolved.marks),
            );
            tr.setSelection(
              TextSelection.create(tr.doc, resolved.from + replacement.length),
            );
            editorView.dispatch(closeHistory(tr));
            editorView.focus();
          },
        };
      }

      correctionResolvers.set(editorView, corrections);
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === "characterData") {
            dirtyNodes.add(record.target);
          } else if (record.type === "childList") {
            for (const removed of record.removedNodes) {
              removedNodes.add(removed);
            }
            for (const added of record.addedNodes) {
              dirtyNodes.add(added);
            }
          }
        }
        if (dirtyNodes.size || removedNodes.size) {
          schedule(false);
        }
      });
      observer.observe(editorView.dom, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      const resizeObserver =
        typeof ResizeObserver !== "undefined"
          ? new ResizeObserver(() => {
              const visible = isVisible();
              if (visible !== wasVisible) {
                schedule(visible);
              }
            })
          : null;
      resizeObserver?.observe(editorView.dom);
      const unlisten =
        typeof api.listen === "function"
          ? api.listen(({ event }) => {
              if (event === "spelling-ready") {
                checked.clear();
                schedule(true);
              }
            })
          : () => {};
      schedule(true);

      return {
        update(view, prevState) {
          const visible = isVisible();
          const spellcheckOn = Boolean(get().preferences.spellcheck);
          if (!view.editable || !visible || !spellcheckOn) {
            if (wasVisible || marked.size) {
              schedule(false);
            }
            return;
          }
          if (!wasVisible || !lastSpellcheck) {
            schedule(true);
            return;
          }
          if (view.state.doc !== prevState.doc) {
            const $from = view.state.selection.$from;
            if ($from.depth >= 1 && typeof view.nodeDOM === "function") {
              const blockDom = view.nodeDOM($from.before(1));
              if (blockDom) {
                dirtyNodes.add(blockDom);
              }
            }
            schedule(false);
          }
        },
        destroy() {
          correctionResolvers.delete(editorView);
          unlisten();
          observer.disconnect();
          resizeObserver?.disconnect();
          if (frame) {
            cancelAnimationFrame(frame);
          }
          dirtyNodes.clear();
          removedNodes.clear();
          removeMarks();
        },
      };
    },
  });
}
