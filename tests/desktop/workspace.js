// Exercise native workspace navigation, folder motion, block drag reorder, scroll restoration, slash arguments, clipboard serialization, daily capture, comments, flashcards, tab-close save and Persian RTL menus.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
  findTextPoint,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-workspace-", {
  vaultName: "Studio",
  preferences: { toolbar: true },
});

const journalSource =
  "Our first paragraph\n\nMoving this one\n\nپاراگراف سوم\n\nLast paragraph";
const notesSource =
  "Start **bold** end\n\nInline $x+1$ and [^a].\n\n[^a]: A reference";
const imageSource = "![[sample.png|Example|50]] Following text";
const colorsSource =
  '| Color |\n| --- |\n| <span style="color:#d03145">red</span> |';
const cardsSource =
  "#flashcards\n\nCapital of France::Paris\n\nCapital of Japan::Tokyo";
const longSource = Array.from(
  { length: 80 },
  (_, index) => "Block " + (index + 1),
).join("\n\n");

await workspace.writeNativeNote("Topics/Motion.md", "Motion");
await workspace.writeNativeNote("Journal.md", journalSource);
await workspace.writeNativeNote("Notes.md", notesSource);
await workspace.writeNativeNote("Clipboard.md", notesSource);
await workspace.writeNativeNote("Image.md", imageSource);
await workspace.writeNativeNote("Colors.md", colorsSource);
await workspace.writeNativeNote("Cards.md", cardsSource);
await workspace.writeNativeNote("Long.md", longSource);
await workspace.writeNativeNote("Empty.md", "");
await workspace.writeNativeNote(
  "Marquee.md",
  "First block\n\n$$\nE = mc^2\n$$\n\nپاراگراف فارسی\n\nFinal block",
);
await fs.copyFile(
  "resources/icon.png",
  path.join(workspace.vault, "sample.png"),
);

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 7000,
});
const runner = createScenarioRunner("workspace");

const title = (name) => page.getByTitle(name, { exact: true }).first();
const editorFor = (name) =>
  page.locator(`.editor:visible[data-note-path="${name}.md"] .spark-page`);

async function open(name) {
  await title(name + ".md").click();
  const surface = editorFor(name);
  await surface.waitFor();
  return surface;
}

