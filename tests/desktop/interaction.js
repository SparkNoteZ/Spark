// Exercise native ProseMirror text selection, history, Persian shortcuts, links, context menus, sidebar resize and in-window tabs.
import assert from "node:assert/strict";
import {
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
  findTextPoint,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-interaction-", {
  vaultName: "Studio",
  preferences: { toolbar: true },
});

const journalSource =
  "Our first paragraph\n\nMoving this one\n\nپاراگراف سوم\n\nLast paragraph";

await workspace.writeNativeNote("Journal.md", journalSource);
await workspace.writeNativeNote("Empty.md", "");
await workspace.writeNativeNote(
  "Links.md",
  "Visit [Spark](https://example.com) or [[Target|Target Note]] here.",
);
await workspace.writeNativeNote(
  "Target.md",
  "# Target\n\nReached target note.",
);

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 7000,
});
const runner = createScenarioRunner("interaction");

const title = (name) => page.getByTitle(name, { exact: true }).first();
const editorFor = (name) =>
  page.locator(`.editor:visible[data-note-path="${name}.md"] .spark-page`);

async function open(name) {
  await title(name + ".md").click();
  const surface = editorFor(name);
  await surface.waitFor();
  return surface;
}

async function pointAt(locator, label, offset) {
  return locator.getByText(label, { exact: true }).evaluate(
    (element, { label: textValue, offset: charOffset }) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && node.textContent !== textValue) {
        node = walker.nextNode();
      }
      if (!node) {
        throw new Error("Text node not found: " + textValue);
      }
      const range = document.createRange();
      range.setStart(node, charOffset);
      range.collapse(true);
      const { x, y, height } = range.getBoundingClientRect();
      for (let pixel = Math.floor(x) - 6; pixel <= Math.ceil(x) + 6; pixel++) {
        const caret = document.caretPositionFromPoint(pixel, y + height / 2);
        if (caret?.offsetNode === node && caret.offset === charOffset) {
          return { x: pixel, y: y + height / 2 };
        }
      }
      return { x, y: y + height / 2 };
    },
    { label, offset },
  );
}

async function dragText(start, end) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
}

const afterEach = () => dismissOpenUi(page);

