import { describe, it, expect } from "vitest";
import {
  blocks,
  attachmentPaths,
  links,
  lookup,
  resolveLink,
  wrap,
  direction,
  normalize,
} from "../../src/core/markdown.js";
import { toggle, move } from "../../src/editor/commands.js";
import { equationLines } from "../../src/core/equations.js";
import {
  atomic,
  read,
  digest,
  firstAttachment,
  save,
  safe,
  separate,
} from "../../src/main/files.js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
describe("Source-preserving editing", () => {
  it("wraps and unwraps just the selection", () => {
    const on = toggle("one two", 4, 7, "**");
    expect(on.changes.insert).toBe("**two**");
    expect(
      toggle("one **two**", on.selection.anchor, on.selection.head, "**")
        .changes,
    ).toEqual({ from: 4, to: 11, insert: "two" });
  });
  it("moves complete directives, including blank lines", () => {
    const wrapper = wrap("متن", { dir: "rtl", align: "center" });
    const input = "first\n\n" + wrapper + "\n\nlast";
    const items = blocks(input);
    expect(items[1].attrs).toEqual({ dir: "rtl", align: "center" });
    expect(move(input, items, 0, 2).insert).toBe(wrapper + "\n\nlast\n\nfirst");
  });
  it("keeps moved blocks separate and returns their new text offset", () => {
    const input = "# Heading\r\n  first\r\n\r\nsecond";
    const edit = move(input, blocks(input), 0, 2);
    const output =
      input.slice(0, edit.from) + edit.insert + input.slice(edit.to);
    expect(output).toBe("  first\r\n\r\nsecond\r\n\r\n# Heading");
    expect(edit.blockStart).toBe(output.indexOf("# Heading"));
    const returning = move(output, blocks(output), 0, 1);
    expect(returning.insert).toContain("second\r\n\r\n  first");
    expect(returning.blockStart).toBe(returning.insert.indexOf("first"));
  });
  it("keeps YAML in place and rejects a move that would fuse lists", () => {
    const input = "---\ntopic: lists\n---\n\n- one\n\nparagraph\n\n- two";
    const items = blocks(input);
    expect(move(input, items, 0, 1)).toBeUndefined();
    expect(move(input, items, 1, 0)).toBeUndefined();
    expect(move(input, items, 2, 3)).toBeNull();
  });
  it("distinguishes math, tasks, definitions and fenced code", () => {
    const input = "$$\na+b\n$$\n\n- [X] Done\n\n[^a]: Yes\n\n~~~asm\nmov\n~~~";
    expect(blocks(input).map((block) => block.type)).toEqual([
      "math",
      "list",
      "footnoteDefinition",
      "code",
    ]);
  });
  it("avoids splitting nested expressions", () => {
    const input = "a+b+c+{d+e}+f";
    const result = equationLines(input, 5, (text) => text.length);
    expect(result.join("")).toBe(input);
    expect(result.length).toBeGreaterThan(1);
    expect(result.some((part) => part.includes("{d+e}"))).toBe(true);
  });
});
describe("Shared index semantics", () => {
  it("indexes aliases, images, URLs and HTML outside code", () => {
    const input =
      '[[A|Title]] ![[paper.pdf#page=3]] [Google](https://google.com) <a href="X">x</a>\n\n~~~\n[[Ignored]]\n~~~';
    expect(links(input).map((item) => item.target)).toEqual([
      "A",
      "paper.pdf#page=3",
      "https://google.com",
      "X",
    ]);
  });
  it("resolves explicit, relative, ambiguous and missing names", () => {
    const index = lookup(["a/Note.md", "b/Note.md", "a/paper.pdf"]);
    expect(resolveLink(index, "a/x.md", "Note")).toEqual(["a/Note.md"]);
    expect(resolveLink(index, "c/x.md", "Note")).toHaveLength(2);
    expect(resolveLink(index, "c/x.md", "../a/paper.pdf#page=3")).toEqual([
      "a/paper.pdf",
    ]);
    expect(resolveLink(index, "x.md", "Missing")).toEqual([]);
  });
  it("decodes printable attachment paths once even before indexing", () => {
    const origin = "research/chapter.md";
    expect(
      attachmentPaths(
        "/vault",
        origin,
        "./images/Pasted%20image%20%5BA%5D%2B%23.png",
      ),
    ).toEqual([
      "research/images/Pasted image [A]+#.png",
      "research/images/Pasted%20image%20%5BA%5D%2B%23.png",
    ]);
    expect(
      attachmentPaths(
        "/vault",
        origin,
        "../figures/100%%20%D8%B9%DA%A9%D8%B3.pdf#page=3",
      ),
    ).toEqual([
      "figures/100% عکس.pdf",
      "figures/100%%20%D8%B9%DA%A9%D8%B3.pdf",
    ]);
    expect(
      attachmentPaths("/vault", origin, "Literal%2520and+safe.png").slice(0, 2),
    ).toEqual(["research/Literal%20and+safe.png", "Literal%20and+safe.png"]);
    expect(
      attachmentPaths("/vault", origin, "../figures/a%2Fb%5Cc%00.png"),
    ).toEqual(["figures/a%2Fb%5Cc%00.png"]);
    expect(attachmentPaths("/vault", origin, "../../outside.png")).toEqual([]);
    expect(
      attachmentPaths("/vault", origin, "https://example.org/p.png"),
    ).toEqual([]);
  });
  it("counts strong words and normalizes Persian search", () => {
    expect(direction("سلام دنیا text")).toBe("rtl");
    expect(direction("hello there متن")).toBe("ltr");
    expect(direction("فارسی English")).toBe("rtl");
    expect(normalize("كتاب‌ي")).toBe("کتاب ی");
  });
});
describe("Vault boundaries", () => {
  it("tries attachment paths in order without decoding filesystem names", async () => {
    const vault = await fs.mkdtemp(path.join(os.tmpdir(), "spark-assets-"));
    try {
      await atomic(path.join(vault, "Literal%20name.png"), "literal name");
      const asset = await firstAttachment(vault, [
        "Not indexed.png",
        "Literal%20name.png",
      ]);
      expect(asset.name).toBe("Literal%20name.png");
      expect(asset.bytes.toString()).toBe("literal name");
      expect(await firstAttachment(vault, ["Missing.png"])).toBeNull();
      await expect(firstAttachment(vault, ["../Missing.png"])).rejects.toThrow(
        "Invalid path",
      );
    } finally {
      await fs.rm(vault, { recursive: true, force: true });
    }
  });
  it("preserves conflicts, saves history and rejects symlinks", async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), "spark-files-"));
    const vault = path.join(folder, "vault");
    const history = path.join(folder, "history");
    const name = "note.md";
    const file = path.join(vault, name);
    try {
      await atomic(file, "old");
      await atomic(file, "external");
      const result = await save(vault, history, {
        name,
        text: "mine",
        revision: digest("old"),
      });
      expect(result.conflict).toBe(true);
      expect(await read(file)).toBe("external");
      await save(vault, history, {
        name,
        text: "merged",
        revision: result.revision,
      });
      expect(await fs.readdir(vault)).toEqual([name]);
      expect(await fs.readdir(path.join(history, digest(name)))).toHaveLength(
        1,
      );
      expect(separate(vault, path.join(vault, "profile"))).toBe(false);
      await fs.symlink(history, path.join(vault, "escape"));
      await expect(safe(vault, "escape/secret")).rejects.toThrow();
      await expect(safe(vault, "../secret")).rejects.toThrow();
    } finally {
      await fs.rm(folder, { recursive: true });
    }
  });
});

