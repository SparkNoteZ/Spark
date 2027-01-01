import { readFileSync } from "node:fs";
import { EditorState } from "prosemirror-state";
import { expect, it } from "vitest";
import { BlockSession } from "../../src/core/blockSession.js";
import {
  importDocument,
  parseDocument,
  project,
} from "../../src/core/document.js";

const source = [
  "Native [Native link][nid] and body.[^n1]",
  "Sibling paragraph",
  "[nid]: Other.md",
  "[^n1]: Existing v3 footnote.",
].join("\n\n");

function prefix(session) {
  const state = EditorState.create({ doc: session.doc });
  return session.snapshot(state.tr.insertText("Edit: ", 1).doc);
}

it("resolves old and new v3 references without rewriting files on open", () => {
  const fixture = readFileSync(
    new URL("../fixtures/native-v3-refs.md.spark", import.meta.url),
    "utf8",
  );
  for (const raw of [fixture, importDocument(source)]) {
    const model = parseDocument(raw);
    const session = new BlockSession(model);
    expect(project(model)).toBe(source);
    expect(session.snapshot(session.doc)).toEqual(JSON.parse(raw));
    const tokens = [];
    session.doc.firstChild.forEach((node) => {
      if (node.type.name === "token") {
        tokens.push(node.attrs.source);
      }
    });
    expect(tokens).toEqual(["[Native link][nid]", "[^n1]"]);
    const saved = prefix(session);
    expect(project(saved)).toBe("Edit: " + source);
    expect(saved.blocks.map((block) => block.id)).toEqual(
      model.blocks.map((block) => block.id),
    );
    expect(project(prefix(new BlockSession(saved)))).toBe(
      "Edit: Edit: " + source,
    );
  }
});

it("keeps escaped references and inline code literal", () => {
  const text = "\\[label\\]\\[x\\] and `[label][x]`\n\n[x]: Other.md";
  const session = new BlockSession(parseDocument(importDocument(text)));
  expect(project(prefix(session))).toBe("Edit: " + text);
});

it.each(["\r\n", "\n"])(
  "retains soft breaks and separators after edits and moves (%j)",
  (ending) => {
    const first = "**Alpha** beta" + ending + "continued";
    const gap = ending.repeat(2);
    const session = new BlockSession(
      parseDocument(importDocument(first + gap + "بعدی")),
    );
    const edited = new BlockSession(prefix(session));
    const { doc } = edited;
    const moved = doc.type.create(null, [doc.lastChild, doc.firstChild]);
    expect(project(edited.snapshot(moved))).toBe(
      "بعدی" + gap + first.replace("Alpha", "Edit: Alpha"),
    );
  },
);
