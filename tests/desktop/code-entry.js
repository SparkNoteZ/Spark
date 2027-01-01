// Exercise native ProseMirror code blocks, language picker, indentation, auto-pairing and persistence.
import assert from "node:assert/strict";
import {
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-code-entry-", {
  vaultName: "Studio",
  preferences: { toolbar: true },
});

const tick = "\x60";
const fence = tick.repeat(3);

const refreshSource = [
  "Above",
  fence + "python\nprint(1)\n" + fence,
  fence + "js\nlet before = 1\n" + fence,
  fence + "python\nprint(3)\n" + fence,
  "Below",
].join("\n\n");

const exampleSource = "~~~~python title=Example\nprint(42)\n~~~~";

const refreshInitial = await workspace.writeNativeNote(
  "Refresh.md",
  refreshSource,
);
await workspace.writeNativeNote("Empty.md", "");
await workspace.writeNativeNote("Example.md", exampleSource);
await workspace.writeNativeNote("Pairs.md", "");
await workspace.writeNativeNote("Tilde.md", "");
await workspace.writeNativeNote("Slash.md", "");
await workspace.writeNativeNote("Wrap.md", "");
await workspace.writeNativeNote("Manual.md", "");

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 7000,
});
const runner = createScenarioRunner("code-entry");

const editorFor = (name) =>
  page.locator(`.editor:visible[data-note-path="${name}.md"] .spark-page`);
const picker = page.locator(".code-picker input");

async function open(name) {
  await page
    .getByTitle(name + ".md", { exact: true })
    .first()
    .click();
  const surface = editorFor(name);
  await surface.waitFor();
  return surface;
}

const afterEach = () => dismissOpenUi(page);

