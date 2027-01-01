import { afterEach, expect, it, vi } from "vitest";
import { BlockSession } from "../../src/core/blockSession.js";
import { schema } from "../../src/core/blockSchema.js";
import {
  parseDocument,
  project,
  encodeDocument,
  importDocument,
} from "../../src/core/document.js";
import { EditorState, TextSelection } from "prosemirror-state";
import { history, undo, redo } from "prosemirror-history";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function loadBlockCommands() {
  vi.stubGlobal("window", {
    spark: {},
    setTimeout: () => 1,
    clearTimeout: vi.fn(),
  });
  return import("../../src/editor/blocks/commands.ts");
}

function open(source) {
  return new BlockSession(parseDocument(encodeDocument(source)));
}

it("keeps Markdown punctuation literal in native paragraphs on reopen", () => {
  const session = open("");
  const state = EditorState.create({ doc: session.doc });
  const doc = state.tr.insertText("**literal** | |\n|-").doc;
  const record = session.snapshot(doc);
  const reloaded = new BlockSession(parseDocument(JSON.stringify(record)));
  expect(reloaded.doc.eq(doc)).toBe(true);
  expect(reloaded.doc.firstChild.type.name).toBe("paragraph");
  expect(reloaded.doc.textContent).toBe("**literal** | |\n|-");
  expect(reloaded.doc.firstChild.firstChild.marks.length).toBe(0);
});
it("retains original bytes for untouched rich blocks and undo", () => {
  const source =
    "## سلام\r\n\r\n| A | B |\r\n|:-|--:|\r\n| **Ready** and [status](Other.md) | b |\r\n\r\n```unknown\r\ncode\r\n```\r\n";
  const session = open(source);
  let state = EditorState.create({ doc: session.doc, plugins: [history()] });
  const apply = (tr) => {
    state = state.apply(tr);
  };
  let position;
  state.doc.descendants((node, pos) => {
    if (node.text === "status") {
      position = pos;
    }
  });
  const label = state.doc.nodeAt(position);
  apply(
    state.tr.replaceWith(
      position,
      position + label.nodeSize,
      schema.text("progress", label.marks),
    ),
  );
  const model = session.snapshot(state.doc);
  expect(model.blocks[1].node.type).toBe("table");
  expect(project(model)).toContain("[progress](<Other.md>)");
  expect(project(model)).toContain("**Ready**");
  expect(
    new BlockSession(parseDocument(JSON.stringify(model))).doc.eq(state.doc),
  ).toBe(true);
  undo(state, apply);
  expect(project(session.snapshot(state.doc))).toBe(source);
  redo(state, apply);
  expect(project(session.snapshot(state.doc))).toEqual(project(model));
});
it("retains task, reference, quote, HTML and math source during import", () => {
  const source =
    "- [x] کار\n- [ ] Next\n\n> a quote\n\n$$\na+b\n$$\n\n<div>Body</div>\n\n[[Target|label]]\n\n[^a]: source";
  const session = open(source);
  expect(session.doc.firstChild.firstChild.attrs.checked).toBe(true);
  expect(project(session.snapshot(session.doc))).toBe(source);
  const state = EditorState.create({ doc: session.doc });
  const changed = state.tr.insert(
    1 + state.doc.firstChild.nodeSize + 1,
    schema.text("X"),
  );
  expect(project(session.snapshot(changed.doc))).toContain("[[Target|label]]");
});

it("imports version three once and copies rich documents without flattening", async () => {
  const { importDocument, copyDocument } =
    await import("../../src/core/document.js");
  const source =
    "# Heading\n\n[[Target|label]] and **bold**\n\n| A | B |\n|-|-|\n| one | two |";
  const raw = importDocument(source);
  const saved = parseDocument(raw);
  expect(saved.version).toBe(3);
  expect(saved.blocks.map((record) => record.node.type)).toEqual([
    "heading",
    "paragraph",
    "table",
  ]);
  const copy = parseDocument(copyDocument(raw));
  expect(copy.id).not.toBe(saved.id);
  expect(copy.blocks[0].id).not.toBe(saved.blocks[0].id);
  expect(project(copy)).toBe(source);
  expect(
    new BlockSession(copy).doc.child(1).firstChild.marks[0].attrs.href,
  ).toBe("Target");
});

it("keeps the native layout on an attempted destructive text rewrite", () => {
  const session = open("");
  const id = session.doc.firstChild.attrs.id;
  const column = (text) =>
    schema.nodes.column.create(
      null,
      schema.nodes.paragraph.create(null, schema.text(text)),
    );
  const layout = schema.nodes.columns.create({ id, split: 60 }, [
    column("left"),
    column("right"),
  ]);
  const model = session.snapshot(schema.nodes.doc.create(null, layout));
  const raw = JSON.stringify(model);
  expect(project(parseDocument(raw))).toBe("left\n\nright");
  expect(() => encodeDocument("left\n\nchanged", raw)).toThrow("block editor");
  expect(new BlockSession(parseDocument(raw)).doc.firstChild.attrs.split).toBe(
    60,
  );
});

it("preserves exact RTL/LTR caret offsets, selection ranges and direction across block moves and Undo/Redo", async () => {
  const { createArrangeTransaction, identities } = await loadBlockCommands();
  const session = open("Alpha **middle** omega\n\nپیش میانه پس\n\nLast");
  let state = EditorState.create({
    doc: session.doc,
    plugins: [identities, history()],
  });
  const ids = [];
  state.doc.forEach((node) => ids.push(node.attrs.id));
  const apply = (tr) => {
    state = state.apply(tr);
  };

  // Forward selection on "middle" inside block 0 (LTR formatted paragraph) moved down to index 1.
  const block0Start = 0;
  const middleAnchor = block0Start + 1 + "Alpha ".length;
  const middleHead = middleAnchor + "middle".length;
  apply(
    state.tr.setSelection(
      TextSelection.create(state.doc, middleAnchor, middleHead),
    ),
  );
  const moveDownTr = createArrangeTransaction(state, 0, "move", 1);
  expect(moveDownTr).not.toBeNull();
  apply(moveDownTr);
  expect(state.doc.child(0).attrs.id).toBe(ids[1]);
  expect(state.doc.child(1).attrs.id).toBe(ids[0]);
  expect(state.doc.textBetween(state.selection.from, state.selection.to)).toBe(
    "middle",
  );
  expect(state.selection.anchor).toBeLessThan(state.selection.head);

  // Backward selection inside block 0 (now Persian RTL "پیش میانه پس") moved down to index 1, then back up.
  const persianAnchor = 1 + "پیش میانه".length;
  const persianHead = 1 + "پیش ".length;
  apply(
    state.tr.setSelection(
      TextSelection.create(state.doc, persianAnchor, persianHead),
    ),
  );
  apply(createArrangeTransaction(state, 0, "move", 1));
  expect(state.doc.child(1).attrs.id).toBe(ids[1]);
  expect(state.doc.textBetween(state.selection.from, state.selection.to)).toBe(
    "میانه",
  );
  expect(state.selection.anchor).toBeGreaterThan(state.selection.head);

  // Collapsed caret mid-Persian paragraph moved up to index 0, verified through Undo and Redo.
  const persianStart = state.doc.child(0).nodeSize;
  const caretPos = persianStart + 1 + "پیش می".length;
  apply(state.tr.setSelection(TextSelection.create(state.doc, caretPos)));
  apply(createArrangeTransaction(state, 1, "move", 0));
  expect(state.doc.child(0).attrs.id).toBe(ids[1]);
  expect(state.selection.empty).toBe(true);
  expect(state.selection.anchor).toBe(1 + "پیش می".length);

  undo(state, apply);
  expect(state.doc.child(1).attrs.id).toBe(ids[1]);
  expect(state.selection.anchor).toBe(caretPos);

  redo(state, apply);
  expect(state.doc.child(0).attrs.id).toBe(ids[1]);
  expect(state.selection.anchor).toBe(1 + "پیش می".length);
});

