import { it, expect, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import {
  digest,
  save,
  renameInPlace,
  renameWithHistory,
} from "../../src/main/files.js";
import {
  blocks,
  lookup,
  parser,
  rewriteLinks,
  markTasks,
  walk,
  withDefinitions,
  wrap,
} from "../../src/core/markdown.js";
import { setField, frontmatter } from "../../src/main/frontmatter.js";
import { parse } from "yaml";
import { toggle } from "../../src/editor/commands.js";

it("rechecks the disk after staging an autosave", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-race-"));
  const file = path.join(root, "Note.md");
  const write = fs.writeFile.bind(fs);
  await write(file, "initial");
  const spy = vi
    .spyOn(fs, "writeFile")
    .mockImplementation(async (name, ...args) => {
      await write(name, ...args);
      if (name.startsWith(file + ".spark-")) {
        await write(file, "external");
      }
    });
  try {
    const result = await save(root, path.join(root, "versions"), {
      name: "Note.md",
      text: "local",
      revision: digest("initial"),
    });
    expect(result).toMatchObject({
      conflict: true,
      text: "external",
      revision: digest("external"),
    });
    expect(await fs.readFile(file, "utf8")).toBe("external");
    expect(await fs.readdir(root)).toEqual(
      expect.arrayContaining(["Note.md", "versions"]),
    );
    expect(await fs.readdir(root)).toHaveLength(2);
  } finally {
    spy.mockRestore();
    await fs.rm(root, { recursive: true });
  }
});

it("keeps vault-root targets unambiguous and changes only HTML values", () => {
  const index = lookup(["href.md", "src.md", "dir/A.md", "dir/New.md"]);
  const source = '[[href|label]] [label](href.md#part) <a href="href">text</a>';
  expect(rewriteLinks(source, index, "dir/A.md", "href.md", "New.md")).toBe(
    '[[/New.md|label]] [label](/New.md#part) <a href="/New.md">text</a>',
  );
  expect(
    rewriteLinks('<img src="src">', index, "dir/A.md", "src.md", "A#1.png"),
  ).toBe('<img src="A%231.png">');
});
it("keeps a styled table editable and reference definitions outside its body", () => {
  const table = "| A | B |\n|---|---|\n| 1 | 2 |";
  const source = wrap(table, { align: "center", dir: "rtl" });
  const [block] = blocks(source);
  expect(block.type).toBe("table");
  expect(source.slice(block.bodyOffset, block.bodyOffset + table.length)).toBe(
    table,
  );
  const links = "[label][id] ![photo][pic]";
  const tree = parser.parse(
    withDefinitions(links, links + "\n\n[id]: Note.md\n[pic]: photo.png"),
  );
  expect(tree.children[0].children.map((node) => node.type)).toEqual([
    "linkReference",
    "text",
    "imageReference",
  ]);
});
it("maps ordered and unevenly spaced tasks to the original checkbox markers", () => {
  const text = "-  [ ] first\n- [X] second\n\n1. [x] third";
  const tree = parser.parse(text);
  markTasks(tree, text);
  const offsets = [];
  walk(tree, (node) => {
    if (node.type === "listItem") {
      offsets.push(node.data.hProperties["data-task-offset"]);
    }
  });
  expect(offsets.map((offset) => text[offset])).toEqual([" ", "X", "x"]);
});
it("toggles bold and italic independently", () => {
  function apply(text, marker) {
    const from = text.indexOf("word");
    const { changes } = toggle(text, from, from + 4, marker);
    return (
      text.slice(0, changes.from) + changes.insert + text.slice(changes.to)
    );
  }
  expect(apply("**word**", "*")).toBe("***word***");
  expect(apply("***word***", "*")).toBe("**word**");
  expect(apply("***word***", "**")).toBe("*word*");
  expect(apply("*word*", "**")).toBe("***word***");
});
it("excludes folders before the result cap and returns LF coordinates with original revisions", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "spark-search-"));
  const root = path.join(tmp, "vault");
  await fs.mkdir(path.join(root, "excluded"), { recursive: true });
  await fs.writeFile(path.join(root, "excluded", "a.md"), "find\n".repeat(500));
  const body = "a\r\nb\r\nfind";
  await fs.writeFile(path.join(root, "z.md"), body);
  const worker = new Worker(
    new URL("../../src/main/indexer.js", import.meta.url),
    { workerData: { root, database: path.join(tmp, "db") } },
  );
  try {
    const [snapshot] = await once(worker, "message");
    expect(
      snapshot.entries.find((entry) => entry.name === "z.md").revision,
    ).toBe(digest(body));
    worker.postMessage({
      id: 1,
      options: { query: "find", exclusions: ["excluded"] },
    });
    const [response] = await once(worker, "message");
    expect(response.truncated).toBe(false);
    worker.postMessage({ id: 2, options: { query: "find" } });
    const [limited] = await once(worker, "message");
    expect(limited.truncated).toBe(true);
    expect(limited.hits).toHaveLength(500);
    worker.postMessage({
      id: 3,
      options: { query: "find", filter: "excluded/" },
    });
    const [exact] = await once(worker, "message");
    expect(exact.hits).toHaveLength(500);
    expect(exact.truncated).toBe(false);
    expect(response.hits).toEqual([
      { name: "z.md", line: "find", number: 3, offset: 4 },
    ]);
    worker.postMessage({ id: 4, options: { query: '"find" type:todo' } });
    const [noTasks] = await once(worker, "message");
    expect(noTasks.hits).toEqual([]);
    worker.postMessage({ id: 5, options: { query: "file:z -path:excluded" } });
    const [noteOnly] = await once(worker, "message");
    expect(noteOnly.hits).toEqual([
      { name: "z.md", line: "", number: 0, offset: 0 },
    ]);
  } finally {
    await worker.terminate();
    await fs.rm(tmp, { recursive: true });
  }
});

