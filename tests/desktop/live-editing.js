// Exercise native ProseMirror Live editing: selection, marks, literal punctuation, headings, block types, table clipboard/images, Read-only and unsupported content preservation.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { objectSource } from "../../src/core/objectBlocks.js";
import {
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
  findTextPoint,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-live-editing-", {
  vaultName: "vault",
  preferences: { toolbar: true },
});

const pluginObject = objectSource({
  type: "custom/callout-widget",
  version: 1,
  values: { Label: "Keep me" },
  nested: { flag: true },
});

const fixtures = {
  "Words.md": "Select this word\n\nقبل **واژه** بعد",
  "Cross.md": "hello alpha\n\nbeta goodbye\n\nTail",
  "Bold.md": "**سلام**\n\n**ab**",
  "Entity.md": "A &amp; B",
  "Literal.md": "",
  "Heading.md": "# Alpha\n\n## Before",
  "Types.md": "Setext title\n------------\n\n- Item\n\n> [!note] Title\n> Body",
  "TableImages.md":
    "Before\n\n| A | B |\n| --- | --- |\n| **one** |  |\n\nAfter",
  "Tables.md": "Before **formatted**\n\nAfter",
  "Preserve.md": "Editable intro\n\n" + pluginObject + "\n\nTail",
};

for (const [name, source] of Object.entries(fixtures)) {
  await workspace.writeNativeNote(name, source);
}

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 7000,
});
const runner = createScenarioRunner("live-editing");

const editorFor = (name) =>
  page.locator(`.editor:visible[data-note-path="${name}"] .spark-page`);
const headingMenu = page.locator(".toolbar .heading-menu");
const expectBlockType = (type) =>
  page.waitForFunction(
    (label) =>
      document.querySelector(".toolbar .heading-menu")?.textContent.trim() ===
      label,
    type,
  );

async function open(name) {
  await page.getByTitle(name, { exact: true }).first().click();
  const surface = editorFor(name);
  await surface.waitFor();
  return surface;
}

const copiedFrom = (locator) =>
  locator.evaluate((element) => {
    const data = new DataTransfer();
    element.dispatchEvent(
      new ClipboardEvent("copy", {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      }),
    );
    return data.getData("text/plain");
  });

async function pasteInto(locator, text, html = "") {
  await locator.evaluate(
    (element, data) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", data.text);
      if (data.html) {
        clipboard.setData("text/html", data.html);
      }
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: clipboard,
        }),
      );
    },
    { text, html },
  );
}

const imageBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGO44yMJAANJAUJKqfd3AAAAAElFTkSuQmCC",
  "base64",
);

async function pasteImageInto(target) {
  await target.evaluate((element, bytes) => {
    const clipboard = new DataTransfer();
    clipboard.items.add(
      new File([new Uint8Array(bytes)], "image.png", { type: "image/png" }),
    );
    clipboard.setData("text/plain", "Ignore\tclipboard fallback");
    element.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: clipboard,
      }),
    );
  }, Array.from(imageBytes));
}

async function verifyPastedAttachment(imageLocator, previous = []) {
  await imageLocator.waitFor();
  await workspace.waitForCondition(
    async () =>
      imageLocator
        .evaluate((element) => element.naturalWidth > 0)
        .catch(() => false),
    "pasted image loaded",
  );
  const files = await fs.readdir(path.join(workspace.vault, "Attachments"));
  const added = files.filter((name) => !previous.includes(name));
  assert.equal(added.length, 1);
  assert.match(added[0], /^(?:image|clipboard)[\da-f-]*\.png$/);
  const relPath = "Attachments/" + added[0];
  assert.deepEqual(
    await fs.readFile(path.join(workspace.vault, relPath)),
    imageBytes,
  );
  return { file: added[0], relPath };
}

const afterEach = () => dismissOpenUi(page);

