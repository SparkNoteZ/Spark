// Exercise native ProseMirror inline and display equations, preview, clipboard, RTL/LTR, Undo/Redo and Read-only.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { importDocument } from "../../src/core/document.js";
import {
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-equations-", {
  vaultName: "Notes",
  preferences: { toolbar: true },
});
const secondVault = path.join(workspace.root, "SecondVault");
await fs.mkdir(secondVault, { recursive: true });
await fs.writeFile(
  path.join(secondVault, "Welcome.md.spark"),
  importDocument("# Second Vault\n\nSwitched cleanly."),
);
const localFile = path.join(workspace.profile, "local.json");
const localData = JSON.parse(await fs.readFile(localFile, "utf8"));
localData.vaults = {
  [workspace.vault]: "vault-1",
  [secondVault]: "vault-2",
};
localData.native = {
  [workspace.vault]: true,
  [secondVault]: true,
};
await fs.writeFile(localFile, JSON.stringify(localData));

await workspace.writeNativeNote("Caret-LTR.md", "Before and after");
await workspace.writeNativeNote("Caret-RTL.md", "قبل و بعد");
await workspace.writeNativeNote("Selection.md", "قبل x^2 بعد\n\nalpha + beta");
await workspace.writeNativeNote("Price.md", "First\n\nNext paragraph");
await workspace.writeNativeNote(
  "ReadOnlyEquations.md",
  "Inline $a + b$\n\n$$\na = b\nc = d\n$$\n\n$$\nF = ma\n$$",
);
await workspace.writeNativeNote("TabDraft.md", "");
await workspace.writeNativeNote("VaultDraft.md", "");
await workspace.writeNativeNote("CloseDraft.md", "");
await workspace.writeNativeNote("EscapeDraft.md", "Before\n\n");
await workspace.writeNativeNote("KeepDraftA.md", "Anchor\n\n");
await workspace.writeNativeNote("CloseOtherB.md", "Unrelated note B");
await workspace.writeNativeNote("CtrlMVerify.md", "Intro ");
await workspace.writeNativeNote("CtrlShiftTab.md", "");
await workspace.writeNativeNote("ToolbarVault.md", "Before");
await workspace.writeNativeNote("SlashTab.md", "");
await workspace.writeNativeNote("CtrlMClose.md", "Prefix");
await workspace.writeNativeNote("StaleDraft.md", "Original");
await workspace.writeNativeNote("SplitDisplay.md", "");
await workspace.writeNativeNote("SplitInline.md", "Right");
await workspace.writeNativeNote("TrailingFormula.md", "مقدمه");
await workspace.writeNativeNote(
  "ExistingFormulaEnd.md",
  "$$\n\\int_0^1 x^2\\,dx\n$$",
);
await workspace.writeNativeNote(
  "ArrowFormulaEnd.md",
  "Intro line\n\n$$\nx = 1\n$$",
);
const pairedNotes = new Map();
for (const name of ["PairTab", "PairVault", "PairClose"]) {
  pairedNotes.set(
    name,
    await workspace.writeNativeNote(name + ".md", "Left right\n\nNeighbor"),
  );
}
await workspace.writeNativeNote(
  "Code.md",
  "Code `value`\n\n```js\nconst price = 1;\n```",
);
await workspace.writeNativeNote("Other.md", "# Other\n\nEmbedded note.");
await workspace.writeNativeNote(
  "MixedAtoms.md",
  [
    "Left $x+1$ right",
    "Left ![Sample](sample.png) right",
    "Left [^f1] right",
    "Left  \nright",
    "Left ![[Other]] right",
    "[^f1]: Footnote body",
  ].join("\n\n"),
);
await fs.copyFile(
  "resources/icon.png",
  path.join(workspace.vault, "sample.png"),
);

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 7000,
});
const runner = createScenarioRunner("equations");

const editorFor = (name) =>
  page.locator(`.editor:visible[data-note-path="${name}.md"] .spark-page`);
const inlineField = page.locator(".composer.inline textarea");
const displayField = page.locator(".composer.math textarea");

async function startPairedDrafts(editor, browserPage) {
  await editor.locator(":scope > p").last().click();
  await browserPage.keyboard.press("End");
  await browserPage.keyboard.press("Enter");
  await browserPage.keyboard.type("$$");
  await editor.locator(".composer.math textarea").fill("E=mc^2");
  await editor.locator(":scope > p").first().click();
  await browserPage.keyboard.press("Control+Home");
  for (let i = 0; i < 5; i++) {
    await browserPage.keyboard.press("ArrowRight");
  }
  await browserPage.keyboard.press("Control+m");
  await browserPage.locator(".composer.inline textarea").fill("secondDraft");
}

async function verifyPairedDrafts(name) {
  const saved = await workspace.waitForSavedNote(
    name + ".md",
    ({ text }) => text.includes("secondDraft") && text.includes("E=mc^2"),
  );
  assert.equal(
    saved.text,
    "Left $secondDraft$right\n\nNeighbor\n\n$$\nE=mc^2\n$$",
  );
  const { blocks } = saved.document;
  assert.deepEqual(
    blocks.slice(0, 2).map((b) => b.id),
    pairedNotes.get(name).blocks.map((b) => b.id),
  );
  assert.equal(blocks[0].node.content[1].attrs.value, "secondDraft");
  assert.equal(blocks[2].node.attrs.value, "E=mc^2");
}

