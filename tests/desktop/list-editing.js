// Exercise native ProseMirror lists (bullet, ordered, task, nested, complex, Persian RTL), rich inline marks and the vault graph.
import assert from "node:assert/strict";
import {
  clickAndWaitForCheckboxState,
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
  findTextPoint,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-list-editing-", {
  vaultName: "Notes",
});

const items = [
  "Plaintext: متن یا داده اصلی که قرار است محافظت شود.",
  "Encryption: فرایند تبدیل متن اصلی به متن رمز شده.",
  "Ciphertext: متن رمز شده که بدون داشتن اطلاعات لازم قابل درک نیست.",
  "Decryption: فرایند بازگرداندن متن رمز شده به متن اصلی",
];
const exampleSource =
  "در یک سامانه رمزنگاری معمولی، چهار عنصر اصلی وجود دارد که عبارتند از:\n\n- " +
  items.join("\n- ");

const richSource =
  "# A title\n\n**Bold** and [Google](https://google.com) plus [[Example|My Title]] or [[Example]] and `code`";

const setextSource = "calll sdf\n-";

const emptyListFixtures = [
  {
    name: "Empty bullet.md",
    source: "- asdf\n- asdf",
    key: "Backspace",
    expectedPrev: "- asdf\n- asdf",
  },
  {
    name: "Empty number.md",
    source: "1. first\n2. second",
    key: "Enter",
    expectedPrev: "1. first\n2. second",
  },
  {
    name: "Empty task.md",
    source: "- [x] finished",
    key: "Enter",
    expectedPrev: "- [x] finished",
  },
];

const nestedSource = [
  "- Parent item",
  "- Child candidate",
  "",
  "1. First ordered",
  "2. Second ordered",
  "",
  "- [ ] Pending task",
  "- [x] Completed task",
].join("\n");

const complexListSource = [
  "- > Quoted inside list",
  "- # Heading inside list",
  "- ```js\n  const inside = 1;\n  ```",
].join("\n");

await workspace.writeNativeNote("Example.md", exampleSource);
await workspace.writeNativeNote("Rich.md", richSource);
await workspace.writeNativeNote("Setext.md", setextSource);
for (const entry of emptyListFixtures) {
  await workspace.writeNativeNote(entry.name, entry.source);
}
await workspace.writeNativeNote("Nested.md", nestedSource);
await workspace.writeNativeNote("ComplexList.md", complexListSource);
await workspace.writeNativeNote(
  "MultiList.md",
  "First **item**\n\nSecond item\n\nسومین مورد",
);
await workspace.writeNativeNote(
  "Indent.md",
  [
    "English paragraph",
    "پاراگراف فارسی برای تورفتگی",
    "- First bullet\n- Second bullet",
    "Tasks section",
    "- [ ] Parent task\n- [ ] Nested task",
  ].join("\n\n"),
);

// 12 linked notes across 3 folders for the graph integration checks.
for (const [folder, names] of Object.entries({
  Research: ["References", "Methods", "Questions", "Literature"],
  Design: ["Typography", "Color", "Interaction", "Sketches"],
  Projects: ["Spark", "Notebook", "Reading", "Ideas"],
})) {
  for (const name of names) {
    await workspace.writeNativeNote(`${folder}/${name}.md`, "[[Example]]");
  }
}

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 7000,
});
const runner = createScenarioRunner("list-editing");

const editorFor = (name) =>
  page.locator(`.editor:visible[data-note-path="${name}"] .spark-page`);

async function open(name) {
  await page.getByTitle(name, { exact: true }).first().click();
  const surface = editorFor(name);
  await surface.waitFor();
  return surface;
}

const afterEach = () => dismissOpenUi(page);