it("locks YAML frontmatter at index 0 against move, delete, duplicate and blocks moving above it", async () => {
  const { createArrangeTransaction, isLockedFrontmatter, identities } =
    await loadBlockCommands();
  for (const header of [
    "---\r\ntopic: layout\r\n---",
    "---\ntopic: layout\n---",
    "---\n---",
  ]) {
    const session = open(header + "\n\nFirst body\n\nSecond body");
    let state = EditorState.create({
      doc: session.doc,
      plugins: [identities, history()],
    });
    const ids = [];
    state.doc.forEach((node) => ids.push(node.attrs.id));

    expect(isLockedFrontmatter(state.doc, 0)).toBe(true);
    expect(isLockedFrontmatter(state.doc, 1)).toBe(false);
    expect(createArrangeTransaction(state, 0, "move", 1)).toBeNull();
    expect(createArrangeTransaction(state, 0, "delete")).toBeNull();
    expect(createArrangeTransaction(state, 0, "duplicate")).toBeNull();
    expect(createArrangeTransaction(state, 1, "move", 0)).toBeNull();
    expect(createArrangeTransaction(state, 2, "move", 0)).toBeNull();

    // Moving block 2 up to index 1 (below YAML) still works and keeps YAML at index 0.
    const tr = createArrangeTransaction(state, 2, "move", 1);
    expect(tr).not.toBeNull();
    state = state.apply(tr);
    expect(state.doc.child(0).attrs.id).toBe(ids[0]);
    expect(state.doc.child(1).attrs.id).toBe(ids[2]);
    expect(state.doc.child(2).attrs.id).toBe(ids[1]);
  }

  // Ordinary horizontal rules at index 0 are not locked frontmatter.
  const ruleSession = open("---\n\nParagraph");
  const ruleState = EditorState.create({ doc: ruleSession.doc });
  expect(isLockedFrontmatter(ruleState.doc, 0)).toBe(false);
  expect(createArrangeTransaction(ruleState, 0, "move", 1)).not.toBeNull();
});

it("computes image resize widths across alignments, directions and bounds", async () => {
  vi.stubGlobal("window", {
    spark: {},
    setTimeout: () => 1,
    clearTimeout: vi.fn(),
  });
  const { computeResizedWidth } = await import("../../src/editor/media.ts");
  expect(
    computeResizedWidth({
      originalWidth: 180,
      availableWidth: 760,
      dragDeltaX: 24,
      alignment: null,
      direction: "ltr",
    }),
  ).toBe(204);
  expect(
    computeResizedWidth({
      originalWidth: 180,
      availableWidth: 760,
      dragDeltaX: 20,
      alignment: "center",
      direction: "ltr",
    }),
  ).toBe(220);
  expect(
    computeResizedWidth({
      originalWidth: 180,
      availableWidth: 760,
      dragDeltaX: -20,
      alignment: "right",
      direction: "ltr",
    }),
  ).toBe(200);
  expect(
    computeResizedWidth({
      originalWidth: 180,
      availableWidth: 760,
      dragDeltaX: -25,
      alignment: null,
      direction: "rtl",
    }),
  ).toBe(205);
  expect(
    computeResizedWidth({
      originalWidth: 180,
      availableWidth: 760,
      dragDeltaX: -500,
      alignment: "left",
      direction: "ltr",
    }),
  ).toBe(48);
  expect(
    computeResizedWidth({
      originalWidth: 180,
      availableWidth: 260,
      dragDeltaX: 300,
      alignment: "left",
      direction: "ltr",
    }),
  ).toBe(260);
  expect(
    computeResizedWidth({
      originalWidth: 180,
      availableWidth: 0,
      dragDeltaX: 24,
      alignment: "left",
      direction: "ltr",
    }),
  ).toBe(180);
});

it("retains callout references and CRLF soft breaks after editing and reopening", () => {
  const source =
    "> [!tip] Test\r\n> see [guide][id]\r\n> and note[^1].\r\n\r\n[id]: https://example.com\r\n\r\n[^1]: more";
  const session = open(source);
  const state = EditorState.create({ doc: session.doc });
  const edited = session.snapshot(state.tr.insertText("Also ", 2).doc);
  expect(project(edited)).toBe(source.replace("see", "Also see"));
  const reopened = new BlockSession(parseDocument(JSON.stringify(edited)));
  const tokens = [];
  reopened.doc.descendants((node) => {
    if (node.type.name === "token") {
      tokens.push(node.attrs.source);
    }
  });
  expect(tokens).toEqual(["[guide][id]", "[^1]"]);
});

it("moves connected table tracks together without splitting merged cells", async () => {
  await loadBlockCommands();
  const { TableMap } = await import("prosemirror-tables");
  const { tableGroups, reorderTable } =
    await import("../../src/editor/blocks/tableReorder.ts");
  const { table, table_row, table_cell, table_header, paragraph } =
    schema.nodes;
  function cell(text, attrs = {}, type = table_cell) {
    return type.createChecked(attrs, paragraph.create(null, schema.text(text)));
  }
  const header = table_row.create(
    null,
    ["A", "B", "C"].map((label, i) =>
      cell(label, { colwidth: [90 + i * 10] }, table_header),
    ),
  );
  const merged = cell("merged", {
    colspan: 2,
    rowspan: 2,
    colwidth: [90, 100],
  });
  const original = table.createChecked({ id: "table-1" }, [
    header,
    table_row.create(null, [merged, cell("one", { colwidth: [110] })]),
    table_row.create(null, [cell("two", { colwidth: [110] })]),
    table_row.create(
      null,
      ["x", "y", "z"].map((label, i) =>
        cell(label, { colwidth: [90 + i * 10] }),
      ),
    ),
  ]);
  expect(tableGroups(TableMap.get(original), false)).toEqual([
    [0],
    [1, 2],
    [3],
  ]);
  expect(tableGroups(TableMap.get(original), true)).toEqual([[0, 1], [2]]);
  const rows = reorderTable(original, false, 1, 2);
  const columns = reorderTable(rows, true, 0, 1);
  expect(columns.attrs.id).toBe("table-1");
  expect(columns.child(2).child(1)).toBe(merged);
  expect(columns.child(3).textContent).toBe("two");
  expect(columns.child(0).textContent).toBe("CAB");
  expect(TableMap.get(columns).problems).toBeNull();
  const movedHeader = reorderTable(original, false, 0, 2);
  expect(movedHeader.firstChild.firstChild.type).toBe(table_header);
  expect(movedHeader.lastChild.firstChild.type).toBe(table_cell);
  expect(reorderTable(movedHeader, false, 2, 0).eq(original)).toBe(true);
});