try {
  await runner.run(
    "Double-click word selection in light and dark themes covers English and bold Persian words",
    async () => {
      const editor = await open("Words.md");
      const targets = [
        ["word", editor.getByText("Select this word", { exact: true })],
        ["واژه", editor.locator("strong", { hasText: "واژه" })],
      ];
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        for (const [word, target] of targets) {
          const pos = await findTextPoint(target, word, 0.5);
          await page.mouse.dblclick(pos.x, pos.y);
          assert.equal((await copiedFrom(editor)).trim(), word);
          const selected = await page.evaluate(() => {
            const sel = window.getSelection();
            const rects = sel?.rangeCount
              ? Array.from(sel.getRangeAt(0).getClientRects())
              : [];
            return {
              text: sel?.toString().trim() ?? "",
              width: rects.reduce((sum, rect) => sum + rect.width, 0),
              height: rects.reduce(
                (max, rect) => Math.max(max, rect.height),
                0,
              ),
            };
          });
          assert.equal(selected.text, word);
          assert.ok(
            selected.width > 10 && selected.height > 8,
            `Expected visible selection highlight in ${theme} theme for "${word}"`,
          );
        }
      }
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "light";
      });
    },
    { afterEach },
  );

  await runner.run(
    "Cross-block selection, Copy, replacement, Delete and Undo preserve exact blocks",
    async () => {
      const editor = await open("Cross.md");
      const firstPara = editor.getByText("hello alpha", { exact: true });
      const secondPara = editor.getByText("beta goodbye", { exact: true });
      await firstPara.click();
      const start = await findTextPoint(firstPara, "alpha", 0.02);
      const end = await findTextPoint(secondPara, "beta", 0.98);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 10 });
      await page.mouse.up();
      assert.equal(await copiedFrom(editor), "alpha\n\nbeta");

      await page.keyboard.insertText("and");
      await workspace.waitForSavedNote(
        "Cross.md",
        ({ text }) => text === "hello and goodbye\n\nTail",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Cross.md",
        ({ text }) => text === fixtures["Cross.md"],
      );
      assert.equal(await copiedFrom(editor), "alpha\n\nbeta");

      await page.keyboard.press("Delete");
      await workspace.waitForSavedNote(
        "Cross.md",
        ({ text }) => text === "hello  goodbye\n\nTail",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Cross.md",
        ({ text }) => text === fixtures["Cross.md"],
      );
    },
    { afterEach },
  );

  await runner.run(
    "Bold boundary Backspace, Delete, Ctrl+Backspace and Undo preserve Persian and English formatting",
    async () => {
      const editor = await open("Bold.md");
      await editor.getByText("ab", { exact: true }).click();
      await page.keyboard.press("Control+End");
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote(
        "Bold.md",
        ({ text }) => text === "**سلام**\n\n**a**",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Bold.md",
        ({ text }) => text === fixtures["Bold.md"],
      );

      await page.keyboard.press("Control+Home");
      await page.keyboard.press("Delete");
      await workspace.waitForSavedNote(
        "Bold.md",
        ({ text }) => text === "**لام**\n\n**ab**",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Bold.md",
        ({ text }) => text === fixtures["Bold.md"],
      );

      await page.keyboard.press("Control+End");
      await page.keyboard.press("Control+Backspace");
      await workspace.waitForSavedNote(
        "Bold.md",
        ({ text }) => text === "**سلام**\n\n",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Bold.md",
        ({ text }) => text === fixtures["Bold.md"],
      );
    },
    { afterEach },
  );

  await runner.run(
    "Literal Markdown punctuation and HTML entities remain plain editable text across reopen",
    async () => {
      const entityEditor = await open("Entity.md");
      await entityEditor.locator(":scope > p").first().click();
      await page.keyboard.press("Control+End");
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote(
        "Entity.md",
        ({ text }) => text === "A & ",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Entity.md",
        ({ text }) => text === fixtures["Entity.md"],
      );

      const literalEditor = await open("Literal.md");
      await literalEditor.click();
      await page.keyboard.type("**not bold** _not italic_ | |");
      await page.keyboard.press("Enter");
      await page.keyboard.type("|-");
      assert.equal(await literalEditor.locator("strong, em, table").count(), 0);
      const saved = await workspace.waitForSavedNote(
        "Literal.md",
        ({ document }) =>
          document.blocks.length === 2 &&
          document.blocks[0].node.content[0].text ===
            "**not bold** _not italic_ | |" &&
          document.blocks[1].node.content[0].text === "|-",
      );
      assert.equal(saved.document.blocks[0].type, "paragraph");
      assert.equal(saved.document.blocks[1].type, "paragraph");
    },
    { afterEach },
  );

  await runner.run(
    "Heading spaces remain editable and the toolbar heading menu tracks active block types",
    async () => {
      const editor = await open("Heading.md");
      const h1 = editor.locator("h1");
      await h1.click();
      await expectBlockType("Heading 1");
      await page.keyboard.press("End");
      await page.keyboard.press("Space");
      await page.keyboard.press("Space");
      await workspace.waitForSavedNote(
        "Heading.md",
        ({ document }) => document.blocks[0].node.content[0].text === "Alpha  ",
      );
      const trailingSpaceWidth = await h1.evaluate((el) => {
        const textNode = el.firstChild;
        if (!(textNode instanceof Text) || textNode.data.length < 7) {
          return 0;
        }
        const range = document.createRange();
        range.setStart(textNode, 5);
        range.setEnd(textNode, 7);
        return range.getBoundingClientRect().width;
      });
      assert.ok(
        trailingSpaceWidth > 0,
        "Trailing spaces inside headings must render with visible width",
      );
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote(
        "Heading.md",
        ({ document }) => document.blocks[0].node.content[0].text === "Alpha ",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Heading.md",
        ({ document }) => document.blocks[0].node.content[0].text === "Alpha  ",
      );
      // Leading space inside a heading remains editable and undoable.
      await page.keyboard.press("Home");
      await page.keyboard.press("Space");
      await workspace.waitForSavedNote(
        "Heading.md",
        ({ document }) =>
          document.blocks[0].node.content[0].text === " Alpha  ",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Heading.md",
        ({ document }) => document.blocks[0].node.content[0].text === "Alpha  ",
      );
      await editor.locator("h2").click();
      await expectBlockType("Heading 2");
      assert.equal(await headingMenu.isEnabled(), true);

      const typesEditor = await open("Types.md");
      await typesEditor.getByText("Setext title", { exact: true }).click();
      await expectBlockType("Heading 2");
      await typesEditor.getByText("Item", { exact: true }).click();
      await expectBlockType("List");
      await typesEditor.getByText("Body", { exact: true }).click();
      await expectBlockType("Callout");
    },
    { afterEach },
  );

  await runner.run(
    "Pasting clipboard images into a table cell and a selected cell range saves attachments and supports Undo/Redo",
    async () => {
      const editor = await open("TableImages.md");
      const cells = editor.locator("table td");
      await cells.first().click();
      await page.keyboard.press("End");
      await pasteImageInto(editor);
      const first = await verifyPastedAttachment(
        cells.first().locator("img:not(.ProseMirror-separator)"),
      );
      const withFirst = await workspace.waitForSavedNote(
        "TableImages.md",
        ({ text }) => text.includes("**one**") && text.includes(first.relPath),
      );
      assert.equal(withFirst.document.blocks[1].type, "table");

      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "TableImages.md",
        ({ text }) => !text.includes(first.relPath),
      );
      await page.keyboard.press("Control+Shift+z");
      await workspace.waitForSavedNote("TableImages.md", ({ text }) =>
        text.includes(first.relPath),
      );

      // Drag from second cell to first cell to form a CellSelection, then paste a second image.
      const cell2 = await cells.nth(1).boundingBox();
      const cell1 = await cells.nth(0).boundingBox();
      await page.mouse.move(
        cell2.x + cell2.width / 2,
        cell2.y + cell2.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        cell1.x + cell1.width / 2,
        cell1.y + cell1.height / 2,
        {
          steps: 8,
        },
      );
      await page.mouse.up();
      await editor.locator("td.selectedCell").first().waitFor();

      await pasteImageInto(editor);
      await workspace.waitForCondition(
        async () =>
          (await cells
            .first()
            .locator("img:not(.ProseMirror-separator)")
            .count()) === 2,
        "two images in first cell",
      );
      const second = await verifyPastedAttachment(
        cells.first().locator("img:not(.ProseMirror-separator)").last(),
        [first.file],
      );
      assert.equal(
        await cells.nth(1).locator("img:not(.ProseMirror-separator)").count(),
        0,
      );
      await workspace.waitForSavedNote(
        "TableImages.md",
        ({ text }) =>
          text.includes(first.relPath) && text.includes(second.relPath),
      );
    },
    { afterEach },
  );

  await runner.run(
    "Pasting HTML tables, TSV rows, Markdown tables and context-menu HTML creates native tables with Undo",
    async () => {
      const editor = await open("Tables.md");
      await editor.getByText("formatted", { exact: true }).click();
      await expectBlockType("Normal text");
      await page.keyboard.press("End");

      // 1. HTML table with merged cells, alignment, line break, bold and script tag.
      await pasteInto(
        editor,
        "Name\tSecond\none\tline two",
        '<meta charset="utf-8"><table><tr><th colspan="2" align="center">نام | Name</th></tr>' +
          '<tr><td rowspan="2">one<br>two</td><td><b>Second</b></td></tr>' +
          "<tr><td>&lt;b&gt;literal&lt;/b&gt;<script>ignored</script></td></tr></table>",
      );
      const table = editor.locator("table").first();
      await table.waitFor();
      assert.equal(
        await table.locator("th").first().getAttribute("colspan"),
        "2",
      );
      assert.match(
        await table.locator("th").first().textContent(),
        /نام \| Name/,
      );
      assert.equal(await table.locator("td br").count(), 1);
      assert.equal(
        await table.locator("td").last().textContent(),
        "<b>literal</b>",
      );
      assert.equal(await table.locator("script").count(), 0);
      await table.locator("td").last().click();
      await expectBlockType("Table");
      const savedHtml = await workspace.waitForSavedNote(
        "Tables.md",
        ({ document }) =>
          document.blocks.some((block) => block.type === "table"),
      );
      const htmlTableBlock = savedHtml.document.blocks.find(
        (block) => block.type === "table",
      );
      assert.equal(htmlTableBlock.node.content[0].content[0].attrs.colspan, 2);
      assert.equal(
        htmlTableBlock.node.content[0].content[0].attrs.align,
        "center",
      );

      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Tables.md",
        ({ text }) => text === fixtures["Tables.md"],
      );

      // 2. Tab-separated spreadsheet text (TSV) paste.
      await editor.getByText("After", { exact: true }).click();
      await page.keyboard.press("Control+End");
      await pasteInto(
        editor,
        'Header\tEmpty\tValue\r\n"line 1\r\nline 2"\t\t"a ""quote"""\r\n',
      );
      await editor.locator("table th", { hasText: "Header" }).waitFor();
      assert.equal(await editor.locator("table th").count(), 3);
      await workspace.waitForSavedNote("Tables.md", ({ document }) =>
        document.blocks.some((block) => block.type === "table"),
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Tables.md",
        ({ text }) => text === fixtures["Tables.md"],
      );

      // 3. Standalone Markdown table paste.
      await page.keyboard.press("Control+End");
      await pasteInto(editor, "| **A** | B |\n| :--- | ---: |\n| a | b |");
      await editor.locator("table th strong", { hasText: "A" }).waitFor();
      await workspace.waitForSavedNote("Tables.md", ({ text }) =>
        text.includes("| **A** | B |"),
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Tables.md",
        ({ text }) => text === fixtures["Tables.md"],
      );

      // 4. Context-menu Paste with HTML table in navigator.clipboard.read.
      await editor
        .getByText("After", { exact: true })
        .click({ button: "right" });
      await page.evaluate(() => {
        navigator.clipboard.read = async () => [
          new ClipboardItem({
            "text/html": new Blob(
              ["<table><tr><td>Context</td></tr></table>"],
              {
                type: "text/html",
              },
            ),
            "text/plain": new Blob(["Context"], { type: "text/plain" }),
          }),
        ];
      });
      await page.getByRole("menuitem", { name: "Paste", exact: true }).click();
      await editor.locator("table td", { hasText: "Context" }).waitFor();
      await workspace.waitForSavedNote("Tables.md", ({ text }) =>
        text.includes("Context"),
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Tables.md",
        ({ text }) => text === fixtures["Tables.md"],
      );
      await page.evaluate(() => {
        delete navigator.clipboard.read;
      });
    },
    { afterEach },
  );

  await runner.run(
    "Live to Read-only switching prevents writes while preserving unknown plugin object data across reopen",
    async () => {
      const editor = await open("Preserve.md");
      await editor.getByText("Editable intro", { exact: true }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" updated");
      const saved = await workspace.waitForSavedNote(
        "Preserve.md",
        ({ text }) => text.includes("Editable intro updated"),
      );
      assert.equal(saved.document.blocks[1].type, "custom/callout-widget");
      assert.deepEqual(saved.document.blocks[1].data.nested, { flag: true });

      // Switch to Read-only and confirm no writes occur.
      await page
        .locator('.mode-switch button[aria-label="Read-only"]:visible')
        .first()
        .click();
      await workspace.waitForCondition(
        async () => (await editor.getAttribute("contenteditable")) === "false",
        "Read-only mode active",
      );
      const readOnlySnapshot = await workspace.readNativeNote("Preserve.md");
      assert.equal(readOnlySnapshot.raw, saved.raw);

      // Reload window and verify literal punctuation + unknown plugin block survived.
      await page.reload();
      const reopenedPreserve = await open("Preserve.md");
      await reopenedPreserve
        .getByText("Editable intro updated", { exact: true })
        .waitFor();
      const reopenedLiteral = await open("Literal.md");
      assert.equal(
        await reopenedLiteral.locator(":scope > p").first().textContent(),
        "**not bold** _not italic_ | |",
      );
    },
    { afterEach },
  );

  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