try {
  await runner.run(
    "Imported Setext heading has fixed-size block handle, edits cleanly and turns into normal text with Undo",
    async () => {
      const editor = await open("Setext.md");
      const heading = editor.locator(":scope > h2");
      await heading.waitFor();
      assert.equal(await heading.textContent(), "calll sdf");

      const handle = editor.locator(".block-handle").first();
      await handle.waitFor();
      const box = await handle.boundingBox();
      assert.ok(box.width <= 32 && box.height <= 32, "Handle stays compact");

      await heading.click();
      await page.keyboard.press("End");
      await page.keyboard.press("Backspace");
      await workspace.waitForSavedNote(
        "Setext.md",
        ({ text }) => text === "## calll sd",
      );
      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Setext.md",
        ({ text }) => text === "calll sdf\n-",
      );

      // Convert heading to paragraph via floating selection toolbar Turn into menu and Undo.
      await page.keyboard.press("Control+a");
      const selectionBar = page.locator(".selection-toolbar");
      await selectionBar.waitFor();
      await selectionBar.locator(".selection-turn-into").click();
      await page
        .getByRole("menuitem", { name: "Normal text", exact: true })
        .click();
      await editor.locator(":scope > p", { hasText: "calll sdf" }).waitFor();
      const converted = await workspace.waitForSavedNote(
        "Setext.md",
        ({ document }) => document.blocks[0].type === "paragraph",
      );
      assert.equal(converted.text, "calll sdf");
      await page.keyboard.press("Control+z");
      await editor.locator(":scope > h2", { hasText: "calll sdf" }).waitFor();
    },
    { afterEach },
  );

  await runner.run(
    "Empty bullet, numbered and task list items exit cleanly on Enter and Backspace with Undo",
    async () => {
      for (const { name, key, expectedPrev } of emptyListFixtures) {
        const editor = await open(name);
        const lastItem = editor.locator("li p").last();
        await lastItem.click();
        await page.keyboard.press("End");
        // Create an empty trailing item in the list, then exit with Enter or Backspace.
        await page.keyboard.press("Enter");
        await page.keyboard.press(key);
        await page.keyboard.insertText("Outside the list");

        const saved = await workspace.waitForSavedNote(
          name,
          ({ document, text }) =>
            document.blocks.length === 2 &&
            document.blocks[1].type === "paragraph" &&
            text.includes("Outside the list"),
        );
        assert.equal(saved.text, expectedPrev + "\n\nOutside the list", name);

        await page.keyboard.press("Control+z");
        await page.keyboard.press("Control+z");
        await page.keyboard.press("Control+z");
        await workspace.waitForSavedNote(
          name,
          ({ document }) =>
            document.blocks.length === 1 &&
            document.blocks[0].node.content.length ===
              expectedPrev.split("\n").length,
        );

        // Two-step Backspace: Enter creates an empty item, 1st Backspace exits to normal paragraph,
        // 2nd Backspace deletes the empty paragraph and returns cursor to the previous item (no toggle loop).
        await editor.locator("li p").last().click();
        await page.keyboard.press("End");
        await page.keyboard.press("Enter");
        await page.keyboard.press("Backspace");
        await page.keyboard.press("Backspace");
        await page.keyboard.type("!");
        const joined = await workspace.waitForSavedNote(
          name,
          ({ document, text }) =>
            document.blocks.length === 1 &&
            document.blocks[0].node.content.length ===
              expectedPrev.split("\n").length &&
            text === expectedPrev + "!",
        );
        assert.equal(joined.text, expectedPrev + "!", name + " 2nd Backspace");
      }
    },
    { afterEach },
  );

  await runner.run(
    "Floating selection toolbar converts multi-paragraph selections to bullet, numbered, task lists and back",
    async () => {
      const editor = await open("MultiList.md");
      await editor.locator(":scope > p").first().click();
      await page.keyboard.press("Control+a");
      const selectionBar = page.locator(".selection-toolbar");
      await selectionBar.waitFor();

      await selectionBar.getByTitle("List", { exact: true }).click();
      await workspace.waitForSavedNote(
        "MultiList.md",
        ({ document, text }) =>
          document.blocks.length === 1 &&
          document.blocks[0].type === "bullet_list" &&
          document.blocks[0].node.content.length === 3 &&
          text.includes("- First **item**"),
      );
      assert.equal(
        await selectionBar
          .getByTitle("List", { exact: true })
          .getAttribute("aria-pressed"),
        "true",
      );

      await selectionBar.getByTitle("Numbered list", { exact: true }).click();
      await workspace.waitForSavedNote(
        "MultiList.md",
        ({ document }) =>
          document.blocks.length === 1 &&
          document.blocks[0].type === "ordered_list" &&
          document.blocks[0].node.content.length === 3,
      );

      await selectionBar.getByTitle("Task", { exact: true }).click();
      await workspace.waitForSavedNote(
        "MultiList.md",
        ({ document }) =>
          document.blocks.length === 1 &&
          document.blocks[0].type === "bullet_list" &&
          document.blocks[0].node.content.every(
            (item) => item.attrs.checked === false,
          ),
      );
      assert.equal(await editor.locator(".task-toggle").count(), 3);

      // Toggling Task off returns the three items to plain paragraphs.
      await selectionBar.getByTitle("Task", { exact: true }).click();
      await workspace.waitForSavedNote(
        "MultiList.md",
        ({ document }) =>
          document.blocks.length === 3 &&
          document.blocks.every((block) => block.type === "paragraph"),
      );
    },
    { afterEach },
  );

  await runner.run(
    "Nested lists indent with Tab, outdent with Shift+Tab, toggle task checkboxes and persist across reopen",
    async () => {
      const editor = await open("Nested.md");

      // Indent second bullet item with Tab.
      await editor.locator("ul li p", { hasText: "Child candidate" }).click();
      await page.keyboard.press("Tab");
      await editor
        .locator("ul li ul li", { hasText: "Child candidate" })
        .waitFor();
      const indented = await workspace.waitForSavedNote(
        "Nested.md",
        ({ document }) =>
          document.blocks[0].node.content.length === 1 &&
          document.blocks[0].node.content[0].content.some(
            (child) => child.type === "bullet_list",
          ),
      );
      assert.match(
        indented.text,
        /- Parent item\n(?:\s*\n)?  - Child candidate/,
      );

      // Outdent back with Shift+Tab.
      await page.keyboard.press("Shift+Tab");
      await workspace.waitForSavedNote(
        "Nested.md",
        ({ document }) => document.blocks[0].node.content.length === 2,
      );

      // Indent ordered list item with Tab.
      await editor.locator("ol li p", { hasText: "Second ordered" }).click();
      await page.keyboard.press("Tab");
      await editor
        .locator("ol li ol li", { hasText: "Second ordered" })
        .waitFor();
      await workspace.waitForSavedNote(
        "Nested.md",
        ({ document }) => document.blocks[1].node.content.length === 1,
      );

      // Toggle pending task checkbox, verify JSON/Markdown and Undo/Redo.
      const checkboxes = editor.locator(".task-toggle");
      assert.equal(await checkboxes.nth(0).isChecked(), false);
      assert.equal(await checkboxes.nth(1).isChecked(), true);
      await checkboxes.nth(0).click();
      const checkedState = await workspace.waitForSavedNote(
        "Nested.md",
        ({ document }) =>
          document.blocks[2].node.content[0].attrs.checked === true,
      );
      assert.ok(checkedState.text.includes("- [x] Pending task"));

      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Nested.md",
        ({ document }) =>
          document.blocks[2].node.content[0].attrs.checked === false,
      );
      await page.keyboard.press("Control+Shift+z");
      await workspace.waitForSavedNote(
        "Nested.md",
        ({ document }) =>
          document.blocks[2].node.content[0].attrs.checked === true,
      );

      // Pressing Enter at the end of a checked task item creates a new unchecked task item.
      await editor.locator("li p", { hasText: "Completed task" }).click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("New task");
      await workspace.waitForSavedNote(
        "Nested.md",
        ({ document }) =>
          document.blocks[2].node.content.length === 3 &&
          document.blocks[2].node.content[2].attrs.checked === false &&
          document.blocks[2].node.content[2].content[0].content[0].text ===
            "New task",
      );
    },
    { afterEach },
  );

  await runner.run(
    "Paragraphs, RTL text, first-item lists, and nested task lists indent/outdent cleanly with Tab, Shift+Tab and floating toolbar",
    async () => {
      const editor = await open("Indent.md");

      // 1. Tab on an English LTR paragraph indents it visually without stealing editor focus.
      const enPara = editor.locator(":scope > p", {
        hasText: "English paragraph",
      });
      const initialEnBox = await enPara.boundingBox();
      await enPara.click();
      await page.keyboard.press("Tab");
      const indentedEn = await workspace.waitForSavedNote(
        "Indent.md",
        ({ document }) => document.blocks[0].node.attrs.indent === 1,
      );
      assert.equal(indentedEn.document.blocks[0].node.attrs.indent, 1);
      assert.ok(
        await editor.evaluate((el) => el.contains(document.activeElement)),
        "Tab must keep focus inside the editor",
      );
      const indentedEnBox = await enPara.boundingBox();
      assert.ok(
        indentedEnBox.x - initialEnBox.x >= 20,
        `Expected LTR paragraph to shift right on indent (delta=${(indentedEnBox.x - initialEnBox.x).toFixed(1)}px)`,
      );

      // Shift+Tab outdents it back to 0.
      await page.keyboard.press("Shift+Tab");
      await workspace.waitForSavedNote(
        "Indent.md",
        ({ document }) => !document.blocks[0].node.attrs.indent,
      );

      // 2. Persian RTL paragraph indents from the right edge via floating toolbar Increase indent.
      const faPara = editor.locator(":scope > p", {
        hasText: "پاراگراف فارسی برای تورفتگی",
      });
      const initialFaBox = await faPara.boundingBox();
      await faPara.dblclick();
      const selectionBar = page.locator(".selection-toolbar");
      await selectionBar.waitFor();
      await selectionBar.getByTitle("Increase indent", { exact: true }).click();
      await workspace.waitForSavedNote(
        "Indent.md",
        ({ document }) => document.blocks[1].node.attrs.indent === 1,
      );
      const indentedFaBox = await faPara.boundingBox();
      assert.ok(
        initialFaBox.x +
          initialFaBox.width -
          (indentedFaBox.x + indentedFaBox.width) >=
          20,
        "Expected RTL paragraph to indent from its inline-start (right) edge",
      );

      // 3. Tab on the first item of a list indents the list block; Shift+Tab outdents it back.
      const bulletList = editor.locator(":scope > ul").first();
      await bulletList.locator("li p", { hasText: "First bullet" }).click();
      await page.keyboard.press("Tab");
      await workspace.waitForSavedNote(
        "Indent.md",
        ({ document }) => document.blocks[2].node.attrs.indent === 1,
      );
      await page.keyboard.press("Shift+Tab");
      await workspace.waitForSavedNote(
        "Indent.md",
        ({ document }) => !document.blocks[2].node.attrs.indent,
      );

      // 4. Nested task item visually indents clearly under its parent task checkbox.
      const taskList = editor.locator(":scope > ul").nth(1);
      const parentTask = taskList.locator("li", { hasText: "Parent task" });
      const nestedTaskP = taskList.locator("li p", { hasText: "Nested task" });
      await nestedTaskP.click();
      await page.keyboard.press("Tab");
      const nestedTaskLi = taskList.locator("li ul li", {
        hasText: "Nested task",
      });
      await nestedTaskLi.waitFor();
      const parentCheckBox = await parentTask
        .locator("> .task-toggle")
        .boundingBox();
      const nestedCheckBox = await nestedTaskLi
        .locator("> .task-toggle")
        .boundingBox();
      assert.ok(
        nestedCheckBox.x - parentCheckBox.x >= 18,
        `Expected nested task checkbox to visibly indent under parent (delta=${(nestedCheckBox.x - parentCheckBox.x).toFixed(1)}px)`,
      );

      // 5. Reopen note to confirm block indentation and nested task persist.
      const tab = page.locator(".dv-tab").filter({ hasText: "Indent.md" });
      await tab.first().click({ button: "middle" });
      await tab.first().waitFor({ state: "detached" });
      const reopened = await open("Indent.md");
      await reopened.locator('p[data-indent="1"]').waitFor();
      await reopened.locator("li ul li", { hasText: "Nested task" }).waitFor();
    },
    { afterEach },
  );

  await runner.run(
    "Lists containing quotes, headings and code blocks remain native and persist edits",
    async () => {
      const editor = await open("ComplexList.md");
      await editor
        .locator("ul li blockquote", { hasText: "Quoted inside list" })
        .waitFor();
      await editor
        .locator("ul li h1", { hasText: "Heading inside list" })
        .waitFor();
      await editor
        .locator("ul li .code-block-card code", {
          hasText: "const inside = 1;",
        })
        .waitFor();

      await editor.locator("ul li blockquote p").click();
      await page.keyboard.press("End");
      await page.keyboard.type("!");
      const saved = await workspace.waitForSavedNote(
        "ComplexList.md",
        ({ document, text }) =>
          document.blocks[0].type === "bullet_list" &&
          text.includes("Quoted inside list!"),
      );
      assert.equal(saved.document.blocks[0].type, "bullet_list");
    },
    { afterEach },
  );

  await runner.run(
    "Mixed Persian and English RTL list items preserve direction, sibling items and new Persian items",
    async () => {
      const editor = await open("Example.md");
      const listItems = editor.locator("ul > li");
      assert.equal(await listItems.count(), 4);
      const thirdItem = listItems.nth(2);
      assert.equal(
        await thirdItem.evaluate((el) => getComputedStyle(el).direction),
        "rtl",
      );
      assert.equal((await thirdItem.innerText()).trim(), items[2]);

      const endPoint = await findTextPoint(thirdItem, "نیست.", 0.9);
      await page.mouse.click(endPoint.x, endPoint.y);
      await page.keyboard.press("End");
      await page.keyboard.type("!");
      const withBang = await workspace.waitForSavedNote(
        "Example.md",
        ({ text }) => text.includes("نیست.!") || text.includes("!نیست."),
      );
      assert.ok(withBang.text.includes(items[0]));
      assert.ok(withBang.text.includes(items[1]));
      assert.ok(withBang.text.includes(items[3]));

      await page.keyboard.press("Enter");
      await page.keyboard.insertText("توضیح جدید");
      const withNewItem = await workspace.waitForSavedNote(
        "Example.md",
        ({ text }) => text.includes("- توضیح جدید"),
      );
      assert.equal(withNewItem.document.blocks[1].node.content.length, 5);
    },
    { afterEach },
  );

  await runner.run(
    "Rich inline marks, links, wiki links and inline code stay clean in Live and edit labels without losing destinations",
    async () => {
      const editor = await open("Rich.md");
      assert.equal(await editor.locator("h1").innerText(), "A title");
      const richPara = editor.locator(":scope > p").first();
      assert.equal(
        await richPara.innerText(),
        "Bold and Google plus My Title or Example and code",
      );

      // Edit external link label and verify destination is preserved, then Undo.
      const googlePoint = await findTextPoint(richPara, "Google", 0.5);
      await page.mouse.click(googlePoint.x, googlePoint.y);
      await page.keyboard.type("X");
      const editedExternal = await workspace.waitForSavedNote(
        "Rich.md",
        ({ text }) => /\[G\w*X\w*\]\(<https:\/\/google\.com>\)/.test(text),
      );
      assert.ok(editedExternal.text.includes("https://google.com"));

      await page.keyboard.press("Control+z");
      await workspace.waitForSavedNote(
        "Rich.md",
        ({ text }) => text === richSource,
      );

      // Edit bare wiki link label and verify wiki destination stays "Example".
      const wikiPoint = await findTextPoint(
        richPara.locator("a", { hasText: /^Example$/ }),
        "Example",
        0.5,
      );
      await page.mouse.click(wikiPoint.x, wikiPoint.y);
      await page.keyboard.type("X");
      await workspace.waitForSavedNote("Rich.md", ({ text }) =>
        /\[\[Example\|\w*X\w*\]\]/.test(text),
      );
    },
    { afterEach },
  );

  await runner.run(
    "Graph filters, zoom and fit, options panel and persistent folder folding work on native vaults",
    async () => {
      // Total notes: 12 folder notes + 10 root notes = 22 notes.
      await page.getByTitle("Graph", { exact: true }).first().click();
      const canvas = page.locator(".graph-canvas canvas");
      const counts = page.locator(".graph-title small");
      const options = page.getByTitle("Graph options", { exact: true });
      await counts.filter({ hasText: "22 notes" }).waitFor();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.getByTitle("Fit to screen", { exact: true }).click();
      const bitmap = () =>
        canvas.evaluate(
          (element) =>
            new Promise((resolve) =>
              requestAnimationFrame(() => resolve(element.toDataURL())),
            ),
        );
      const handle = await canvas.elementHandle();
      const fitted = await bitmap();
      await page.getByPlaceholder("Filter…").fill("Research/");
      await page.waitForFunction(
        (before) =>
          document.querySelector(".graph-canvas canvas").toDataURL() !== before,
        fitted,
      );
      assert.match(await counts.textContent(), /22 notes/);
      await page.getByPlaceholder("Filter…").fill("");
      await page.waitForFunction(
        (before) =>
          document.querySelector(".graph-canvas canvas").toDataURL() === before,
        fitted,
      );
      await canvas.hover({ position: { x: 40, y: 40 } });
      await page.mouse.wheel(0, -140);
      await page.waitForFunction(
        (before) =>
          document.querySelector(".graph-canvas canvas").toDataURL() !== before,
        fitted,
      );
      await page.mouse.move(1, 1);
      await page.getByTitle("Fit to screen", { exact: true }).click();
      await page.waitForFunction(
        (before) =>
          document.querySelector(".graph-canvas canvas").toDataURL() === before,
        fitted,
      );
      await options.click();
      const settingsPanel = page.locator(".graph-panel");
      await clickAndWaitForCheckboxState(
        settingsPanel.getByLabel("Labels", { exact: true }),
        false,
      );
      assert.equal(
        await page.locator(".graph-bar").getByLabel("Labels").isChecked(),
        false,
      );
      await settingsPanel
        .getByRole("button", { name: "Collapse all", exact: true })
        .click();
      await counts.filter({ hasText: "10 notes · 3 folders" }).waitFor();
      assert.ok(await handle.evaluate((element) => element.isConnected));
      await page.keyboard.press("Escape");
      await settingsPanel.waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await canvas.waitFor({ state: "detached" });
      await page.keyboard.press("Control+g");
      await counts.filter({ hasText: "10 notes · 3 folders" }).waitFor();
      await options.click();
      await settingsPanel
        .getByRole("button", { name: "Expand all", exact: true })
        .click();
      await counts.filter({ hasText: "22 notes" }).waitFor();
      await options.click();
      await page.getByTitle("Fit to screen", { exact: true }).click();
      await canvas.click({ button: "right", position: { x: 6, y: 6 } });
      await page
        .getByRole("menuitem", { name: "Collapse all folders" })
        .click();
      await counts.filter({ hasText: "10 notes · 3 folders" }).waitFor();
      await page.getByTitle("Close graph (Esc)", { exact: true }).click();
      await canvas.waitFor({ state: "detached" });
    },
    { afterEach },
  );

  await runner.run(
    "Reloading the window preserves nested list structure, checkbox state and complex list items",
    async () => {
      await page.reload();
      const nestedEditor = await open("Nested.md");
      await nestedEditor
        .locator("ol li ol li", { hasText: "Second ordered" })
        .waitFor();
      assert.equal(
        await nestedEditor.locator(".task-toggle").nth(0).isChecked(),
        true,
      );
      await nestedEditor.locator("li p", { hasText: "New task" }).waitFor();
      const complexEditor = await open("ComplexList.md");
      await complexEditor
        .locator("ul li blockquote", { hasText: "Quoted inside list!" })
        .waitFor();
    },
    { afterEach },
  );

  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