it("upgrades legacy v3 callouts, quotes, lists and inline style tags natively without rewriting untouched files", () => {
  const legacy = {
    format: "spark",
    version: 3,
    id: "legacy-callouts",
    trailing: "",
    blocks: [
      {
        id: "b1",
        before: "",
        version: 1,
        type: "special",
        node: {
          type: "special",
          attrs: { id: "b1", source: "> [!quote] Author\n> Quoted line" },
        },
        original: "> [!quote] Author\n> Quoted line",
      },
      {
        id: "b2",
        before: "\n\n",
        version: 1,
        type: "special",
        node: {
          type: "special",
          attrs: {
            id: "b2",
            source: "::: {dir=rtl}\n> [!note]- عنوان\n> بدنه\n:::",
          },
        },
      },
      {
        id: "b3",
        before: "\n\n",
        version: 1,
        type: "component",
        node: {
          type: "component",
          attrs: { id: "b3", kind: "Callout", value: "Legacy body" },
        },
      },
    ],
  };
  const session = new BlockSession(legacy);
  expect(session.doc.child(0).type.name).toBe("panel");
  expect(session.doc.child(0).attrs.kind).toBe("quote");
  expect(session.doc.child(1).type.name).toBe("panel");
  expect(session.doc.child(1).attrs.fold).toBe("-");
  expect(session.doc.child(1).attrs.direction).toBe("rtl");
  expect(session.doc.child(2).type.name).toBe("panel");
  expect(session.snapshot(session.doc)).toEqual(legacy);

  const state = EditorState.create({ doc: session.doc });
  const edited = session.snapshot(state.tr.insertText("Edited ", 2).doc);
  expect(edited.blocks[0].type).toBe("panel");
  expect(project(edited)).toContain("> [!quote] Author\n> Edited Quoted line");

  const edgeSession = open(
    '>\n\n> <div>html</div>\n\n- > Nested quote\n\nHello <u>under</u> and <span style="color:#d03145">red</span>',
  );
  expect(edgeSession.doc.child(0).type.name).toBe("blockquote");
  expect(edgeSession.doc.child(1).type.name).toBe("blockquote");
  expect(edgeSession.doc.child(2).type.name).toBe("bullet_list");
  const marks = [];
  edgeSession.doc.child(3).descendants((node) => {
    if (node.isText && node.marks.length) {
      marks.push([node.text, node.marks.map((mark) => mark.type.name)]);
    }
  });
  expect(marks).toEqual([
    ["under", ["underline"]],
    ["red", ["paint"]],
  ]);
});

it("quotes multiline HTML once after editing a sibling paragraph", () => {
  const source = "> intro\n> \n> <div>\n> hello\n> </div>";
  const session = open(source);
  const state = EditorState.create({ doc: session.doc });
  const edited = session.snapshot(state.tr.insertText("New ", 2).doc);
  expect(project(edited)).toBe(source.replace("intro", "New intro"));
});

it("keeps document definitions outside an unclosed callout fence", () => {
  const definition = "[x]: https://example.com";
  const session = open(
    "> [!note]\n> [link][x]\n> ```js\n> [x]\n\n" + definition,
  );
  const panel = session.doc.firstChild;
  expect(panel.firstChild.firstChild.type.name).toBe("token");
  expect(panel.lastChild.textContent).toBe("[x]");
  const state = EditorState.create({ doc: session.doc });
  const edited = session.snapshot(state.tr.insertText("See ", 2).doc);
  expect(project(edited).split(definition)).toHaveLength(2);
});

it.each(["+", "-"])(
  "restores legacy panel fold %s from the original header",
  (fold) => {
    const source = "> [!note]" + fold + " Title\n> body";
    const legacy = parseDocument(importDocument(source));
    const attrs = legacy.blocks[0].node.attrs;
    delete attrs.fold;
    attrs.title = fold + " Title";
    const session = new BlockSession(legacy);
    expect(session.snapshot(session.doc)).toEqual(legacy);
    expect(session.doc.firstChild.attrs).toMatchObject({
      fold,
      title: "Title",
    });
    const state = EditorState.create({ doc: session.doc });
    const edited = session.snapshot(state.tr.insertText("New ", 2).doc);
    expect(project(edited)).toBe(source.replace("body", "New body"));
    expect(new BlockSession(edited).doc.firstChild.attrs.fold).toBe(fold);
  },
);

it("keeps a literal leading minus in a legacy panel title", () => {
  const legacy = parseDocument(importDocument("> [!note] - Title\n> body"));
  delete legacy.blocks[0].node.attrs.fold;
  expect(new BlockSession(legacy).doc.firstChild.attrs).toMatchObject({
    fold: null,
    title: "- Title",
  });
});

it("preserves complex YAML, embeds, attachments, nested lists, folded callouts, multiline HTML, footnotes, unclosed fences and unknown plugin data on CRLF sibling edits", async () => {
  const { objectSource } = await import("../../src/core/objectBlocks.js");
  const plugin = objectSource({
    type: "vendor/custom",
    version: 1,
    payload: { count: 7, keep: true },
  });
  const source = [
    "---",
    "meta:",
    "  color: blue # retained",
    "123: numeric",
    '"123": string',
    "empty: null",
    "---",
    "",
    "Editable فارسی and English paragraph.",
    "",
    "![[EmbeddedNote]] and ![[Attachments/pic.png|Caption|320]]",
    "",
    "- Parent",
    "  - [x] Nested task",
    "",
    "> [!warning]- هشدار",
    "> Folded body with [ref][id] and [^f1]",
    "",
    "> Quote intro",
    "> ",
    "> <div>",
    "> multiline",
    "> </div>",
    "",
    plugin,
    "",
    "```js",
    "const unclosed = true;",
    "",
    "[id]: https://example.com",
    "",
    "[^f1]: Footnote text.",
  ].join("\r\n");

  const initialModel = parseDocument(importDocument(source));
  const initialIds = initialModel.blocks.map((block) => block.id);
  const session = new BlockSession(initialModel);
  let state = EditorState.create({ doc: session.doc, plugins: [history()] });
  const apply = (tr) => {
    state = state.apply(tr);
  };

  // Edit only block 1 (the mixed Persian/English paragraph).
  const paraPos = state.doc.child(0).nodeSize + 1;
  apply(state.tr.insertText("Updated: ", paraPos));
  const edited = session.snapshot(state.doc);
  expect(edited.blocks.map((block) => block.id)).toEqual(initialIds);
  expect(project(edited)).toBe(
    source.replace(
      "Editable فارسی and English paragraph.",
      "Updated: Editable فارسی and English paragraph.",
    ),
  );

  // Reopen from serialized JSON and verify plugin data, YAML and callout fold survive.
  const reopened = new BlockSession(parseDocument(JSON.stringify(edited)));
  expect(reopened.doc.eq(state.doc)).toBe(true);
  const pluginBlock = edited.blocks.find((b) => b.type === "vendor/custom");
  expect(pluginBlock.data.payload).toEqual({ count: 7, keep: true });

  // Undo restores exact original CRLF projection.
  undo(state, apply);
  expect(project(session.snapshot(state.doc))).toBe(source);
});