try {
  await runner.run(
    "Typing inside a code block preserves DOM stability, scroll position, neighboring blocks and language updates",
    async () => {
      const editor = await open("Refresh");
      const cards = editor.locator(".code-block-card");
      await cards.nth(2).waitFor();
      const initialIds = refreshInitial.blocks.map((block) => block.id);

      const middleCode = cards.nth(1).locator("code");
      await middleCode.locator(".syntax-token").first().waitFor();
      assert.equal(await middleCode.textContent(), "let before = 1");
      await middleCode.click();
      await page.keyboard.press("End");

      const original = await editor.evaluateHandle((root) => {
        const scroller = root.closest(".native-surface");
        const cardsList = Array.from(root.querySelectorAll(".code-block-card"));
        return {
          cards: cardsList,
          header: cardsList[1].querySelector(".code-language"),
          code: cardsList[1].querySelector("code"),
          scroller,
          top: scroller.scrollTop,
        };
      });

      await page.keyboard.type(" + 12345");
      const stability = await original.evaluate(
        ({ cards: cardsList, header, code, scroller, top }) => ({
          lostCards: cardsList.filter((card) => !card.isConnected).length,
          header: header.isConnected,
          code: code.isConnected,
          scroll: Math.round(scroller.scrollTop - top),
        }),
      );
      assert.deepEqual(stability, {
        lostCards: 0,
        header: true,
        code: true,
        scroll: 0,
      });

      // Change the last code block's language through its header chip.
      await cards.nth(2).locator(".code-language").click();
      await picker.waitFor();
      await picker.fill("rust");
      await picker.press("Enter");

      const saved = await workspace.waitForSavedNote(
        "Refresh.md",
        ({ document, text }) =>
          document.blocks[2]?.node?.content?.[0]?.text ===
            "let before = 1 + 12345" &&
          document.blocks[3]?.node?.attrs?.language === "rust" &&
          text.includes("let before = 1 + 12345"),
      );
      assert.equal(saved.document.version, 3);
      assert.deepEqual(
        saved.document.blocks.map((block) => block.id),
        initialIds,
      );
      assert.equal(saved.document.blocks[0].original, "Above");
      assert.equal(
        saved.document.blocks[1].original,
        fence + "python\nprint(1)\n" + fence,
      );
      assert.equal(saved.document.blocks[4].original, "Below");
      assert.equal(
        saved.text,
        refreshSource
          .replace("let before = 1", "let before = 1 + 12345")
          .replace("python\nprint(3)", "rust\nprint(3)"),
      );
    },
    { afterEach },
  );

  await runner.run(
    "Typed backtick fence creates a code block with multiline Persian/English input, indentation, literal Markdown and language switching",
    async () => {
      const editor = await open("Empty");
      await editor.click();
      await page.keyboard.type(fence);
      await picker.waitFor();
      await picker.fill("pyt");
      assert.equal(await picker.inputValue(), "pyt");
      await picker.press("Enter");

      const card = editor.locator(".code-block-card").first();
      await card.waitFor();
      assert.equal(await card.getAttribute("dir"), "ltr");
      assert.equal(
        await card.locator(".code-language").textContent(),
        "Python",
      );

      await page.keyboard.type("print(42)");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/tmp");
      assert.equal(await page.locator(".slash-menu").count(), 0);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      await page.keyboard.insertText("# فارسی **bold** [[Note]] $x$");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.type("done");

      const expectedCode =
        "print(42)\n/tmp\n\t# فارسی **bold** [[Note]] $x$\ndone";
      const savedFirst = await workspace.waitForSavedNote(
        "Empty.md",
        ({ document }) =>
          document.blocks[0]?.node?.type === "code_block" &&
          document.blocks[0]?.node?.attrs?.language === "python" &&
          document.blocks[0]?.node?.content?.[0]?.text === expectedCode,
      );
      assert.equal(
        savedFirst.text,
        fence + "python\n" + expectedCode + "\n" + fence,
      );

      // Change language to assembly architecture via Tab in picker, then test Undo/Redo.
      await card.locator(".code-language").click();
      await picker.waitFor();
      await picker.fill("x86-64");
      await picker.press("Tab");

      const savedAsm = await workspace.waitForSavedNote(
        "Empty.md",
        ({ document }) =>
          document.blocks[0]?.node?.attrs?.language === "x86-64",
      );
      assert.equal(
        savedAsm.text,
        fence + "x86-64\n" + expectedCode + "\n" + fence,
      );

      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Empty.md",
        ({ document }) =>
          document.blocks[0]?.node?.attrs?.language === "python",
      );
      await page.keyboard.press("Control+Shift+z");
      await workspace.waitForSavedNote(
        "Empty.md",
        ({ document }) =>
          document.blocks[0]?.node?.attrs?.language === "x86-64",
      );

      // Copy button copies literal code without mutating the document.
      await card.locator(".code-copy").click();
      await card.locator(".code-copy").filter({ hasText: "Copied" }).waitFor();
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        expectedCode,
      );
    },
    { afterEach },
  );

  await runner.run(
    "Changing language on an imported tilde code block preserves code content and block ID",
    async () => {
      const before = await workspace.readNativeNote("Example.md");
      const editor = await open("Example");
      const card = editor.locator(".code-block-card").first();
      await card.locator(".code-language").click();
      await picker.waitFor();
      await picker.fill("rust");
      await picker.press("Enter");

      const saved = await workspace.waitForSavedNote(
        "Example.md",
        ({ document }) => document.blocks[0]?.node?.attrs?.language === "rust",
      );
      assert.equal(saved.document.blocks[0].id, before.document.blocks[0].id);
      assert.equal(saved.document.blocks[0].node.content[0].text, "print(42)");
      assert.equal(saved.text, fence + "rust\nprint(42)\n" + fence);
    },
    { afterEach },
  );

  await runner.run(
    "Typed tilde fence defaults to plain text when Enter is pressed with empty query",
    async () => {
      const editor = await open("Tilde");
      await editor.click();
      await page.keyboard.type("~~~");
      await picker.waitFor();
      await picker.press("Enter");
      await page.keyboard.type("abc");

      const saved = await workspace.waitForSavedNote(
        "Tilde.md",
        ({ document }) =>
          document.blocks[0]?.node?.type === "code_block" &&
          document.blocks[0]?.node?.content?.[0]?.text === "abc",
      );
      assert.equal(saved.document.blocks[0].node.attrs.language ?? "", "");
      assert.equal(saved.text, fence + "\nabc\n" + fence);
    },
    { afterEach },
  );

  await runner.run(
    "Slash command /code js creates a JavaScript code block with focus inside",
    async () => {
      const editor = await open("Slash");
      await editor.click();
      await page.keyboard.type("/");
      const slashInput = page.locator(".slash-menu input");
      await slashInput.waitFor();
      await slashInput.fill("code js");
      await slashInput.press("Enter");
      await editor.locator(".code-block-card").waitFor();
      await page.keyboard.type("let n = 1");

      const saved = await workspace.waitForSavedNote(
        "Slash.md",
        ({ document }) =>
          document.blocks[0]?.node?.type === "code_block" &&
          document.blocks[0]?.node?.attrs?.language === "js" &&
          document.blocks[0]?.node?.content?.[0]?.text === "let n = 1",
      );
      assert.equal(saved.text, fence + "js\nlet n = 1\n" + fence);
    },
    { afterEach },
  );

  await runner.run(
    "Auto-pair closes brackets and quotes, deletes empty pair on Backspace, and wraps selected text with backtick",
    async () => {
      const pairsEditor = await open("Pairs");
      await pairsEditor.click();
      await page.keyboard.type("(");
      await workspace.waitForSavedNote("Pairs.md", ({ text }) => text === "()");
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote("Pairs.md", ({ text }) => text === "");
      await page.keyboard.type('(ok) [x] {y} "quoted"');
      await workspace.waitForSavedNote(
        "Pairs.md",
        ({ document }) =>
          document.blocks[0]?.node?.content?.[0]?.text ===
          '(ok) [x] {y} "quoted"',
      );

      const wrapEditor = await open("Wrap");
      await wrapEditor.click();
      await page.keyboard.type("word");
      await page.keyboard.press("Shift+Home");
      await page.keyboard.type(tick);
      await wrapEditor.locator("code", { hasText: "word" }).waitFor();
      const wrapped = await workspace.waitForSavedNote(
        "Wrap.md",
        ({ text }) => text === tick + "word" + tick,
      );
      assert.equal(
        wrapped.document.blocks[0].node.content[0].marks[0].type,
        "code",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Wrap.md",
        ({ text }) => text === "word",
      );

      // Toolbar Code button also toggles inline code mark on selected text.
      await page.keyboard.press("Control+a");
      await page
        .locator(".toolbar")
        .getByTitle("Code", { exact: true })
        .click();
      await wrapEditor.locator("code", { hasText: "word" }).waitFor();
      await workspace.waitForSavedNote(
        "Wrap.md",
        ({ text }) => text === tick + "word" + tick,
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Wrap.md",
        ({ text }) => text === "word",
      );
    },
    { afterEach },
  );

  await runner.run(
    "Disabling Auto-close brackets in Editor settings keeps brackets, backticks and fences literal",
    async () => {
      await page.getByTitle("Settings", { exact: true }).first().click();
      await page.getByRole("button", { name: "Editor", exact: true }).click();
      const toggle = page.getByRole("switch", { name: /Auto-close brackets/ });
      assert.equal(await toggle.isChecked(), true);
      await toggle.click();
      assert.equal(await toggle.isChecked(), false);
      await page.getByTitle("Settings", { exact: true }).first().click();

      const editor = await open("Manual");
      await editor.click();
      await page.keyboard.type("(" + tick + " ~~~");
      const saved = await workspace.waitForSavedNote(
        "Manual.md",
        ({ document }) =>
          document.blocks[0]?.node?.type === "paragraph" &&
          document.blocks[0]?.node?.content?.[0]?.text === "(" + tick + " ~~~",
      );
      assert.equal(saved.document.blocks[0].type, "paragraph");
    },
    { afterEach },
  );

  await runner.run(
    "Saved code blocks, languages and neighboring paragraphs survive reopening the application window",
    async () => {
      await page.reload();
      const emptyEditor = await open("Empty");
      const card = emptyEditor.locator(".code-block-card").first();
      await card.waitFor();
      assert.equal(
        await card.locator(".code-language").textContent(),
        "Assembly · x86-64",
      );
      assert.equal(
        await card.locator("code").textContent(),
        "print(42)\n/tmp\n\t# فارسی **bold** [[Note]] $x$\ndone",
      );
      const refreshEditor = await open("Refresh");
      assert.equal(
        await refreshEditor
          .locator(".code-block-card")
          .nth(1)
          .locator("code")
          .textContent(),
        "let before = 1 + 12345",
      );
      assert.equal(
        await refreshEditor
          .locator(".code-block-card")
          .nth(2)
          .locator(".code-language")
          .textContent(),
        "Rust",
      );
    },
    { afterEach },
  );

  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
