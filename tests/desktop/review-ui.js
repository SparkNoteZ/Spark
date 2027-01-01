// Exercise native workspace review regressions using disposable profiles and synthetic notes.
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { parseDocument, project } from "../../src/core/document.js";
import { digest } from "../../src/main/files.js";
import {
  clickAndWaitForCheckboxState,
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
  nativeDiskPath,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-review-ui-", {
  preferences: { showAllFiles: true },
});
const invalidProfile = path.join(workspace.root, "invalid");
await fs.mkdir(invalidProfile);
await fs.mkdir(path.join(workspace.vault, "Folder"));
await fs.writeFile(path.join(invalidProfile, "preferences.json"), "{");

const databaseFixture = {
  columns: [{ name: "Tags", type: "multiple", options: ["Alpha", "Beta"] }],
  rows: [{ Tags: ["Alpha", "Beta"] }],
};
const hostMarkdown =
  "Before ![[Child]] after\n\n[reference][id]\n\n[id]: Other.md\n\n-  [ ] first\n- [ ] second\n\n1. [ ] third";

const importedRefsMarkdown = [
  "Imported [Spec link][spec] and text.[^fn1]",
  "Unrelated editable line",
  "[spec]: Other.md",
  "[^fn1]: Imported footnote body.",
].join("\n\n");

const initialNotes = {
  "Host.md": hostMarkdown,
  "Child.md":
    "StartChild\n\n~~~spark-db\n" +
    JSON.stringify(databaseFixture) +
    "\n~~~\n\nEndChild",
  "Other.md": "---\nstatus: old\n---\n\nFindme",
  "Folder/Other.md": "Findme",
  "Moving.md": "[read](./Other.md#part)",
  "Dragged.md": "#Research/Reading\n\nOriginal note",
  "Folder/Rename me.md": "Preserve **this**\r\n",
  "Link.md": "[[Folder/Rename me.md]]",
  "Conflict.md": "Base text",
  "HistoryCheck.md": "History base",
  "Last.md": "before",
  "Many.md": "repeated-match\n".repeat(501),
  "Table.md": "::: {dir=rtl}\n| A | B |\n| --- | --- |\n| one | two |\n:::",
  "Query.md":
    '~~~spark-query\n{"columns":[{"name":"status","type":"text"}]}\n~~~',
};

for (const [notePath, markdown] of Object.entries(initialNotes)) {
  await workspace.writeNativeNote(notePath, markdown);
}

// Copy the frozen baseline-36876dd native v3 fixture verbatim without calling importDocument.
const frozenFixturePath = path.resolve(
  "tests/fixtures/native-v3-refs.md.spark",
);
const frozenFixtureRaw = await fs.readFile(frozenFixturePath, "utf8");
const frozenFixtureDoc = parseDocument(frozenFixtureRaw);
const frozenFixtureMarkdown = project(frozenFixtureDoc);
for (const frozenCopy of [
  "NativeRefsSibling.md",
  "NativeRefsSamePara.md",
  "NativeRefsDom.md",
]) {
  await fs.copyFile(
    frozenFixturePath,
    nativeDiskPath(workspace.vault, frozenCopy),
  );
}

await fs.writeFile(path.join(workspace.vault, "archive.zip"), "fixture");

const initialFolderOther = await workspace.readNativeNote("Folder/Other.md");
const initialRenameRaw = (await workspace.readNativeNote("Folder/Rename me.md"))
  .raw;
const initialLinkDoc = (await workspace.readNativeNote("Link.md")).document;

let { app, page, errors } = await workspace.launchApp({
  viewport: { width: 1280, height: 900 },
  defaultTimeout: 9000,
});

const runner = createScenarioRunner("review-ui");

const title = (name) => page.getByTitle(name, { exact: true }).first();
const content = page.locator(".editor:visible .spark-page");

function editorFor(noteName) {
  return page.locator(
    `.editor[data-note-path="${noteName}"] .spark-page:visible`,
  );
}

async function closeTab(noteName) {
  const tab = page.locator(".dv-tab").filter({ hasText: noteName });
  if (await tab.count()) {
    await tab.first().click({ button: "middle" });
    await tab.first().waitFor({ state: "detached" });
  }
}

async function ensureFilesOpen() {
  if (!(await page.getByPlaceholder("Filter files").isVisible())) {
    await title("Files").click();
    await page.getByPlaceholder("Filter files").waitFor();
  }
}

async function resetDialogs() {
  await dismissOpenUi(page);
  const closePreview = page.getByRole("button", {
    name: "Close preview",
    exact: true,
  });
  if (await closePreview.count()) {
    await closePreview
      .first()
      .click()
      .catch(() => {});
  }
  const closeSurface = page.locator(".fixed-panel.surface .fixed-title button");
  if (await closeSurface.count()) {
    await closeSurface
      .first()
      .click()
      .catch(() => {});
  }
}

