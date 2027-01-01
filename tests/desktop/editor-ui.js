// Exercise native ProseMirror block editing, tables, media, formulas, footnotes and Read-only protection.
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import {
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
  findTextPoint,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-editor-ui-", {
  vaultName: "Studio",
  preferences: { toolbar: true },
});

const yamlProperties = "---\r\ntopic: layout\r\n---";
const englishBlockText = "**Alpha** beta\r\ncontinued";
const checklistText = "- [x] Reviewed";
const persianBlockText = "پیش میانه پس";
const footnoteFixture =
  "Notes on **proportion**, spacing and visual rhythm.[^1]\n\n[^1]: First draft.";

await workspace.writeNativeNote(
  "YamlLockHandle.md",
  [yamlProperties, "First body", "Second body"].join("\r\n\r\n"),
);
await workspace.writeNativeNote(
  "YamlLockKeyboard.md",
  [yamlProperties, "First body", "Second body"].join("\r\n\r\n"),
);
await workspace.writeNativeNote(
  "YamlLockDragMenu.md",
  [yamlProperties, "First body", "Second body"].join("\r\n\r\n"),
);
await workspace.writeNativeNote(
  "SelectionMove.md",
  ["Alpha middle omega", "Second paragraph", "Third paragraph"].join("\n\n"),
);
await workspace.writeNativeNote(
  "DragCancel.md",
  ["First block", "Second block", "Third block"].join("\n\n"),
);
await workspace.writeNativeNote(
  "BlockOrder.md",
  ["**Alpha** beta", checklistText, persianBlockText].join("\n\n"),
);
await workspace.writeNativeNote(
  "MultilineUnedited.md",
  [englishBlockText, checklistText, persianBlockText].join("\r\n\r\n"),
);
await workspace.writeNativeNote(
  "MultilineEdit.md",
  [englishBlockText, checklistText, persianBlockText].join("\r\n\r\n"),
);
await workspace.writeNativeNote(
  "CaretRtl.md",
  ["First line", persianBlockText, "Last line"].join("\n\n"),
);
await workspace.writeNativeNote(
  "CaretLtr.md",
  ["Alpha middle omega", "Second paragraph", "Third paragraph"].join("\n\n"),
);
await workspace.writeNativeNote(
  "ReadOnly.md",
  [
    "Body text",
    "- [ ] Check item",
    "Inline $x$ math",
    "![[sample.png|Read only image|180]]",
  ].join("\n\n"),
);
await workspace.writeNativeNote(
  "TableOps.md",
  "| **Component** | Size | Status |\n| :--- | ---: | :---: |\n| Title | 32 | Ready |\n| Body | 16 | Review |",
);
await workspace.writeNativeNote(
  "RtlTable.md",
  "::: {dir=rtl}\n| ستون اول | ستون دوم |\n| --- | --- |\n| یک | دو |\n| سه | چهار |\n:::",
);
await workspace.writeNativeNote(
  "Equations.md",
  [
    "قبل $x$ و $$x$$ بعد",
    "$$\n\\varphi = \\frac{1+\\sqrt{5}}{2} \\approx 1.618\n$$",
    "WrapMe",
  ].join("\n\n"),
);
await workspace.writeNativeNote("FootnoteRender.md", footnoteFixture);
await workspace.writeNativeNote("FootnotePreserve.md", footnoteFixture);
await workspace.writeNativeNote("FootnoteDefEdit.md", footnoteFixture);
await workspace.writeNativeNote(
  "ImageBasic.md",
  "![[sample.png|App icon|180]]\n\nCaption paragraph",
);
await workspace.writeNativeNote(
  "ImageAlignWikiSave.md",
  "![[sample.png|Wiki icon|180]]",
);
await workspace.writeNativeNote(
  "ImageAlignWikiRender.md",
  "![[sample.png|Wiki icon|180]]",
);
await workspace.writeNativeNote(
  "ImageAlignStd.md",
  "![Standard icon](sample.png)",
);
await workspace.writeNativeNote(
  "ImageResize.md",
  "![[sample.png|Resizable icon|180]]",
);
await workspace.writeNativeNote(
  "ImageAlignResize.md",
  "![[sample.png|Centered resize icon|180]]",
);
await workspace.writeNativeNote(
  "ImageCaptionFlow.md",
  ["Top line", "![Caption flow](sample.png)", "Bottom line"].join("\n\n"),
);
await workspace.writeNativeNote(
  "TrailingTable.md",
  "| Col A | Col B |\n| --- | --- |\n| One | Two |",
);
await workspace.writeNativeNote(
  "TrailingCode.md",
  "```js\nconst value = 42;\n```",
);
await workspace.writeNativeNote(
  "ReadOnlyTrailingFormula.md",
  "$$\nE = mc^2\n$$",
);

await fs.copyFile(
  "resources/icon.png",
  path.join(workspace.vault, "sample.png"),
);

const { app, page, errors } = await workspace.launchApp({
  viewport: { width: 1280, height: 900 },
  defaultTimeout: 7000,
});

const runner = createScenarioRunner("editor-ui");

function editorPage(noteName) {
  return page.locator(
    `.editor[data-note-path="${noteName}"] .spark-page:visible`,
  );
}

async function openNote(noteName) {
  await page.getByTitle(noteName, { exact: true }).first().click();
  const content = editorPage(noteName);
  await content.waitFor();
  return content;
}

async function closeTab(noteName) {
  const tab = page.locator(".dv-tab").filter({ hasText: noteName });
  if (await tab.count()) {
    await tab.first().click({ button: "middle" });
    await tab.first().waitFor({ state: "detached" });
  }
}

async function blockIds(content) {
  return content
    .locator(":scope > [data-block-id]")
    .evaluateAll((nodes) => nodes.map((node) => node.dataset.blockId));
}

async function resetScenario() {
  await dismissOpenUi(page);
  const liveButton = page.locator(
    '.mode-switch button[aria-label="Live"]:visible',
  );
  if (
    (await liveButton.count()) &&
    (await liveButton.first().getAttribute("aria-pressed")) !== "true"
  ) {
    await liveButton.first().click();
  }
}

function findInlineImageNode(block) {
  const stack = [block.node];
  while (stack.length) {
    const current = stack.pop();
    if (!current) {
      continue;
    }
    if (current.type === "image") {
      return current;
    }
    if (Array.isArray(current.content)) {
      stack.push(...current.content);
    }
  }
  return null;
}