it("renames only links while retaining labels, fragments and code examples", async () => {
  const { rewriteLinks } = await import("../../src/core/markdown.js");
  const input = "[[A|Title]] [Link](A.md#part) `[[A]]`\n\n~~~\n[[A]]\n~~~";
  const result = rewriteLinks(
    input,
    lookup(["A.md"]),
    "B.md",
    "A.md",
    "New name.md",
  );
  expect(result).toBe(
    "[[New name.md|Title]] [Link](New%20name.md#part) `[[A]]`\n\n~~~\n[[A]]\n~~~",
  );
});

it("preserves CRLF files and rejects selecting the filesystem root as a profile", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "spark-lines-"));
  try {
    const file = path.join(folder, "lines.md");
    await atomic(file, "a\r\nb");
    await save(folder, path.join(folder, "history"), {
      name: "lines.md",
      text: "a\nc",
      revision: digest("a\r\nb"),
    });
    expect(await read(file)).toEqual("a\r\nc");
    expect(separate("/", folder)).toBe(false);
  } finally {
    await fs.rm(folder, { recursive: true });
  }
});

describe("Visual table editing", () => {
  it("preserves escaped pipes, blank cells and Markdown across column moves", async () => {
    const { parseGrid, serializeGrid, moveColumn } =
      await import("../../src/editor/tableModel.js");
    const grid = parseGrid(
      "| A | B |\n| :--- | ---: |\n| **text** | a\\|b |\n| | 2 |",
    );
    moveColumn(grid, 1, 0);
    expect(grid.alignment).toEqual(["right", "left"]);
    expect(grid.rows[1]).toEqual(["a\\|b", "**text**"]);
    expect(parseGrid(serializeGrid(grid))).toEqual(grid);
  });
  it("expands a table for rectangular clipboard data and escapes delimiters", async () => {
    const { parseGrid, serializeGrid, newGrid, pasteCells } =
      await import("../../src/editor/tableModel.js");
    const grid = parseGrid(newGrid(2, 2));
    pasteCells(grid, 1, 1, "A\tB\r\nمتن\tx|y\n");
    expect(grid.rows).toHaveLength(3);
    expect(grid.rows[2]).toEqual(["", "متن", "x|y"]);
    expect(parseGrid(serializeGrid(grid)).rows[2]).toEqual([
      "",
      "متن",
      "x\\|y",
    ]);
  });
});