it("maps callout tasks past the title and each removed quote prefix", () => {
  const original = "> [!note] Title\n> - [ ] one\n> - [x] two";
  const body = "\n- [ ] one\n- [x] two";
  const offsets = markTasks(parser.parse(body), body, original);
  expect([...offsets]).toEqual([
    original.indexOf("[ ]") + 1,
    original.indexOf("[x]") + 1,
  ]);
});

it("preserves a concurrent creation at the new-file publication boundary", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-create-"));
  const file = path.join(root, "copy.md");
  const link = fs.link.bind(fs);
  const spy = vi.spyOn(fs, "link").mockImplementationOnce(async (from, to) => {
    await fs.writeFile(file, "other");
    return link(from, to);
  });
  try {
    expect(
      await save(root, root, { name: "copy.md", text: "mine", revision: null }),
    ).toMatchObject({ conflict: true, text: "other" });
    expect(await fs.readFile(file, "utf8")).toBe("other");
  } finally {
    spy.mockRestore();
    await fs.rm(root, { recursive: true });
  }
});

it("preserves outgoing destinations and untouched Markdown after moving a note or directory", () => {
  const index = lookup(["one/A.md", "one/B.md", "two/B.md", "one/sub/N.md"]);
  const source = "[read](./B.md#part) and `[code](./B.md)`";
  expect(rewriteLinks(source, index, "one/A.md", "one/A.md", "two/A.md")).toBe(
    "[read](one/B.md#part) and `[code](./B.md)`",
  );
  expect(rewriteLinks(source, index, "one/A.md", "one", "three")).toBe(source);
});

