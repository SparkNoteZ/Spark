import { it, expect, vi, afterEach } from "vitest";

vi.mock("dompurify", () => ({
  default: {
    sanitize: (html) => String(html),
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function createFakeNode(tagName) {
  const el = {
    tagName: tagName.toUpperCase(),
    className: "",
    dir: "",
    textContent: "",
    innerHTML: "",
    value: "",
    placeholder: "",
    title: "",
    type: "",
    hidden: false,
    disabled: false,
    rows: 1,
    checked: false,
    isConnected: true,
    style: {},
    dataset: {},
    attrs: {},
    children: [],
    parentElement: null,
    content: {
      querySelectorAll: () => [],
      querySelector: () => null,
      cloneNode: () => createFakeNode("div"),
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    get childElementCount() {
      return this.children.length;
    },
    get scrollHeight() {
      return 24;
    },
    setAttribute(name, val) {
      this.attrs[name] = String(val);
    },
    getAttribute(name) {
      return this.attrs[name] ?? null;
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === "object") {
          n.parentElement = this;
          this.children.push(n);
        }
      }
    },
    replaceChildren(...nodes) {
      for (const child of this.children) {
        child.parentElement = null;
      }
      this.children = [];
      this.append(...nodes);
    },
    contains(target) {
      if (target === this) {
        return true;
      }
      return this.children.some(
        (child) =>
          child === target || (child.contains && child.contains(target)),
      );
    },
    focus() {},
    blur() {},
    select() {},
    setSelectionRange() {},
    addEventListener() {},
    removeEventListener() {},
    remove() {
      this.isConnected = false;
    },
  };
  return el;
}

it("cleans up widget flusher registrations on destroy, replacement and Escape without global flush", async () => {
  const fakeDoc = {
    activeElement: null,
    compatMode: "CSS1Compat",
    documentElement: createFakeNode("html"),
    body: createFakeNode("body"),
    createElement: (tag) => createFakeNode(tag),
    getElementsByTagName: () => [],
    querySelector: () => null,
    querySelectorAll: () => [],
    createTreeWalker: () => ({ nextNode: () => null }),
  };
  vi.stubGlobal("document", fakeDoc);
  vi.stubGlobal("window", {
    spark: {
      note: vi.fn(async () => ({ text: "" })),
    },
    setTimeout: () => 1,
    clearTimeout: vi.fn(),
    getSelection: () => ({ isCollapsed: true }),
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("HTMLElement", Object);
  vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });

  const store = await import("../../src/renderer/store");
  const widgets = await import("../../src/editor/blocks/nativeWidgets.ts");

  expect(store.activeWidgetFlusherCount()).toBe(0);

  // Repeat mount -> edit -> replace -> destroy across all audited widget types.
  for (let cycle = 0; cycle < 3; cycle++) {
    const cleanups = [];
    const registerCleanup = (fn) => cleanups.push(fn);

    // 1. YAML properties
    widgets.renderYamlProperties(
      "---\nowner: alice\n---",
      true,
      () => {},
      registerCleanup,
    );
    // 2. Footnote definition
    widgets.renderInPlaceFootnote(
      "f1",
      "1",
      "Body",
      true,
      () => {},
      undefined,
      registerCleanup,
    );
    // 3. Link reference definition
    widgets.renderInPlaceLinkDef(
      "ref",
      "https://example.com",
      "",
      true,
      () => {},
      registerCleanup,
    );
    // 4. In-place inline math (autoEdit)
    cleanups.push(
      widgets.mountInPlaceInlineMath(
        createFakeNode("span"),
        "x+1",
        true,
        () => {},
        () => {},
        true,
      ),
    );
    // 5. In-place display math (autoEdit)
    cleanups.push(
      widgets.mountInPlaceDisplayMath(
        createFakeNode("div"),
        "E=mc^2",
        true,
        () => {},
        true,
        () => {},
      ),
    );
    // 6. Mermaid diagram
    cleanups.push(
      widgets.mountInPlaceMermaid(
        createFakeNode("div"),
        "flowchart LR\n  A --> B",
        true,
        () => {},
      ),
    );
    // 7. HTML block
    cleanups.push(
      widgets.mountInPlaceHtml(
        createFakeNode("div"),
        "<div>hi</div>",
        true,
        () => {},
        true,
      ),
    );
    // 8. Embed target picker (autoEdit)
    cleanups.push(
      widgets.mountInPlaceEmbed(
        createFakeNode("div"),
        "Other",
        "Current.md",
        "",
        true,
        () => {},
        () => {},
        true,
      ),
    );

    expect(store.activeWidgetFlusherCount()).toBe(8);

    // Simulate ProseMirror NodeView destroy (replacement / Undo / Redo / close).
    while (cleanups.length) {
      cleanups.pop()?.();
    }
    expect(store.activeWidgetFlusherCount()).toBe(0);
  }
});