it("resolves notebook paths and line numbers only through the vault index", () => {
  const index = lookup(
    ["Topic/My Note.md", "Topic/Book.pdf"],
    "/home/example/Notes",
  );
  expect(
    resolveLink(index, "Home.md", "/home/example/Notes/Topic/My%20Note.md:25"),
  ).toEqual(["Topic/My Note.md"]);
  expect(
    resolveLink(index, "Home.md", "/home/example/Other/Topic/My Note.md:25"),
  ).toEqual([]);
  expect(
    resolveLink(index, "Home.md", "Topic/Book.pdf#page=3&annotation=abc"),
  ).toEqual(["Topic/Book.pdf"]);
});
it("uses mixed-script direction rules and isolates trailing technical punctuation", async () => {
  const { latinRuns } = await import("../../src/core/bidi.js");
  expect(direction("شروع English English English")).toBe("rtl");
  expect(direction("Title: توضیح")).toBe("rtl");
  expect(direction("English title: فارسی")).toBe("ltr");
  expect(direction("[[Some long file name|عنوان]]")).toBe("rtl");
  const mixed = "آزمون C++ و f(x) و 50%، پایان";
  expect(latinRuns(mixed).map((run) => mixed.slice(run.from, run.to))).toEqual([
    "C++",
    "f(x)",
    "50%",
  ]);
});

it("requires a space before a hash prefix becomes a heading", () => {
  for (let level = 1; level <= 6; level++) {
    const prefix = "#".repeat(level);
    expect(blocks(prefix)[0]).toMatchObject({
      type: "paragraph",
      body: prefix,
    });
    expect(blocks(prefix + " ")[0].type).toBe("heading");
    expect(blocks(prefix + " عنوان")[0].type).toBe("heading");
    expect(blocks(prefix + "برچسب")[0].type).toBe("paragraph");
  }
  expect(blocks("####### title")[0].type).toBe("paragraph");
  expect(blocks("Title\n===")[0].type).toBe("heading");
  expect(blocks("~~~\n##\n~~~")[0].type).toBe("code");
});