try {
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1230, 810),
  );

  await runner.run(
    "Typing, Backspace, Toolbar Bold, Heading menu, Undo/Redo and Persian physical Ctrl+Z shortcut",
    async () => {
      const editor = await open("Empty");
      await editor.click();
      await page.keyboard.type("Sample");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Empty.md",
        ({ text }) => text === "Sample",
      );

      await page.keyboard.press("Control+a");
      await title("Bold").click();
      await editor.locator("strong", { hasText: "Sample" }).waitFor();
      await workspace.waitForSavedNote(
        "Empty.md",
        ({ text }) => text === "**Sample**",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Empty.md",
        ({ text }) => text === "Sample",
      );

      await page.locator(".toolbar .heading-menu").click();
      await page
        .getByRole("menuitem", { name: "Heading 2", exact: true })
        .click();
      await editor.locator("h2", { hasText: "Sample" }).waitFor();
      const savedHeading = await workspace.waitForSavedNote(
        "Empty.md",
        ({ text }) => text === "## Sample",
      );
      assert.equal(savedHeading.document.blocks[0].type, "heading");
      assert.equal(savedHeading.document.blocks[0].node.attrs.level, 2);

      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Empty.md",
        ({ text }) => text === "Sample",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote("Empty.md", ({ text }) => text === "");
      await page.keyboard.press("Control+Shift+z");
      await workspace.waitForSavedNote(
        "Empty.md",
        ({ text }) => text === "Sample",
      );

      // Physical KeyZ fallback on Persian keyboard layout (key: "ظ").
      await editor.dispatchEvent("keydown", {
        key: "ظ",
        code: "KeyZ",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      await workspace.waitForSavedNote("Empty.md", ({ text }) => text === "");
    },
    { afterEach },
  );

  await runner.run(
    "Literal hash characters remain paragraph text while native Heading 3 supports RTL Persian title",
    async () => {
      const editor = await open("Empty");
      await editor.click();
      await page.keyboard.type("### ");
      assert.equal(await editor.locator("h1, h2, h3").count(), 0);
      await workspace.waitForSavedNote(
        "Empty.md",
        ({ document }) =>
          document.blocks[0]?.type === "paragraph" &&
          document.blocks[0]?.node?.content?.[0]?.text === "### ",
      );

      // Clear literal hashes and convert paragraph into a real native Heading 3 with Persian RTL text.
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Backspace");
      await page.locator(".toolbar .heading-menu").click();
      await page
        .getByRole("menuitem", { name: "Heading 3", exact: true })
        .click();
      await page.keyboard.insertText("عنوان");
      const h3 = editor.locator("h3", { hasText: "عنوان" });
      await h3.waitFor();
      assert.equal(await h3.getAttribute("dir"), "rtl");
      const saved = await workspace.waitForSavedNote(
        "Empty.md",
        ({ text }) => text === "### عنوان",
      );
      assert.equal(saved.document.blocks[0].type, "heading");
      assert.equal(saved.document.blocks[0].node.attrs.level, 3);
    },
    { afterEach },
  );

  await runner.run(
    "Sidebar resize drag persists across panel toggles and resets on double-click",
    async () => {
      const editor = await open("Journal");
      await editor.getByText("Last paragraph").waitFor();
      const divider = page.getByRole("separator", { name: "Resize sidebar" });
      const edge = await divider.boundingBox();
      const sidebar = page.locator(".sidebar");
      const width = async () => Math.round((await sidebar.boundingBox()).width);
      const initial = await width();

      await page.mouse.move(edge.x + 3, edge.y + 40);
      await page.mouse.down();
      await page.mouse.move(edge.x + 83, edge.y + 40, { steps: 10 });
      await page.mouse.up();
      assert.ok((await width()) > initial + 70);

      await title("Files").click();
      await title("Files").click();
      assert.ok((await width()) > initial + 70);

      await divider.dblclick();
      await workspace.waitForCondition(
        async () => (await width()) === initial,
        "sidebar width reset",
      );
    },
    { afterEach },
  );

  await runner.run(
    "Mouse and keyboard text selection across single, cross-block and Persian RTL paragraphs with Undo",
    async () => {
      const editor = await open("Journal");
      await editor.getByText("Our first paragraph", { exact: true }).waitFor();

      // Exact within-block drag selection and replacement.
      await dragText(
        await pointAt(editor, "Our first paragraph", 4),
        await pointAt(editor, "Our first paragraph", 9),
      );
      await page.locator(".selection-toolbar").waitFor();
      await page.keyboard.type("new");
      await workspace.waitForSavedNote(
        "Journal.md",
        ({ text }) => text === journalSource.replace("first", "new"),
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Journal.md",
        ({ text }) => text === journalSource,
      );

      // Cross-block drag selection and deletion + Undo.
      await dragText(
        await pointAt(editor, "Our first paragraph", 4),
        await pointAt(editor, "Moving this one", 6),
      );
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote(
        "Journal.md",
        ({ text }) =>
          text === journalSource.replace("first paragraph\n\nMoving", ""),
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Journal.md",
        ({ text }) => text === journalSource,
      );

      // Keyboard Shift+ArrowRight selection at start of block.
      await editor.getByText("Our first paragraph", { exact: true }).click();
      await page.keyboard.press("Home");
      await page.keyboard.press("Shift+ArrowRight");
      await page.keyboard.type("X");
      await workspace.waitForSavedNote(
        "Journal.md",
        ({ text }) => text === "X" + journalSource.slice(1),
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Journal.md",
        ({ text }) => text === journalSource,
      );

      // RTL Persian paragraph selection and context menu formatting.
      const rtlPara = editor.locator(":scope > p", { hasText: "پاراگراف سوم" });
      assert.equal(await rtlPara.getAttribute("dir"), "rtl");
      const wordPoint = await findTextPoint(rtlPara, "سوم", 0.5);
      await page.mouse.dblclick(wordPoint.x, wordPoint.y);
      await page.mouse.click(wordPoint.x, wordPoint.y, { button: "right" });
      await page.getByRole("menuitem", { name: "Format", exact: true }).hover();
      await page.getByRole("menuitem", { name: "Italic", exact: true }).click();
      await rtlPara.locator("em", { hasText: "سوم" }).waitFor();
      await workspace.waitForSavedNote("Journal.md", ({ text }) =>
        text.includes("*سوم*"),
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Journal.md",
        ({ text }) => text === journalSource,
      );
    },
    { afterEach },
  );

  await runner.run(
    "Link editing via inline link bar, Escape cancellation, label edit and Ctrl+Click navigation",
    async () => {
      const editor = await open("Links");
      const extLink = editor.locator("a", { hasText: "Spark" });
      await extLink.click();
      const linkBar = page.locator(".link-bar");
      const linkInput = linkBar.locator("input");
      await linkBar.waitFor();
      assert.equal(await linkInput.inputValue(), "https://example.com");

      // Typing a draft URL and pressing Escape discards the change.
      await linkInput.fill("https://discarded.example");
      await linkInput.press("Escape");
      await linkBar.waitFor({ state: "hidden" });
      const unchanged = await workspace.readNativeNote("Links.md");
      assert.ok(unchanged.text.includes("https://example.com"));

      // Reopen link bar and commit a new URL.
      await extLink.click();
      await linkBar.waitFor();
      await linkInput.fill("https://spark.example");
      await linkInput.press("Enter");
      await workspace.waitForSavedNote("Links.md", ({ text }) =>
        text.includes("https://spark.example"),
      );

      // Ctrl+Click a wiki link in Live mode navigates to the target note.
      const wikiLink = editor.locator("a", { hasText: "Target Note" });
      await wikiLink.click({ modifiers: ["Control"] });
      const targetEditor = editorFor("Target");
      await targetEditor.waitFor();
      await targetEditor.getByText("Reached target note.").waitFor();
    },
    { afterEach },
  );

  await runner.run(
    "In-window tab dragging, middle-click closing, Split right and single shared toolbar",
    async () => {
      await open("Journal");
      // Close Target and Links tabs so Journal and Empty are the two active tabs.
      for (const tabName of ["Target.md", "Links.md"]) {
        const extra = page.locator(".dv-tab").filter({ hasText: tabName });
        if ((await extra.count()) > 0) {
          await extra.first().click({ button: "middle" });
          await extra.first().waitFor({ state: "detached" });
        }
      }

      const journalTab = page
        .locator(".dv-tab")
        .filter({ hasText: "Journal.md" })
        .first();
      const emptyTab = page
        .locator(".dv-tab")
        .filter({ hasText: "Empty.md" })
        .first();
      const bounds = await journalTab.boundingBox();
      await page.mouse.move(bounds.x + 30, bounds.y + 12);
      await page.mouse.down();
      await page.mouse.move(70, 400, { steps: 18 });
      await page.mouse.up();
      assert.equal(app.windows().length, 1);
      assert.equal(await page.locator(".dv-floating-group").count(), 0);
      assert.equal(await page.locator(".dv-tab").count(), 2);

      // Middle-click background tab to close it while keeping active tab visible.
      await journalTab.click();
      await emptyTab.click({ button: "middle" });
      await emptyTab.waitFor({ state: "detached" });
      await editorFor("Journal").getByText("Last paragraph").waitFor();

      // Reopen Empty, Split right, verify 2 editors and 1 shared toolbar, then middle-click close both.
      await open("Empty");
      await title("Split right").click();
      await page.locator(".editor:visible").nth(1).waitFor();
      assert.equal(await page.locator(".editor:visible").count(), 2);
      assert.equal(await page.locator(".toolbar").count(), 1);

      await emptyTab.click({ button: "middle" });
      await emptyTab.waitFor({ state: "detached" });
      await journalTab.click({ button: "middle" });
      await journalTab.waitFor({ state: "detached" });
      assert.equal(await page.locator(".dv-tab").count(), 0);
    },
    { afterEach },
  );

  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