it("supports Undo and Redo across widget attribute edits (math, callout fold and code language)", async () => {
  const { closeHistory } = await import("prosemirror-history");
  const source = [
    "Value $x$ here",
    "$$\na = b\n$$",
    "> [!tip]- Collapsible\n> Tip body",
    "```js\nconst n = 1;\n```",
  ].join("\n\n");
  const session = new BlockSession(parseDocument(importDocument(source)));
  let state = EditorState.create({ doc: session.doc, plugins: [history()] });
  const apply = (tr) => {
    state = state.apply(tr);
  };

  // 1. Update callout fold from "-" to "+".
  const panelPos = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize;
  const panelNode = state.doc.nodeAt(panelPos);
  apply(
    closeHistory(
      state.tr.setNodeMarkup(panelPos, undefined, {
        ...panelNode.attrs,
        fold: "+",
      }),
    ),
  );
  // 2. Update code block language from "js" to "rust".
  const codePos = panelPos + state.doc.child(2).nodeSize;
  const codeNode = state.doc.nodeAt(codePos);
  apply(
    closeHistory(
      state.tr.setNodeMarkup(codePos, undefined, {
        ...codeNode.attrs,
        language: "rust",
      }),
    ),
  );

  expect(state.doc.child(2).attrs.fold).toBe("+");
  expect(state.doc.child(3).attrs.language).toBe("rust");

  undo(state, apply);
  expect(state.doc.child(3).attrs.language).toBe("js");
  expect(state.doc.child(2).attrs.fold).toBe("+");

  undo(state, apply);
  expect(state.doc.child(2).attrs.fold).toBe("-");
  expect(project(session.snapshot(state.doc))).toBe(source);

  redo(state, apply);
  redo(state, apply);
  expect(state.doc.child(2).attrs.fold).toBe("+");
  expect(state.doc.child(3).attrs.language).toBe("rust");
});

it("rejects selection-to-formula conversion when the selection contains inline atoms or inline code", async () => {
  const { plainFormulaSelection, selectionHasInlineAtom } =
    await loadBlockCommands();
  const source = [
    "Plain x^2 text",
    "Left $x+1$ right",
    "Left ![Sample](sample.png) right",
    "Left [^f1] right",
    "Left  \nright",
    "Left ![[Other]] right",
    "Left `code` right",
    "[^f1]: Note",
  ].join("\n\n");
  const session = new BlockSession(parseDocument(importDocument(source)));
  let offset = 0;
  const spans = [];
  session.doc.forEach((node) => {
    spans.push({ from: offset + 1, to: offset + node.nodeSize - 1, node });
    offset += node.nodeSize;
  });

  // Pure plain text selection is accepted.
  const plainState = EditorState.create({
    doc: session.doc,
    selection: TextSelection.create(session.doc, spans[0].from, spans[0].to),
  });
  expect(selectionHasInlineAtom(plainState)).toBe(false);
  expect(plainFormulaSelection(plainState)).toBe("Plain x^2 text");

  // Mixed inline atoms (formula, image, footnote, hard break, embed) are rejected.
  for (let idx = 1; idx <= 5; idx++) {
    const mixedState = EditorState.create({
      doc: session.doc,
      selection: TextSelection.create(
        session.doc,
        spans[idx].from,
        spans[idx].to,
      ),
    });
    expect(selectionHasInlineAtom(mixedState)).toBe(true);
    expect(plainFormulaSelection(mixedState)).toBeNull();
  }

  // Selections spanning inline code are also rejected for formula conversion.
  const codeState = EditorState.create({
    doc: session.doc,
    selection: TextSelection.create(session.doc, spans[6].from, spans[6].to),
  });
  expect(plainFormulaSelection(codeState)).toBeNull();
});

async function loadBlockNavigation() {
  vi.stubGlobal("window", {
    spark: {},
    setTimeout: () => 1,
    clearTimeout: vi.fn(),
  });
  return import("../../src/editor/blocks/blockNavigation.ts");
}

it("validates GapCursor boundaries across closed blocks, nested containers and locked YAML frontmatter", async () => {
  const { GapCursor, selectionAtDocumentEnd, selectionAfterBlock } =
    await loadBlockNavigation();

  // Imported display math as the last block allows GapCursor at doc end, never replacing it with NodeSelection.
  const trailingFormula = open("Intro\n\n$$\nE = mc^2\n$$");
  const endPos = trailingFormula.doc.content.size;
  expect(GapCursor.valid(trailingFormula.doc.resolve(endPos))).toBe(true);
  expect(selectionAtDocumentEnd(trailingFormula.doc)).toBeInstanceOf(GapCursor);
  expect(selectionAtDocumentEnd(trailingFormula.doc).from).toBe(endPos);
  // Between plain paragraph and formula, normal caret at end of paragraph suffices.
  expect(
    GapCursor.valid(
      trailingFormula.doc.resolve(trailingFormula.doc.firstChild.nodeSize),
    ),
  ).toBe(false);

  // Two consecutive display formulas allow GapCursor before, between, and after both.
  const twoFormulas = open("$$\na\n$$\n\n$$\nb\n$$");
  expect(GapCursor.valid(twoFormulas.doc.resolve(0))).toBe(true);
  expect(
    GapCursor.valid(
      twoFormulas.doc.resolve(twoFormulas.doc.firstChild.nodeSize),
    ),
  ).toBe(true);
  expect(
    GapCursor.valid(twoFormulas.doc.resolve(twoFormulas.doc.content.size)),
  ).toBe(true);

  // Locked YAML frontmatter forbids GapCursor at pos 0, but permits it right after YAML and after trailing formula.
  const yamlFormula = open("---\ntopic: math\n---\n\n$$\nx^2\n$$");
  expect(GapCursor.valid(yamlFormula.doc.resolve(0))).toBe(false);
  expect(
    GapCursor.valid(
      yamlFormula.doc.resolve(yamlFormula.doc.firstChild.nodeSize),
    ),
  ).toBe(true);
  expect(
    GapCursor.valid(yamlFormula.doc.resolve(yamlFormula.doc.content.size)),
  ).toBe(true);

  // Code blocks, tables, horizontal rules, columns, and panels all support trailing GapCursor.
  for (const sample of [
    "```js\nconst x = 1;\n```",
    "| A | B |\n| - | - |\n| 1 | 2 |",
    "---",
    "> [!note]- Folded\n> body",
  ]) {
    const session = open(sample);
    expect(GapCursor.valid(session.doc.resolve(session.doc.content.size))).toBe(
      true,
    );
  }

  // Nested container (panel ending with a Formula) supports GapCursor inside the panel right after the formula.
  const nestedPanel = schema.nodes.doc.create(null, [
    schema.nodes.panel.create({ id: "p1", kind: "note", accent: "#4388cd" }, [
      schema.nodes.paragraph.create(null, schema.text("Inside")),
      schema.nodes.component.create({
        id: "f1",
        kind: "Formula",
        value: "a+b",
      }),
    ]),
  ]);
  const panelEndInside = nestedPanel.firstChild.nodeSize - 1;
  const afterNested = selectionAfterBlock(nestedPanel, panelEndInside);
  expect(afterNested).toBeInstanceOf(GapCursor);
  expect(afterNested.from).toBe(panelEndInside);
});