const copySelectionFrom = (locator) =>
  locator.evaluate(async (element) => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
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

const afterEach = () => dismissOpenUi(page);

try {
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1230, 810),
  );

  await runner.run(
    "Folder navigation expands with reduced-motion-aware animation and collapses via keyboard",
    async () => {
      const folder = title("Topics");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await folder.click();
      await title("Topics/Motion.md").waitFor();
      assert.equal(await folder.getAttribute("aria-expanded"), "true");
      const children = page.locator(".folder-children").first();
      const animationName = (element) =>
        getComputedStyle(element).animationName;
      assert.equal(await children.evaluate(animationName), "shade-in");

      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(await children.evaluate(animationName), "none");
      await page.emulateMedia({ reducedMotion: "no-preference" });

      await folder.press("Enter");
      await title("Topics/Motion.md").waitFor({ state: "detached" });
      assert.equal(await folder.getAttribute("aria-expanded"), "false");
    },
    { afterEach },
  );

  await runner.run(
    "Dragging a block handle reorders blocks with live preview and preserves block IDs on disk",
    async () => {
      const initial = await workspace.readNativeNote("Journal.md");
      const initialIds = initial.document.blocks.map((block) => block.id);
      const editor = await open("Journal");
      await editor.getByText("Last paragraph", { exact: true }).waitFor();

      const grip = editor.locator(".block-handle").nth(1);
      await grip.hover();
      const gripBox = await grip.boundingBox();
      const targetBox = await editor
        .getByText("پاراگراف سوم", { exact: true })
        .boundingBox();
      await page.mouse.move(
        gripBox.x + gripBox.width / 2,
        gripBox.y + gripBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(gripBox.x + 8, targetBox.y + targetBox.height + 6, {
        steps: 10,
      });
      await page.locator(".reorder-destination").waitFor();
      await page.mouse.up();

      const saved = await workspace.waitForSavedNote(
        "Journal.md",
        ({ text }) =>
          text ===
          "Our first paragraph\n\nپاراگراف سوم\n\nMoving this one\n\nLast paragraph",
      );
      assert.deepEqual(
        saved.document.blocks.map((block) => block.id),
        [initialIds[0], initialIds[2], initialIds[1], initialIds[3]],
      );
    },
    { afterEach },
  );

  await runner.run(
    "Word drag selection, cross-block mixed RTL/LTR copy and long-document scroll restoration work without dirtying files",
    async () => {
      const journalBefore = await workspace.readNativeNote("Journal.md");
      const journal = await open("Journal");
      const firstPara = journal.getByText("Our first paragraph", {
        exact: true,
      });
      const left = await findTextPoint(firstPara, "first", 0.05);
      const right = await findTextPoint(firstPara, "first", 0.98);
      await page.mouse.move(left.x, left.y);
      await page.mouse.down();
      await page.mouse.move(right.x, right.y, { steps: 8 });
      await page.mouse.up();
      assert.equal((await copySelectionFrom(journal)).trim(), "first");

      // Single-block RTL Persian selection copy (pointer drag right-to-left across RTL text).
      const persianPara = journal.getByText("پاراگراف سوم", { exact: true });
      const rtlStart = await findTextPoint(persianPara, "پاراگراف", 0.98);
      const rtlEnd = await findTextPoint(persianPara, "سوم", 0.02);
      await page.mouse.move(rtlStart.x + 4, rtlStart.y);
      await page.mouse.down();
      await page.mouse.move(rtlEnd.x - 4, rtlEnd.y, { steps: 8 });
      await page.mouse.up();
      assert.equal((await copySelectionFrom(journal)).trim(), "پاراگراف سوم");

      // Cross-block mixed RTL/LTR drag selection across "پاراگراف سوم" and "Moving this one".
      // Collapse prior selection first so mousedown starts a fresh range drag (not text drag-and-drop).
      const movingPara = journal.getByText("Moving this one", { exact: true });
      await movingPara.click();
      const ltrEnd = await findTextPoint(movingPara, "one", 0.98);
      await page.mouse.move(rtlStart.x + 4, rtlStart.y);
      await page.mouse.down();
      await page.mouse.move(ltrEnd.x + 4, ltrEnd.y, { steps: 12 });
      await page.mouse.up();
      const mixedCopied = await copySelectionFrom(journal);
      assert.equal(mixedCopied, "پاراگراف سوم\n\nMoving this one");
      assert.equal(
        (await workspace.readNativeNote("Journal.md")).raw,
        journalBefore.raw,
        "Selection and copy on Journal.md must not dirty the file on disk",
      );

      // Cross-block copy and scroll restoration on Long.md without modifying disk bytes.
      const longBefore = await workspace.readNativeNote("Long.md");
      const longEditor = await open("Long");
      const block1 = longEditor.getByText("Block 1", { exact: true });
      const block2 = longEditor.getByText("Block 2", { exact: true });
      await block1.waitFor();
      const b1Start = await findTextPoint(block1, "Block 1", 0.02);
      const b2End = await findTextPoint(block2, "Block 2", 0.98);
      await page.mouse.move(b1Start.x, b1Start.y);
      await page.mouse.down();
      await page.mouse.move(b2End.x, b2End.y, { steps: 10 });
      await page.mouse.up();
      assert.match(await copySelectionFrom(longEditor), /^Block 1\n\nBlock 2$/);

      const scroller = page.locator(
        '.editor:visible[data-note-path="Long.md"] .native-surface',
      );
      await scroller.evaluate((el) => {
        el.scrollTop = 650;
      });
      const scrolledTop = await scroller.evaluate((el) => el.scrollTop);
      assert.ok(scrolledTop > 300);

      await open("Journal");
      await open("Long");
      const restoredTop = await scroller.evaluate((el) => el.scrollTop);
      assert.ok(
        Math.abs(restoredTop - scrolledTop) < 30,
        `Expected scroll restoration near ${scrolledTop}, got ${restoredTop}`,
      );
      const longAfter = await workspace.readNativeNote("Long.md");
      assert.equal(longAfter.raw, longBefore.raw);
    },
    { afterEach },
  );

  await runner.run(
    "Slash /table 3x4, painted table cells, inline images and inline math/footnote clipboard serialization",
    async () => {
      const empty = await open("Empty");
      assert.equal(await page.locator(".toolbar").count(), 1);
      await empty.click();
      await page.keyboard.type("/");
      const slashInput = page.locator(".slash-menu input");
      await slashInput.waitFor();
      await slashInput.fill("table 3x4");
      await page
        .locator(
          '.slash-menu [role="menuitem"][aria-label="Table"][aria-selected="true"]',
        )
        .waitFor();
      await slashInput.press("Enter");
      await empty.locator("table").waitFor();
      assert.equal(await empty.locator("table th").count(), 4);
      assert.equal(await empty.locator("table tr").count(), 3);

      // Painted text inside a table cell retains its color mark across edits.
      const colors = await open("Colors");
      const cell = colors.locator("table td").first();
      await cell.dblclick();
      await page.keyboard.type("green");
      const savedColors = await workspace.waitForSavedNote(
        "Colors.md",
        ({ text }) => /color:#d03145">green<\/span>/.test(text),
      );
      assert.equal(savedColors.document.blocks[0].type, "table");

      // Inline wiki image followed by editable text keeps image intact.
      const image = await open("Image");
      const imagePara = image.locator(":scope > p").first();
      await imagePara.waitFor();
      const textPoint = await findTextPoint(imagePara, "Following text", 0.8);
      await page.mouse.click(textPoint.x, textPoint.y);
      await page.keyboard.press("End");
      await page.keyboard.type("!");
      await workspace.waitForSavedNote(
        "Image.md",
        ({ text }) => text === imageSource + "!",
      );

      // Replacing a bold paragraph and copying inline math + footnote preserves source tokens.
      const notes = await open("Clipboard");
      await notes.locator("strong", { hasText: "bold" }).click();
      await page.keyboard.press("Control+Home");
      await page.keyboard.press("Shift+End");
      await page.keyboard.type("Changed");
      await workspace.waitForSavedNote(
        "Clipboard.md",
        ({ text }) =>
          text === notesSource.replace("Start **bold** end", "Changed"),
      );
      await notes.getByText("Inline", { exact: false }).click();
      await page.keyboard.press("Control+a");
      const copied = await copySelectionFrom(notes);
      assert.match(copied, /\$x\+1\$/);
      assert.match(copied, /\[\^a\]/);
    },
    { afterEach },
  );

  await runner.run(
    "Settings search, Animations toggle, Daily note, Quick capture, Comments and Flashcards",
    async () => {
      await title("Settings").click();
      await page.getByPlaceholder("Find a setting").fill("animation");
      await page.getByRole("switch", { name: "Animations" }).click();
      await page.locator("html[data-motion=off]").waitFor();
      await title("Settings").click();

      // Daily note and quick capture.
      await page.keyboard.press("Control+Shift+d");
      await page
        .locator(".editor:visible .crumb")
        .filter({ hasText: "Daily/" })
        .waitFor();
      await page.keyboard.press("Control+Shift+c");
      await page.locator(".modal input").fill("Captured today");
      await page.keyboard.press("Enter");
      await page
        .locator(".editor:visible .spark-page")
        .getByText("Captured today", { exact: false })
        .first()
        .waitFor();

      // Comments panel persistence and resolution.
      await title("Comments").click();
      await page.getByPlaceholder("Write a comment").fill("Test annotation");
      await page.getByText("Add comment", { exact: true }).click();
      await title("Comments").click();
      await title("Comments").click();
      await page.getByText("Test annotation", { exact: true }).waitFor();
      await page.getByText("Resolve", { exact: true }).click();
      await title("Comments").click();

      // Flashcards panel respects reduced motion and never modifies Cards.md on disk.
      const cardsBefore = await workspace.readNativeNote("Cards.md");
      await title("Flashcards").click();
      await page.getByText("Capital of France", { exact: true }).waitFor();
      await page.getByText("Show answer", { exact: true }).click();
      await page.getByText("Paris", { exact: true }).waitFor();
      assert.equal(
        await page
          .locator(".study-answer")
          .evaluate((answer) => getComputedStyle(answer).animationName),
        "none",
      );
      await page.getByText("Remembered", { exact: true }).click();
      await page.getByText("Capital of Japan", { exact: true }).waitFor();
      assert.equal(await page.locator(".study-answer").count(), 0);
      assert.equal(
        (await workspace.readNativeNote("Cards.md")).raw,
        cardsBefore.raw,
      );
      await title("Flashcards").click();
    },
    { afterEach },
  );

  await runner.run(
    "Rapid typing followed by immediate tab close flushes edits to disk, and workspace state persists across reload",
    async () => {
      const journal = await open("Journal");
      await journal.getByText("Last paragraph", { exact: true }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" saved-on-close");
      // Close the Journal tab immediately before the 500ms autosave debounce fires.
      const journalTab = page
        .locator(".dv-tab")
        .filter({ hasText: "Journal.md" })
        .first();
      await journalTab.click({ button: "middle" });
      await journalTab.waitFor({ state: "detached" });

      await workspace.waitForSavedNote("Journal.md", ({ text }) =>
        text.includes("Last paragraph saved-on-close"),
      );

      // Reopen Journal alongside Notes in split view, reload window, verify split layout and both notes survive.
      await open("Notes");
      await open("Journal");
      await title("Split right").click();
      await page.locator(".editor:visible").nth(1).waitFor();
      await page.keyboard.press("Control+s");

      await page.reload();
      await page.locator(".dv-groupview").nth(1).waitFor();
      await page.locator(".editor:visible").nth(1).waitFor();
      assert.equal(await page.locator(".dv-groupview").count(), 2);
      assert.equal(await page.locator(".editor:visible").count(), 2);

      const visibleNotePaths = await page
        .locator(".editor:visible")
        .evaluateAll((els) =>
          els.map((el) => el.getAttribute("data-note-path")),
        );
      assert.deepEqual(
        visibleNotePaths.slice().sort(),
        ["Journal.md", "Notes.md"],
        "Both split panes must restore Notes.md and Journal.md as active visible editors",
      );

      // Verify split group layout places Notes.md and Journal.md in separate side-by-side panes.
      const groupBoxes = await page
        .locator(".dv-groupview")
        .evaluateAll((els) =>
          els.map((el) => {
            const rect = el.getBoundingClientRect();
            return { x: rect.x, width: rect.width, height: rect.height };
          }),
        );
      assert.equal(groupBoxes.length, 2);
      assert.ok(
        groupBoxes[0].width > 100 &&
          groupBoxes[1].width > 100 &&
          Math.abs(groupBoxes[1].x - groupBoxes[0].x) > 100,
        "Split view panes must restore side-by-side geometry: " +
          JSON.stringify(groupBoxes),
      );

      // Verify persisted document content in both restored split editors matches disk.
      const restoredJournal = editorFor("Journal");
      const restoredNotes = editorFor("Notes");
      await restoredJournal
        .getByText("Last paragraph saved-on-close", { exact: true })
        .waitFor();
      await restoredNotes
        .getByText("Start bold end", { exact: true })
        .waitFor();
      await restoredNotes.locator(".inline-math svg").first().waitFor();

      const diskJournal = await workspace.readNativeNote("Journal.md");
      const diskNotes = await workspace.readNativeNote("Notes.md");
      assert.ok(diskJournal.text.includes("Last paragraph saved-on-close"));
      assert.equal(diskNotes.text, notesSource);
    },
    { afterEach },
  );

  await runner.run(
    "Marquee translucent rectangle selects multiple blocks (including formulas and Persian), copies, deletes with Undo, cancels on Escape, and auto-scrolls long notes",
    async () => {
      const initial = await workspace.readNativeNote("Marquee.md");
      const initialIds = initial.document.blocks.map((block) => block.id);
      const editor = await open("Marquee");
      await editor.locator('.equation[data-tex="E = mc^2"]').waitFor();

      const pageBox = await editor.boundingBox();
      const firstBox = await editor
        .locator(":scope > [data-block-id]")
        .nth(0)
        .boundingBox();
      const thirdBox = await editor
        .locator(":scope > [data-block-id]")
        .nth(2)
        .boundingBox();

      // Drag from the empty right margin across blocks 0..2 (English, Formula, Persian).
      const startX = pageBox.x + pageBox.width - 12;
      const startY = firstBox.y + 4;
      const endX = firstBox.x + 120;
      const endY = thirdBox.y + thirdBox.height - 4;

      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 10 });

      // Translucent selection rectangle and live block previews must be visible during drag.
      const marqueeRect = page.locator(".block-marquee");
      await marqueeRect.waitFor();
      const previewCount = await editor
        .locator(":scope > [data-block-id].block-preview")
        .count();
      assert.equal(previewCount, 3);

      // Escape during drag cancels cleanly without selecting or modifying anything.
      await page.keyboard.press("Escape");
      await marqueeRect.waitFor({ state: "detached" });
      assert.equal(
        await editor.locator(".block-preview, .block-selected").count(),
        0,
      );
      await page.mouse.up();

      // Drag again and release to commit multi-block selection.
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 10 });
      await marqueeRect.waitFor();
      await page.mouse.up();
      await marqueeRect.waitFor({ state: "detached" });
      assert.equal(
        await editor.locator(":scope > [data-block-id].block-selected").count(),
        3,
      );

      // Copying marquee-selected blocks puts exact multi-block text (including formula) on clipboard.
      const copied = await copySelectionFrom(editor);
      assert.equal(copied, "First block\n\n$$\nE = mc^2\n$$\n\nپاراگراف فارسی");

      // Backspace deletes all 3 selected blocks in one step; Undo restores all 4 blocks and IDs.
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote(
        "Marquee.md",
        ({ text }) => text === "Final block",
      );
      await page.keyboard.press("Control+z");
      const restored = await workspace.waitForSavedNote(
        "Marquee.md",
        ({ document }) => document.blocks.length === 4,
      );
      assert.deepEqual(
        restored.document.blocks.map((block) => block.id),
        initialIds,
      );

      // Escape clears an active marquee selection without mutating the document.
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 8 });
      await page.mouse.up();
      assert.equal(
        await editor.locator(":scope > [data-block-id].block-selected").count(),
        3,
      );
      await page.keyboard.press("Escape");
      assert.equal(
        await editor.locator(":scope > [data-block-id].block-selected").count(),
        0,
      );

      // Auto-scroll during marquee drag near bottom edge of Long.md selects scrolled blocks.
      const longEditor = await open("Long");
      await longEditor.getByText("Block 1", { exact: true }).waitFor();
      const scroller = page.locator(
        '.editor:visible[data-note-path="Long.md"] .native-surface',
      );
      await scroller.evaluate((el) => {
        el.scrollTop = 0;
      });
      const scrollerBox = await scroller.boundingBox();
      const longPageBox = await longEditor.boundingBox();
      await page.mouse.move(
        longPageBox.x + longPageBox.width - 12,
        scrollerBox.y + 40,
      );
      await page.mouse.down();
      await page.mouse.move(
        longPageBox.x + 160,
        scrollerBox.y + scrollerBox.height - 8,
        { steps: 10 },
      );
      await workspace.waitForCondition(
        async () =>
          (await scroller.evaluate((el) => el.scrollTop)) > 40 &&
          (await longEditor
            .locator(":scope > [data-block-id].block-preview")
            .count()) >= 10,
        "marquee edge auto-scroll on Long.md",
      );
      await page.mouse.up();
      const selectedLongCount = await longEditor
        .locator(":scope > [data-block-id].block-selected")
        .count();
      assert.ok(
        selectedLongCount >= 10,
        `Expected marquee auto-scroll to select many blocks, got ${selectedLongCount}`,
      );
      await page.keyboard.press("Escape");
      // Return to Journal.md for the final RTL UI scenario.
      await open("Journal");
    },
    { afterEach },
  );

  await runner.run(
    "Switching to Persian UI switches main direction to RTL and opens RTL Format submenu",
    async () => {
      await title("Settings").click();
      await page
        .getByRole("button", { name: "Languages", exact: true })
        .click();
      await page
        .getByLabel("Interface language", { exact: true })
        .selectOption("fa");
      await page.locator("main[dir=rtl]").waitFor();
      await title("تنظیمات").click();

      const journal = editorFor("Journal");
      await journal
        .getByText("Last paragraph saved-on-close", { exact: true })
        .click({ button: "right" });
      await page
        .getByRole("menuitem", { name: "قالب‌بندی", exact: true })
        .hover();
      await page
        .getByRole("menu", { name: "قالب‌بندی", exact: true })
        .waitFor();
      assert.equal(
        await page.locator('.action-popover[dir="rtl"] .action-list').count(),
        2,
      );
      await page.keyboard.press("Escape");
    },
    { afterEach },
  );

  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
