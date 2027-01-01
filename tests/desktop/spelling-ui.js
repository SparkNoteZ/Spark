// Exercise native ProseMirror English & Persian spellcheck highlights, suggestion menus, mark preservation, code/math exclusion, Undo and Read-only mode.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  clickAndWaitForCheckboxState,
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-spelling-ui-", {
  vaultName: "vault",
});

if (process.env.SPARK_TEST_DICTIONARIES) {
  await fs.cp(
    process.env.SPARK_TEST_DICTIONARIES,
    path.join(workspace.profile, "Dictionaries"),
    { recursive: true },
  );
}

const englishFixture =
  "mispelled and **mispelled**.\r\n\r\n`mispelled` stays and $mispelled$ stays.\r\n\r\n```js\r\nconst mispelled = 1;\r\n```\r\n";
const persianFixture = "**سلاام**.\n";

await workspace.writeNativeNote("Spelling.md", englishFixture);
await workspace.writeNativeNote("Persian.md", persianFixture);

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 8000,
});
const runner = createScenarioRunner("spelling-ui");

const editorFor = (name) =>
  page.locator(`.editor:visible[data-note-path="${name}"] .spark-page`);
const modeBtn = (name) =>
  page.locator(`.mode-switch button[aria-label="${name}"]:visible`).first();

const waitForMarks = (count, timeout = 8000) =>
  page.waitForFunction(
    (expected) =>
      (CSS.highlights.get("spark-spelling")?.size ?? 0) === expected,
    count,
    { timeout },
  );

async function rightClickMark(index) {
  const point = await page.evaluate((idx) => {
    const range = Array.from(CSS.highlights.get("spark-spelling") ?? [])[idx];
    if (!range) {
      throw new Error("Missing spelling highlight at index " + idx);
    }
    const { x, y, width, height } = range.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, index);
  await page.mouse.click(point.x, point.y, { button: "right" });
}

const afterEach = () => dismissOpenUi(page);

let englishDictReady = false;
let persianDictReady = false;

try {
  await runner.run(
    "Spellcheck is off by default and enabling it in Settings activates Electron dictionaries",
    async () => {
      await page.getByTitle("Spelling.md", { exact: true }).first().click();
      await editorFor("Spelling.md").waitFor();
      await waitForMarks(0);

      const settings = page.getByTitle("Settings", { exact: true }).first();
      await settings.click();
      await page.getByRole("button", { name: "Editor", exact: true }).click();
      await clickAndWaitForCheckboxState(
        page.getByRole("switch", { name: "Spell check", exact: true }),
        true,
      );
      await settings.click();

      // Wait for Electron's en-US and fa dictionaries to initialize (from cache or download).
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        englishDictReady = await page.evaluate(
          () =>
            Boolean(window.spark.isWordMisspelled("mispelled")) &&
            !window.spark.isWordMisspelled("misspelled") &&
            window.spark
              .spellingSuggestions("mispelled")
              .includes("misspelled"),
        );
        persianDictReady = await page.evaluate(
          () =>
            Boolean(window.spark.isWordMisspelled("سلاام")) &&
            !window.spark.isWordMisspelled("سلام") &&
            window.spark.spellingSuggestions("سلاام").includes("سلام"),
        );
        if (englishDictReady && persianDictReady) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      console.log(
        `Dictionaries ready: en-US=${englishDictReady}, fa=${persianDictReady}`,
      );
    },
    { afterEach },
  );

  await runner.run(
    "English spelling highlights prose and bold text, excludes inline code, math and code blocks, replaces with Undo and persists",
    async () => {
      await waitForMarks(2);

      // Right-click the bold misspelled word (**mispelled**) and verify suggestions + Paste menu.
      await rightClickMark(1);
      await page
        .getByRole("menuitem", { name: "Paste", exact: true })
        .waitFor();
      const suggestion = page.getByRole("menuitem", {
        name: "misspelled",
        exact: true,
      });
      await suggestion.click();
      await waitForMarks(1);

      const afterBoldFix = await workspace.waitForSavedNote(
        "Spelling.md",
        ({ text }) =>
          text.includes("mispelled and **misspelled**.") &&
          text.includes("`mispelled`") &&
          text.includes("$mispelled$"),
      );
      assert.equal(afterBoldFix.document.version, 3);
      assert.equal(
        afterBoldFix.text,
        englishFixture.replace("**mispelled**", "**misspelled**"),
      );

      // Undo restores both highlights and original disk content.
      await page.keyboard.press("Control+z");
      await waitForMarks(2);
      await workspace.waitForSavedNote(
        "Spelling.md",
        ({ text }) => text === englishFixture,
      );

      // Escape dismisses suggestion menu without mutating document.
      await rightClickMark(0);
      await suggestion.waitFor();
      await page.keyboard.press("Escape");
      await suggestion.waitFor({ state: "hidden" });
      assert.equal(
        (await workspace.readNativeNote("Spelling.md")).text,
        englishFixture,
      );

      // Replace first plain-text misspelling and persist.
      await rightClickMark(0);
      await suggestion.click();
      await waitForMarks(1);
      await workspace.waitForSavedNote(
        "Spelling.md",
        ({ text }) =>
          text === englishFixture.replace("mispelled", "misspelled"),
      );
    },
    {
      afterEach,
      blockedBy: englishDictReady
        ? undefined
        : "English (en-US) Electron spellcheck dictionary unavailable in this environment (set SPARK_TEST_DICTIONARIES)",
    },
  );

  await runner.run(
    "Read-only mode clears spelling highlights and prevents edits",
    async () => {
      const before = await workspace.readNativeNote("Spelling.md");
      await modeBtn("Read-only").click();
      await waitForMarks(0);
      const after = await workspace.readNativeNote("Spelling.md");
      assert.equal(after.raw, before.raw);
      await modeBtn("Live").click();
      await waitForMarks(1);
    },
    {
      afterEach,
      blockedBy: englishDictReady
        ? undefined
        : "English (en-US) Electron spellcheck dictionary unavailable in this environment",
    },
  );

  await runner.run(
    "Persian spelling highlights bold Persian misspellings, corrects via suggestion menu and persists across reopen",
    async () => {
      await page.getByTitle("Persian.md", { exact: true }).first().click();
      await editorFor("Persian.md").waitFor();
      await waitForMarks(1);
      await rightClickMark(0);
      await page.getByRole("menuitem", { name: "سلام", exact: true }).click();
      await waitForMarks(0);

      const saved = await workspace.waitForSavedNote(
        "Persian.md",
        ({ text }) => text === "**سلام**.\n",
      );
      assert.equal(
        saved.document.blocks[0].node.content[0].marks[0].type,
        "strong",
      );

      await page.reload();
      await page.getByTitle("Persian.md", { exact: true }).first().click();
      await editorFor("Persian.md")
        .locator("strong", { hasText: "سلام" })
        .waitFor();
      await waitForMarks(0);
    },
    {
      afterEach,
      blockedBy: persianDictReady
        ? undefined
        : "Persian (fa) Electron spellcheck dictionary unavailable in this environment (set SPARK_TEST_DICTIONARIES)",
    },
  );

  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
