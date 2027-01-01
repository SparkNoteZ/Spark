import { it, expect, vi, afterEach } from "vitest";
import { EditorState } from "prosemirror-state";
import { schema } from "../../src/core/blockSchema.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

class FakeText {
  constructor(data, parentElement) {
    this.nodeType = 3;
    this.data = data;
    this.parentElement = parentElement;
    this.isConnected = true;
  }
}

class FakeElement {
  constructor(tagName, children = []) {
    this.nodeType = 1;
    this.tagName = tagName;
    this.children = children;
    this.isConnected = true;
    for (const child of children) {
      child.parentElement = this;
    }
  }
  closest() {
    return null;
  }
  checkVisibility() {
    return this.isConnected;
  }
  contains(node) {
    if (node === this) {
      return true;
    }
    return this.children.some(
      (child) =>
        child === node ||
        (child instanceof FakeElement && child.contains(node)),
    );
  }
}

function createFakeDom(paragraphs) {
  const textNodes = [];
  const pEls = paragraphs.map((text) => {
    const p = new FakeElement("P");
    const t = new FakeText(text, p);
    p.children.push(t);
    textNodes.push(t);
    return p;
  });
  const root = new FakeElement("DIV", pEls);
  const walkTexts = (node, out = []) => {
    if (node instanceof FakeText) {
      out.push(node);
    } else if (node instanceof FakeElement) {
      for (const child of node.children) {
        walkTexts(child, out);
      }
    }
    return out;
  };
  const ownerDocument = {
    createTreeWalker(start) {
      const list = walkTexts(start);
      let idx = 0;
      return {
        nextNode() {
          return idx < list.length ? list[idx++] : null;
        },
      };
    },
    createRange() {
      return {
        startContainer: null,
        startOffset: 0,
        endContainer: null,
        endOffset: 0,
        setStart(node, offset) {
          this.startContainer = node;
          this.startOffset = offset;
        },
        setEnd(node, offset) {
          this.endContainer = node;
          this.endOffset = offset;
        },
        toString() {
          return this.startContainer.data.slice(
            this.startOffset,
            this.endOffset,
          );
        },
      };
    },
  };
  root.ownerDocument = ownerDocument;
  return { root, textNodes, pEls };
}

it("evicts only the least recently used word entries instead of clearing the full cache", async () => {
  vi.stubGlobal("window", { spark: {} });
  const { BoundedWordCache } = await import("../../src/editor/blocks/spelling.ts");
  expect(typeof BoundedWordCache).toBe("function");

  const cache = new BoundedWordCache(3);
  cache.set("alpha", false);
  cache.set("beta", true);
  cache.set("gamma", false);
  // Touch alpha so beta becomes the oldest entry.
  expect(cache.get("alpha")).toBe(false);
  cache.set("delta", true);

  expect(cache.size).toBe(3);
  expect(cache.get("beta")).toBeUndefined();
  expect(cache.get("alpha")).toBe(false);
  expect(cache.get("gamma")).toBe(false);
  expect(cache.get("delta")).toBe(true);
});

it("incrementally scans only mutated text nodes and preserves cached results beyond 4096 distinct words", async () => {
  const highlights = new Map();
  class FakeHighlight extends Set {}
  let pendingRaf = null;
  let mutationCallback = null;

  const isWordMisspelled = vi.fn((word) => word.startsWith("wrng"));
  const api = {
    isWordMisspelled,
    spellingSuggestions: vi.fn(() => ["wrong"]),
    listen: vi.fn(() => () => {}),
  };

  vi.stubGlobal("window", {
    spark: api,
    setTimeout: () => 1,
    clearTimeout: vi.fn(),
  });
  vi.stubGlobal("CSS", { highlights });
  vi.stubGlobal("Highlight", FakeHighlight);
  vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
  vi.stubGlobal("Text", FakeText);
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("requestAnimationFrame", (cb) => {
    pendingRaf = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    pendingRaf = null;
  });
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(cb) {
        mutationCallback = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );

  const store = await import("../../src/renderer/store");
  store.refresh({ preferences: { spellcheck: true } });

  const { spellingPlugin } = await import("../../src/editor/blocks/spelling.ts");

  // Build 150 paragraphs containing 4,500 distinct misspelled words (> 4096).
  const alphaCode = (n) => {
    let out = "";
    let v = n;
    for (let i = 0; i < 3; i++) {
      out = String.fromCharCode(97 + (v % 26)) + out;
      v = Math.floor(v / 26);
    }
    return out;
  };
  const paragraphs = [];
  for (let p = 0; p < 150; p++) {
    const words = [];
    for (let w = 0; w < 30; w++) {
      words.push(`wrng${alphaCode(p * 30 + w)}`);
    }
    paragraphs.push(words.join(" "));
  }
  const { root, textNodes } = createFakeDom(paragraphs);
  const makeDoc = (paras) =>
    schema.node(
      "doc",
      null,
      paras.map((line) =>
        schema.node("paragraph", { id: "p" }, line ? [schema.text(line)] : []),
      ),
    );
  const initialDoc = makeDoc(paragraphs);
  const plugin = spellingPlugin();
  const state = EditorState.create({ doc: initialDoc, plugins: [plugin] });

  const offsets = new Map();
  const buildOffsets = (paras) => {
    offsets.clear();
    let pos = 1;
    for (let i = 0; i < paras.length; i++) {
      offsets.set(textNodes[i], pos);
      pos += paras[i].length + 2;
    }
  };
  buildOffsets(paragraphs);

  const view = {
    dom: root,
    editable: true,
    isDestroyed: false,
    composing: false,
    state,
    posAtDOM(node, offset) {
      return offsets.get(node) + offset;
    },
  };

  const pluginView = plugin.spec.view(view);
  expect(pendingRaf).toBeTypeOf("function");
  const firstScan = pendingRaf;
  pendingRaf = null;
  firstScan();

  const highlight = highlights.get("spark-spelling");
  expect(highlight.size).toBe(4500);
  const callsAfterInitial = isWordMisspelled.mock.calls.length;
  expect(callsAfterInitial).toBe(4500);

  // Edit ONLY the first paragraph by appending one new misspelled word.
  const updatedParagraphs = [...paragraphs];
  updatedParagraphs[0] = updatedParagraphs[0] + " wrngextra";
  textNodes[0].data = updatedParagraphs[0];
  buildOffsets(updatedParagraphs);
  const nextState = EditorState.create({
    doc: makeDoc(updatedParagraphs),
    plugins: [plugin],
  });
  const prevState = view.state;
  view.state = nextState;

  mutationCallback([
    {
      type: "characterData",
      target: textNodes[0],
      addedNodes: [],
      removedNodes: [],
    },
  ]);
  pluginView.update(view, prevState);

  expect(pendingRaf).toBeTypeOf("function");
  const incrementalScan = pendingRaf;
  pendingRaf = null;
  incrementalScan();

  // Only the new word should be checked against the spellchecker, not all 4,500 words!
  const callsOnEdit = isWordMisspelled.mock.calls.length - callsAfterInitial;
  expect(callsOnEdit).toBeLessThanOrEqual(5);
  expect(highlight.size).toBe(4501);

  pluginView.destroy();
  expect(highlights.has("spark-spelling")).toBe(false);
});