async function open(name) {
  await page
    .getByTitle(name + ".md", { exact: true })
    .first()
    .click();
  const surface = editorFor(name);
  await surface.waitFor();
  return surface;
}

async function pasteInto(locator, text) {
  await locator.evaluate((input, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    const event = new ClipboardEvent("paste", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    if (input.dispatchEvent(event)) {
      input.setRangeText(
        value,
        input.selectionStart,
        input.selectionEnd,
        "end",
      );
      input.dispatchEvent(
        new InputEvent("input", { inputType: "insertFromPaste" }),
      );
    }
  }, text);
}

const afterEach = () => dismissOpenUi(page);

try {
  await runner.run(
    "Typing $...$ creates inline math in English LTR and Persian RTL paragraphs with caret placed after the formula",
    async () => {
      const ltr = await open("Caret-LTR");
      const ltrPara = ltr.locator(":scope > p").first();
      await ltrPara.click();
      await page.keyboard.press("Control+Home");
      for (let i = 0; i < "Before ".length; i++) {
        await page.keyboard.press("ArrowRight");
      }
      await page.keyboard.type("$x^2$! ");
      await ltr.locator('.inline-math[data-tex="x^2"]').waitFor();
      const savedLtr = await workspace.waitForSavedNote(
        "Caret-LTR.md",
        ({ text }) => text === "Before $x^2$! and after",
      );
      assert.equal(savedLtr.document.version, 3);
      assert.equal(
        savedLtr.document.blocks[0].node.content.find(
          (child) => child.type === "inline_component",
        )?.attrs.value,
        "x^2",
      );

      const rtl = await open("Caret-RTL");
      const rtlPara = rtl.locator(":scope > p").first();
      assert.equal(await rtlPara.getAttribute("dir"), "rtl");
      await rtlPara.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" $y = x^2$!");
      await rtl.locator('.inline-math[data-tex="y = x^2"]').waitFor();
      await workspace.waitForSavedNote("Caret-RTL.md", ({ text }) =>
        text.includes("$y = x^2$!"),
      );
    },
    { afterEach },
  );

  await runner.run(
    "Selecting text and pressing $ wraps inline math in LTR keyboard and RTL pointer selections with Undo",
    async () => {
      const editor = await open("Selection");
      await editor.locator(":scope > p", { hasText: "alpha + beta" }).click();
      await page.keyboard.press("End");
      await page.keyboard.press("Shift+Home");
      await page.keyboard.press("Shift+Digit4");
      await editor.locator('.inline-math[data-tex="alpha + beta"]').waitFor();
      assert.equal(await inlineField.count(), 0);
      await workspace.waitForSavedNote("Selection.md", ({ text }) =>
        text.includes("$alpha + beta$"),
      );

      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Selection.md",
        ({ text }) => text === "قبل x^2 بعد\n\nalpha + beta",
      );

      // Pointer drag selection on Latin expression inside a Persian paragraph.
      const rtlPara = editor.locator(":scope > p", { hasText: "x^2" });
      const rect = await rtlPara.evaluate((element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          const start = node.textContent.indexOf("x^2");
          if (start >= 0) {
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, start + 3);
            const box = range.getBoundingClientRect();
            return {
              left: box.left,
              right: box.right,
              y: box.top + box.height / 2,
            };
          }
        }
        throw new Error("Could not locate x^2");
      });
      await page.mouse.move(rect.right - 1, rect.y);
      await page.mouse.down();
      await page.mouse.move(rect.left + 1, rect.y, { steps: 8 });
      await page.mouse.up();
      await page.keyboard.type("$");
      await editor.locator('.inline-math[data-tex="x^2"]').waitFor();
      await page.keyboard.insertText("!");
      await workspace.waitForSavedNote(
        "Selection.md",
        ({ text }) => text === "قبل $x^2$! بعد\n\nalpha + beta",
      );
    },
    { afterEach },
  );

  await runner.run(
    "Consecutive inline formulas, formula editing, live SVG preview, paste normalization, Escape cancel and Undo/Redo",
    async () => {
      const editor = await open("Price");
      const firstPara = editor.locator(":scope > p").first();
      await firstPara.click();
      await page.keyboard.press("Control+Home");
      await page.keyboard.type("$x^2$ $y$ ");
      await editor.locator('.inline-math[data-tex="x^2"]').waitFor();
      await editor.locator('.inline-math[data-tex="y"]').waitFor();
      await workspace.waitForSavedNote("Price.md", ({ text }) =>
        text.startsWith("$x^2$ $y$ First"),
      );

      // Insert a third inline formula after existing inline atoms.
      await page.keyboard.type("$z$ ");
      await editor.locator('.inline-math[data-tex="z"]').waitFor();
      await workspace.waitForSavedNote("Price.md", ({ text }) =>
        text.startsWith("$x^2$ $y$ $z$ First"),
      );

      // Undo and Redo the latest formula insertion.
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Price.md",
        ({ text }) => !text.includes("$z$"),
      );
      await page.keyboard.press("Control+Shift+z");
      await workspace.waitForSavedNote("Price.md", ({ text }) =>
        text.includes("$z$"),
      );

      // Click an existing inline formula to edit it, check SVG preview, paste normalization and Escape cancel.
      await editor.locator('.inline-math[data-tex="y"]').click();
      await inlineField.waitFor();
      await page.locator(".composer.inline .formula-preview svg").waitFor();
      await inlineField.selectText();
      await pasteInto(inlineField, "$a$ + $b$");
      assert.equal(await inlineField.inputValue(), "$a$ + $b$");
      await inlineField.selectText();
      await pasteInto(inlineField, "$$\na +\nb\n$$");
      assert.equal(await inlineField.inputValue(), "a + b");
      await page.keyboard.press("Escape");
      await inlineField.waitFor({ state: "detached" });
      await editor.locator('.inline-math[data-tex="y"]').waitFor();

      // Reopen and commit the edit.
      await editor.locator('.inline-math[data-tex="y"]').click();
      await inlineField.waitFor();
      await inlineField.fill("a + b");
      await inlineField.press("Enter");
      await editor.locator('.inline-math[data-tex="a + b"]').waitFor();
      await workspace.waitForSavedNote("Price.md", ({ text }) =>
        text.includes("$a + b$"),
      );
    },
    { afterEach },
  );

  await runner.run(
    "Display equations via $$ trigger (with empty Escape cancel), toolbar, slash /latex and multiline Shift+Enter",
    async () => {
      const editor = await open("Price");
      await editor.locator(":scope > p", { hasText: "Next paragraph" }).click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");

      // Typing $$ on an empty paragraph opens in-place display math; Escape cancels cleanly.
      await page.keyboard.type("$$");
      // The widget receives focus on the next animation frame after mounting.
      await page.locator(".composer.math textarea:focus").waitFor();
      await page.keyboard.press("Escape");
      await displayField.waitFor({ state: "detached" });
      assert.equal(await editor.locator(".equation").count(), 0);

      // Toolbar Inline formula button opens composer with live preview.
      await page
        .locator(".toolbar")
        .getByTitle("Inline formula", { exact: true })
        .click();
      await inlineField.waitFor();
      await inlineField.fill("u + v");
      await page.locator(".composer.inline .formula-preview svg").waitFor();
      await inlineField.press("Enter");
      await editor.locator('.inline-math[data-tex="u + v"]').waitFor();

      // Toolbar Formula button inserts a multiline display equation using Shift+Enter.
      await page
        .locator(".toolbar")
        .getByTitle("Formula", { exact: true })
        .click();
      await displayField.waitFor();
      await displayField.type("a = b");
      await displayField.press("Shift+Enter");
      await displayField.type("c = d");
      await page.locator(".composer.math .formula-preview svg").waitFor();
      await displayField.press("Enter");
      await workspace.waitForCondition(
        async () =>
          await editor
            .locator(".equation")
            .evaluateAll((nodes) =>
              nodes.some((el) => el.dataset.tex === "a = b\nc = d"),
            ),
        "multiline display equation render",
      );

      // Slash /latex command inserts another display equation.
      await page.keyboard.press("Control+End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/");
      const slashInput = page.locator(".slash-menu input");
      await slashInput.waitFor();
      await slashInput.fill("latex");
      await slashInput.press("Enter");
      await displayField.waitFor();
      await displayField.fill("E = mc^2");
      await displayField.press("Enter");
      await editor.locator('.equation[data-tex="E = mc^2"]').waitFor();

      const saved = await workspace.waitForSavedNote(
        "Price.md",
        ({ text }) =>
          text.includes("$u + v$") &&
          text.includes("$$\na = b\nc = d\n$$") &&
          text.includes("$$\nE = mc^2\n$$"),
      );
      const formulaBlocks = saved.document.blocks.filter(
        (block) =>
          block.type === "component" && block.node?.attrs?.kind === "Formula",
      );
      assert.equal(formulaBlocks.length, 2);

      // Clicking an existing display equation opens composer and updates it on Enter.
      await editor.locator('.equation[data-tex="E = mc^2"]').click();
      await displayField.waitFor();
      await displayField.fill("F = ma");
      await displayField.press("Enter");
      await editor.locator('.equation[data-tex="F = ma"]').waitFor();
      await workspace.waitForSavedNote("Price.md", ({ text }) =>
        text.includes("$$\nF = ma\n$$"),
      );
    },
    { afterEach },
  );

  await runner.run(
    "Dollar signs inside inline code and fenced code blocks stay literal without triggering math",
    async () => {
      const editor = await open("Code");
      await editor.locator("p code", { hasText: "value" }).click();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.type("$x$");
      assert.equal(await editor.locator(".inline-math").count(), 0);

      await editor.locator(".code-block-card code").click();
      await page.keyboard.press("End");
      await page.keyboard.type(" // $y$");
      assert.equal(await editor.locator(".inline-math").count(), 0);

      const saved = await workspace.waitForSavedNote(
        "Code.md",
        ({ text }) =>
          text.includes("$x$") && text.includes("const price = 1; // $y$"),
      );
      assert.equal(
        saved.document.blocks[0].node.content.some(
          (child) => child.type === "inline_component",
        ),
        false,
      );
    },
    { afterEach },
  );

  await runner.run(
    "Read-only mode prevents equation editing and disk writes, and equations persist after reload",
    async () => {
      const before = await workspace.readNativeNote("ReadOnlyEquations.md");
      const editor = await open("ReadOnlyEquations");
      await page
        .locator('.mode-switch button[aria-label="Read-only"]:visible')
        .first()
        .click();
      await workspace.waitForCondition(
        async () => (await editor.getAttribute("contenteditable")) === "false",
        "Read-only mode",
      );
      await editor.locator(".inline-math").first().click();
      await editor.locator(".equation").first().click();
      assert.equal(await inlineField.count(), 0);
      assert.equal(await displayField.count(), 0);

      const after = await workspace.readNativeNote("ReadOnlyEquations.md");
      assert.equal(after.raw, before.raw);

      // Reopen window and verify all inline and display equations persisted.
      await page.reload();
      const reopened = await open("ReadOnlyEquations");
      await reopened.locator('.inline-math[data-tex="a + b"]').waitFor();
      await workspace.waitForCondition(
        async () =>
          await reopened
            .locator(".equation")
            .evaluateAll((nodes) =>
              nodes.some((el) => el.dataset.tex === "a = b\nc = d"),
            ),
        "reopened multiline display equation",
      );
      await reopened.locator('.equation[data-tex="F = ma"]').waitFor();
    },
    { afterEach },
  );

  await runner.run(
    "Pressing $ on mixed selections containing inline formulas, images, footnotes, hard breaks or embeds preserves content and block IDs",
    async () => {
      const initial = await workspace.readNativeNote("MixedAtoms.md");
      const initialIds = initial.document.blocks.map((block) => block.id);
      const editor = await open("MixedAtoms");
      const paragraphs = editor.locator(":scope > p[data-block-id]");
      await paragraphs.nth(4).waitFor();

      // Select all content of each of the 5 mixed-atom paragraphs and press "$".
      for (let idx = 0; idx < 5; idx++) {
        const para = paragraphs.nth(idx);
        await para.evaluate((el) => {
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(el);
          selection.removeAllRanges();
          selection.addRange(range);
        });
        await editor.focus();
        await page.keyboard.press("Shift+Digit4");
      }

      // Verify none of the 5 paragraphs were destructively converted in memory.
      assert.equal(
        await editor.locator('.inline-math[data-tex="Left  right"]').count(),
        0,
      );
      await editor.locator('.inline-math[data-tex="x+1"]').waitFor();
      await editor.locator('img[alt="Sample"]').waitFor();
      await editor.locator('sup[data-foot="f1"]:not(.fn-badge)').waitFor();
      assert.equal(await editor.locator("p br").count(), 1);
      await editor.locator(".embed-card").waitFor();

      // Synchronize deterministically by triggering Save, closing the tab (which
      // awaits releaseClosedNote -> flush), and reopening from disk before verifying bytes.
      await page.keyboard.press("Control+s");
      const mixedTab = page
        .locator(".dv-tab")
        .filter({ hasText: "MixedAtoms.md" })
        .first();
      await mixedTab.click({ button: "middle" });
      await mixedTab.waitFor({ state: "detached" });

      const after = await workspace.readNativeNote("MixedAtoms.md");
      assert.equal(after.raw, initial.raw);
      assert.equal(after.text, initial.text);
      assert.deepEqual(
        after.document.blocks.map((block) => block.id),
        initialIds,
      );

      const reopenedMixed = await open("MixedAtoms");
      await reopenedMixed.locator('.inline-math[data-tex="x+1"]').waitFor();
      await reopenedMixed.locator('img[alt="Sample"]').waitFor();
      await reopenedMixed
        .locator('sup[data-foot="f1"]:not(.fn-badge)')
        .waitFor();
      assert.equal(await reopenedMixed.locator("p br").count(), 1);
      await reopenedMixed.locator(".embed-card").waitFor();
      assert.equal(
        await reopenedMixed
          .locator('.inline-math[data-tex="Left  right"]')
          .count(),
        0,
      );
    },
    { afterEach },
  );

  await runner.run(
    "Closing an unrelated tab in multi-tab or split view preserves another note's active $$ draft and Escape cancellation",
    async () => {
      // 1. Multi-tab mode: open A and B, start $$ draft in A, middle-click B to close it.
      const beforeA = await workspace.readNativeNote("KeepDraftA.md");
      await open("CloseOtherB");
      const editorA = await open("KeepDraftA");
      await editorA.locator(":scope > p").last().click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("$$");
      const draftFieldA = editorA.locator(".composer.math textarea");
      await draftFieldA.waitFor();
      await draftFieldA.type("E=mc^2");

      const tabB = page
        .locator(".dv-tab")
        .filter({ hasText: "CloseOtherB.md" })
        .first();
      await tabB.click({ button: "middle" });
      await tabB.waitFor({ state: "detached" });

      // Wait past the widget blur timeout and dock removal microtask, then confirm A's draft is still active & uncommitted.
      await page.waitForTimeout(100);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      assert.equal(await draftFieldA.isVisible(), true);
      assert.equal(await draftFieldA.inputValue(), "E=mc^2");
      assert.equal(
        (await workspace.readNativeNote("KeepDraftA.md")).text.includes(
          "E=mc^2",
        ),
        false,
      );

      // Escape still cancels A's draft cleanly without saving.
      await draftFieldA.focus();
      await draftFieldA.press("Escape");
      await draftFieldA.waitFor({ state: "detached" });
      assert.equal(
        (await workspace.readNativeNote("KeepDraftA.md")).text.includes(
          "E=mc^2",
        ),
        false,
      );

      // 2. Split view: open A and B side by side, start $$ draft in A, close B in the right split.
      await open("CloseOtherB");
      await page.getByTitle("Split right", { exact: true }).first().click();
      await page.locator(".editor:visible").nth(1).waitFor();

      const splitA = page.locator(
        '.editor:visible[data-note-path="KeepDraftA.md"] .spark-page',
      );
      await splitA.locator(":scope > p").last().click();
      await page.keyboard.press("End");
      await page.keyboard.type("$$");
      const splitDraftA = splitA.locator(".composer.math textarea");
      await splitDraftA.waitFor();
      await splitDraftA.type("p = mv");

      const splitTabB = page
        .locator(".dv-tab")
        .filter({ hasText: "CloseOtherB.md" })
        .first();
      await splitTabB.click({ button: "middle" });
      await splitTabB.waitFor({ state: "detached" });
      await page.waitForTimeout(100);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );

      assert.equal(await splitDraftA.isVisible(), true);
      assert.equal(await splitDraftA.inputValue(), "p = mv");
      await splitDraftA.focus();
      await splitDraftA.press("Escape");
      await splitDraftA.waitFor({ state: "detached" });
      assert.equal(
        (await workspace.readNativeNote("KeepDraftA.md")).text.includes(
          "p = mv",
        ),
        false,
      );
      // Close KeepDraftA tab and ensure disk content matches untouched initial state.
      const tabA = page
        .locator(".dv-tab")
        .filter({ hasText: "KeepDraftA.md" })
        .first();
      await tabA.click({ button: "middle" });
      await tabA.waitFor({ state: "detached" });
      assert.equal(
        (await workspace.readNativeNote("KeepDraftA.md")).text.trim(),
        beforeA.text.trim(),
      );
    },
    { afterEach },
  );

  await runner.run(
    "A stale insertion target blocks shutdown and leaves the draft available for recovery",
    async () => {
      const editor = await open("StaleDraft");
      await editor.click();
      await page.keyboard.press("Control+m");
      await inlineField.fill("recoverMe");
      // Move focus without a pointer dismissal and change the underlying text.
      await editor.focus();
      await page.keyboard.press("Control+Home");
      await page.keyboard.type("Updated ");
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].close();
      });
      await page
        .locator(".toast")
        .filter({ hasText: "The note changed" })
        .waitFor();
      assert.equal(await inlineField.inputValue(), "recoverMe");
      await inlineField.press("Escape");
      await inlineField.waitFor({ state: "detached" });
      await page.keyboard.press("Control+s");
      await workspace.waitForSavedNote(
        "StaleDraft.md",
        ({ text }) => text === "Updated Original",
      );
    },
    { afterEach },
  );

  await runner.run(
    "Saving both split editors keeps each draft in its own document",
    async () => {
      const left = await open("SplitDisplay");
      await open("SplitInline");
      await page.getByTitle("Split right", { exact: true }).first().click();
      const right = editorFor("SplitInline");
      await left.waitFor();
      await right.waitFor();
      await left.click();
      await page.keyboard.type("$$");
      await left.locator(".composer.math textarea").fill("leftDraft");
      await right.locator(":scope > p").first().click();
      await page.keyboard.press("End");
      await page.keyboard.press("Control+m");
      await inlineField.fill("rightDraft");
      await page.keyboard.press("Control+s");
      const leftSaved = await workspace.waitForSavedNote(
        "SplitDisplay.md",
        ({ text }) => text.includes("leftDraft"),
      );
      const rightSaved = await workspace.waitForSavedNote(
        "SplitInline.md",
        ({ text }) => text.includes("rightDraft"),
      );
      assert.equal(leftSaved.text, "$$\nleftDraft\n$$");
      assert.equal(rightSaved.text, "Right$rightDraft$");
      for (const name of ["SplitInline.md", "SplitDisplay.md"]) {
        const tab = page.locator(".dv-tab").filter({ hasText: name }).first();
        await tab.click({ button: "middle" });
        await tab.waitFor({ state: "detached" });
      }
    },
    { afterEach },
  );

  await runner.run(
    "Concurrent display and inline drafts keep their positions on tab close and vault change",
    async () => {
      await startPairedDrafts(await open("PairTab"), page);
      const tab = page
        .locator(".dv-tab")
        .filter({ hasText: "PairTab.md" })
        .first();
      await tab.click({ button: "middle" });
      await tab.waitFor({ state: "detached" });
      await verifyPairedDrafts("PairTab");
      await startPairedDrafts(await open("PairVault"), page);
      await page.locator(".vault-trigger").click();
      await page
        .getByRole("menuitem", { name: /SecondVault/ })
        .first()
        .click();
      await page.getByTitle("Welcome.md", { exact: true }).first().waitFor();
      await verifyPairedDrafts("PairVault");
      await page.locator(".vault-trigger").click();
      await page.getByRole("menuitem", { name: /Notes/ }).first().click();
      await page.getByTitle("PairVault.md", { exact: true }).first().waitFor();
    },
    { afterEach },
  );

  await runner.run(
    "New formula insertion (Ctrl+M, Ctrl+Shift+M, Toolbar, Slash) commits once on Enter, cancels on Escape, and flushes on tab close, vault switch and window close",
    async () => {
      // 1. Ordinary Ctrl+M and Ctrl+Shift+M Enter submission inserts each formula once; Escape cancels cleanly.
      const verifyEditor = await open("CtrlMVerify");
      await verifyEditor.click();
      await page.keyboard.press("End");
      await page.keyboard.press("Control+m");
      await inlineField.waitFor();
      await inlineField.fill("discardedInline");
      await inlineField.press("Escape");
      await inlineField.waitFor({ state: "detached" });

      await page.keyboard.press("Control+m");
      await inlineField.waitFor();
      await inlineField.fill("onceInline");
      await inlineField.press("Enter");
      await inlineField.waitFor({ state: "detached" });
      assert.equal(
        await verifyEditor
          .locator('.inline-math[data-tex="onceInline"]')
          .count(),
        1,
      );

      await page.keyboard.press("Control+Shift+m");
      await displayField.waitFor();
      await displayField.fill("discardedDisplay");
      await displayField.press("Escape");
      await displayField.waitFor({ state: "detached" });

      await page.keyboard.press("Control+Shift+m");
      await displayField.waitFor();
      await displayField.fill("onceDisplay");
      await displayField.press("Enter");
      await displayField.waitFor({ state: "detached" });
      assert.equal(
        await verifyEditor.locator('.equation[data-tex="onceDisplay"]').count(),
        1,
      );

      const savedOnce = await workspace.waitForSavedNote(
        "CtrlMVerify.md",
        ({ text }) =>
          text.includes("$onceInline$") && text.includes("$$\nonceDisplay\n$$"),
      );
      assert.equal(savedOnce.text.split("onceInline").length - 1, 1);
      assert.equal(savedOnce.text.split("onceDisplay").length - 1, 1);
      assert.equal(savedOnce.text.includes("discarded"), false);

      // 2. Uncommitted Ctrl+Shift+M display formula flushes on immediate tab close.
      const shiftEditor = await open("CtrlShiftTab");
      await shiftEditor.click();
      await page.keyboard.press("Control+Shift+m");
      await displayField.waitFor();
      await displayField.fill("c^2 = a^2 + b^2");
      const shiftTab = page
        .locator(".dv-tab")
        .filter({ hasText: "CtrlShiftTab.md" })
        .first();
      await shiftTab.click({ button: "middle" });
      await shiftTab.waitFor({ state: "detached" });
      const shiftSaved = await workspace.waitForSavedNote(
        "CtrlShiftTab.md",
        ({ text }) => text.includes("c^2 = a^2 + b^2"),
      );
      assert.equal(shiftSaved.text.trim(), "$$\nc^2 = a^2 + b^2\n$$");
      assert.equal(
        shiftSaved.document.blocks[0].node.attrs.value,
        "c^2 = a^2 + b^2",
      );

      // 3. Uncommitted Slash /latex formula flushes on immediate tab close.
      const slashEditor = await open("SlashTab");
      await slashEditor.click();
      await page.keyboard.type("/latex");
      const slashInput = page.locator(".slash-menu input");
      await slashInput.waitFor();
      await slashInput.press("Enter");
      await displayField.waitFor();
      await displayField.fill("\\sum_{i=1}^n i");
      const slashTab = page
        .locator(".dv-tab")
        .filter({ hasText: "SlashTab.md" })
        .first();
      await slashTab.click({ button: "middle" });
      await slashTab.waitFor({ state: "detached" });
      const slashSaved = await workspace.waitForSavedNote(
        "SlashTab.md",
        ({ text }) => text.includes("\\sum_{i=1}^n i"),
      );
      assert.equal(slashSaved.text.trim(), "$$\n\\sum_{i=1}^n i\n$$");
      assert.equal(
        slashSaved.document.blocks[0].node.attrs.value,
        "\\sum_{i=1}^n i",
      );

      // 4. Uncommitted Toolbar Inline formula draft flushes on vault switch.
      const toolbarEditor = await open("ToolbarVault");
      await toolbarEditor.click();
      await page.keyboard.press("End");
      await page
        .locator(".toolbar")
        .getByTitle("Inline formula", { exact: true })
        .click();
      await inlineField.waitFor();
      await inlineField.fill("toolbarTex");
      await page.locator(".vault-trigger").click();
      await page
        .getByRole("menuitem", { name: /SecondVault/ })
        .first()
        .click();
      await page.getByTitle("Welcome.md", { exact: true }).first().waitFor();
      const toolbarSaved = await workspace.waitForSavedNote(
        "ToolbarVault.md",
        ({ text }) => text.includes("$toolbarTex$"),
      );
      assert.equal(toolbarSaved.text, "Before$toolbarTex$");

      // Switch back to the primary vault for the remaining tests.
      await page.locator(".vault-trigger").click();
      await page.getByRole("menuitem", { name: /Notes/ }).first().click();
      await page.getByTitle("CloseDraft.md", { exact: true }).first().waitFor();
    },
    { afterEach },
  );

  await runner.run(
    "Continuing after a trailing display equation works via Enter commit, GapCursor Enter/typing/slash, click below, ArrowDown and Ctrl+End",
    async () => {
      // 1. Typing $$ at the end of a note and pressing Enter places GapCursor below the formula;
      // pressing Enter creates a new paragraph below, and a subsequent $$ + / opens the slash menu below.
      const trailingEditor = await open("TrailingFormula");
      await trailingEditor.locator(":scope > p").first().click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("$$");
      const inlineDisplayField = trailingEditor.locator(
        ".composer.math textarea",
      );
      await inlineDisplayField.waitFor();
      await inlineDisplayField.fill("E = mc^2");
      await inlineDisplayField.press("Enter");
      await trailingEditor.locator('.equation[data-tex="E = mc^2"]').waitFor();
      await trailingEditor.locator(".spark-gapcursor").waitFor();

      await page.keyboard.press("Enter");
      await page.keyboard.insertText("ادامه پس از فرمول");
      await workspace.waitForSavedNote(
        "TrailingFormula.md",
        ({ text }) => text === "مقدمه\n\n$$\nE = mc^2\n$$\n\nادامه پس از فرمول",
      );

      // Second $$ at the bottom followed by Enter and direct `/` opens slash menu in a new block below.
      await page.keyboard.press("Enter");
      await page.keyboard.type("$$");
      await inlineDisplayField.waitFor();
      await inlineDisplayField.fill("a^2 + b^2");
      await inlineDisplayField.press("Enter");
      await trailingEditor.locator('.equation[data-tex="a^2 + b^2"]').waitFor();
      await trailingEditor.locator(".spark-gapcursor").waitFor();

      await page.keyboard.type("/");
      const slashInput = page.locator(".slash-menu input");
      await slashInput.waitFor();
      await slashInput.fill("Heading 2");
      await slashInput.press("Enter");
      await page.keyboard.type("Section after formula");
      await workspace.waitForSavedNote("TrailingFormula.md", ({ text }) =>
        text.includes("$$\na^2 + b^2\n$$\n\n## Section after formula"),
      );

      // 2. Existing note ending with an imported display formula: clicking below places GapCursor
      // without dirtying the note, then direct Persian typing creates a new paragraph below.
      const initialExisting = await workspace.readNativeNote(
        "ExistingFormulaEnd.md",
      );
      const existingEditor = await open("ExistingFormulaEnd");
      const formulaBlock = existingEditor
        .locator(":scope > [data-block-id]")
        .last();
      await formulaBlock.waitFor();
      const box = await formulaBlock.boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height + 36);
      await existingEditor.locator(".spark-gapcursor").waitFor();

      // Clicking below must not dirty or modify the note before actual input.
      const statusText = await page
        .locator(
          '.editor:visible[data-note-path="ExistingFormulaEnd.md"] [role="status"]',
        )
        .textContent();
      assert.ok(statusText.includes("Saved"));
      assert.equal(
        (await workspace.readNativeNote("ExistingFormulaEnd.md")).raw,
        initialExisting.raw,
      );

      await page.keyboard.insertText("نتیجه نهایی");
      await workspace.waitForSavedNote(
        "ExistingFormulaEnd.md",
        ({ text }) => text === "$$\n\\int_0^1 x^2\\,dx\n$$\n\nنتیجه نهایی",
      );

      // 3. ArrowDown from paragraph above trailing formula, Ctrl+End, and clicking/Enter on an existing trailing formula.
      const arrowEditor = await open("ArrowFormulaEnd");
      await arrowEditor
        .locator(":scope > p", { hasText: "Intro line" })
        .click();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowDown");
      await arrowEditor.locator(".spark-gapcursor").waitFor();

      // Click existing trailing formula, edit and press Enter -> GapCursor lands below it.
      await arrowEditor.locator('.equation[data-tex="x = 1"]').click();
      await displayField.waitFor();
      await displayField.fill("x = 2");
      await displayField.press("Enter");
      await arrowEditor.locator('.equation[data-tex="x = 2"]').waitFor();
      await arrowEditor.locator(".spark-gapcursor").waitFor();

      // Ctrl+End keeps GapCursor safely after the formula, and typing never deletes the formula.
      await arrowEditor
        .locator(":scope > p", { hasText: "Intro line" })
        .click();
      await page.keyboard.press("Control+End");
      await arrowEditor.locator(".spark-gapcursor").waitFor();
      await page.keyboard.type("After arrow and end");
      await workspace.waitForSavedNote(
        "ArrowFormulaEnd.md",
        ({ text }) =>
          text === "Intro line\n\n$$\nx = 2\n$$\n\nAfter arrow and end",
      );
    },
    { afterEach },
  );

  await runner.run(
    "Uncommitted $$ display equation drafts flush on immediate tab close, vault switch and window close while Escape cancels",
    async () => {
      // 1. Escape cancellation does NOT save draft on tab close.
      const escEditor = await open("EscapeDraft");
      await escEditor.locator(":scope > p").last().click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("$$");
      await displayField.waitFor();
      await displayField.type("discarded = 1");
      await displayField.press("Escape");
      await displayField.waitFor({ state: "detached" });
      await page
        .locator(".dv-tab")
        .filter({ hasText: "EscapeDraft.md" })
        .first()
        .click({ button: "middle" });
      await page
        .locator(".dv-tab")
        .filter({ hasText: "EscapeDraft.md" })
        .waitFor({ state: "detached" });
      const escapedDisk = await workspace.readNativeNote("EscapeDraft.md");
      assert.equal(escapedDisk.text.includes("discarded"), false);

      // 2. Immediate tab close flushes uncommitted $$ display equation draft.
      const tabEditor = await open("TabDraft");
      await tabEditor.click();
      await page.keyboard.type("$$");
      await displayField.waitFor();
      await displayField.type("a^2 + b^2");
      await page
        .locator(".dv-tab")
        .filter({ hasText: "TabDraft.md" })
        .first()
        .click({ button: "middle" });
      await page
        .locator(".dv-tab")
        .filter({ hasText: "TabDraft.md" })
        .waitFor({ state: "detached" });
      const tabSaved = await workspace.waitForSavedNote(
        "TabDraft.md",
        ({ text }) => text.includes("a^2 + b^2"),
      );
      assert.equal(tabSaved.text, "$$\na^2 + b^2\n$$");

      // 3. Switching vaults flushes uncommitted $$ display equation draft.
      const vaultEditor = await open("VaultDraft");
      await vaultEditor.click();
      await page.keyboard.type("$$");
      await displayField.waitFor();
      await displayField.type("v = d/t");
      await page.locator(".vault-trigger").click();
      await page
        .getByRole("menuitem", { name: /SecondVault/ })
        .first()
        .click();
      await page.getByTitle("Welcome.md", { exact: true }).first().waitFor();
      const vaultSaved = await workspace.waitForSavedNote(
        "VaultDraft.md",
        ({ text }) => text.includes("v = d/t"),
      );
      assert.equal(vaultSaved.text, "$$\nv = d/t\n$$");

      // Switch back to the primary vault for the window-close test.
      await page.locator(".vault-trigger").click();
      await page.getByRole("menuitem", { name: /Notes/ }).first().click();
      await page.getByTitle("CloseDraft.md", { exact: true }).first().waitFor();

      // 4. Exact window-close repro: create $$ display equation, type E=mc^2 without Enter, close OS window, reopen app.
      const closeEditor = await open("CloseDraft");
      await closeEditor.click();
      await page.keyboard.type("$$");
      await displayField.waitFor();
      await displayField.type("E=mc^2");
      const exited = new Promise((resolve) => app.once("close", resolve));
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].close();
      });
      await exited;

      const persisted = await workspace.readNativeNote("CloseDraft.md");
      assert.equal(persisted.document.version, 3);
      assert.equal(persisted.text, "$$\nE=mc^2\n$$");
      assert.equal(persisted.document.blocks[0].node.attrs.value, "E=mc^2");

      // Reopen the application, verify CloseDraft.md renders, then test exact Ctrl+M window-close repro.
      const reopened = await workspace.launchApp({ defaultTimeout: 7000 });
      try {
        await reopened.page
          .getByTitle("CloseDraft.md", { exact: true })
          .first()
          .click();
        const reopenedEditor = reopened.page.locator(
          '.editor:visible[data-note-path="CloseDraft.md"] .spark-page',
        );
        await reopenedEditor.locator('.equation[data-tex="E=mc^2"]').waitFor();

        // Exact Codex P0 repro: open note, press Ctrl+M, type "formulaTest" without Enter, close window.
        await reopened.page
          .getByTitle("CtrlMClose.md", { exact: true })
          .first()
          .click();
        const ctrlMEditor = reopened.page.locator(
          '.editor:visible[data-note-path="CtrlMClose.md"] .spark-page',
        );
        await ctrlMEditor.waitFor();
        await ctrlMEditor.click();
        await reopened.page.keyboard.press("End");
        await reopened.page.keyboard.press("Control+m");
        const reopenedInlineField = reopened.page.locator(
          ".composer.inline textarea",
        );
        await reopenedInlineField.waitFor();
        await reopenedInlineField.fill("formulaTest");
        const exitedCtrlM = new Promise((resolve) =>
          reopened.app.once("close", resolve),
        );
        await reopened.app.evaluate(({ BrowserWindow }) => {
          BrowserWindow.getAllWindows()[0].close();
        });
        await exitedCtrlM;
        assert.deepEqual(reopened.errors, []);
      } finally {
        await reopened.app.close().catch(() => {});
      }

      const persistedCtrlM = await workspace.readNativeNote("CtrlMClose.md");
      assert.equal(persistedCtrlM.document.version, 3);
      assert.equal(persistedCtrlM.text, "Prefix$formulaTest$");
      assert.ok(
        persistedCtrlM.document.blocks[0].node.content.some(
          (child) =>
            child.type === "inline_component" &&
            child.attrs?.kind === "Inline formula" &&
            child.attrs?.value === "formulaTest",
        ),
      );

      // Reopen again and verify the Ctrl+M formula renders from disk.
      const reopenedAgain = await workspace.launchApp({ defaultTimeout: 7000 });
      try {
        await reopenedAgain.page
          .getByTitle("CtrlMClose.md", { exact: true })
          .first()
          .click();
        const finalEditor = reopenedAgain.page.locator(
          '.editor:visible[data-note-path="CtrlMClose.md"] .spark-page',
        );
        await finalEditor
          .locator('.inline-math[data-tex="formulaTest"]')
          .waitFor();
        await reopenedAgain.page
          .getByTitle("PairClose.md", { exact: true })
          .first()
          .click();
        const pairEditor = reopenedAgain.page.locator(
          '.editor:visible[data-note-path="PairClose.md"] .spark-page',
        );
        await startPairedDrafts(pairEditor, reopenedAgain.page);
        const exit = new Promise((resolve) =>
          reopenedAgain.app.once("close", resolve),
        );
        await reopenedAgain.app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].close(),
        );
        await exit;
        await verifyPairedDrafts("PairClose");
        const finalLaunch = await workspace.launchApp({ defaultTimeout: 7000 });
        try {
          await finalLaunch.page
            .getByTitle("PairClose.md", { exact: true })
            .first()
            .click();
          await finalLaunch.page
            .locator('.editor:visible .inline-math[data-tex="secondDraft"]')
            .waitFor();
          await finalLaunch.page
            .locator('.editor:visible .equation[data-tex="E=mc^2"]')
            .waitFor();
          assert.deepEqual(finalLaunch.errors, []);
        } finally {
          await finalLaunch.app.close().catch(() => {});
        }
        assert.deepEqual(reopenedAgain.errors, []);
      } finally {
        await reopenedAgain.app.close().catch(() => {});
      }
    },
    { afterEach },
  );

  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