try {
  await runner.run(
    "YAML frontmatter has no movable block handle",
    async () => {
      const noteName = "YamlLockHandle.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const yamlId = initial.document.blocks[0].id;

      const yamlHasHandle = await content
        .locator(`:scope > [data-block-id="${yamlId}"]`)
        .evaluate((element) =>
          Boolean(element.previousElementSibling?.matches(".block-handle")),
        );
      assert.equal(
        yamlHasHandle,
        false,
        "YAML frontmatter block must not render a movable block handle",
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "YAML frontmatter keyboard locking on Alt+ArrowUp",
    async () => {
      const noteName = "YamlLockKeyboard.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const yamlId = initial.document.blocks[0].id;
      const firstBodyId = initial.document.blocks[1].id;

      await content
        .locator(`:scope > [data-block-id="${firstBodyId}"]`)
        .click();
      await page.keyboard.press("Alt+ArrowUp");
      const idsAfter = await blockIds(content);
      assert.equal(
        idsAfter[0],
        yamlId,
        "YAML frontmatter must remain locked at block index 0 after Alt+ArrowUp",
      );
      const onDisk = await workspace.readNativeNote(noteName);
      assert.equal(onDisk.document.blocks[0].id, yamlId);
      assert.equal(onDisk.document.blocks[0].original, yamlProperties);
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "YAML frontmatter blocks drag-and-drop above it and omits Move up in block menu",
    async () => {
      const noteName = "YamlLockDragMenu.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const [yamlId, firstBodyId, secondBodyId] = initial.document.blocks.map(
        (block) => block.id,
      );

      // Block 1 (first movable handle) must omit "Move up" because index 0 is locked YAML.
      const handles = content.locator(".block-handle");
      assert.equal(await handles.count(), 2);
      await handles.nth(0).click();
      await page
        .getByRole("menuitem", { name: "Move down", exact: true })
        .waitFor();
      assert.equal(
        await page
          .getByRole("menuitem", { name: "Move up", exact: true })
          .count(),
        0,
      );
      await page.keyboard.press("Escape");

      // Dropping block 1 onto the YAML block must keep YAML at index 0.
      await handles
        .nth(0)
        .dragTo(content.locator(`:scope > [data-block-id="${yamlId}"]`), {
          steps: 8,
        });
      assert.deepEqual(await blockIds(content), [
        yamlId,
        firstBodyId,
        secondBodyId,
      ]);

      // Moving block 2 upward to index 1 still succeeds while keeping YAML fixed at index 0.
      await content
        .locator(`:scope > [data-block-id="${secondBodyId}"]`)
        .click();
      await page.keyboard.press("Alt+ArrowUp");
      const saved = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[1].id === secondBodyId,
      );
      assert.deepEqual(
        saved.document.blocks.map((block) => block.id),
        [yamlId, secondBodyId, firstBodyId],
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Block drag Escape cancellation",
    async () => {
      const noteName = "DragCancel.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const initialIds = initial.document.blocks.map((block) => block.id);

      const handle = content.locator(".block-handle").first();
      const target = content.locator(":scope > [data-block-id]").nth(1);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await handle.hover();
      await workspace.waitForCondition(
        () =>
          handle.evaluate(
            (button) => getComputedStyle(button).transform !== "none",
          ),
        "Hover animates the block grip",
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(
        await handle.evaluate((button) => getComputedStyle(button).transform),
        "none",
      );
      await page.emulateMedia({ reducedMotion: null });
      const handleBox = await handle.boundingBox();
      const targetBox = await target.boundingBox();

      await page.mouse.move(
        handleBox.x + handleBox.width / 2,
        handleBox.y + handleBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        targetBox.x + targetBox.width / 2,
        targetBox.y + targetBox.height / 2,
        { steps: 8 },
      );
      await page.keyboard.press("Escape");
      await page.mouse.up();

      assert.deepEqual(await blockIds(content), initialIds);
      const onDisk = await workspace.readNativeNote(noteName);
      assert.deepEqual(
        onDisk.document.blocks.map((block) => block.id),
        initialIds,
      );
      assert.equal(onDisk.raw, initial.raw);
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Block drag reorder, Undo/Redo, duplicate, delete and reopen",
    async () => {
      const noteName = "BlockOrder.md";
      const content = await openNote(noteName);
      await content.locator(":scope > [data-block-id]").nth(2).waitFor();

      const initial = await workspace.readNativeNote(noteName);
      assert.equal(initial.document.version, 3);
      const initialIds = initial.document.blocks.map((block) => block.id);
      assert.equal(initialIds.length, 3);
      assert.deepEqual(await blockIds(content), initialIds);

      // Edit first block and confirm untouched siblings keep their original source and IDs.
      await content.getByText("Alpha", { exact: true }).click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("!");
      const afterEdit = await workspace.waitForSavedNote(
        noteName,
        ({ text }) =>
          text ===
          ["**Alpha** beta!", checklistText, persianBlockText].join("\n\n"),
      );
      assert.deepEqual(
        afterEdit.document.blocks.map((block) => block.id),
        initialIds,
      );
      assert.equal(afterEdit.document.blocks[1].original, checklistText);

      // Drag block 0 onto block 1.
      const handles = content.locator(".block-handle");
      await handles
        .nth(0)
        .dragTo(content.getByText("Reviewed", { exact: true }), { steps: 10 });
      const afterDrag = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[1],
      );
      assert.deepEqual(
        afterDrag.document.blocks.map((block) => block.id),
        [initialIds[1], initialIds[0], initialIds[2]],
      );
      assert.equal(
        afterDrag.text,
        [checklistText, "**Alpha** beta!", persianBlockText].join("\n\n"),
      );

      // Undo and Redo restore exact block order, IDs and content.
      await page.keyboard.press("Control+z");
      const afterUndo = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[0],
      );
      assert.deepEqual(
        afterUndo.document.blocks.map((block) => block.id),
        initialIds,
      );
      assert.equal(
        afterUndo.text,
        ["**Alpha** beta!", checklistText, persianBlockText].join("\n\n"),
      );

      await page.keyboard.press("Control+Shift+z");
      const afterRedo = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[1],
      );
      assert.deepEqual(
        afterRedo.document.blocks.map((block) => block.id),
        [initialIds[1], initialIds[0], initialIds[2]],
      );
      assert.equal(
        afterRedo.text,
        [checklistText, "**Alpha** beta!", persianBlockText].join("\n\n"),
      );

      // Duplicate Persian block via block handle menu, verify Undo/Redo copy ID, then delete copy.
      await handles.nth(2).click();
      await page
        .getByRole("menuitem", { name: "Duplicate block", exact: true })
        .click();
      const afterDuplicate = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks.length === 4,
      );
      const copyId = afterDuplicate.document.blocks[3].id;
      assert.notEqual(copyId, initialIds[2]);
      assert.equal(afterDuplicate.document.blocks[3].node.type, "paragraph");
      assert.equal(
        afterDuplicate.text,
        [
          checklistText,
          "**Alpha** beta!",
          persianBlockText,
          persianBlockText,
        ].join("\n\n"),
      );

      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks.length === 3,
      );
      await page.keyboard.press("Control+Shift+z");
      const afterRedoDuplicate = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks.length === 4,
      );
      assert.equal(afterRedoDuplicate.document.blocks[3].id, copyId);

      await handles.nth(3).click();
      await page
        .getByRole("menuitem", { name: "Delete block", exact: true })
        .click();
      const afterDelete = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks.length === 3,
      );
      assert.deepEqual(
        afterDelete.document.blocks.map((block) => block.id),
        [initialIds[1], initialIds[0], initialIds[2]],
      );

      // Reopen tab and confirm both block identities and exact content survive round-trip.
      await closeTab(noteName);
      const reopened = await openNote(noteName);
      await reopened.locator(":scope > [data-block-id]").nth(2).waitFor();
      assert.deepEqual(await blockIds(reopened), [
        initialIds[1],
        initialIds[0],
        initialIds[2],
      ]);
      assert.equal(
        (await workspace.readNativeNote(noteName)).text,
        [checklistText, "**Alpha** beta!", persianBlockText].join("\n\n"),
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Unedited multiline CRLF block movement preserves exact content, separators, Undo/Redo and reopen",
    async () => {
      const noteName = "MultilineUnedited.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const initialIds = initial.document.blocks.map((block) => block.id);
      const expectedInitial = [
        englishBlockText,
        checklistText,
        persianBlockText,
      ].join("\r\n\r\n");
      const expectedSwapped = [
        checklistText,
        englishBlockText,
        persianBlockText,
      ].join("\r\n\r\n");
      assert.equal(initial.text, expectedInitial);

      await content
        .locator(".block-handle")
        .nth(0)
        .dragTo(content.getByText("Reviewed", { exact: true }), { steps: 10 });
      const afterDrag = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[1],
      );
      assert.deepEqual(
        afterDrag.document.blocks.map((block) => block.id),
        [initialIds[1], initialIds[0], initialIds[2]],
      );
      assert.equal(
        afterDrag.text,
        expectedSwapped,
        "Moving an unedited multiline CRLF block must preserve CRLF block separators and soft line breaks",
      );

      await page.keyboard.press("Control+z");
      const afterUndo = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[0],
      );
      assert.deepEqual(
        afterUndo.document.blocks.map((block) => block.id),
        initialIds,
      );
      assert.equal(afterUndo.text, expectedInitial);

      await page.keyboard.press("Control+Shift+z");
      const afterRedo = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[1],
      );
      assert.deepEqual(
        afterRedo.document.blocks.map((block) => block.id),
        [initialIds[1], initialIds[0], initialIds[2]],
      );
      assert.equal(afterRedo.text, expectedSwapped);

      await closeTab(noteName);
      const reopened = await openNote(noteName);
      assert.deepEqual(await blockIds(reopened), [
        initialIds[1],
        initialIds[0],
        initialIds[2],
      ]);
      assert.equal(
        (await workspace.readNativeNote(noteName)).text,
        expectedSwapped,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Edited multiline CRLF soft line break preservation across edit, drag, Undo/Redo and reopen",
    async () => {
      const noteName = "MultilineEdit.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const initialIds = initial.document.blocks.map((block) => block.id);
      const typedEnglish = englishBlockText.replace("beta", "beta!");
      const expectedAfterEdit = [
        typedEnglish,
        checklistText,
        persianBlockText,
      ].join("\r\n\r\n");
      const expectedAfterDrag = [
        checklistText,
        typedEnglish,
        persianBlockText,
      ].join("\r\n\r\n");

      await content.getByText("Alpha", { exact: true }).click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("!");
      const afterEdit = await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("beta!"),
      );
      assert.deepEqual(
        afterEdit.document.blocks.map((block) => block.id),
        initialIds,
      );
      assert.equal(
        afterEdit.text,
        expectedAfterEdit,
        "Editing a multiline CRLF paragraph must preserve its soft line break and CRLF separators",
      );

      await content
        .locator(".block-handle")
        .nth(0)
        .dragTo(content.getByText("Reviewed", { exact: true }), { steps: 10 });
      const afterDrag = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[1],
      );
      assert.deepEqual(
        afterDrag.document.blocks.map((block) => block.id),
        [initialIds[1], initialIds[0], initialIds[2]],
      );
      assert.equal(afterDrag.text, expectedAfterDrag);

      await page.keyboard.press("Control+z");
      const afterUndo = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[0],
      );
      assert.deepEqual(
        afterUndo.document.blocks.map((block) => block.id),
        initialIds,
      );
      assert.equal(afterUndo.text, expectedAfterEdit);

      await page.keyboard.press("Control+Shift+z");
      const afterRedo = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === initialIds[1],
      );
      assert.deepEqual(
        afterRedo.document.blocks.map((block) => block.id),
        [initialIds[1], initialIds[0], initialIds[2]],
      );
      assert.equal(afterRedo.text, expectedAfterDrag);

      await closeTab(noteName);
      const reopened = await openNote(noteName);
      assert.deepEqual(await blockIds(reopened), [
        initialIds[1],
        initialIds[0],
        initialIds[2],
      ]);
      assert.equal(
        (await workspace.readNativeNote(noteName)).text,
        expectedAfterDrag,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Caret offset preservation on Alt+ArrowUp in Persian RTL paragraph",
    async () => {
      const noteName = "CaretRtl.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const persianId = initial.document.blocks[1].id;
      const persianBlock = content.locator(
        `:scope > [data-block-id="${persianId}"]`,
      );

      const point = await findTextPoint(persianBlock, persianBlockText, 0.5);
      await page.mouse.click(point.x, point.y);
      await page.keyboard.insertText("۱");
      const afterFirstInsert = await workspace.waitForSavedNote(
        noteName,
        ({ text }) => text.includes("۱"),
      );
      const typedPersian = afterFirstInsert.document.blocks[1].node.content
        .map((child) => child.text ?? "")
        .join("");
      assert.equal(typedPersian.replace("۱", ""), persianBlockText);
      const firstOffset = typedPersian.indexOf("۱");
      assert.ok(
        firstOffset > 0 && firstOffset < persianBlockText.length,
        `Expected mid-paragraph RTL insertion, got "${typedPersian}"`,
      );

      await page.keyboard.press("Alt+ArrowUp");
      await page.keyboard.insertText("۲");
      const afterMove = await workspace.waitForSavedNote(
        noteName,
        ({ document, text }) =>
          document.blocks[0].id === persianId && text.includes("۲"),
      );
      const movedText = afterMove.document.blocks[0].node.content
        .map((child) => child.text ?? "")
        .join("");
      assert.equal(
        movedText,
        typedPersian.replace("۱", "۱۲"),
        `Alt+ArrowUp must preserve exact RTL caret offset; expected "${typedPersian.replace("۱", "۱۲")}", got "${movedText}"`,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Caret offset preservation on Alt+ArrowDown in English LTR paragraph",
    async () => {
      const noteName = "CaretLtr.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const englishId = initial.document.blocks[0].id;
      const englishBlock = content.locator(
        `:scope > [data-block-id="${englishId}"]`,
      );

      const point = await findTextPoint(englishBlock, "middle", 0.5);
      await page.mouse.click(point.x, point.y);
      await page.keyboard.insertText("1");
      const afterFirstInsert = await workspace.waitForSavedNote(
        noteName,
        ({ text }) => text.includes("1"),
      );
      const typedEnglish = afterFirstInsert.document.blocks[0].node.content
        .map((child) => child.text ?? "")
        .join("");
      assert.equal(typedEnglish.replace("1", ""), "Alpha middle omega");
      const firstOffset = typedEnglish.indexOf("1");
      assert.ok(
        firstOffset > 0 && firstOffset < "Alpha middle omega".length,
        `Expected mid-paragraph LTR insertion, got "${typedEnglish}"`,
      );

      await page.keyboard.press("Alt+ArrowDown");
      await page.keyboard.insertText("2");
      const afterMove = await workspace.waitForSavedNote(
        noteName,
        ({ document, text }) =>
          document.blocks[1].id === englishId && text.includes("2"),
      );
      const movedText = afterMove.document.blocks[1].node.content
        .map((child) => child.text ?? "")
        .join("");
      assert.equal(
        movedText,
        typedEnglish.replace("1", "12"),
        `Alt+ArrowDown must preserve exact LTR caret offset; expected "${typedEnglish.replace("1", "12")}", got "${movedText}"`,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Selection range preservation across Alt+ArrowDown, Alt+ArrowUp, Undo and Redo",
    async () => {
      const noteName = "SelectionMove.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const [firstId, secondId, thirdId] = initial.document.blocks.map(
        (block) => block.id,
      );
      const firstBlock = content.locator(
        `:scope > [data-block-id="${firstId}"]`,
      );

      // Select "middle" by double-clicking it, move block down, then replace selection in place.
      const point = await findTextPoint(firstBlock, "middle", 0.5);
      await page.mouse.dblclick(point.x, point.y);
      await page.keyboard.press("Alt+ArrowDown");
      assert.deepEqual(await blockIds(content), [secondId, firstId, thirdId]);
      await page.keyboard.insertText("CENTER");
      const afterReplace = await workspace.waitForSavedNote(
        noteName,
        ({ document, text }) =>
          document.blocks[1].id === firstId &&
          text.includes("Alpha CENTER omega"),
      );
      assert.deepEqual(
        afterReplace.document.blocks.map((block) => block.id),
        [secondId, firstId, thirdId],
      );

      // Undo replacement, then Undo move -> restores original order and IDs; Redo restores move.
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("Alpha middle omega"),
      );
      await page.keyboard.press("Control+z");
      const afterUndoMove = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[0].id === firstId,
      );
      assert.deepEqual(
        afterUndoMove.document.blocks.map((block) => block.id),
        [firstId, secondId, thirdId],
      );

      await page.keyboard.press("Control+Shift+z");
      const afterRedoMove = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => document.blocks[1].id === firstId,
      );
      assert.deepEqual(
        afterRedoMove.document.blocks.map((block) => block.id),
        [secondId, firstId, thirdId],
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Toolbar contract and Read-only mutation guard",
    async () => {
      const noteName = "ReadOnly.md";
      const content = await openNote(noteName);
      await content.locator(".inline-math").first().waitFor();

      const toolbar = page.locator(".toolbar");
      for (const removed of ["Font", "Size"]) {
        assert.equal(
          await toolbar.getByTitle(removed, { exact: true }).count(),
          0,
        );
      }
      assert.equal(
        await page.locator('.mode-switch button[aria-label="Source"]').count(),
        0,
      );

      const beforeReadOnly = (await workspace.readNativeNote(noteName)).raw;
      await page.locator('.mode-switch button[aria-label="Read-only"]').click();
      assert.equal(await content.getAttribute("contenteditable"), "false");
      assert.equal(await content.locator(".block-handle").count(), 0);
      assert.equal(await page.locator(".toolbar").count(), 0);
      assert.equal(
        await content.locator(".media-actions,.resize-grip").count(),
        0,
      );
      assert.equal(
        await content.locator(".task-toggle").first().isDisabled(),
        true,
      );

      await content.locator(":scope > [data-block-id]").first().click();
      await page.keyboard.type("FORBIDDEN");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Control+z");
      await content.locator(".inline-math").first().dblclick();
      assert.equal(await page.locator(".modal").count(), 0);
      await page.keyboard.press("Control+s");
      assert.equal(
        (await workspace.readNativeNote(noteName)).raw,
        beforeReadOnly,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Table editing, exact cell alignment, Tab navigation, multi-cell merge/split and HTML paste",
    async () => {
      const noteName = "TableOps.md";
      const content = await openNote(noteName);
      await content.locator("table").first().waitFor();

      const initial = await workspace.readNativeNote(noteName);
      const tableBlock = initial.document.blocks.find(
        (block) => block.type === "table",
      );
      assert.ok(tableBlock, "Imported Markdown table must be a native table");
      const tableBlockId = tableBlock.id;

      // Verify target cell (row 1, col 0) is NOT centered before the operation,
      // while row 1 col 2 IS already centered so loose `.some()` checks would be invalid.
      assert.equal(tableBlock.node.content[1].content[0].attrs?.align, "left");
      assert.equal(tableBlock.node.content[1].content[1].attrs?.align, "right");
      assert.equal(
        tableBlock.node.content[1].content[2].attrs?.align,
        "center",
      );

      // Edit header and body cell; verify Tab / Shift+Tab cell navigation.
      const headerCell = content.locator("table th").first();
      await headerCell.click({ clickCount: 3 });
      await page.keyboard.insertText("Element");

      const targetCell = content
        .locator("table tr")
        .nth(1)
        .locator("td")
        .nth(0);
      await targetCell.click({ clickCount: 3 });
      await page.keyboard.insertText("Subtitle");

      await page.keyboard.press("Tab");
      await page.keyboard.press("End");
      await page.keyboard.insertText("0");
      await page.keyboard.press("Shift+Tab");

      const afterCellEdits = await workspace.waitForSavedNote(
        noteName,
        ({ text }) =>
          text.includes("**Element**") &&
          text.includes("Subtitle") &&
          text.includes("320"),
      );
      const editedTable = afterCellEdits.document.blocks.find(
        (block) => block.id === tableBlockId,
      );
      assert.equal(editedTable.node.content[1].content[0].attrs?.align, "left");
      assert.notEqual(
        await targetCell.evaluate((cell) => cell.style.textAlign),
        "center",
      );

      const runTableAction = async (label) => {
        await page
          .locator('.toolbar .toolbar-pill[title="Table actions"]')
          .click();
        await page.getByRole("menuitem", { name: label, exact: true }).click();
      };

      // Center ONLY the selected cell (row 1, col 0) and confirm exact JSON + DOM updates.
      await runTableAction("Center cell");
      const afterAlign = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => {
          const tbl = document.blocks.find(
            (block) => block.id === tableBlockId,
          );
          return tbl?.node.content[1].content[0].attrs?.align === "center";
        },
      );
      const alignedTable = afterAlign.document.blocks.find(
        (block) => block.id === tableBlockId,
      );
      assert.equal(
        alignedTable.node.content[1].content[0].attrs?.align,
        "center",
      );
      assert.equal(
        alignedTable.node.content[1].content[1].attrs?.align,
        "right",
        "Adjacent cell alignment must stay unchanged",
      );
      assert.equal(
        await targetCell.evaluate((cell) => getComputedStyle(cell).textAlign),
        "center",
      );

      // Add column and add row.
      await runTableAction("Add column");
      await runTableAction("Add row");
      await workspace.waitForCondition(
        async () =>
          (await content.locator("table th").count()) === 4 &&
          (await content.locator("table tr").count()) === 4,
        "4 columns and 4 rows after Add column / Add row",
      );

      // Multi-cell selection via drag -> Merge cells -> Split cell.
      const row1Cells = content.locator("table tr").nth(1).locator("td");
      const cell0Box = await row1Cells.nth(0).boundingBox();
      const cell1Box = await row1Cells.nth(1).boundingBox();
      await page.mouse.move(
        cell0Box.x + cell0Box.width / 2,
        cell0Box.y + cell0Box.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        cell1Box.x + cell1Box.width / 2,
        cell1Box.y + cell1Box.height / 2,
        { steps: 6 },
      );
      await page.mouse.up();
      await workspace.waitForCondition(
        async () => (await content.locator(".selectedCell").count()) === 2,
        "two selected cells for merge",
      );
      await runTableAction("Merge cells");
      await workspace.waitForSavedNote(noteName, ({ document }) => {
        const tbl = document.blocks.find((block) => block.id === tableBlockId);
        return tbl?.node.content[1].content[0].attrs?.colspan === 2;
      });
      await runTableAction("Split cell");
      await workspace.waitForSavedNote(noteName, ({ document }) => {
        const tbl = document.blocks.find((block) => block.id === tableBlockId);
        return (tbl?.node.content[1].content[0].attrs?.colspan ?? 1) === 1;
      });

      // Paste a 2x2 Persian HTML table rectangle, select the 4 cells and clear with Backspace.
      await content.locator("table tr").nth(2).locator("td").nth(0).click();
      await content.evaluate((editor) => {
        const data = new DataTransfer();
        data.setData(
          "text/html",
          "<table><tr><td>الف</td><td>ب</td></tr><tr><td>یک</td><td>دو</td></tr></table>",
        );
        data.setData("text/plain", "الف\tب\nیک\tدو");
        editor.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await workspace.waitForSavedNote(
        noteName,
        ({ text }) =>
          text.includes("الف") &&
          text.includes("ب") &&
          text.includes("یک") &&
          text.includes("دو"),
      );

      const r2c0 = await content
        .locator("table tr")
        .nth(2)
        .locator("td")
        .nth(0)
        .boundingBox();
      const r3c1 = await content
        .locator("table tr")
        .nth(3)
        .locator("td")
        .nth(1)
        .boundingBox();
      await page.mouse.move(r2c0.x + r2c0.width / 2, r2c0.y + r2c0.height / 2);
      await page.mouse.down();
      await page.mouse.move(r3c1.x + r3c1.width / 2, r3c1.y + r3c1.height / 2, {
        steps: 6,
      });
      await page.mouse.up();
      await workspace.waitForCondition(
        async () => (await content.locator(".selectedCell").count()) === 4,
        "four selected cells for delete",
      );
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote(
        noteName,
        ({ text }) => !text.includes("الف") && !text.includes("دو"),
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "RTL table direction, cell navigation, Persian editing and range deletion",
    async () => {
      const noteName = "RtlTable.md";
      const content = await openNote(noteName);
      const tableWrapper = content.locator('[data-block-type="table"]').first();
      await tableWrapper.waitFor();

      assert.equal(await tableWrapper.getAttribute("dir"), "rtl");
      assert.equal(
        await tableWrapper.evaluate(
          (element) => getComputedStyle(element).direction,
        ),
        "rtl",
      );

      // Verify visual RTL order: column 0 is to the right of column 1.
      const col0Box = await content
        .locator("table tr")
        .nth(1)
        .locator("td")
        .nth(0)
        .boundingBox();
      const col1Box = await content
        .locator("table tr")
        .nth(1)
        .locator("td")
        .nth(1)
        .boundingBox();
      assert.ok(
        col0Box.x > col1Box.x,
        `Expected RTL column 0 (x=${col0Box.x}) to render right of column 1 (x=${col1Box.x})`,
      );

      // Click first cell, Tab to second cell, insert Persian text and confirm JSON direction persists.
      await content.locator("table tr").nth(1).locator("td").nth(0).click();
      await page.keyboard.press("Tab");
      await page.keyboard.press("End");
      await page.keyboard.insertText(" و نیم");
      const saved = await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("دو و نیم"),
      );
      assert.equal(saved.document.blocks[0].node.attrs.direction, "rtl");
      assert.match(saved.text, /::: \{dir=rtl\}/);

      // Drag-select row 2 cells and delete their contents.
      const r2c0 = await content
        .locator("table tr")
        .nth(2)
        .locator("td")
        .nth(0)
        .boundingBox();
      const r2c1 = await content
        .locator("table tr")
        .nth(2)
        .locator("td")
        .nth(1)
        .boundingBox();
      await page.mouse.move(r2c0.x + r2c0.width / 2, r2c0.y + r2c0.height / 2);
      await page.mouse.down();
      await page.mouse.move(r2c1.x + r2c1.width / 2, r2c1.y + r2c1.height / 2, {
        steps: 6,
      });
      await page.mouse.up();
      await workspace.waitForCondition(
        async () => (await content.locator(".selectedCell").count()) === 2,
        "two selected RTL cells",
      );
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote(
        noteName,
        ({ text }) =>
          !text.includes("سه") &&
          !text.includes("چهار") &&
          text.includes("دو و نیم"),
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Equations (display edit/cancel, inline edit, Ctrl+M, Ctrl+Shift+M, $ wrap)",
    async () => {
      const noteName = "Equations.md";
      const content = await openNote(noteName);
      const displayEquation = content.locator(".equation").first();
      await displayEquation.waitFor();

      const beforeEquation = (await workspace.readNativeNote(noteName)).text;
      await displayEquation.dblclick();
      await page.locator(".composer textarea").waitFor();
      await page.locator(".composer .formula-preview svg").waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".composer").waitFor({ state: "detached" });
      assert.equal(
        (await workspace.readNativeNote(noteName)).text,
        beforeEquation,
      );

      await displayEquation.click();
      await page.locator(".composer textarea").fill("a^2+b^2=c^2");
      await page.locator(".composer button.primary").click();
      await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("a^2+b^2=c^2"),
      );

      await content.locator(".inline-math").first().click();
      await page.locator(".composer textarea").fill("y");
      await page.locator(".composer button.primary").click();
      await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("$y$"),
      );

      await content.locator(":scope > p").first().click();
      await page.keyboard.press("End");
      await page.getByTitle("Inline formula", { exact: true }).click();
      await page.locator(".composer textarea").fill("z");
      await page.locator(".composer button.primary").click();
      await workspace.waitForSavedNote(
        noteName,
        ({ document, text }) =>
          text.includes("$z$") &&
          JSON.stringify(document).includes('"kind":"Inline formula"'),
      );

      await page.keyboard.press("Control+m");
      await page.locator(".composer textarea").fill("discard");
      await page.keyboard.press("Escape");
      await page.locator(".composer").waitFor({ state: "detached" });
      assert.equal(
        (await workspace.readNativeNote(noteName)).text.includes("discard"),
        false,
      );

      await page.keyboard.press("Control+Shift+m");
      await page.locator(".composer textarea").fill("t=1");
      await page.locator(".composer button.primary").click();
      await workspace.waitForSavedNote(
        noteName,
        ({ document, text }) =>
          text.includes("$$\nt=1\n$$") &&
          JSON.stringify(document).includes('"kind":"Formula"'),
      );

      // Select single-line text and press $ to convert selection into an inline formula.
      const wrapParagraph = content
        .locator(":scope > p")
        .filter({ hasText: "WrapMe" });
      await wrapParagraph.click();
      await page.keyboard.press("Home");
      await page.keyboard.press("Shift+End");
      await page.keyboard.type("$");
      await workspace.waitForSavedNote(
        noteName,
        ({ document, text }) =>
          text.includes("$WrapMe$") &&
          JSON.stringify(document).includes('"value":"WrapMe"'),
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Existing imported footnote reference renders sup[data-foot]",
    async () => {
      const noteName = "FootnoteRender.md";
      const content = await openNote(noteName);
      const firstParagraph = content.locator(":scope > p").first();
      await firstParagraph
        .locator("sup[data-foot]")
        .first()
        .waitFor({ timeout: 3000 });
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Editing paragraph with imported footnote preserves [^1] without escaping",
    async () => {
      const noteName = "FootnotePreserve.md";
      const content = await openNote(noteName);
      const firstParagraph = content.locator(":scope > p").first();
      await firstParagraph.click();
      await page.keyboard.press("Control+Home");
      await page.keyboard.insertText("Intro: ");
      const afterEdit = await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("Intro: Notes"),
      );
      assert.doesNotMatch(
        afterEdit.text,
        /\\\[\^1\\\]/,
        "Editing a paragraph with a footnote reference must not escape [^1]",
      );
      assert.equal(
        afterEdit.text,
        "Intro: " + footnoteFixture,
        "Edited paragraph must preserve exact [^1] footnote reference and definition",
      );

      await closeTab(noteName);
      await openNote(noteName);
      assert.equal(
        (await workspace.readNativeNote(noteName)).text,
        "Intro: " + footnoteFixture,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Existing imported footnote definition block editing persists across reopen",
    async () => {
      const noteName = "FootnoteDefEdit.md";
      const content = await openNote(noteName);
      const defInput = content
        .locator(".native-footnote .fn-inline-input")
        .last();
      await defInput.fill("Second draft.");
      await defInput.press("Enter");
      const saved = await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("[^1]: Second draft."),
      );
      assert.equal(
        saved.text,
        footnoteFixture.replace("First draft.", "Second draft."),
      );

      await closeTab(noteName);
      await openNote(noteName);
      assert.equal(
        (await workspace.readNativeNote(noteName)).text,
        footnoteFixture.replace("First draft.", "Second draft."),
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "New Persian note: literal pipe typing, Persian footnote creation/editing and 3x3 Table command",
    async () => {
      await page
        .locator(".explorer-header")
        .getByTitle("New note", { exact: true })
        .click();
      await page.locator(".file-create-input").fill("دفتر پژوهش");
      await page.locator(".file-create-input").press("Enter");
      const persianName = "دفتر پژوهش.md";
      const content = editorPage(persianName);
      await content.waitFor();
      await content.click();

      // Literal pipe typing must remain two ordinary paragraphs, NOT a table.
      await page.keyboard.type("| |");
      await page.keyboard.press("Enter");
      await page.keyboard.type("|-");
      const afterPipes = await workspace.waitForSavedNote(
        persianName,
        ({ text }) => text === "| |\n\n|-",
      );
      assert.equal(await content.locator("table").count(), 0);
      assert.deepEqual(
        afterPipes.document.blocks.map((block) => block.type),
        ["paragraph", "paragraph"],
      );

      // Create Persian footnote via toolbar and edit its definition block.
      await page.keyboard.press("Enter");
      await page.keyboard.insertText("مقدمه‌ای بر طراحی رابط کاربری");
      await page
        .getByTitle("Footnote", { exact: true })
        .filter({ visible: true })
        .click();
      const newFnInput = content
        .locator(".native-footnote .fn-inline-input")
        .last();
      await newFnInput.waitFor();
      await newFnInput.fill("منبع و توضیحات تکمیلی");
      await newFnInput.press("Enter");
      const afterFootnote = await workspace.waitForSavedNote(
        persianName,
        ({ text }) =>
          /کاربری\[\^fn-[a-f0-9]+\][\s\S]*\[\^fn-[a-f0-9]+\]: منبع و توضیحات تکمیلی/.test(
            text,
          ),
      );
      assert.ok(
        JSON.stringify(afterFootnote.document).includes('"kind":"Footnote"'),
      );
      const fnMatch = afterFootnote.text.match(/\[\^(fn-[a-f0-9]+)\]:/);
      assert.ok(fnMatch);
      const editFnInput = content
        .locator(".native-footnote .fn-inline-input")
        .last();
      await editFnInput.fill("منبع ویرایش‌شده");
      await editFnInput.press("Enter");
      await workspace.waitForSavedNote(persianName, ({ text }) =>
        text.includes(`[^${fnMatch[1]}]: منبع ویرایش‌شده`),
      );

      // Insert 3x3 table via toolbar Table button and verify structured JSON on disk.
      await content.locator(":scope > p").nth(2).click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page
        .getByTitle("Table", { exact: true })
        .filter({ visible: true })
        .click();
      await content.locator("table").waitFor();
      assert.equal(await content.locator("table th").count(), 3);
      assert.equal(await content.locator("table tr").count(), 3);
      await content.locator("table td").first().click();
      await page.keyboard.insertText("داده");
      const afterTable = await workspace.waitForSavedNote(
        persianName,
        ({ document, text }) =>
          document.blocks.some((block) => block.type === "table") &&
          text.includes("داده"),
      );
      assert.equal(afterTable.document.version, 3);
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Image caption edit with Undo focus restoration, lightbox zoom and clipboard PNG paste",
    async () => {
      const noteName = "ImageBasic.md";
      const content = await openNote(noteName);
      const img = content.getByRole("img", { name: "App icon", exact: true });
      await img.waitFor();

      await img.hover();
      await img
        .locator("..")
        .getByTitle("Edit caption", { exact: true })
        .click();
      await page
        .getByLabel("Image caption", { exact: true })
        .fill("A new caption");
      await page.keyboard.press("Enter");
      await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("sample.png|A new caption|180"),
      );

      // Undo immediately without refocusing editor confirms focus restoration after caption edit.
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("sample.png|App icon|180"),
      );
      await page.keyboard.press("Control+Shift+z");
      await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("sample.png|A new caption|180"),
      );

      // Lightbox opens on image click and closes on Escape.
      const renamedImg = content.getByRole("img", {
        name: "A new caption",
        exact: true,
      });
      await renamedImg.click();
      await page.locator("dialog.image-viewer").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("dialog.image-viewer").waitFor({ state: "detached" });

      // Paste clipboard PNG file into the second paragraph.
      const pngBytes = await fs.readFile("resources/icon.png");
      await content.locator(":scope > p").nth(1).click();
      await page.keyboard.press("End");
      await content.evaluate((editor, bytes) => {
        const file = new File([new Uint8Array(bytes)], "pasted.png", {
          type: "image/png",
        });
        const data = new DataTransfer();
        data.items.add(file);
        editor.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, Array.from(pngBytes));
      await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("Attachments/pasted.png"),
      );
      assert.ok(
        await fs
          .stat(path.join(workspace.vault, "Attachments/pasted.png"))
          .catch(() => null),
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Wiki image alignment persists center attribute on exact block ID",
    async () => {
      const noteName = "ImageAlignWikiSave.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const wikiBlockId = initial.document.blocks[0].id;
      assert.equal(initial.document.blocks[0].node.attrs.alignment, null);
      assert.doesNotMatch(initial.text, /align=center/);

      const blockEl = content.locator(
        `:scope > [data-block-id="${wikiBlockId}"]`,
      );
      const img = blockEl.getByRole("img", { name: "Wiki icon", exact: true });
      await img.waitFor();
      await img.hover();
      await img.locator("..").locator(".media-actions .center").click();

      const saved = await workspace.waitForSavedNote(
        noteName,
        ({ document, text }) => {
          const blk = document.blocks.find((item) => item.id === wikiBlockId);
          return (
            blk?.node.attrs?.alignment === "center" ||
            findInlineImageNode(blk)?.attrs?.align === "center" ||
            text.includes("align=center")
          );
        },
        3000,
      );
      assert.ok(saved);
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Wiki image alignment renders centered and survives close/reopen",
    async () => {
      const noteName = "ImageAlignWikiRender.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const wikiBlockId = initial.document.blocks[0].id;

      const blockEl = content.locator(
        `:scope > [data-block-id="${wikiBlockId}"]`,
      );
      const img = blockEl.getByRole("img", { name: "Wiki icon", exact: true });
      await img.waitFor();
      await img.hover();
      await img.locator("..").locator(".media-actions .center").click();
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );

      const blockBox = await blockEl.boundingBox();
      const imgBox = await img.boundingBox();
      const horizontalDelta = Math.abs(
        imgBox.x + imgBox.width / 2 - (blockBox.x + blockBox.width / 2),
      );
      assert.ok(
        horizontalDelta < 8,
        `Wiki image is not centered visually after clicking center (delta=${horizontalDelta.toFixed(1)}px)`,
      );

      await closeTab(noteName);
      const reopened = await openNote(noteName);
      const reopenedBlock = reopened.locator(
        `:scope > [data-block-id="${wikiBlockId}"]`,
      );
      const reopenedImg = reopenedBlock.getByRole("img", {
        name: "Wiki icon",
        exact: true,
      });
      await reopenedImg.waitFor();
      const reopenedBlockBox = await reopenedBlock.boundingBox();
      const reopenedImgBox = await reopenedImg.boundingBox();
      const reopenedDelta = Math.abs(
        reopenedImgBox.x +
          reopenedImgBox.width / 2 -
          (reopenedBlockBox.x + reopenedBlockBox.width / 2),
      );
      assert.ok(
        reopenedDelta < 8,
        `Wiki image alignment did not persist visually after reopen (delta=${reopenedDelta.toFixed(1)}px)`,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Standard Markdown image alignment by block ID, attributes, rendered position and reopen persistence",
    async () => {
      const noteName = "ImageAlignStd.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const stdBlockId = initial.document.blocks[0].id;
      const initialImageNode = findInlineImageNode(initial.document.blocks[0]);
      assert.ok(initialImageNode, "Expected inline image node in block 0");
      assert.notEqual(initialImageNode.attrs.align, "center");

      const blockEl = content.locator(
        `:scope > [data-block-id="${stdBlockId}"]`,
      );
      const img = blockEl.getByRole("img", {
        name: "Standard icon",
        exact: true,
      });
      await img.waitFor();
      await img.hover();
      await img.locator("..").locator(".media-actions .center").click();

      const saved = await workspace.waitForSavedNote(
        noteName,
        ({ document }) => {
          const blk = document.blocks.find((item) => item.id === stdBlockId);
          return findInlineImageNode(blk)?.attrs?.align === "center";
        },
      );
      const savedImageNode = findInlineImageNode(
        saved.document.blocks.find((item) => item.id === stdBlockId),
      );
      assert.equal(savedImageNode.attrs.align, "center");

      const blockBox = await blockEl.boundingBox();
      const imgBox = await img.boundingBox();
      const horizontalDelta = Math.abs(
        imgBox.x + imgBox.width / 2 - (blockBox.x + blockBox.width / 2),
      );
      assert.ok(
        horizontalDelta < 8,
        `Standard image is not centered visually in block (delta=${horizontalDelta.toFixed(1)}px)`,
      );

      await closeTab(noteName);
      const reopened = await openNote(noteName);
      const reopenedBlock = reopened.locator(
        `:scope > [data-block-id="${stdBlockId}"]`,
      );
      const reopenedImg = reopenedBlock.getByRole("img", {
        name: "Standard icon",
        exact: true,
      });
      await reopenedImg.waitFor();
      const afterReopen = await workspace.readNativeNote(noteName);
      assert.equal(
        findInlineImageNode(
          afterReopen.document.blocks.find((item) => item.id === stdBlockId),
        )?.attrs?.align,
        "center",
      );
      const reopenedBlockBox = await reopenedBlock.boundingBox();
      const reopenedImgBox = await reopenedImg.boundingBox();
      const reopenedDelta = Math.abs(
        reopenedImgBox.x +
          reopenedImgBox.width / 2 -
          (reopenedBlockBox.x + reopenedBlockBox.width / 2),
      );
      assert.ok(
        reopenedDelta < 8,
        `Standard image alignment did not persist visually after reopen (delta=${reopenedDelta.toFixed(1)}px)`,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Image resize width derived from initial width, alignment and drag distance",
    async () => {
      const noteName = "ImageResize.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const resizeBlockId = initial.document.blocks[0].id;
      const blockEl = content.locator(
        `:scope > [data-block-id="${resizeBlockId}"]`,
      );
      const img = blockEl.getByRole("img", {
        name: "Resizable icon",
        exact: true,
      });
      await img.waitFor();

      const initialWidth = (await img.boundingBox()).width;
      assert.ok(
        Math.abs(initialWidth - 180) <= 2,
        `Expected initial width ~180px, got ${initialWidth}`,
      );

      // Default LTR left-aligned image scales 1x with horizontal drag distance.
      const alignment = initial.document.blocks[0].node.attrs.alignment;
      const blockDir = await blockEl.evaluate(
        (element) => getComputedStyle(element).direction,
      );
      let factor = 1;
      if (alignment === "center") {
        factor = 2;
      } else if (alignment === "right" || (!alignment && blockDir === "rtl")) {
        factor = -1;
      }

      const dragDeltaX = 24;
      const expectedWidth = Math.round(initialWidth + factor * dragDeltaX);

      await img.hover();
      const grip = img.locator("..").locator(".resize-grip");
      const gripBox = await grip.boundingBox();
      const startX = gripBox.x + 2;
      const startY = gripBox.y + gripBox.height / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + dragDeltaX, startY, { steps: 6 });
      await page.mouse.up();

      const saved = await workspace.waitForSavedNote(noteName, ({ text }) => {
        const match = text.match(/Resizable icon\|(\d+)/);
        return match && Number(match[1]) !== 180;
      });
      const match = saved.text.match(/Resizable icon\|(\d+)/);
      assert.ok(match, "Expected persisted width in wiki image source");
      const savedWidth = Number(match[1]);
      assert.ok(
        Math.abs(savedWidth - expectedWidth) <= 4,
        `Expected resized width ${expectedWidth}px (±4px) from initial ${initialWidth}px + ${factor}*${dragDeltaX}px, got ${savedWidth}px`,
      );

      await closeTab(noteName);
      const reopened = await openNote(noteName);
      const reopenedImg = reopened.getByRole("img", {
        name: "Resizable icon",
        exact: true,
      });
      await reopenedImg.waitFor();
      assert.ok(
        Math.abs((await reopenedImg.boundingBox()).width - savedWidth) <= 2,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Centered wiki image resize uses 2x factor and preserves alignment across reopen and Undo",
    async () => {
      const noteName = "ImageAlignResize.md";
      const content = await openNote(noteName);
      const initial = await workspace.readNativeNote(noteName);
      const blockId = initial.document.blocks[0].id;
      const blockEl = content.locator(`:scope > [data-block-id="${blockId}"]`);
      const img = blockEl.getByRole("img", {
        name: "Centered resize icon",
        exact: true,
      });
      await img.waitFor();

      await img.hover();
      await img.locator("..").locator(".media-actions .center").click();
      await workspace.waitForSavedNote(noteName, ({ document }) => {
        const blk = document.blocks.find((item) => item.id === blockId);
        return blk?.node.attrs?.alignment === "center";
      });

      const initialWidth = (await img.boundingBox()).width;
      const dragDeltaX = 20;
      const expectedWidth = Math.round(initialWidth + 2 * dragDeltaX);

      await img.hover();
      const grip = img.locator("..").locator(".resize-grip");
      const gripBox = await grip.boundingBox();
      const startX = gripBox.x + 2;
      const startY = gripBox.y + gripBox.height / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + dragDeltaX, startY, { steps: 6 });
      await page.mouse.up();

      const saved = await workspace.waitForSavedNote(noteName, ({ text }) => {
        const match = text.match(/Centered resize icon\|(\d+)/);
        return match && Number(match[1]) !== 180;
      });
      const widthMatch = saved.text.match(/Centered resize icon\|(\d+)/);
      assert.ok(widthMatch);
      const savedWidth = Number(widthMatch[1]);
      assert.ok(
        Math.abs(savedWidth - expectedWidth) <= 4,
        `Expected centered 2x resized width ${expectedWidth}px (±4px), got ${savedWidth}px`,
      );
      assert.equal(
        saved.document.blocks.find((item) => item.id === blockId)?.node.attrs
          ?.alignment,
        "center",
      );

      // Undo reverts resize first (keeping center alignment), then reverts alignment visually.
      await page.keyboard.press("Control+z");
      const afterUndoResize = await workspace.waitForSavedNote(
        noteName,
        ({ text }) => text.includes("Centered resize icon|180"),
      );
      assert.equal(
        afterUndoResize.document.blocks.find((item) => item.id === blockId)
          ?.node.attrs?.alignment,
        "center",
      );
      await page.keyboard.press("Control+z");
      const afterUndoAlign = await workspace.waitForSavedNote(
        noteName,
        ({ document }) =>
          document.blocks.find((item) => item.id === blockId)?.node.attrs
            ?.alignment === null,
      );
      assert.equal(
        afterUndoAlign.document.blocks.find((item) => item.id === blockId)?.node
          .attrs?.alignment,
        null,
      );
      await page.keyboard.press("Control+Shift+z");
      await page.keyboard.press("Control+Shift+z");
      await workspace.waitForSavedNote(
        noteName,
        ({ document, text }) =>
          document.blocks.find((item) => item.id === blockId)?.node.attrs
            ?.alignment === "center" &&
          text.includes(`Centered resize icon|${savedWidth}`),
      );

      // Reopen confirms both centered alignment and resized width persist.
      await closeTab(noteName);
      const reopened = await openNote(noteName);
      const reopenedBlock = reopened.locator(
        `:scope > [data-block-id="${blockId}"]`,
      );
      const reopenedImg = reopenedBlock.getByRole("img", {
        name: "Centered resize icon",
        exact: true,
      });
      await reopenedImg.waitFor();
      const blockBox = await reopenedBlock.boundingBox();
      const imgBox = await reopenedImg.boundingBox();
      assert.ok(Math.abs(imgBox.width - savedWidth) <= 2);
      assert.ok(
        Math.abs(
          imgBox.x + imgBox.width / 2 - (blockBox.x + blockBox.width / 2),
        ) < 8,
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Images render without phantom lines above or below captions and ArrowDown/Enter/Backspace behave cleanly",
    async () => {
      const noteName = "ImageCaptionFlow.md";
      const content = await openNote(noteName);
      const img = content.getByRole("img", {
        name: "Caption flow",
        exact: true,
      });
      await img.waitFor();

      // Paragraph wrapping a standalone image with caption must match the frame
      // bounds vertically (no phantom empty line above image or below caption).
      const metrics = await content.evaluate((el) => {
        const p = el.querySelectorAll(":scope > p")[1];
        const token = p.querySelector(".spark-token");
        const frame = p.querySelector(".media-frame");
        const pr = p.getBoundingClientRect();
        const tr = token.getBoundingClientRect();
        const fr = frame.getBoundingClientRect();
        return {
          extraTop: fr.top - pr.top,
          extraBottom: pr.bottom - fr.bottom,
          tokenExtraHeight: Math.abs(tr.height - fr.height),
        };
      });
      assert.ok(
        Math.abs(metrics.extraTop) <= 1,
        `Unexpected extra space above image: ${metrics.extraTop.toFixed(1)}px`,
      );
      assert.ok(
        Math.abs(metrics.extraBottom) <= 1,
        `Unexpected phantom line below caption: ${metrics.extraBottom.toFixed(1)}px`,
      );
      assert.ok(
        metrics.tokenExtraHeight <= 1,
        `Unexpected token height mismatch: ${metrics.tokenExtraHeight.toFixed(1)}px`,
      );

      // ArrowDown from "Top line" steps once through the image paragraph directly to "Bottom line".
      await content.locator(":scope > p").nth(0).click();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      const activeIndex = await content.evaluate((el) => {
        let node = window.getSelection()?.anchorNode ?? null;
        while (node && node.parentElement !== el) {
          node = node.parentElement;
        }
        return Array.from(el.querySelectorAll(":scope > p")).indexOf(node);
      });
      assert.equal(
        activeIndex,
        2,
        "Expected ArrowDown to reach Bottom line in two steps without landing on a phantom caption line",
      );

      // Pasting a new image in a fresh paragraph creates no phantom line below its caption,
      // and pressing Enter then Backspace removes only the empty paragraph while preserving the image.
      await content.locator(":scope > p").nth(2).click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      const pngBytes = await fs.readFile("resources/icon.png");
      await content.evaluate((editor, bytes) => {
        const file = new File([new Uint8Array(bytes)], "caption-check.png", {
          type: "image/png",
        });
        const data = new DataTransfer();
        data.items.add(file);
        editor.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, Array.from(pngBytes));
      const pastedImg = content.getByRole("img", {
        name: "caption-check.png",
        exact: true,
      });
      await pastedImg.waitFor();

      const pastedMetrics = await content.evaluate((el) => {
        const p = el.querySelectorAll(":scope > p")[3];
        const frame = p.querySelector(".media-frame");
        const pr = p.getBoundingClientRect();
        const fr = frame.getBoundingClientRect();
        return {
          extraTop: fr.top - pr.top,
          extraBottom: pr.bottom - fr.bottom,
        };
      });
      assert.ok(
        Math.abs(pastedMetrics.extraTop) <= 1 &&
          Math.abs(pastedMetrics.extraBottom) <= 1,
        `Pasted image created phantom line(s): top=${pastedMetrics.extraTop.toFixed(1)}px bottom=${pastedMetrics.extraBottom.toFixed(1)}px`,
      );

      await page.keyboard.press("Enter");
      await page.keyboard.press("Backspace");
      assert.equal(
        await pastedImg.count(),
        1,
        "Backspace from trailing empty paragraph must preserve the pasted image",
      );
      await workspace.waitForSavedNote(noteName, ({ text }) =>
        text.includes("caption-check.png"),
      );
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Real legacy Markdown file import converts table to structured v3 table",
    async () => {
      const incomingMarkdown = path.join(workspace.root, "ImportedTable.md");
      await fs.writeFile(
        incomingMarkdown,
        "| Key | Value |\n| --- | --- |\n| Alpha | 10 |",
      );
      await app.evaluate(({ dialog }, markdownPath) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [markdownPath],
        });
      }, incomingMarkdown);
      await page.keyboard.press("Control+k");
      await page
        .getByRole("dialog")
        .getByText("Import Markdown", { exact: true })
        .click();
      const importedContent = editorPage("ImportedTable.md");
      await importedContent.locator("table").waitFor();
      const importedState = await workspace.readNativeNote("ImportedTable.md");
      assert.equal(importedState.document.version, 3);
      assert.equal(importedState.document.blocks[0].type, "table");
      assert.equal(importedState.document.blocks[0].node.type, "table");
    },
    { afterEach: resetScenario },
  );

  await runner.run(
    "Trailing tables and code blocks allow escaping via click below, ArrowDown and Ctrl+Enter, while Read-only blocks trailing GapCursor edits",
    async () => {
      // 1. Table as last block: ArrowDown from last row reaches GapCursor; typing creates paragraph below;
      // Ctrl+Enter from inside the table exits directly into a new paragraph below.
      const tableEditor = await openNote("TrailingTable.md");
      await tableEditor.locator("td", { hasText: "One" }).click();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowDown");
      await tableEditor.locator(".spark-gapcursor").waitFor();
      await page.keyboard.type("Below table");
      await workspace.waitForSavedNote("TrailingTable.md", ({ text }) =>
        text.includes("Below table"),
      );

      await tableEditor.locator("td", { hasText: "Two" }).click();
      await page.keyboard.press("Control+Enter");
      await page.keyboard.type("Inserted via Ctrl+Enter");
      await workspace.waitForSavedNote(
        "TrailingTable.md",
        ({ text }) =>
          text.includes("Inserted via Ctrl+Enter") &&
          text.includes("Below table"),
      );

      // 2. Code block as last block: clicking in empty space below places GapCursor without dirtying,
      // and Enter + typing adds a paragraph below the code block.
      const initialCode = await workspace.readNativeNote("TrailingCode.md");
      const codeEditor = await openNote("TrailingCode.md");
      const codeBlock = codeEditor.locator(":scope > [data-block-id]").last();
      await codeBlock.waitFor();
      const codeBox = await codeBlock.boundingBox();
      await page.mouse.click(
        codeBox.x + codeBox.width / 2,
        codeBox.y + codeBox.height + 36,
      );
      await codeEditor.locator(".spark-gapcursor").waitFor();
      assert.equal(
        (await workspace.readNativeNote("TrailingCode.md")).raw,
        initialCode.raw,
      );
      await page.keyboard.press("Enter");
      await page.keyboard.type("After code block");
      await workspace.waitForSavedNote(
        "TrailingCode.md",
        ({ text }) =>
          text === "```js\nconst value = 42;\n```\n\nAfter code block",
      );

      // 3. Read-only mode: clicking below a trailing formula neither shows GapCursor nor writes to disk.
      const roBefore = await workspace.readNativeNote(
        "ReadOnlyTrailingFormula.md",
      );
      const roEditor = await openNote("ReadOnlyTrailingFormula.md");
      await page
        .locator('.mode-switch button[aria-label="Read-only"]:visible')
        .first()
        .click();
      await workspace.waitForCondition(
        async () =>
          (await roEditor.getAttribute("contenteditable")) === "false",
        "Read-only mode for trailing formula",
      );
      const roBlock = roEditor.locator(":scope > [data-block-id]").last();
      const roBox = await roBlock.boundingBox();
      await page.mouse.click(
        roBox.x + roBox.width / 2,
        roBox.y + roBox.height + 36,
      );
      await page.keyboard.type("Should not insert");
      assert.equal(
        await roEditor.locator(".spark-gapcursor:visible").count(),
        0,
      );
      assert.equal(
        (await workspace.readNativeNote("ReadOnlyTrailingFormula.md")).raw,
        roBefore.raw,
      );
    },
    { afterEach: resetScenario },
  );

  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
