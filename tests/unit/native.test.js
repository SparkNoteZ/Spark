import { expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  encodeDocument,
  parseDocument,
  project,
} from "../../src/core/document.js";
import {
  objectSource,
  exportMarkdown,
  fieldDefinition,
} from "../../src/core/objectBlocks.js";
import { migrateFolder } from "../../src/main/native.js";
import { readSource } from "../../src/core/document.js";
import { save, digest, readDocumentFile } from "../../src/main/files.js";
import { cellRange, editCellSource } from "../../src/editor/tableModel.js";
import { links, lookup, resolveLink } from "../../src/core/markdown.js";

it("preserves Markdown, including whitespace, unknown fences and GFM shorthand", () => {
  for (const text of [
    "",
    "   ",
    "\r\n# فارسی\r\n\r\n| |\r\n|-\r\n",
    "\\| |\n\\|-",
    "  hello\n\n```unknown\nabc\n```\n",
  ]) {
    const raw = encodeDocument(text);
    expect(project(parseDocument(raw))).toBe(text);
    expect(encodeDocument(text, raw)).toBe(raw);
  }
  expect(parseDocument(encodeDocument("| |\n|-")).blocks[0].type).toBe("table");
  expect(parseDocument(encodeDocument("\\| |\n\\|-")).blocks[0].type).toBe(
    "paragraph",
  );
  expect(() => parseDocument('{"format":"spark","version":2}')).toThrow();
});
it("keeps block identity when moving and editing, and preserves plugin data", () => {
  const value = fieldDefinition("study", { name: "score", fields: ["Total"] });
  value.values.Total = "42";
  const source = objectSource({ ...value, other: 7 });
  const original = encodeDocument(source + "\n\nTitle");
  const reordered = encodeDocument("Title\n\n" + source, original);
  const updated = parseDocument(
    encodeDocument("Updated\n\n" + source, reordered),
  );
  expect(updated.blocks[1].id).toBe(parseDocument(original).blocks[0].id);
  expect(updated.blocks[1].data.other).toBe(7);
  expect(exportMarkdown(project(updated))).toBe("Updated\n\nTotal: 42");
  expect(() =>
    fieldDefinition("study", { name: "field", fields: ["__proto__"] }),
  ).toThrow();
});
it("targets the selected label without rewriting another cell or the destination", () => {
  const cell = "**Ready** and [status](<Project Notes.md>)";
  const source = "| A | B |\n|:-|--:|\n| " + cell + " |   b |";
  const span = cellRange(cell, "", 11);
  expect(span.label).toBe("status");
  const next = cell.slice(0, span.from) + "progress" + cell.slice(span.to);
  expect(editCellSource(source, 1, 0, cell, next)).toBe(
    source.replace("status", "progress"),
  );
});
it("copies vaults directly into an empty destination, reports results and errors, and detects native save conflicts", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-import-"));
  try {
    const old = path.join(root, "vault");
    const destDir = path.join(root, "spark-vault");
    await fs.mkdir(path.join(old, "Folder"), { recursive: true });
    await fs.mkdir(destDir);
    const source = "[[Folder/Test|عنوان]]\n\n![[image.png]]\n";
    await fs.writeFile(path.join(old, "A.md"), source);
    await fs.writeFile(path.join(old, "Folder/Test.md"), "body");
    await fs.writeFile(path.join(old, "image.png"), Buffer.from([1, 0, 2]));
    await fs.mkdir(path.join(old, "Archive"));
    await fs.writeFile(path.join(old, "Archive/Test.md"), "duplicate");
    await fs.writeFile(
      path.join(old, "Links.md"),
      "[[Test]] [[missing]] [jump](" + old + "/Folder/Test.md#example)",
    );
    const issues = [];
    const report = {};
    const dest = await migrateFolder(old, destDir, issues, report);
    expect(dest).toBe(await fs.realpath(destDir));
    expect(issues).toEqual(["Links.md → Test", "Links.md → missing"]);
    expect(report.status).toBe("success");
    expect(report.converted.slice().sort()).toEqual([
      "A.md",
      "Archive/Test.md",
      "Folder/Test.md",
      "Links.md",
    ]);
    expect(report.copied).toEqual(["image.png"]);
    expect(report.folders).toBe(2);
    expect(report.warnings).toEqual([
      { file: "Links.md", target: "Test", kind: "ambiguous" },
      { file: "Links.md", target: "missing", kind: "missing" },
    ]);
    expect(report.errors).toEqual([]);
    const migratedLinks = readSource(
      await fs.readFile(path.join(dest, "Links.md.spark"), "utf8"),
      true,
    );
    expect(migratedLinks).toBe(
      "[[Test]] [[missing]] [jump](Folder/Test.md#example)",
    );
    // Rejects a non-empty destination without modifying its existing files.
    await expect(migrateFolder(old, destDir)).rejects.toThrow(/empty/i);
    // Rejects overlapping parent/child destinations.
    await expect(migrateFolder(old, root)).rejects.toThrow(/outside/i);
    const file = path.join(dest, "A.md.spark");
    const raw = await fs.readFile(file, "utf8");
    const text = readSource(raw, true);
    expect(text).toBe(source);
    const index = lookup(["A.md", "Folder/Test.md", "image.png"]);
    expect(
      links(text).map((link) => resolveLink(index, "A.md", link.target)),
    ).toEqual([["Folder/Test.md"], ["image.png"]]);
    expect(await fs.readFile(path.join(dest, "image.png"))).toEqual(
      Buffer.from([1, 0, 2]),
    );
    const change = { name: "A.md", revision: digest(raw), text: text + "new" };
    const history = path.join(root, "history");
    await save(dest, history, change, true, true);
    expect((await save(dest, history, change, true, true)).conflict).toBe(true);
    const folder = path.join(history, digest(change.name));
    const files = await fs.readdir(folder);
    const previous = files.find((file) => file.endsWith(".md.spark"));
    const completed = files.find(
      (file) => file.startsWith(previous + ".") && file.endsWith(".after"),
    );
    expect(files).toHaveLength(2);
    expect(await fs.readFile(path.join(folder, previous), "utf8")).toBe(raw);
    expect(await fs.readFile(path.join(folder, completed), "utf8")).toBe(
      await fs.readFile(file, "utf8"),
    );
    expect(readSource(await fs.readFile(file, "utf8"), true)).toBe(change.text);
    expect(await fs.readFile(path.join(old, "A.md"), "utf8")).toBe(source);

    // Rejects symlinks, reports all invalid entries, and keeps the empty destination intact.
    const failedDest = path.join(root, "failed-dest");
    await fs.mkdir(failedDest);
    await fs.symlink(old, path.join(old, "bad"));
    await fs.writeFile(path.join(old, "Existing.md.spark"), "{}");
    let failedError;
    try {
      await migrateFolder(old, failedDest);
    } catch (error) {
      failedError = error;
    }
    expect(failedError).toBeDefined();
    expect(failedError.report.status).toBe("failed");
    expect(failedError.report.errors.map((item) => item.file).sort()).toEqual([
      "Existing.md.spark",
      "bad",
    ]);
    expect(await fs.readdir(failedDest)).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("preserves literal object examples and exports nested layout in reading order", () => {
  const value = objectSource({
    type: "columns",
    version: 1,
    children: [
      { type: "paragraph", text: "اول" },
      { type: "gallery", version: 1, images: ["pic.png"] },
    ],
  });
  expect(exportMarkdown(value)).toBe("اول\n\n![](<pic.png>)");
  const example = "~~~~markdown\n" + value + "\n~~~~";
  expect(exportMarkdown(example)).toBe(example);
});

it("edits nested native runs without rebuilding other blocks or changing link spelling", async () => {
  const { editTextRun, arrange } = await import("../../src/core/blockModel.js");
  const text =
    "## عنوان\n\n| A | B |\n|:-|--:|\n| **Ready** and [status](<Project Notes.md>) |   b |\n\nEnd";
  const model = parseDocument(encodeDocument(text));
  expect(model.version).toBe(2);
  const cell = model.blocks[1].content.children[1].children[0];
  expect(cell.type).toBe("tableCell");
  expect(cell.children.map((node) => node.type)).toEqual([
    "strong",
    "text",
    "link",
  ]);
  const start = text.indexOf("status");
  const next = editTextRun(model, start, start + 6, "پیشرفت");
  expect(project(next)).toBe(text.replace("status", "پیشرفت"));
  expect(next.blocks[0]).toBe(model.blocks[0]);
  expect(next.blocks[1].id).toBe(model.blocks[1].id);
  const copied = arrange(next, 1, "duplicate");
  expect(copied.blocks[2].id).not.toBe(copied.blocks[1].id);
  expect(arrange(copied, 1, "move", 2).blocks[2].id).toBe(next.blocks[1].id);
  expect(project(arrange(copied, 2, "delete"))).toBe(project(next));
});

it("upgrades version one on edit, validates native snapshots and retains identity", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-upgrade-"));
  try {
    const file = path.join(root, "Note.md.spark");
    const raw = JSON.stringify({
      format: "spark",
      id: "note",
      version: 1,
      blocks: [
        {
          id: "first",
          type: "paragraph",
          source: "Before",
          before: "",
          version: 1,
        },
      ],
      trailing: "\n",
    });
    await fs.writeFile(file, raw);
    const text = "After\n";
    const nativeSnapshot = parseDocument(encodeDocument(text, raw));
    const change = {
      name: "Note.md",
      text,
      revision: digest(raw),
      nativeSnapshot,
    };
    await expect(
      save(root, root, { ...change, text: "different" }, false, true),
    ).rejects.toThrow("does not match");
    expect(await fs.readFile(file, "utf8")).toBe(raw);
    await save(root, root, change, false, true);
    const saved = parseDocument(await fs.readFile(file, "utf8"));
    expect(saved.version).toBe(2);
    expect(saved.blocks[0].id).toBe("first");
    expect(saved.blocks[0].content.children[0].text).toBe("After");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("preserves nested and opaque blocks, hard breaks, references and CRLF", () => {
  const examples = [
    "---\nname: Spark\n---\n\n1. [x] فارسی\n   - **nested**\n   - `code`",
    "> [!tip] title\n> body\n>\n> [link][id]\n\n[id]: /notes",
    "::: {dir=rtl align=center}\n# عنوان\n:::\n\n<div>Example</div>",
    "text  \nnext\\\nline\n\n[^note]: **bold**\n    body\n\n[^note]",
    "a $x$ and &amp; \\*\n\n$$\nx+y\n$$\n\n~~~mermaid\ngraph LR\n~~~",
    "| Heading | Header |\n| - | - |\n| a \\| b | ![img](a.png) |",
  ];
  for (const example of examples) {
    for (const original of [example, example.replaceAll("\n", "\r\n")]) {
      const raw = encodeDocument(original);
      expect(project(parseDocument(raw))).toBe(original);
      const modified = original + "\n\nEnd";
      expect(project(parseDocument(encodeDocument(modified, raw)))).toBe(
        modified,
      );
    }
  }
});

it("exports a standalone Markdown vault and refuses collisions without overwriting", async () => {
  const { exportFolder } = await import("../../src/main/native.js");
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "spark-portable-"));
  try {
    const root = path.join(parent, "Notes");
    await fs.mkdir(path.join(root, "Sub"), { recursive: true });
    await fs.writeFile(
      path.join(root, "Sub", "A.md.spark"),
      encodeDocument(
        "[[B]]\n\n" + objectSource({ type: "panel", version: 1, text: "Note" }),
      ),
    );
    await fs.writeFile(path.join(root, "B.md.spark"), encodeDocument("Body"));
    await fs.writeFile(
      path.join(root, "Photo.png"),
      Buffer.from([0, 123, 255]),
    );
    const backup = await exportFolder(root, parent);
    expect(await fs.readFile(path.join(backup, "Sub", "A.md"), "utf8")).toBe(
      "[[B]]\n\n> Note",
    );
    expect(await fs.readFile(path.join(backup, "Photo.png"))).toEqual(
      Buffer.from([0, 123, 255]),
    );
    await fs.writeFile(path.join(root, "B.md"), "legacy");
    await expect(exportFolder(root, parent)).rejects.toThrow();
    expect(await fs.readFile(path.join(root, "B.md"), "utf8")).toBe("legacy");
    expect((await fs.readdir(parent)).length).toBe(2);
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

it("keeps the last valid native snapshot intact if atomic rename fails and recovers on retry", async () => {
  const { importDocument } = await import("../../src/core/document.js");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-interrupted-"));
  const history = path.join(root, "history");
  const file = path.join(root, "Note.md.spark");
  const initialRaw = importDocument("Initial Persian فارسی content");
  await fs.writeFile(file, initialRaw);
  const initialModel = parseDocument(initialRaw);
  const nextSnapshot = {
    ...parseDocument(importDocument("Updated content after crash")),
    id: initialModel.id,
  };
  const renameSpy = vi
    .spyOn(fs, "rename")
    .mockRejectedValueOnce(
      Object.assign(Error("Simulated I/O failure"), { code: "EIO" }),
    );
  try {
    await expect(
      save(
        root,
        history,
        {
          name: "Note.md",
          text: project(nextSnapshot),
          revision: digest(initialRaw),
          nativeSnapshot: nextSnapshot,
        },
        false,
        true,
      ),
    ).rejects.toThrow("Simulated I/O failure");

    // Original file on disk must remain valid and completely intact.
    const survivingRaw = await fs.readFile(file, "utf8");
    expect(survivingRaw).toBe(initialRaw);
    expect(project(parseDocument(survivingRaw))).toBe(
      "Initial Persian فارسی content",
    );

    // Retrying the save with the preserved unsaved snapshot succeeds cleanly.
    const recovered = await save(
      root,
      history,
      {
        name: "Note.md",
        text: project(nextSnapshot),
        revision: digest(survivingRaw),
        nativeSnapshot: nextSnapshot,
      },
      false,
      true,
    );
    expect(recovered.conflict).toBeUndefined();
    const finalRaw = await fs.readFile(file, "utf8");
    expect(project(parseDocument(finalRaw))).toBe(
      "Updated content after crash",
    );
  } finally {
    renameSpy.mockRestore();
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("readDocumentFile retries past a transient empty mid-write file and rejects persistent corrupt JSON", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-read-retry-"));
  const file = path.join(root, "Transient.md.spark");
  const validRaw = encodeDocument("Recovered after write");
  let reads = 0;
  const readSpy = vi
    .spyOn(fs, "readFile")
    .mockImplementation(async (...args) => {
      if (args[0] === file && reads++ < 2) {
        return "";
      }
      return validRaw;
    });
  try {
    const recovered = await readDocumentFile(file, true);
    expect(reads).toBe(3);
    expect(recovered.text).toBe("Recovered after write");
    expect(recovered.nativeDocument?.format).toBe("spark");

    readSpy.mockResolvedValue("");
    await expect(readDocumentFile(file, true)).rejects.toThrow(SyntaxError);
  } finally {
    readSpy.mockRestore();
    await fs.rm(root, { recursive: true, force: true });
  }
});