it("materializes paragraphs on Enter, Persian/English text input, safe Backspace, NodeSelection Enter, and Mod-Enter exit with Undo/Redo", async () => {
  const {
    GapCursor,
    insertParagraphAtGap,
    insertParagraphAfterSelectedBlock,
    insertParagraphBeforeSelectedBlock,
    backspaceFromGap,
    exitBlockBelow,
    arrowVertical,
  } = await loadBlockNavigation();
  const { NodeSelection } = await import("prosemirror-state");

  // 1. Typing Persian text and Enter at GapCursor after a trailing formula, plus Undo/Redo.
  const session = open("$$\nE = mc^2\n$$");
  let state = EditorState.create({
    doc: session.doc,
    selection: new GapCursor(session.doc.resolve(session.doc.content.size)),
    plugins: [history()],
  });
  const apply = (tr) => {
    state = state.apply(tr);
  };

  apply(state.tr.insertText("ادامه متن"));
  expect(state.doc.childCount).toBe(2);
  expect(state.doc.lastChild.type.name).toBe("paragraph");
  expect(state.doc.lastChild.textContent).toBe("ادامه متن");
  expect(state.selection).toBeInstanceOf(TextSelection);

  undo(state, apply);
  expect(state.doc.childCount).toBe(1);
  expect(state.selection).toBeInstanceOf(GapCursor);

  redo(state, apply);
  expect(state.doc.childCount).toBe(2);
  expect(state.doc.lastChild.textContent).toBe("ادامه متن");

  // Enter at GapCursor creates an empty paragraph and moves caret inside it.
  let enterState = EditorState.create({
    doc: session.doc,
    selection: new GapCursor(session.doc.resolve(session.doc.content.size)),
  });
  expect(
    insertParagraphAtGap(enterState, (tr) => {
      enterState = enterState.apply(tr);
    }),
  ).toBe(true);
  expect(enterState.doc.childCount).toBe(2);
  expect(enterState.doc.lastChild.type.name).toBe("paragraph");
  expect(enterState.selection.from).toBe(session.doc.content.size + 1);

  // Backspace from GapCursor selects the preceding formula safely without deleting it; locked YAML is untouched.
  let bsState = EditorState.create({
    doc: session.doc,
    selection: new GapCursor(session.doc.resolve(session.doc.content.size)),
  });
  expect(
    backspaceFromGap(bsState, (tr) => {
      bsState = bsState.apply(tr);
    }),
  ).toBe(true);
  expect(bsState.doc.childCount).toBe(1);
  expect(bsState.selection).toBeInstanceOf(NodeSelection);

  const yamlOnly = open("---\ntopic: lock\n---");
  let yamlState = EditorState.create({
    doc: yamlOnly.doc,
    selection: new GapCursor(yamlOnly.doc.resolve(yamlOnly.doc.content.size)),
  });
  expect(
    backspaceFromGap(yamlState, (tr) => {
      yamlState = yamlState.apply(tr);
    }),
  ).toBe(true);
  expect(yamlState.selection).toBeInstanceOf(GapCursor);
  expect(yamlState.doc.childCount).toBe(1);

  // Enter on NodeSelection at index 0 inserts AFTER the block; Shift-Enter inserts BEFORE unless locked YAML.
  const leadingFormula = open("$$\nx\n$$\n\nNext");
  let nodeSelState = EditorState.create({
    doc: leadingFormula.doc,
    selection: NodeSelection.create(leadingFormula.doc, 0),
  });
  expect(
    insertParagraphAfterSelectedBlock(nodeSelState, (tr) => {
      nodeSelState = nodeSelState.apply(tr);
    }),
  ).toBe(true);
  expect(nodeSelState.doc.childCount).toBe(3);
  expect(nodeSelState.doc.child(0).type.name).toBe("special");
  expect(nodeSelState.doc.child(1).type.name).toBe("paragraph");
  expect(nodeSelState.doc.child(2).textContent).toBe("Next");

  let beforeSelState = EditorState.create({
    doc: leadingFormula.doc,
    selection: NodeSelection.create(leadingFormula.doc, 0),
  });
  expect(
    insertParagraphBeforeSelectedBlock(beforeSelState, (tr) => {
      beforeSelState = beforeSelState.apply(tr);
    }),
  ).toBe(true);
  expect(beforeSelState.doc.child(0).type.name).toBe("paragraph");
  expect(beforeSelState.doc.child(1).type.name).toBe("special");

  const yamlNodeState = EditorState.create({
    doc: yamlOnly.doc,
    selection: NodeSelection.create(yamlOnly.doc, 0),
  });
  expect(insertParagraphBeforeSelectedBlock(yamlNodeState)).toBe(false);

  // Universal Mod-Enter exit works from code_block, table, columns, and panel.
  const tableSession = open("| A | B |\n| - | - |\n| 1 | 2 |");
  let tableState = EditorState.create({
    doc: tableSession.doc,
    selection: TextSelection.near(tableSession.doc.resolve(3)),
  });
  expect(
    exitBlockBelow(tableState, (tr) => {
      tableState = tableState.apply(tr);
    }),
  ).toBe(true);
  expect(tableState.doc.childCount).toBe(2);
  expect(tableState.doc.lastChild.type.name).toBe("paragraph");

  // ArrowDown from row 0 of a 2-row table returns false (stays in table); from last row exits to GapCursor.
  const row0State = EditorState.create({
    doc: tableSession.doc,
    selection: TextSelection.near(tableSession.doc.resolve(4)),
  });
  expect(arrowVertical(1)(row0State)).toBe(false);

  let lastCellPos = 0;
  tableSession.doc.descendants((node, pos) => {
    if (node.text === "1") {
      lastCellPos = pos + 1;
    }
  });
  let lastRowState = EditorState.create({
    doc: tableSession.doc,
    selection: TextSelection.create(tableSession.doc, lastCellPos),
  });
  expect(
    arrowVertical(1)(lastRowState, (tr) => {
      lastRowState = lastRowState.apply(tr);
    }),
  ).toBe(true);
  expect(lastRowState.selection).toBeInstanceOf(GapCursor);
  expect(lastRowState.selection.from).toBe(tableSession.doc.content.size);

  // ArrowDown from paragraph above trailing formula jumps smoothly to GapCursor below formula, and ArrowUp returns.
  const introFormula = open("Intro\n\n$$\nE=mc^2\n$$");
  let navState = EditorState.create({
    doc: introFormula.doc,
    selection: TextSelection.create(introFormula.doc, 1 + "Intro".length),
  });
  expect(
    arrowVertical(1)(navState, (tr) => {
      navState = navState.apply(tr);
    }),
  ).toBe(true);
  expect(navState.selection).toBeInstanceOf(GapCursor);
  expect(navState.selection.from).toBe(introFormula.doc.content.size);

  expect(
    arrowVertical(-1)(navState, (tr) => {
      navState = navState.apply(tr);
    }),
  ).toBe(true);
  expect(navState.selection).toBeInstanceOf(TextSelection);
  expect(navState.selection.from).toBe(1 + "Intro".length);
});