try {
  async function setDefaultDialogs() {
    await app.evaluate(
      ({ dialog }, { root, invalid }) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [invalid],
        });
        dialog.showSaveDialog = async (_, options) => ({
          canceled: false,
          filePath: root + "/" + options.defaultPath,
        });
      },
      { root: workspace.root, invalid: invalidProfile },
    );
  }
  await setDefaultDialogs();

  await runner.run(
    "Embedded database read-only controls and task toggles in Host.md",
    async () => {
      await title("Host.md").click();
      const hostContent = editorFor("Host.md");
      await hostContent.locator(".embedded .database select").waitFor();
      assert.ok(
        await hostContent.locator(".embedded .database select").isDisabled(),
      );
      assert.ok(
        await hostContent
          .locator(".embedded .database button")
          .first()
          .isDisabled(),
      );

      const tasks = hostContent.locator(".task-toggle");
      await tasks.first().check();
      await tasks.nth(2).check();
      await page.keyboard.press("Control+s");
      const savedHost = await workspace.waitForSavedNote(
        "Host.md",
        ({ text }) => text.includes("[x] first") && text.includes("[x] third"),
      );
      assert.equal(savedHost.document.version, 3);
      assert.match(savedHost.text, /- \[x\] first\n- \[ \] second/);
      assert.match(savedHost.text, /1\. \[x\] third/);
      assert.ok(savedHost.text.includes("Before ![[Child]] after"));
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Reference-style link rendering in Host.md",
    async () => {
      await title("Host.md").click();
      const hostContent = editorFor("Host.md");
      await hostContent.waitFor();
      assert.equal(
        await hostContent
          .locator("a[data-destination]")
          .first()
          .getAttribute("data-destination", { timeout: 3000 }),
        "Other.md",
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Comment draft persistence across note switches",
    async () => {
      await title("Host.md").click();
      await title("Comments").click();
      const draft = page.getByPlaceholder("Write a comment");
      await draft.fill("unfinished");
      await title("Other.md").click();
      assert.equal(await draft.inputValue(), "");
      await title("Host.md").click();
      assert.equal(await draft.inputValue(), "unfinished");
      await title("Comments").click();
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Persian keyboard shortcut fallback and modal focus trap",
    async () => {
      await page.evaluate(() =>
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ن",
            code: "KeyK",
            ctrlKey: true,
          }),
        ),
      );
      await page.locator("dialog[open] .modal input").waitFor();
      await page.keyboard.press("Shift+Tab");
      assert.ok(
        await page.evaluate(
          () => !document.activeElement.closest(".workspace"),
        ),
      );
      await page.keyboard.press("Escape");
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Local history restore writes updated content to native storage",
    async () => {
      await title("Host.md").click();
      const hostContent = editorFor("Host.md");
      await title("History").click();
      const history = page.locator(".history-dialog");
      await history.locator("nav button").first().waitFor();
      assert.doesNotMatch(await history.innerText(), /[0-9a-f]{8}-[0-9a-f]{4}/);
      await history.getByText("Compare with current").click();
      await history.getByText("Restore revision").click();
      await page
        .locator(".modal textarea")
        .fill(hostMarkdown + "\n\nRestored revision");
      await page.locator(".modal button.primary").click();
      await hostContent.getByText("Restored revision").waitFor();
      await workspace.waitForSavedNote("Host.md", ({ text }) =>
        text.includes("Restored revision"),
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Export page clamping and Word DOCX export with embedded database",
    async () => {
      await setDefaultDialogs();
      await title("Host.md").click();
      await page.getByRole("button", { name: "Export", exact: true }).click();
      const exportPanel = page.locator(".export");
      const pageJump = exportPanel.getByRole("button", { name: / page(s)?$/ });
      await pageJump.click();
      await exportPanel
        .getByRole("spinbutton", { name: "Page", exact: true })
        .fill("99");
      await exportPanel
        .getByRole("button", { name: "Go", exact: true })
        .click();
      await pageJump.click();
      assert.equal(
        await exportPanel
          .getByRole("spinbutton", { name: "Page", exact: true })
          .inputValue(),
        "1",
      );
      await page.keyboard.press("Escape");
      await exportPanel
        .getByRole("button", { name: "Export files", exact: true })
        .click();
      await exportPanel
        .getByRole("checkbox", { name: "PDF", exact: true })
        .uncheck();
      await exportPanel
        .getByRole("checkbox", { name: "Word", exact: true })
        .check();
      await exportPanel
        .getByRole("button", { name: "Save 1 file", exact: true })
        .click();
      const docxPath = path.join(workspace.root, "Host.docx");
      await workspace.waitForCondition(
        () => fs.stat(docxPath).catch(() => null),
        "Host.docx export file",
        10000,
      );
      const zip = await JSZip.loadAsync(await fs.readFile(docxPath));
      const xml = await zip.file("word/document.xml").async("string");
      assert.match(
        xml,
        /Before[\s\S]*StartChild[\s\S]*Alpha, Beta[\s\S]*EndChild[\s\S]*after/,
      );
      await exportPanel
        .getByRole("button", { name: "Close preview", exact: true })
        .click();
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "RTL native table rendering and unsupported attachment viewer",
    async () => {
      await title("Table.md").click();
      const tableNode = editorFor("Table.md").locator(
        '[data-block-type="table"][dir="rtl"]',
      );
      await tableNode.waitFor();
      assert.equal(
        await tableNode.evaluate(
          (element) => getComputedStyle(element).direction,
        ),
        "rtl",
      );
      await title("archive.zip").click();
      await page.getByText("Preview unavailable for this file type.").waitFor();
      await page.locator(".surface .fixed-title button").click();
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "File filter, vault search, truncation, regex, saved search and tree persistence",
    async () => {
      const filter = page.getByPlaceholder("Filter files");
      await filter.fill("Other");
      assert.deepEqual(await page.locator(".file-location").allTextContents(), [
        "Folder",
        "/",
      ]);
      await filter.fill("");

      await title("Search").click();
      const query = page.getByPlaceholder("Find in vault");
      await query.fill("absent-result");
      await page.getByText("Searching…", { exact: true }).waitFor();
      await page.getByText("No results", { exact: true }).waitFor();
      await query.fill("repeated-match");
      await page.getByText("Showing the first 500 results").waitFor();
      assert.equal(await page.locator(".result").count(), 500);
      await query.fill("Find.e");
      await page.getByText(".*", { exact: true }).click();
      await page.getByPlaceholder("Path / .md").fill("Folder");
      await page.locator(".result").waitFor();
      await title("Save search").click();
      await title("Files").click();
      await title("Search").click();
      assert.equal(await query.inputValue(), "Find.e");
      await query.fill("[");
      await page.locator(".sidebar [role=alert]").waitFor();
      assert.equal(await page.locator(".result").count(), 0);
      await title("Bookmarks").click();
      await page
        .locator(".sidebar button")
        .filter({ hasText: "Find.e" })
        .click();
      await page.locator(".result").waitFor();
      assert.equal(
        await page.getByPlaceholder("Path / .md").inputValue(),
        "Folder",
      );

      await title("Files").click();
      await title("Folder").focus();
      const folder = title("Folder");
      if ((await folder.getAttribute("aria-expanded")) === "false") {
        await folder.press("ArrowRight");
      }
      await folder.press("ArrowRight");
      assert.match(
        await page.locator(":focus").getAttribute("title"),
        /^Folder\//,
      );
      await title("Tags").click();
      await title("Files").click();
      assert.equal(await folder.getAttribute("aria-expanded"), "true");
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Graph open, Local toggle and Escape dismissal",
    async () => {
      await page.keyboard.press("Control+g");
      await page.locator(".graph-canvas canvas").waitFor();
      await clickAndWaitForCheckboxState(
        page.getByLabel("Local", { exact: true }),
        true,
      );
      await page.keyboard.press("Escape");
      await page.locator(".graph-canvas canvas").waitFor({ state: "detached" });
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Scoped vault search-and-replace preserves JSON v3, document ID and sibling notes",
    async () => {
      await page.keyboard.press("Control+Shift+h");
      await page.getByPlaceholder("Find", { exact: true }).fill("Findme");
      await page.getByPlaceholder("Replace with").fill("Find me");
      await page.getByPlaceholder("Only in…").fill("path:Folder");
      await page.getByRole("button", { name: "Preview replacements" }).click();
      await page.getByText("1 replacement", { exact: true }).waitFor();
      await page
        .getByRole("button", { name: "Replace all", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Replace all", exact: true })
        .click();
      await page.getByText("Replacements saved", { exact: true }).waitFor();

      const updatedFolderOther =
        await workspace.readNativeNote("Folder/Other.md");
      assert.equal(updatedFolderOther.document.version, 3);
      assert.equal(
        updatedFolderOther.document.id,
        initialFolderOther.document.id,
      );
      assert.equal(updatedFolderOther.text, "Find me");
      assert.match(
        (await workspace.readNativeNote("Other.md")).text,
        /Findme$/,
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Structured Vault query rejects stale revision edits",
    async () => {
      await ensureFilesOpen();
      await title("Query.md").click();
      const cell = editorFor("Query.md")
        .locator(".database tr")
        .filter({ hasText: /^Other\.md/ })
        .locator("input");
      await cell.fill("stale");
      await workspace.writeNativeNote(
        "Other.md",
        "---\nstatus: external\n---\n",
      );
      await cell.press("Tab");
      await page.getByText("File changed. Reload the table.").waitFor();
      assert.match(
        (await workspace.readNativeNote("Other.md")).text,
        /external/,
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Open-note save conflict Keep both preserves external disk copy and local v3 copy",
    async () => {
      await ensureFilesOpen();
      await title("Conflict.md").click();
      const conflictContent = editorFor("Conflict.md");
      await conflictContent.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" local");
      await workspace.writeNativeNote("Conflict.md", "External version");
      await page
        .getByRole("button", { name: "Keep both", exact: true })
        .click();
      await workspace.waitForSavedNote(
        "Conflict.md",
        ({ text }) => text === "External version",
      );
      const localConflictCopy = (await fs.readdir(workspace.vault)).find(
        (name) => name.startsWith("Conflict-local-"),
      );
      assert.ok(
        localConflictCopy,
        "Keep both must create a local copy on disk",
      );
      const localCopyDoc = parseDocument(
        await fs.readFile(
          path.join(workspace.vault, localConflictCopy),
          "utf8",
        ),
      );
      assert.equal(localCopyDoc.version, 3);
      assert.equal(project(localCopyDoc), "Base text local");
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Invalid profile rejection and live Flashcards re-indexing",
    async () => {
      await setDefaultDialogs();
      const rejected = await page.evaluate(async () => {
        try {
          await window.spark.profile();
          return false;
        } catch {
          return !(await window.spark.init()).profile;
        }
      });
      assert.equal(rejected, true);

      await title("Flashcards").click();
      await page.getByText(/No cards due/).waitFor();
      await workspace.writeNativeNote(
        "NewCards.md",
        "#flashcards\n\nSky::Blue",
      );
      await page.getByText("Sky", { exact: true }).waitFor();
      await title("Files").click();
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Rename validation, link update, CRLF byte preservation, clipboard actions and subfolder creation",
    async () => {
      await ensureFilesOpen();
      const dialogInput = page.locator("dialog input");
      const action = (name) =>
        page.getByRole("menuitem", { name, exact: true });
      if ((await title("Folder").getAttribute("aria-expanded")) === "false") {
        await title("Folder").click();
      }
      await title("Folder/Rename me.md").click({ button: "right" });
      await action("Rename").click();
      const renameInput = page.locator(".file-rename-input");
      await renameInput.waitFor();
      assert.equal(await renameInput.inputValue(), "Rename me");
      await renameInput.fill("Other/Wrong");
      await renameInput.press("Enter");
      await page.getByText("Enter a single file or folder name.").waitFor();

      await title("Folder/Rename me.md").click({ button: "right" });
      await action("Rename").click();
      await renameInput.waitFor();
      await renameInput.fill("Renamed");
      await renameInput.press("Enter");
      await page
        .getByRole("button", { name: "Update links", exact: true })
        .click();
      await title("Folder/Renamed.md").waitFor();

      const renamedNote = await workspace.readNativeNote("Folder/Renamed.md");
      assert.equal(renamedNote.raw, initialRenameRaw);
      assert.equal(renamedNote.text, "Preserve **this**\r\n");

      const updatedLink = await workspace.waitForSavedNote(
        "Link.md",
        ({ text }) => text === "[[Folder/Renamed.md]]",
      );
      assert.equal(updatedLink.document.version, 3);
      assert.equal(updatedLink.document.id, initialLinkDoc.id);

      await page.evaluate(() => {
        navigator.clipboard.writeText = async (text) => {
          window.copiedFileText = text;
        };
      });
      await title("Folder/Renamed.md").click({ button: "right" });
      await action("Copy relative path").click();
      await page.waitForFunction(
        () => window.copiedFileText === "Folder/Renamed.md",
      );
      await title("Folder/Renamed.md").click({ button: "right" });
      await action("Copy link").click();
      await page.waitForFunction(
        () => window.copiedFileText === "[[/Folder/Renamed.md]]",
      );
      await title("Folder").click({ button: "right" });
      await action("New folder inside").click();
      const createInput = page.locator(".file-create-input");
      await createInput.waitFor();
      assert.equal(await page.locator("dialog[open]").count(), 0);
      assert.equal(await createInput.inputValue(), "");
      await createInput.fill("Bad/Path");
      await createInput.press("Enter");
      await page.getByText("Enter a single file or folder name.").waitFor();

      await title("Folder").click({ button: "right" });
      await action("New folder inside").click();
      await createInput.waitFor();
      await createInput.fill("Subfolder");
      await createInput.press("Enter");
      await title("Folder/Subfolder").waitFor();

      // Clicking a folder targets it so the Files header New note button creates inline inside it.
      await title("Folder/Subfolder").click();
      await page
        .locator(".explorer-header")
        .getByTitle("New note", { exact: true })
        .click();
      await createInput.waitFor();
      await createInput.fill("InlineInside");
      await createInput.press("Enter");
      await title("Folder/Subfolder/InlineInside.md").waitFor();

      // Clicking empty space in the file tree resets the target back to vault root.
      await page.locator(".file-tree").click({ position: { x: 20, y: 360 } });
      await page
        .locator(".explorer-header")
        .getByTitle("New note", { exact: true })
        .click();
      await createInput.waitFor();
      await createInput.press("Escape");
      assert.equal(await createInput.count(), 0);

      // Ctrl+N shortcut is removed and opens neither a modal nor an inline input.
      await page.keyboard.press("Control+n");
      assert.equal(await page.locator("dialog[open]").count(), 0);
      assert.equal(await createInput.count(), 0);
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Drag to Bookmarks, drag move to folder, nested bookmark groups and tag filtering",
    async () => {
      await ensureFilesOpen();
      const dialogInput = page.locator("dialog input");
      await title("Dragged.md").dragTo(title("Bookmarks"), { steps: 10 });
      await page
        .locator(".bookmark-row")
        .getByTitle("Dragged.md", { exact: true })
        .waitFor();
      await title("Files").click();
      await page.getByPlaceholder("Filter files").waitFor();
      // Wait past the 170ms sidebar enter-side slide animation before dragging.
      await page.waitForTimeout(200);
      await title("Dragged.md").dragTo(title("Folder"), { steps: 2 });
      await page
        .getByRole("button", { name: "Update links", exact: true })
        .click();
      try {
        await title("Folder/Dragged.md").waitFor();
      } catch (error) {
        const treePaths = await page
          .locator(".file-tree [data-path]")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-path")));
        const toast = await page
          .locator(".toast")
          .textContent()
          .catch(() => "");
        const folderDisk = await fs
          .readdir(path.join(workspace.vault, "Folder"))
          .catch(() => []);
        throw new Error(
          `${error.message}\n[diag] treePaths=${JSON.stringify(treePaths)} folderDisk=${JSON.stringify(folderDisk)} toast=${JSON.stringify(toast)}`,
        );
      }
      const movedDragged = await workspace.readNativeNote("Folder/Dragged.md");
      assert.equal(movedDragged.text, "#Research/Reading\n\nOriginal note");

      await title("Bookmarks").click();
      await page.getByTitle("New bookmark group", { exact: true }).click();
      await dialogInput.fill("Projects");
      await dialogInput.press("Enter");
      await title("Folder/Dragged.md").dragTo(
        page.getByRole("button", { name: "Projects", exact: true }),
        { steps: 10 },
      );
      await page
        .locator(".bookmark-children")
        .getByTitle("Folder/Dragged.md", { exact: true })
        .waitFor();
      await page.getByTitle("New bookmark group", { exact: true }).click();
      await dialogInput.fill("Library");
      await dialogInput.press("Enter");
      await page
        .getByRole("button", { name: "Projects", exact: true })
        .dragTo(page.getByRole("button", { name: "Library", exact: true }), {
          steps: 10,
        });
      await page
        .locator(".bookmark-children")
        .getByRole("button", { name: "Projects", exact: true })
        .waitFor();
      await title("Tags").click();
      await title("#research").click();
      await page
        .locator(".search-group")
        .getByTitle("Folder/Dragged.md")
        .waitFor();
      await title("Files").click();
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Move to folder updates outgoing relative link and external unlink updates index",
    async () => {
      await ensureFilesOpen();
      const dialogInput = page.locator("dialog input");
      const action = (name) =>
        page.getByRole("menuitem", { name, exact: true });
      await title("Moving.md").click({ button: "right" });
      await action("Move to folder").click();
      await dialogInput.fill("Folder");
      await dialogInput.press("Enter");
      await page
        .getByRole("button", { name: "Update links", exact: true })
        .click();
      const movedTab = page.locator(".dv-tab").filter({ hasText: "Moving.md" });
      await movedTab.waitFor();
      const movedNote = await workspace.waitForSavedNote(
        "Folder/Moving.md",
        ({ text }) => text === "[read](/Other.md#part)",
      );
      assert.equal(movedNote.document.version, 3);

      await movedTab.click({ button: "middle" });
      await movedTab.waitFor({ state: "detached" });
      await fs.unlink(nativeDiskPath(workspace.vault, "Folder/Moving.md"));
      await page.waitForFunction(
        async () =>
          !(await window.spark.init()).snapshot.entries.some(
            (entry) => entry.name === "Folder/Moving.md",
          ),
      );
    },
    { afterEach: resetDialogs },
  );

  // Freshly imported Markdown reference link & footnote regression scenarios
  // (sibling-paragraph edit, same-paragraph edit, and independent DOM checks).
  const incomingSiblingPath = path.join(
    workspace.root,
    "ImportedRefsSibling.md",
  );
  const exportedSiblingPath = path.join(
    workspace.root,
    "ImportedRefsSibling-exported.md",
  );
  const incomingSameParaPath = path.join(
    workspace.root,
    "ImportedRefsSamePara.md",
  );
  const exportedSameParaPath = path.join(
    workspace.root,
    "ImportedRefsSamePara-exported.md",
  );
  await fs.writeFile(incomingSiblingPath, importedRefsMarkdown);
  await fs.writeFile(incomingSameParaPath, importedRefsMarkdown);

  await runner.run(
    "Freshly imported Markdown reference link and footnote: sibling-paragraph edit, reopen and export",
    async () => {
      await app.evaluate(
        ({ dialog }, paths) => {
          dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: [paths.incoming],
          });
          dialog.showSaveDialog = async () => ({
            canceled: false,
            filePath: paths.exported,
          });
        },
        { incoming: incomingSiblingPath, exported: exportedSiblingPath },
      );

      await page.keyboard.press("Control+k");
      await page
        .getByRole("dialog")
        .getByText("Import Markdown", { exact: true })
        .click();
      const importedContent = editorFor("ImportedRefsSibling.md");
      await importedContent.waitFor();

      await importedContent.locator(":scope > p").nth(1).click();
      await page.keyboard.press("End");
      await page.keyboard.insertText(" updated");
      const expectedText = importedRefsMarkdown.replace(
        "Unrelated editable line",
        "Unrelated editable line updated",
      );
      const saved = await workspace.waitForSavedNote(
        "ImportedRefsSibling.md",
        ({ text }) => text.includes("Unrelated editable line updated"),
      );
      assert.equal(saved.document.version, 3);
      assert.equal(saved.text, expectedText);

      await closeTab("ImportedRefsSibling.md");
      await ensureFilesOpen();
      await title("ImportedRefsSibling.md").click();
      await importedContent.waitFor();
      assert.equal(
        (await workspace.readNativeNote("ImportedRefsSibling.md")).text,
        expectedText,
      );

      await page.keyboard.press("Control+k");
      await page
        .getByRole("dialog")
        .getByText("Export Markdown", { exact: true })
        .click();
      await workspace.waitForCondition(
        () => fs.stat(exportedSiblingPath).catch(() => null),
        "ImportedRefsSibling-exported.md",
      );
      assert.equal(
        await fs.readFile(exportedSiblingPath, "utf8"),
        expectedText,
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Freshly imported Markdown reference link and footnote: same-paragraph edit, reopen and export",
    async () => {
      await app.evaluate(
        ({ dialog }, paths) => {
          dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: [paths.incoming],
          });
          dialog.showSaveDialog = async () => ({
            canceled: false,
            filePath: paths.exported,
          });
        },
        { incoming: incomingSameParaPath, exported: exportedSameParaPath },
      );

      await page.keyboard.press("Control+k");
      await page
        .getByRole("dialog")
        .getByText("Import Markdown", { exact: true })
        .click();
      const importedContent = editorFor("ImportedRefsSamePara.md");
      await importedContent.waitFor();

      await importedContent.locator(":scope > p").first().click();
      await page.keyboard.press("Control+Home");
      await page.keyboard.insertText("Edited: ");
      const expectedText = "Edited: " + importedRefsMarkdown;
      const saved = await workspace.waitForSavedNote(
        "ImportedRefsSamePara.md",
        ({ text }) => text.includes("Edited: "),
      );
      assert.equal(saved.document.version, 3);
      assert.equal(
        saved.text,
        expectedText,
        "Same-paragraph edit on freshly imported note must preserve [Spec link][spec] and [^fn1] without escaping",
      );

      await closeTab("ImportedRefsSamePara.md");
      await ensureFilesOpen();
      await title("ImportedRefsSamePara.md").click();
      await importedContent.waitFor();
      assert.equal(
        (await workspace.readNativeNote("ImportedRefsSamePara.md")).text,
        expectedText,
      );

      await page.keyboard.press("Control+k");
      await page
        .getByRole("dialog")
        .getByText("Export Markdown", { exact: true })
        .click();
      await workspace.waitForCondition(
        () => fs.stat(exportedSameParaPath).catch(() => null),
        "ImportedRefsSamePara-exported.md",
      );
      assert.equal(
        await fs.readFile(exportedSameParaPath, "utf8"),
        expectedText,
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Freshly imported Markdown reference link renders interactive a[data-destination]",
    async () => {
      await ensureFilesOpen();
      await title("ImportedRefsSibling.md").click();
      const importedContent = editorFor("ImportedRefsSibling.md");
      await importedContent.waitFor();
      const firstPara = importedContent.locator(":scope > p").first();
      assert.equal(
        await firstPara
          .locator("a[data-destination]")
          .first()
          .getAttribute("data-destination", { timeout: 2500 }),
        "Other.md",
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Freshly imported Markdown footnote reference renders sup[data-foot]",
    async () => {
      await ensureFilesOpen();
      await title("ImportedRefsSibling.md").click();
      const importedContent = editorFor("ImportedRefsSibling.md");
      await importedContent.waitFor();
      const firstPara = importedContent.locator(":scope > p").first();
      await firstPara
        .locator("sup[data-foot]")
        .first()
        .waitFor({ timeout: 2500 });
    },
    { afterEach: resetDialogs },
  );

  // Frozen native v3 fixture (committed from baseline 36876dd) compatibility scenarios.
  const exportedFrozenSiblingPath = path.join(
    workspace.root,
    "NativeRefsSibling-exported.md",
  );
  const exportedFrozenSameParaPath = path.join(
    workspace.root,
    "NativeRefsSamePara-exported.md",
  );

  await runner.run(
    "Frozen v3 fixture (36876dd) reference link and footnote: sibling-paragraph edit, reopen and export",
    async () => {
      await app.evaluate(({ dialog }, exportedPath) => {
        dialog.showSaveDialog = async () => ({
          canceled: false,
          filePath: exportedPath,
        });
      }, exportedFrozenSiblingPath);

      await ensureFilesOpen();
      await title("NativeRefsSibling.md").click();
      const nativeContent = editorFor("NativeRefsSibling.md");
      await nativeContent.waitFor();

      await nativeContent.locator(":scope > p").nth(1).click();
      await page.keyboard.press("End");
      await page.keyboard.insertText(" edited");
      const expectedText = frozenFixtureMarkdown.replace(
        "Sibling paragraph",
        "Sibling paragraph edited",
      );
      const saved = await workspace.waitForSavedNote(
        "NativeRefsSibling.md",
        ({ text }) => text.includes("Sibling paragraph edited"),
      );
      assert.equal(saved.document.version, 3);
      assert.equal(saved.document.id, frozenFixtureDoc.id);
      assert.deepEqual(
        saved.document.blocks.map((block) => block.id),
        frozenFixtureDoc.blocks.map((block) => block.id),
      );
      assert.equal(saved.text, expectedText);

      await closeTab("NativeRefsSibling.md");
      await ensureFilesOpen();
      await title("NativeRefsSibling.md").click();
      await nativeContent.waitFor();
      assert.equal(
        (await workspace.readNativeNote("NativeRefsSibling.md")).text,
        expectedText,
      );

      await page.keyboard.press("Control+k");
      await page
        .getByRole("dialog")
        .getByText("Export Markdown", { exact: true })
        .click();
      await workspace.waitForCondition(
        () => fs.stat(exportedFrozenSiblingPath).catch(() => null),
        "NativeRefsSibling-exported.md",
      );
      assert.equal(
        await fs.readFile(exportedFrozenSiblingPath, "utf8"),
        expectedText,
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Frozen v3 fixture (36876dd) reference link and footnote: same-paragraph edit, reopen and export",
    async () => {
      await app.evaluate(({ dialog }, exportedPath) => {
        dialog.showSaveDialog = async () => ({
          canceled: false,
          filePath: exportedPath,
        });
      }, exportedFrozenSameParaPath);

      await ensureFilesOpen();
      await title("NativeRefsSamePara.md").click();
      const nativeContent = editorFor("NativeRefsSamePara.md");
      await nativeContent.waitFor();

      await nativeContent.locator(":scope > p").first().click();
      await page.keyboard.press("Control+Home");
      await page.keyboard.insertText("Edited: ");
      const expectedText = "Edited: " + frozenFixtureMarkdown;
      const saved = await workspace.waitForSavedNote(
        "NativeRefsSamePara.md",
        ({ text }) => text.includes("Edited: "),
      );
      assert.equal(saved.document.version, 3);
      assert.equal(saved.document.id, frozenFixtureDoc.id);
      assert.equal(
        saved.text,
        expectedText,
        "Same-paragraph edit on frozen v3 fixture must preserve [Native link][nid] and [^n1] without escaping",
      );

      await closeTab("NativeRefsSamePara.md");
      await ensureFilesOpen();
      await title("NativeRefsSamePara.md").click();
      await nativeContent.waitFor();
      assert.equal(
        (await workspace.readNativeNote("NativeRefsSamePara.md")).text,
        expectedText,
      );

      await page.keyboard.press("Control+k");
      await page
        .getByRole("dialog")
        .getByText("Export Markdown", { exact: true })
        .click();
      await workspace.waitForCondition(
        () => fs.stat(exportedFrozenSameParaPath).catch(() => null),
        "NativeRefsSamePara-exported.md",
      );
      assert.equal(
        await fs.readFile(exportedFrozenSameParaPath, "utf8"),
        expectedText,
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Frozen v3 fixture (36876dd) reference link renders interactive a[data-destination]",
    async () => {
      await ensureFilesOpen();
      await title("NativeRefsDom.md").click();
      const nativeContent = editorFor("NativeRefsDom.md");
      await nativeContent.waitFor();
      const firstPara = nativeContent.locator(":scope > p").first();
      assert.equal(
        await firstPara
          .locator("a[data-destination]")
          .first()
          .getAttribute("data-destination", { timeout: 2500 }),
        "Other.md",
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Frozen v3 fixture (36876dd) footnote reference renders sup[data-foot]",
    async () => {
      await ensureFilesOpen();
      await title("NativeRefsDom.md").click();
      const nativeContent = editorFor("NativeRefsDom.md");
      await nativeContent.waitFor();
      const firstPara = nativeContent.locator(":scope > p").first();
      await firstPara
        .locator("sup[data-foot]")
        .first()
        .waitFor({ timeout: 2500 });
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Disabling Local history closes open timeline and preserves records across edits, conflicts and rename",
    async () => {
      const vaultReal = await fs.realpath(workspace.vault);
      const originalHistoryDir = path.join(
        workspace.profile,
        "history",
        digest(vaultReal),
        digest("HistoryCheck.md"),
      );
      const renamedHistoryDir = path.join(
        workspace.profile,
        "history",
        digest(vaultReal),
        digest("HistoryRenamed.md"),
      );

      await ensureFilesOpen();
      await title("HistoryCheck.md").click();
      const noteContent = editorFor("HistoryCheck.md");
      await noteContent.waitFor();

      // Create one revision while Local history is enabled.
      await noteContent.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" v1");
      await page.keyboard.press("Control+s");
      await workspace.waitForSavedNote("HistoryCheck.md", ({ text }) =>
        text.includes("History base v1"),
      );
      await workspace.waitForCondition(
        async () =>
          (await fs.readdir(originalHistoryDir).catch(() => [])).some((file) =>
            file.endsWith(".md.spark"),
          ),
        "initial HistoryCheck.md revision",
      );

      // Open the History dialog, then disable Local history while it is open.
      await page
        .locator(
          '.editor[data-note-path="HistoryCheck.md"] button[title="History"]',
        )
        .click();
      const dialog = page.locator(".history-dialog");
      await dialog.locator("nav button").first().waitFor();
      await page.evaluate(() =>
        window.spark.corePlugin({ id: "local-history", enabled: false }),
      );
      await dialog.waitFor({ state: "detached" });
      assert.equal(
        await page.getByTitle("History", { exact: true }).count(),
        0,
      );
      await assert.rejects(
        page.evaluate(() => window.spark.history({ name: "HistoryCheck.md" })),
        /Local history is disabled/,
      );

      const frozenHistoryFiles = (await fs.readdir(originalHistoryDir)).sort();

      // Perform multiple autosaved edits while disabled: file changes, history folder stays unchanged.
      await noteContent.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" off1");
      await workspace.waitForSavedNote("HistoryCheck.md", ({ text }) =>
        text.includes("History base v1 off1"),
      );
      await noteContent.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" off2");
      await workspace.waitForSavedNote("HistoryCheck.md", ({ text }) =>
        text.includes("History base v1 off1 off2"),
      );
      assert.deepEqual(
        (await fs.readdir(originalHistoryDir)).sort(),
        frozenHistoryFiles,
      );

      // External conflict while disabled still detects and resolves cleanly without creating history.
      await noteContent.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" local-conflict");
      await workspace.writeNativeNote(
        "HistoryCheck.md",
        "External disk revision",
      );
      await page
        .locator(".conflict")
        .getByText("Keep local", { exact: true })
        .click();
      await workspace.waitForSavedNote("HistoryCheck.md", ({ text }) =>
        text.includes("local-conflict"),
      );
      assert.deepEqual(
        (await fs.readdir(originalHistoryDir)).sort(),
        frozenHistoryFiles,
      );

      // Close tab and rename the note while disabled: existing history transfers with the note.
      await closeTab("HistoryCheck.md");
      await page.evaluate(() =>
        window.spark.file({
          op: "rename",
          name: "HistoryCheck.md",
          target: "HistoryRenamed.md",
        }),
      );
      assert.deepEqual(
        (await fs.readdir(renamedHistoryDir)).sort(),
        frozenHistoryFiles,
      );
    },
    { afterEach: resetDialogs },
  );

  await runner.run(
    "Final edit flushes on window close and adjacent files stay untouched",
    async () => {
      await ensureFilesOpen();
      await title("Last.md").click();
      await content.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" saved");
      const closed = page.waitForEvent("close", { timeout: 9000 });
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].close(),
      );
      await closed;

      const lastNote = await workspace.readNativeNote("Last.md");
      assert.equal(lastNote.document.version, 3);
      assert.equal(lastNote.text, "before saved");
      assert.equal(
        await fs.readFile(path.join(workspace.vault, "archive.zip"), "utf8"),
        "fixture",
      );
    },
  );

  let relaunchedErrors = [];
  await runner.run(
    "Local history stays off after restart and re-enabling restores preserved renamed history",
    async () => {
      await app.close().catch(() => {});
      const relaunched = await workspace.launchApp({
        viewport: { width: 1280, height: 900 },
        defaultTimeout: 9000,
      });
      app = relaunched.app;
      page = relaunched.page;
      relaunchedErrors = relaunched.errors;

      const vaultReal = await fs.realpath(workspace.vault);
      const renamedHistoryDir = path.join(
        workspace.profile,
        "history",
        digest(vaultReal),
        digest("HistoryRenamed.md"),
      );
      const beforeReenableFiles = (await fs.readdir(renamedHistoryDir)).sort();

      const filesButton = page.locator('aside button[title="Files"]');
      await filesButton.waitFor();
      if ((await filesButton.getAttribute("aria-pressed")) !== "true") {
        await filesButton.click();
      }
      await page.getByPlaceholder("Filter files").waitFor();
      await title("HistoryRenamed.md").click();
      const renamedContent = editorFor("HistoryRenamed.md");
      await renamedContent.waitFor();
      assert.equal(
        await page.getByTitle("History", { exact: true }).count(),
        0,
      );
      await assert.rejects(
        page.evaluate(() =>
          window.spark.history({ name: "HistoryRenamed.md" }),
        ),
        /Local history is disabled/,
      );

      // Re-enable Local history from Settings -> Plugins without restart.
      await title("Settings").click();
      await page.getByRole("button", { name: "Plugins", exact: true }).click();
      const toggle = page.getByRole("switch", {
        name: "Local history",
        exact: true,
      });
      assert.equal(await toggle.isChecked(), false);
      await toggle.click();
      assert.equal(await toggle.isChecked(), true);
      await title("Settings").click();

      await title("HistoryRenamed.md").click();
      await page
        .locator(
          '.editor[data-note-path="HistoryRenamed.md"] button[title="History"]',
        )
        .click();
      const dialog = page.locator(".history-dialog");
      await dialog.locator("nav button").first().waitFor();
      await dialog
        .getByText("Restore before this save", { exact: true })
        .click();
      await page.locator(".modal button.primary").click();
      await workspace.waitForSavedNote(
        "HistoryRenamed.md",
        ({ text }) => text === "History base",
      );
      await workspace.waitForCondition(
        async () =>
          (await fs.readdir(renamedHistoryDir)).length >
          beforeReenableFiles.length,
        "new HistoryRenamed.md revision after re-enabling",
      );
    },
    { afterEach: resetDialogs },
  );

  runner.finish([...errors, ...relaunchedErrors]);
} finally {
  await workspace.cleanup(app);
}