it("moves existing history through directory and note renames and rolls back a failed move", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "spark-history-"));
  const vault = path.join(tmp, "vault");
  const history = path.join(tmp, "history");
  try {
    await fs.mkdir(path.join(vault, "one"), { recursive: true });
    await fs.writeFile(path.join(vault, "one/A.md"), "old");
    await save(vault, history, {
      name: "one/A.md",
      text: "new",
      revision: digest("old"),
    });
    await renameWithHistory(vault, history, "one", "two");
    await expect(
      renameWithHistory(vault, history, "two/A.md", "absent/A.md"),
    ).rejects.toThrow();
    await renameWithHistory(vault, history, "two/A.md", "B.md");
    const folder = path.join(history, digest("B.md"));
    const [version] = await fs.readdir(folder);
    expect(await fs.readFile(path.join(folder, version), "utf8")).toBe("old");
    expect(await fs.readdir(history)).toEqual([digest("B.md")]);
  } finally {
    await fs.rm(tmp, { recursive: true });
  }
});

it("restores history when another app creates the destination during a move", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "spark-move-"));
  const history = path.join(tmp, "history");
  const original = path.join(history, digest("A.md"));
  const destination = path.join(tmp, "B.md");
  const rename = fs.rename.bind(fs);
  const spy = vi
    .spyOn(fs, "rename")
    .mockImplementationOnce(async (from, to) => {
      await rename(from, to);
      await fs.writeFile(destination, "external");
    });
  try {
    await fs.writeFile(path.join(tmp, "A.md"), "source");
    await fs.mkdir(original, { recursive: true });
    await fs.writeFile(path.join(original, "1.md"), "previous");
    await expect(
      renameWithHistory(tmp, history, "A.md", "B.md"),
    ).rejects.toThrow("Destination exists");
    expect(await fs.readFile(destination, "utf8")).toBe("external");
    expect(await fs.readFile(path.join(original, "1.md"), "utf8")).toBe(
      "previous",
    );
  } finally {
    spy.mockRestore();
    await fs.rm(tmp, { recursive: true });
  }
});

it.each(["\n", "\r\n"])(
  "edits an empty frontmatter block without duplicating it (%j)",
  (newline) => {
    const body = "متن" + newline + "---" + newline + "body";
    const text = setField(
      "---" + newline + "---" + newline + body,
      "status",
      "done",
    );
    const header = frontmatter(text);
    expect(parse(header[1])).toEqual({ status: "done" });
    expect(text.slice(header[0].length)).toBe(body);
  },
);

it("limits rename to the current folder while keeping note bytes and history", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-rename-"));
  const history = path.join(root, "history");
  try {
    await fs.mkdir(path.join(root, "Notes"));
    await fs.mkdir(path.join(root, "Archive"));
    const text = "**متن**\r\n";
    const name = "Notes/Draft.md";
    const target = "Notes/Final.md";
    await fs.writeFile(path.join(root, name), text);
    await fs.mkdir(path.join(history, digest(name)), { recursive: true });
    await fs.writeFile(
      path.join(history, digest(name), "revision.md"),
      "Draft",
    );
    await expect(
      renameInPlace(root, history, name, "Archive/Draft.md"),
    ).rejects.toThrow("same folder");
    await renameInPlace(root, history, name, target);
    expect(await fs.readFile(path.join(root, target), "utf8")).toBe(text);
    expect(
      await fs.readFile(
        path.join(history, digest(target), "revision.md"),
        "utf8",
      ),
    ).toBe("Draft");
    expect(await fs.readdir(path.join(root, "Notes"))).toEqual(["Final.md"]);
    expect(await fs.readdir(path.join(root, "Archive"))).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("preserves mixed line endings for source-range replacements", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "spark-source-replace-"),
  );
  const file = path.join(root, "mixed.md");
  const initial = "first\r\nsecond\nthird\r";
  try {
    await fs.writeFile(file, initial);
    await save(
      root,
      root,
      {
        name: "mixed.md",
        revision: digest(initial),
        text: initial.replace("second", "updated"),
        preserveLineEndings: true,
      },
      false,
    );
    expect(await fs.readFile(file, "utf8")).toBe("first\r\nupdated\nthird\r");
  } finally {
    await fs.rm(root, { recursive: true });
  }
});