async function loadMarquee() {
  vi.stubGlobal("window", {
    spark: {},
    setTimeout: () => 1,
    clearTimeout: vi.fn(),
  });
  return import("../../src/editor/blocks/marquee.ts");
}

it("selects, serializes, moves, replaces and deletes multi-block marquee ranges while protecting locked YAML and Undo", async () => {
  const {
    marqueeSelectionPlugin,
    selectedBlockRange,
    createSelectBlockRangeTransaction,
    createReplaceBlockRangeTransaction,
    createMoveBlockRangeTransaction,
    clearMarqueeTransaction,
    serializeSelectedBlocksText,
  } = await loadMarquee();

  const source =
    "---\ntopic: marquee\n---\n\nFirst paragraph\n\n$$\nE = mc^2\n$$\n\nپاراگراف فارسی\n\nLast block";
  const session = open(source);
  const initialIds = [];
  session.doc.forEach((node) => initialIds.push(node.attrs.id));

  let state = EditorState.create({
    doc: session.doc,
    plugins: [marqueeSelectionPlugin(), history()],
  });
  const apply = (tr) => {
    state = state.apply(tr);
  };

  // Attempting to include locked YAML frontmatter at index 0 clamps selection to index 1.
  apply(createSelectBlockRangeTransaction(state, { fromIndex: 0, toIndex: 3 }));
  expect(selectedBlockRange(state)).toEqual({ fromIndex: 1, toIndex: 3 });

  // Serialized clipboard text includes the paragraph, formula, and Persian paragraph verbatim.
  expect(
    serializeSelectedBlocksText(state.doc, selectedBlockRange(state)),
  ).toBe("First paragraph\n\n$$\nE = mc^2\n$$\n\nپاراگراف فارسی");

  // Moving the selected group down by 1 moves all 3 blocks together, preserving block IDs.
  apply(createMoveBlockRangeTransaction(state, 1));
  expect(selectedBlockRange(state)).toEqual({ fromIndex: 2, toIndex: 4 });
  expect(state.doc.child(0).attrs.id).toBe(initialIds[0]);
  expect(state.doc.child(1).attrs.id).toBe(initialIds[4]);
  expect(state.doc.child(2).attrs.id).toBe(initialIds[1]);
  expect(state.doc.child(3).attrs.id).toBe(initialIds[2]);
  expect(state.doc.child(4).attrs.id).toBe(initialIds[3]);

  // Moving back up works, and cannot cross locked YAML at index 0.
  apply(createMoveBlockRangeTransaction(state, -1));
  expect(selectedBlockRange(state)).toEqual({ fromIndex: 1, toIndex: 3 });
  expect(createMoveBlockRangeTransaction(state, -1)).toBeNull();

  // Deleting the 3 selected blocks removes them in one undoable step; Undo restores all IDs.
  apply(createReplaceBlockRangeTransaction(state));
  expect(selectedBlockRange(state)).toBeNull();
  expect(state.doc.childCount).toBe(2);
  expect(state.doc.child(0).attrs.id).toBe(initialIds[0]);
  expect(state.doc.child(1).attrs.id).toBe(initialIds[4]);

  undo(state, apply);
  expect(state.doc.childCount).toBe(5);
  expect(state.doc.child(2).attrs.id).toBe(initialIds[2]);

  // Escape clears the marquee selection cleanly without mutating the document.
  apply(createSelectBlockRangeTransaction(state, { fromIndex: 1, toIndex: 2 }));
  expect(selectedBlockRange(state)).toEqual({ fromIndex: 1, toIndex: 2 });
  apply(clearMarqueeTransaction(state));
  expect(selectedBlockRange(state)).toBeNull();
  expect(state.doc.childCount).toBe(5);

  // Replacing all non-YAML blocks with typed text replaces the whole range cleanly.
  const simpleSession = open("Alpha\n\nBeta");
  let simpleState = EditorState.create({
    doc: simpleSession.doc,
    plugins: [marqueeSelectionPlugin(), history()],
  });
  simpleState = simpleState.apply(
    createSelectBlockRangeTransaction(simpleState, {
      fromIndex: 0,
      toIndex: 1,
    }),
  );
  simpleState = simpleState.apply(
    createReplaceBlockRangeTransaction(
      simpleState,
      simpleState.schema.nodes.paragraph.create(
        null,
        simpleState.schema.text("Replaced"),
      ),
    ),
  );
  expect(simpleState.doc.childCount).toBe(1);
  expect(simpleState.doc.textContent).toBe("Replaced");
});

it("deletes an empty paragraph after a list on second Backspace instead of toggling back into a list item", async () => {
  const { splitListItem, liftListItem } =
    await import("prosemirror-schema-list");
  const { backspaceAfterList } = await loadBlockCommands();
  const item = schema.nodes.list_item;

  for (const [source, expectedEndText] of [
    ["- first\n- second", "- first\n- second"],
    ["1. one\n2. two", "1. one\n2. two"],
    ["- [x] done\n- [ ] next", "- [x] done\n- [ ] next"],
  ]) {
    const session = open(source);
    let state = EditorState.create({ doc: session.doc, plugins: [history()] });
    const apply = (tr) => {
      state = state.apply(tr);
    };

    // Place caret at the end of the last list item's paragraph.
    const lastTextEnd = state.doc.content.size - 3;
    apply(state.tr.setSelection(TextSelection.create(state.doc, lastTextEnd)));

    // Enter creates a trailing empty list item.
    const isTask = source.includes("- [");
    expect(
      splitListItem(item, isTask ? { checked: false } : undefined)(
        state,
        apply,
      ),
    ).toBe(true);
    expect(state.doc.childCount).toBe(1);
    expect(state.doc.firstChild.childCount).toBe(3);

    // Backspace #1 lifts the empty list item into an empty trailing paragraph.
    expect(liftListItem(item)(state, apply)).toBe(true);
    expect(state.doc.childCount).toBe(2);
    expect(state.doc.child(1).type.name).toBe("paragraph");
    expect(state.doc.child(1).textContent).toBe("");

    // Backspace #2 removes the empty paragraph and puts caret at the end of the previous item.
    expect(backspaceAfterList(state, apply)).toBe(true);
    expect(state.doc.childCount).toBe(1);
    expect(state.doc.firstChild.childCount).toBe(2);
    expect(project(session.snapshot(state.doc))).toBe(expectedEndText);

    // Typing immediately appends to the previous list item.
    apply(state.tr.insertText("!"));
    expect(project(session.snapshot(state.doc))).toBe(expectedEndText + "!");
  }

  // Non-empty paragraph right after a list merges onto the end of the last list item (no ping-pong).
  const afterSession = open("- alpha\n- beta\n\ngamma");
  let afterState = EditorState.create({ doc: afterSession.doc });
  const applyAfter = (tr) => {
    afterState = afterState.apply(tr);
  };
  const gammaStart = afterState.doc.firstChild.nodeSize + 1;
  applyAfter(
    afterState.tr.setSelection(
      TextSelection.create(afterState.doc, gammaStart),
    ),
  );
  expect(backspaceAfterList(afterState, applyAfter)).toBe(true);
  expect(afterState.doc.childCount).toBe(1);
  expect(project(afterSession.snapshot(afterState.doc))).toBe(
    "- alpha\n- betagamma",
  );

  // Splitting a list in the middle with Backspace #1 and pressing Backspace #2 reunites the list.
  const splitSession = open("- one\n- two\n- three");
  let splitState = EditorState.create({ doc: splitSession.doc });
  const applySplit = (tr) => {
    splitState = splitState.apply(tr);
  };
  const middleStart = 1 + splitState.doc.firstChild.child(0).nodeSize + 2;
  applySplit(splitState.tr.delete(middleStart, middleStart + 3));
  applySplit(
    splitState.tr.setSelection(
      TextSelection.create(splitState.doc, middleStart),
    ),
  );
  expect(liftListItem(item)(splitState, applySplit)).toBe(true);
  expect(splitState.doc.childCount).toBe(3);
  expect(backspaceAfterList(splitState, applySplit)).toBe(true);
  expect(splitState.doc.childCount).toBe(1);
  expect(project(splitSession.snapshot(splitState.doc))).toBe("- one\n- three");
});

it("converts single and multi-paragraph selections into bullet, numbered, and task lists and toggles cleanly", async () => {
  const { activeListKind, createToggleListTransaction } =
    await loadBlockCommands();
  const session = open(
    "---\ntopic: lists\n---\n\nFirst **bold** line\n\nSecond [link](https://example.com) line\n\nThird line",
  );
  let state = EditorState.create({ doc: session.doc, plugins: [history()] });
  const apply = (tr) => {
    expect(tr).not.toBeNull();
    state = state.apply(tr);
  };

  // Select across all three prose paragraphs (plus try touching index 0 YAML).
  const firstStart = state.doc.child(0).nodeSize + 1;
  const lastEnd = state.doc.content.size - 1;
  apply(
    state.tr.setSelection(TextSelection.create(state.doc, firstStart, lastEnd)),
  );
  expect(activeListKind(state)).toBeNull();

  // Convert to bullet list: YAML stays locked at index 0, 3 paragraphs become 1 bullet list with marks intact.
  apply(createToggleListTransaction(state, "bullet"));
  expect(state.doc.childCount).toBe(2);
  expect(state.doc.child(0).type.name).toBe("special");
  expect(state.doc.child(1).type.name).toBe("bullet_list");
  expect(state.doc.child(1).childCount).toBe(3);
  expect(activeListKind(state)).toBe("bullet");
  expect(project(session.snapshot(state.doc))).toContain(
    "- First **bold** line\n- Second [link](<https://example.com>) line\n- Third line",
  );

  // Switch directly from bullet list to numbered list.
  apply(createToggleListTransaction(state, "ordered"));
  expect(state.doc.child(1).type.name).toBe("ordered_list");
  expect(activeListKind(state)).toBe("ordered");

  // Switch directly from numbered list to task list.
  apply(createToggleListTransaction(state, "task"));
  expect(state.doc.child(1).type.name).toBe("bullet_list");
  expect(state.doc.child(1).child(0).attrs.checked).toBe(false);
  expect(activeListKind(state)).toBe("task");

  // Toggling task again lifts the items back into plain paragraphs.
  apply(createToggleListTransaction(state, "task"));
  expect(state.doc.childCount).toBe(4);
  expect(state.doc.child(1).type.name).toBe("paragraph");
  expect(state.doc.child(2).type.name).toBe("paragraph");
  expect(state.doc.child(3).type.name).toBe("paragraph");
  expect(activeListKind(state)).toBeNull();
});

it("indents and outdents paragraphs, headings, lists and nested list items with Markdown round-trip and YAML protection", async () => {
  const {
    backspaceOutdent,
    createIndentTransaction,
    enterIndentedBlock,
    readIndent,
  } = await loadBlockCommands();
  const session = open(
    "---\ntopic: indent\n---\n\nFirst paragraph\n\nSecond paragraph\n\n- Alpha\n- Beta",
  );
  let state = EditorState.create({ doc: session.doc, plugins: [history()] });
  const apply = (tr) => {
    expect(tr).not.toBeNull();
    state = state.apply(tr);
  };

  // 1. Indent a single paragraph twice, verify Enter carries indent and empty Enter outdents,
  // and verify Backspace at offset 0 decrements indent cleanly.
  const para1Start = state.doc.child(0).nodeSize + 1;
  apply(state.tr.setSelection(TextSelection.create(state.doc, para1Start)));
  apply(createIndentTransaction(state, 1));
  apply(createIndentTransaction(state, 1));
  expect(readIndent(state.doc.child(1))).toBe(2);

  // Move to end of indented paragraph and press Enter -> new paragraph inherits indent=2.
  const para1End = para1Start + state.doc.child(1).content.size;
  apply(state.tr.setSelection(TextSelection.create(state.doc, para1End)));
  expect(enterIndentedBlock(state, apply)).toBe(true);
  expect(readIndent(state.doc.child(2))).toBe(2);
  expect(state.doc.child(2).textContent).toBe("");

  // Press Enter on empty indented paragraph -> decrements indent from 2 to 1.
  expect(enterIndentedBlock(state, apply)).toBe(true);
  expect(readIndent(state.doc.child(2))).toBe(1);

  // Press Backspace at start of indented paragraph -> decrements indent from 1 to 0.
  expect(backspaceOutdent(state, apply)).toBe(true);
  expect(readIndent(state.doc.child(2))).toBe(0);

  // Remove the helper empty paragraph and test multi-block indent while protecting YAML at index 0.
  apply(
    state.tr.delete(
      state.doc.child(0).nodeSize + state.doc.child(1).nodeSize,
      state.doc.child(0).nodeSize +
        state.doc.child(1).nodeSize +
        state.doc.child(2).nodeSize,
    ),
  );
  const { AllSelection } = await import("prosemirror-state");
  apply(state.tr.setSelection(new AllSelection(state.doc)));
  apply(createIndentTransaction(state, 1));
  expect(readIndent(state.doc.child(0))).toBe(0); // YAML untouched
  expect(readIndent(state.doc.child(1))).toBe(3);
  expect(readIndent(state.doc.child(2))).toBe(1);
  expect(readIndent(state.doc.child(3))).toBe(1);
  // Reset list indent back to 0 before the dedicated list sub-test below.
  apply(
    state.tr.setNodeMarkup(
      state.doc.child(0).nodeSize +
        state.doc.child(1).nodeSize +
        state.doc.child(2).nodeSize,
      undefined,
      { ...state.doc.child(3).attrs, indent: null },
    ),
  );

  // 2. First item of a list indents the list block; second item sinks into a nested list.
  const listPos =
    state.doc.child(0).nodeSize +
    state.doc.child(1).nodeSize +
    state.doc.child(2).nodeSize;
  const firstItemTextPos = listPos + 3; // bullet_list > list_item > paragraph > text
  apply(
    state.tr.setSelection(TextSelection.create(state.doc, firstItemTextPos)),
  );
  apply(createIndentTransaction(state, 1));
  expect(readIndent(state.doc.child(3))).toBe(1);
  expect(state.doc.child(3).childCount).toBe(2);

  // Sink second item while outer list is indented -> nests Beta under Alpha.
  const secondItemTextPos =
    listPos + 1 + state.doc.child(3).child(0).nodeSize + 2;
  apply(
    state.tr.setSelection(TextSelection.create(state.doc, secondItemTextPos)),
  );
  apply(createIndentTransaction(state, 1));
  expect(state.doc.child(3).childCount).toBe(1);
  expect(state.doc.child(3).child(0).child(1).type.name).toBe("bullet_list");

  // Outdenting Beta lifts it back to the outer list BEFORE changing outer list indent.
  apply(createIndentTransaction(state, -1));
  expect(state.doc.child(3).childCount).toBe(2);
  expect(readIndent(state.doc.child(3))).toBe(1);

  // Outdenting again decreases the outer list block indent back to 0.
  apply(createIndentTransaction(state, -1));
  expect(readIndent(state.doc.child(3))).toBe(0);
  expect(state.doc.child(3).type.name).toBe("bullet_list");

  // 3. Portable Markdown projection includes indent and round-trips cleanly.
  const exported = project(session.snapshot(state.doc));
  expect(exported).toContain("::: {indent=3}\nFirst paragraph\n:::");
  expect(exported).toContain("::: {indent=1}\nSecond paragraph\n:::");
  const reimported = new BlockSession(parseDocument(importDocument(exported)));
  expect(readIndent(reimported.doc.child(1))).toBe(3);
  expect(readIndent(reimported.doc.child(2))).toBe(1);
});

it("resolves article-title fields independently, extracts live TOC headings, and round-trips both blocks", async () => {
  const {
    defaultArticleTitle,
    defaultTableOfContents,
    extractDocumentOutline,
    resolveArticleTitle,
  } = await import("../../src/core/articleBlocks.js");
  const { objectSource } = await import("../../src/core/objectBlocks.js");
  const { createArrangeTransaction, identities } = await loadBlockCommands();

  // 1. Independent auto / manual / hidden field resolution and direction detection.
  const timestamp = Date.UTC(2026, 11, 30, 12, 0, 0);
  const autoResolved = resolveArticleTitle(defaultArticleTitle(), {
    heading: "Introduction to Electric Circuits",
    fileName: "Circuits.md",
    author: "Seyediman Seyedarab",
    modifiedAt: timestamp,
    language: "en",
  });
  expect(autoResolved.fromFirstH1).toBe(true);
  expect(autoResolved.title).toBe("Introduction to Electric Circuits");
  expect(autoResolved.author).toBe("Seyediman Seyedarab");
  expect(autoResolved.date).toBe("Last updated: December 30, 2026");
  expect(autoResolved.lines.map((line) => [line.role, line.rtl])).toEqual([
    ["title", false],
    ["author", false],
    ["date", false],
  ]);

  // Fallback to file name when there is no H1, and omit missing metadata cleanly.
  const fallbackResolved = resolveArticleTitle(defaultArticleTitle(), {
    heading: "",
    fileName: "Notes/Circuit Analysis.md",
    author: "",
    modifiedAt: null,
    language: "en",
  });
  expect(fallbackResolved.fromFirstH1).toBe(false);
  expect(fallbackResolved.title).toBe("Circuit Analysis");
  expect(fallbackResolved.lines).toHaveLength(1);

  // Bilingual lines keep independent direction; manual title never consumes first H1; hidden lines vanish.
  const mixedResolved = resolveArticleTitle(
    {
      type: "article-title",
      version: 1,
      title: { mode: "manual", value: "تحلیل مدارهای الکتریکی" },
      author: { mode: "auto", value: "" },
      date: { mode: "hidden", value: "Ignored" },
    },
    {
      heading: "Ignored H1",
      fileName: "Paper.md",
      author: "Seyediman Seyedarab",
      modifiedAt: timestamp,
      language: "fa",
    },
  );
  expect(mixedResolved.fromFirstH1).toBe(false);
  expect(mixedResolved.lines).toEqual([
    { role: "title", text: "تحلیل مدارهای الکتریکی", rtl: true },
    { role: "author", text: "Seyediman Seyedarab", rtl: false },
  ]);

  // Persian auto date formats with Persian prefix and RTL direction.
  const persianDate = resolveArticleTitle(defaultArticleTitle(), {
    heading: "عنوان فارسی",
    fileName: "Note.md",
    author: "نویسنده",
    modifiedAt: timestamp,
    language: "fa",
  });
  expect(persianDate.date).toMatch(/^آخرین ویرایش: /);
  expect(persianDate.lines[2].rtl).toBe(true);

  // 2. Duplicate H1s: only the first H1 is merged when /title uses auto title; removing /title restores it.
  const titleBlock = objectSource(defaultArticleTitle());
  const tocBlock = objectSource(defaultTableOfContents());
  const withBlocks = [
    "# Overview",
    titleBlock,
    "Intro text.",
    tocBlock,
    "# Overview",
    "## Methods",
    "### Details",
    "#### Ignored H4",
  ].join("\n\n");
  const outlineWithAutoTitle = extractDocumentOutline(withBlocks);
  expect(outlineWithAutoTitle.firstH1).toBe("Overview");
  expect(outlineWithAutoTitle.hasAutoTitleBlock).toBe(true);
  expect(
    outlineWithAutoTitle.headings.map((item) => [item.level, item.text]),
  ).toEqual([
    [1, "Overview"],
    [2, "Methods"],
    [3, "Details"],
  ]);

  const withoutTitle = withBlocks.replace(titleBlock + "\n\n", "");
  const outlineWithoutTitle = extractDocumentOutline(withoutTitle);
  expect(outlineWithoutTitle.hasAutoTitleBlock).toBe(false);
  expect(
    outlineWithoutTitle.headings.map((item) => [item.level, item.text]),
  ).toEqual([
    [1, "Overview"],
    [1, "Overview"],
    [2, "Methods"],
    [3, "Details"],
  ]);

  // 3. Round-trip persistence, moving, Undo/Redo, and Markdown preservation in BlockSession.
  const session = open(withBlocks);
  let state = EditorState.create({
    doc: session.doc,
    plugins: [identities, history()],
  });
  const apply = (tr) => {
    state = state.apply(tr);
  };
  expect(state.doc.child(1).type.name).toBe("object");
  expect(state.doc.child(1).attrs.data.type).toBe("article-title");
  expect(state.doc.child(3).type.name).toBe("object");
  expect(state.doc.child(3).attrs.data.type).toBe("table-of-contents");
  expect(project(session.snapshot(state.doc))).toBe(withBlocks);

  // Move /toc block up above Intro text, reopen snapshot, then Undo back to exact original Markdown.
  const moveTr = createArrangeTransaction(state, 3, "move", 2);
  expect(moveTr).not.toBeNull();
  apply(moveTr);
  const movedSnapshot = session.snapshot(state.doc);
  const reopened = new BlockSession(
    parseDocument(JSON.stringify(movedSnapshot)),
  );
  expect(reopened.doc.child(2).attrs.data.type).toBe("table-of-contents");
  expect(reopened.doc.child(3).textContent).toBe("Intro text.");

  undo(state, apply);
  expect(project(session.snapshot(state.doc))).toBe(withBlocks);
});
