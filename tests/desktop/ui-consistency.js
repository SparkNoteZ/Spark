// Exercise the redesigned native toolbar, RTL alignment, menus, dialogs and configurable sidebar.
import assert from "node:assert/strict";
import {
  clickAndWaitForCheckboxState,
  createDesktopWorkspace,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-ui-consistency-", {
  vaultName: "Studio",
  preferences: { theme: "light", animations: false },
});

const sampleMarkdown = [
  "# Sample",
  "",
  "Searchable text #work",
  "",
  "RISC-V یک معماری باز و مدرن است.",
  "",
  "مقدار $x$ در تابع $y = x^2$ تعریف می‌شود.",
  "",
  "```js",
  "// فارسی در کامنت کد",
  "const x = 1;",
  "```",
  "",
  "| A | B |",
  "| --- | --- |",
  "| one | two |",
].join("\n");

const otherMarkdown = "# Other\n\nSecond note for split view.";

const nativeMarkdown = [
  "---",
  "status: active",
  "meta:",
  "  color: red # retained",
  "items: [1, 2]",
  "empty: null",
  "123: old",
  '"123": separate',
  "456: original",
  "tags: [design, native]",
  "---",
  "",
  "> [!tip] Quick tip",
  "> Editable native callout body.",
  "",
  "> [!quote]- Folded quote",
  "> Hidden until expanded.",
  "",
  "<div><strong>Inline HTML block</strong></div>",
  "",
  "[ref]: https://ref.example",
  "",
  "Select this word and check [Spark](https://example.com) link.",
  "",
  "Test [one **two** three](https://old.example) here.",
  "",
  "Before $x$ and abc",
  "",
  "```mermaid",
  "flowchart LR",
  "  A --> B",
  "```",
  "",
  "```spark-db",
  '{"columns":[{"name":"Task","type":"text"}],"rows":[{"Task":"Ship native UI"},{"Task":"Archive"}]}',
  "```",
  "",
  "| Col 1 | Col 2 |",
  "| --- | --- |",
  "| R1C1 | R1C2 |",
].join("\n");

const widgetDraftsMarkdown = [
  "---",
  "owner: alice",
  "---",
  "",
  "> [!tip] Initial title",
  "> Callout body.",
  "",
  "Inline $x+1$ formula[^f1].",
  "",
  "<div>Initial HTML</div>",
  "",
  "```mermaid",
  "flowchart LR",
  "  A --> B",
  "```",
  "",
  "![[Sample]]",
  "",
  "[^f1]: Initial footnote",
  "",
  "[ref]: https://initial.example",
].join("\n");

await workspace.writeNativeNote("Sample.md", sampleMarkdown);
await workspace.writeNativeNote("Other.md", otherMarkdown);
await workspace.writeNativeNote("Native.md", nativeMarkdown);
await workspace.writeNativeNote("WidgetDrafts.md", widgetDraftsMarkdown);

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 7000,
});

try {
  const title = (value) => page.getByTitle(value, { exact: true }).first();
  const rail = (value) =>
    page.locator("aside").getByTitle(value, { exact: true });
  const dialog = page.locator("dialog[open]");
  const toolbar = page.locator(".document-area > .toolbar");
  const size = (width, height) =>
    app.evaluate(
      ({ BrowserWindow }, dimensions) =>
        BrowserWindow.getAllWindows()[0].setContentSize(...dimensions),
      [width, height],
    );
  const css = (locator, name) =>
    locator.evaluate(
      (element, property) => getComputedStyle(element)[property],
      name,
    );
  const visiblePopup = page.locator(".action-list:visible");
  const openPalette = () => page.keyboard.press("Control+k");
  const closePopup = () => page.keyboard.press("Escape");
  const focused = (locator) =>
    locator.evaluate((element) => element === document.activeElement);

  await title("Sample.md").click();
  const editor = page.locator(
    '.editor[data-note-path="Sample.md"] .spark-page',
  );
  await editor.waitFor();

  // Top Shared toolbar is hidden by default (Notion-style floating selection toolbar is primary).
  assert.equal(await toolbar.count(), 0);

  // Enable Shared toolbar from Settings and confirm it appears with list + contextual controls.
  await rail("Settings").click();
  await clickAndWaitForCheckboxState(
    page.getByLabel("Shared toolbar", { exact: true }),
    true,
  );
  await rail("Settings").click();
  await toolbar.waitFor();
  await toolbar.getByTitle("List", { exact: true }).waitFor();
  await toolbar.getByTitle("Numbered list", { exact: true }).waitFor();
  await toolbar.getByTitle("Task", { exact: true }).waitFor();

  // Verify automatic Bidi direction on mixed Persian paragraph and code block.
  const mixedParagraph = editor
    .locator(":scope > p[data-block-id]")
    .filter({ hasText: "RISC-V" });
  assert.equal(await mixedParagraph.getAttribute("dir"), "rtl");
  const codeBlock = editor.locator(':scope > [data-block-type="code_block"]');
  assert.equal(await codeBlock.getAttribute("dir"), "ltr");

  // Verify inline math flows on the same visual line inside Persian RTL paragraphs.
  const mathParagraph = editor
    .locator(":scope > p[data-block-id]")
    .filter({ hasText: "مقدار" });
  const inlineMathFlow = await mathParagraph.evaluate((paragraph) => {
    const math = paragraph.querySelector(".inline-math");
    const mathRect = math.getBoundingClientRect();
    const paraRect = paragraph.getBoundingClientRect();
    return {
      sameLine: Math.abs(mathRect.top - paraRect.top) < 18,
      notForcedLeft: mathRect.left > paraRect.left + paraRect.width * 0.2,
    };
  });
  assert.ok(
    inlineMathFlow.sameLine && inlineMathFlow.notForcedLeft,
    "Inline math must remain inline inside Persian paragraphs: " +
      JSON.stringify(inlineMathFlow),
  );

  // Verify single-click inline math opens floating composer with live SVG preview (not a dimmed modal).
  await mathParagraph.locator(".inline-math").first().click();
  await page.locator(".composer.inline textarea").waitFor();
  await page.locator(".composer.inline .formula-preview svg").waitFor();
  assert.equal(await page.locator(".modal").count(), 0);
  await closePopup();

  // Verify clickable code language chip opens searchable code-picker.
  await codeBlock.locator(".code-language").click();
  await page.locator(".code-picker input").waitFor();
  await closePopup();

  // Verify contextual toolbar pills (table & code language) are not crushed to 30px.
  await editor.locator("td").first().click();
  const tableMenuTrigger = toolbar.locator(
    '.toolbar-pill[title="Table actions"]',
  );
  await tableMenuTrigger.waitFor();
  assert.ok(
    (await tableMenuTrigger.boundingBox()).width > 55,
    "Table menu button must retain full label width",
  );
  await tableMenuTrigger.click();
  await page.getByRole("menuitem", { name: "Add row", exact: true }).waitFor();
  await closePopup();

  await codeBlock.locator("code").click();
  const codeLangButton = toolbar.locator(".toolbar-pill", {
    hasText: "JavaScript",
  });
  await codeLangButton.waitFor();
  assert.ok(
    (await codeLangButton.boundingBox()).width > 42,
    "Code language button must retain readable width",
  );
  await mixedParagraph.click();

  // Keep the note usable with both side panels at the minimum window size.
  await size(940, 510);
  await page.locator(".editor:visible .export-trigger").click();
  await page.locator(".export-preview-toolbar").waitFor();
  for (const width of [940, 820]) {
    await size(width, 520);
    await page.waitForFunction((w) => window.innerWidth === w, width);
    await toolbar.getByTitle("More tools").waitFor();
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    const dimensions = await page.evaluate(() => {
      const rect = (selector) =>
        document.querySelector(selector).getBoundingClientRect();
      const dock = rect(".document-area");
      const output = document.querySelector(".export-preview-toolbar");
      return {
        bar: rect(".document-area > .toolbar").height,
        area: rect(".native-surface").height,
        editor: dock.width,
        labels: getComputedStyle(
          document.querySelector(".mode-switch button span"),
        ).display,
        overflow: output.scrollWidth - output.clientWidth,
      };
    });
    if (process.env.SPARK_LAYOUT_CAPTURE) {
      await page.screenshot({
        path: process.env.SPARK_LAYOUT_CAPTURE + "-" + width + ".png",
      });
    }
    assert.ok(
      dimensions.bar <= 44 && dimensions.area > 240 && dimensions.editor >= 280,
      JSON.stringify(dimensions),
    );
    assert.equal(dimensions.labels, "none");
    assert.ok(dimensions.overflow <= 1, JSON.stringify(dimensions));
    await toolbar.getByTitle("More tools").click();
    const strip = toolbar.locator(".toolbar-viewport");
    assert.ok(await strip.evaluate((el) => el.scrollLeft > 0));
    await toolbar.getByTitle("Previous tools").click();
    assert.equal(await strip.evaluate((el) => el.scrollLeft), 0);
  }
  await page.getByTitle("Close preview", { exact: true }).click();
  await page.locator(".export-inspector").waitFor({ state: "detached" });

  const defaultAddColor = await css(rail("Write a note"), "backgroundColor");
  await size(820, 520);
  await rail("Outline").click();
  assert.ok(
    await toolbar.evaluate(
      (element) => element.scrollHeight <= element.clientHeight + 1,
    ),
  );
  await rail("Graph").click();
  await page.locator(".graph-view").waitFor();
  assert.equal(await rail("Outline").getAttribute("aria-pressed"), "false");
  await rail("Outline").click();
  await page.locator(".inspector[aria-label=Outline]").waitFor();
  assert.equal(await page.locator(".graph-view").count(), 0);
  assert.equal(await rail("Outline").getAttribute("aria-pressed"), "true");

  // Verify confirmation dialog does not show a search input or duplicate Cancel button.
  await title("Other.md").click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Move to trash", exact: true })
    .click();
  await dialog.waitFor();
  assert.equal(await dialog.locator("input").count(), 0);
  assert.equal(
    await dialog.getByRole("button", { name: "Cancel", exact: true }).count(),
    1,
  );
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });

  await page.keyboard.press("Control+Shift+f");
  const search = page.getByRole("textbox", { name: "Find in vault" });
  assert.ok(await focused(search));
  await page.keyboard.type("Searchable");
  await page.getByText("Results · 1", { exact: true }).waitFor();
  assert.ok(await search.evaluate((element) => element.clientWidth > 70));
  await page.keyboard.press("Control+Shift+h");
  const find = page.getByRole("textbox", { name: "Find", exact: true });
  assert.ok(await focused(find));
  assert.equal(await search.count(), 0);
  assert.equal(await find.inputValue(), "Searchable");
  await page.getByPlaceholder("Replace with").focus();
  await page.keyboard.press("Control+Shift+h");
  await page.waitForFunction(() =>
    document.activeElement.matches("[data-search-entry]"),
  );
  assert.ok(await focused(find));
  await page.keyboard.press("Control+Shift+f");
  assert.ok(await focused(search));
  assert.equal(await search.inputValue(), "Searchable");

  assert.ok(await title("Split right").isDisabled());
  await openPalette();
  assert.equal(
    await dialog.getByRole("button", { name: "Split right" }).count(),
    0,
  );
  await closePopup();
  await rail("Files").click();
  await size(1250, 760);
  await title("Other.md").click();
  assert.ok(await title("Split right").isEnabled());
  await openPalette();
  await dialog.getByRole("button", { name: "Split right" }).click();
  assert.equal(await page.locator(".dv-groupview").count(), 2);
  await page
    .locator(".dv-tab")
    .filter({ hasText: "Other.md" })
    .click({ button: "middle" });
  await page
    .locator(".dv-tab")
    .filter({ hasText: "Other.md" })
    .waitFor({ state: "detached" });

  async function verifyMenus(rtl = false) {
    const modal = page.locator(".modal");
    await openPalette();
    await modal.waitFor();
    const menuColor = await css(modal, "backgroundColor");
    const labelColor = await css(modal, "color");
    await closePopup();

    await title("Sample.md").click({ button: "right" });
    await visiblePopup.waitFor();
    assert.equal(await css(visiblePopup, "backgroundColor"), menuColor);
    assert.equal(await css(visiblePopup, "color"), labelColor);
    await closePopup();

    await page.locator(".dv-tab").first().click({ button: "right" });
    const tabMenu = page.locator(".dv-context-menu");
    await tabMenu.waitFor();
    assert.equal(await css(tabMenu, "backgroundColor"), menuColor);
    assert.equal(await css(tabMenu, "color"), labelColor);
    await page.locator(".appbar b").click();

    const heading = toolbar.getByRole("button", {
      name: /^(Heading|عنوان) · .+$/,
    });
    const headingBox = await heading.boundingBox();
    await heading.click();
    await visiblePopup.waitFor();
    assert.equal(await heading.getAttribute("aria-expanded"), "true");
    assert.equal(await css(visiblePopup, "backgroundColor"), menuColor);
    if (rtl) {
      const popupBox = await visiblePopup.boundingBox();
      assert.ok(
        Math.abs(
          popupBox.x + popupBox.width - (headingBox.x + headingBox.width),
        ) < 48,
        "RTL dropdown menu must align with trigger's right edge",
      );
    }
    await closePopup();
    await visiblePopup.waitFor({ state: "hidden" });
    assert.equal(await heading.getAttribute("aria-expanded"), "false");

    await toolbar.getByTitle(/^(Insert block|درج بلوک)$/).click();
    const slashMenu = page.locator(".slash-menu");
    await slashMenu.waitFor();
    assert.equal(await css(slashMenu, "backgroundColor"), menuColor);
    return slashMenu;
  }

  await verifyMenus(false);
  await closePopup();
  const colors = toolbar.locator(".paint-tool");
  for (const [index, value, expected] of [
    [0, "#d03145", "rgb(208, 49, 69)"],
    [1, "#4fa7ef", "rgb(79, 167, 239)"],
  ]) {
    await colors.nth(index).locator("input").fill(value);
    assert.equal(
      await css(colors.nth(index).locator(".paint-swatch"), "backgroundColor"),
      expected,
    );
  }
  assert.equal(await toolbar.getByTitle("Font", { exact: true }).count(), 0);
  assert.equal(await toolbar.getByTitle("Size", { exact: true }).count(), 0);

  // Verify Obsidian-style configurable sidebar tools in Settings.
  await rail("Settings").click();
  await page
    .getByRole("button", { name: "Sidebar & tools", exact: true })
    .click();
  const tagsSwitch = page.getByRole("switch", { name: "Tags", exact: true });
  await tagsSwitch.click();
  assert.equal(await rail("Tags").count(), 0);
  await tagsSwitch.click();
  assert.equal(await rail("Tags").count(), 1);

  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByRole("button", { name: "dark", exact: true }).click();
  await title("#108675").click();
  await page.getByRole("button", { name: "Languages", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Interface language" })
    .selectOption("fa");
  await page
    .locator('.surface[aria-label="تنظیمات"] .fixed-title button')
    .click();

  await openPalette();
  await dialog.locator("input").fill("برچسب");
  await dialog.getByRole("button", { name: "برچسب‌ها", exact: true }).click();
  await page.locator('.sidebar[aria-label="برچسب‌ها"]').waitFor();
  await rail("فایل‌ها").click();
  await rail("گراف").click();
  const graph = page.locator(".surface .graph-view");
  await graph.waitFor();
  assert.equal(await css(graph, "direction"), "rtl");
  await title("گزینه‌های گراف").click();
  assert.equal(await css(graph.locator(".graph-panel"), "direction"), "rtl");
  const graphTitle = graph.locator(".graph-bar");
  assert.ok(
    (await graphTitle.locator(".graph-title").boundingBox()).x >
      (await graphTitle.locator("button").last().boundingBox()).x,
  );
  await graphTitle.locator("button").last().click();

  assert.equal(
    await css(colors.first().locator(".paint-swatch"), "backgroundColor"),
    "rgb(208, 49, 69)",
  );
  assert.equal(
    await css(colors.last().locator(".paint-swatch"), "backgroundColor"),
    "rgb(79, 167, 239)",
  );
  await size(820, 520);
  await page.keyboard.press("Control+Shift+f");
  const persianSearch = page.getByRole("textbox", { name: "جستجو در پوشه" });
  assert.ok(await focused(persianSearch));
  assert.ok(
    await persianSearch.evaluate((element) => element.clientWidth > 70),
  );
  await page.keyboard.press("Control+Shift+h");
  assert.ok(await focused(page.getByRole("textbox", { name: "یافتن" })));
  await rail("فایل‌ها").click();
  await size(1250, 760);

  const slashMenu = await verifyMenus(true);
  const contrast = await slashMenu
    .locator('[aria-selected="true"]')
    .evaluate((element) => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      function luminance(color) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        const channels = Array.from(pixel.slice(0, 3), (channel) => {
          const normalized = channel / 255;
          if (normalized <= 0.04045) {
            return normalized / 12.92;
          }
          return ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return (
          channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
        );
      }
      const style = getComputedStyle(element);
      return (
        (luminance(style.color) + 0.05) /
        (luminance(style.backgroundColor) + 0.05)
      );
    });
  assert.ok(contrast >= 4.5, "Selected block text contrast was " + contrast);
  const customAddColor = await css(rail("نوشتن یادداشت"), "backgroundColor");
  assert.notEqual(customAddColor, defaultAddColor);
  await closePopup();

  await page.getByRole("button", { name: "خروجی", exact: true }).click();
  const exportPanel = page.locator(".export");
  await exportPanel.getByTitle("صفحه و تایپوگرافی", { exact: true }).waitFor();
  assert.equal(
    await css(exportPanel.locator(".primary"), "backgroundColor"),
    customAddColor,
  );
  await exportPanel.locator(".export-settings-trigger").click();
  await exportPanel.getByRole("button", { name: "ذخیرهٔ پیش‌تنظیم" }).click();
  await dialog.getByRole("heading", { name: "نام پیش‌تنظیم" }).waitFor();
  await closePopup();

  // Verify new native in-place blocks and interactions in Native.md (switch back to English first).
  await rail("تنظیمات").click();
  await page.getByRole("button", { name: "زبان‌ها" }).click();
  await page.getByLabel("زبان رابط کاربری").selectOption("en");
  await page.getByRole("button", { name: "Updates" }).click();
  await page.getByText("Managed by package manager", { exact: true }).waitFor();
  await rail("Settings").click();

  if ((await rail("Files").getAttribute("aria-pressed")) !== "true") {
    await rail("Files").click();
  }
  await title("Native.md").click();
  const nativeEditor = page.locator(
    '.editor[data-note-path="Native.md"] .spark-page',
  );
  await nativeEditor.waitFor();

  // 1. YAML Properties card + in-place property addition
  const yamlCard = nativeEditor.locator(".yaml-properties");
  await yamlCard.waitFor();
  assert.equal(await yamlCard.locator(".yaml-raw").count(), 2);
  await yamlCard.getByLabel("empty", { exact: true }).focus();
  await yamlCard.getByLabel("empty", { exact: true }).blur();
  const numericKey = yamlCard.getByLabel("123", { exact: true }).first();
  await numericKey.fill("edited");
  await numericKey.blur();
  const standaloneKey = yamlCard.getByLabel("456", { exact: true });
  await standaloneKey.fill("updated");
  await standaloneKey.blur();
  await yamlCard.locator(".yaml-new-key").fill("owner");
  await yamlCard.locator(".yaml-new-val").fill("spark");
  await yamlCard.locator(".yaml-add-btn").click();
  const savedYaml = await workspace.waitForSavedNote("Native.md", ({ text }) =>
    text.includes("owner: spark"),
  );
  assert.match(savedYaml.text, /meta:\n  color: red # retained/);
  assert.match(savedYaml.text, /items: \[ *1, 2 *\]/);
  assert.match(savedYaml.text, /empty: null/);
  assert.match(savedYaml.text, /^123: edited$/m);
  assert.match(savedYaml.text, /^"123": separate$/m);
  assert.equal(savedYaml.text.match(/^"?123"?:/gm).length, 2);
  assert.match(savedYaml.text, /^456: updated$/m);
  assert.equal(savedYaml.text.match(/^"?456"?:/gm).length, 1);

  // 2. Native editable Callout (no modal popup) + type switching + foldable quote callout
  const callout = nativeEditor.locator(".callout-panel").first();
  await callout.waitFor();
  const bodyInk = await css(nativeEditor, "color");
  assert.equal(
    await css(callout.locator(".panel-body p").first(), "color"),
    bodyInk,
    "Callout body text must use primary ink color, not muted aside color",
  );
  await callout.locator(".callout-kind-btn").click();
  await page.getByRole("menuitem", { name: /Warning/ }).click();
  await workspace.waitForSavedNote("Native.md", ({ text }) =>
    text.includes("> [!warning]"),
  );
  const foldedQuote = nativeEditor.locator(".callout-panel.quote");
  await foldedQuote.waitFor();
  assert.equal(await foldedQuote.locator(".panel-body").isHidden(), true);
  await foldedQuote.locator(".callout-fold-btn").click();
  assert.equal(await foldedQuote.locator(".panel-body").isVisible(), true);
  await workspace.waitForSavedNote("Native.md", ({ text }) =>
    text.includes("> [!quote]+ Folded quote"),
  );

  // 2b. Native in-place HTML card and Link reference definition (no composeBlock popup)
  const htmlCard = nativeEditor.locator(".html-card");
  await htmlCard.waitFor();
  await htmlCard.getByRole("button", { name: "Split", exact: true }).click();
  assert.ok(await htmlCard.locator(".diagram-editor textarea").isVisible());
  assert.equal(await page.locator(".composer").count(), 0);
  const refDef = nativeEditor.locator(
    '.native-ref-def[data-reference-def="ref"]',
  );
  await refDef.waitFor();
  assert.equal(
    await refDef.locator("input").inputValue(),
    "https://ref.example",
  );

  // 3. In-place Mermaid diagram card with Split mode
  const diagramCard = nativeEditor.locator(".diagram-card");
  await diagramCard.waitFor();
  await diagramCard.locator(".diagram-preview svg").waitFor();
  await diagramCard.getByRole("button", { name: "Split", exact: true }).click();
  assert.ok(await diagramCard.locator(".diagram-editor textarea").isVisible());

  // 4. Native Table + row and + column strips
  const tableWrap = nativeEditor.locator(".tableWrapper.has-table-controls");
  const rowsBefore = await tableWrap.locator("tr").count();
  await tableWrap.hover();
  await tableWrap.locator(".table-add-row").click({ force: true });
  assert.equal(await tableWrap.locator("tr").count(), rowsBefore + 1);
  const colsBefore = await tableWrap
    .locator("tr")
    .first()
    .locator("th, td")
    .count();
  await tableWrap.locator(".table-add-col").click({ force: true });
  assert.equal(
    await tableWrap.locator("tr").first().locator("th, td").count(),
    colsBefore + 1,
  );

  // 5. Native Database inline column creator (no modal dialog or raw JSON composer on dblclick!)
  const db = nativeEditor.locator(".database");
  assert.equal(
    await nativeEditor.evaluate((el) =>
      getComputedStyle(el).fontFamily.includes("Spark Sans"),
    ),
    true,
  );
  await db.locator(".database-bar").dblclick();
  assert.equal(await page.locator(".composer").count(), 0);
  await db.getByRole("button", { name: "+ Column", exact: true }).click();
  assert.equal(await dialog.count(), 0);
  const remove = db.getByRole("button", { name: "Delete row" }).first();
  await remove.hover();
  assert.equal(
    await remove.evaluate((button) => getComputedStyle(button).justifyContent),
    "center",
  );
  await db.getByLabel("Column name").fill("Task");
  await db.getByRole("button", { name: "Add", exact: true }).click();
  assert.equal(await db.locator(".db-th-sort").count(), 1);
  await db.getByLabel("Column name").fill("Done");
  await db.getByLabel("Column type").selectOption("checkbox");
  await db.getByRole("button", { name: "Add", exact: true }).click();
  await db.getByRole("button", { name: "Done", exact: true }).waitFor();

  await db.locator(".db-th-sort").first().click();
  await db.getByPlaceholder("Filter rows…").fill("Archive");
  await db.getByRole("button", { name: "Delete row" }).click();
  await workspace.waitForSavedNote(
    "Native.md",
    ({ text }) => text.includes("Ship native UI") && !text.includes("Archive"),
  );
  await nativeEditor.focus();
  await page.keyboard.press("Control+z");
  await workspace.waitForSavedNote("Native.md", ({ text }) =>
    text.includes("Archive"),
  );
  // 6. Floating selection toolbar + Native inline link bar
  const sentence = nativeEditor
    .locator(":scope > p[data-block-id]")
    .filter({ hasText: "Select this word" });
  await sentence.click({ position: { x: 24, y: 12 } });
  await page.keyboard.press("Home");
  await page.keyboard.down("Shift");
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("ArrowRight");
  }
  await page.keyboard.up("Shift");
  const selectionBar = page.locator(".selection-toolbar");
  await selectionBar.waitFor();
  await selectionBar.locator(".selection-turn-into").waitFor();
  await selectionBar.getByTitle("List", { exact: true }).waitFor();
  await selectionBar.getByTitle("Numbered list", { exact: true }).waitFor();
  await selectionBar.getByTitle("Task", { exact: true }).waitFor();
  await selectionBar.getByTitle("Bold", { exact: true }).click();
  await workspace.waitForSavedNote("Native.md", ({ text }) =>
    text.includes("**Select**"),
  );
  // Color popover in the floating selection toolbar applies a text color swatch without losing selection.
  await selectionBar.locator(".selection-color-btn").click();
  await page
    .locator(".selection-color-popover .selection-swatch")
    .nth(5)
    .click();
  await workspace.waitForSavedNote("Native.md", ({ text }) =>
    text.includes('<span style="color:'),
  );

  await sentence.locator('a[data-destination="https://example.com"]').click();
  await page.locator(".link-bar").waitFor();
  assert.equal(
    await page.locator(".link-bar input").inputValue(),
    "https://example.com",
  );
  // Toolbar Link button opens native .link-bar (not floating .composer dialog)
  await sentence.click({ position: { x: 10, y: 10 } });
  await toolbar.getByTitle("Link", { exact: true }).click();
  await page.locator(".link-bar input").waitFor();
  assert.equal(await page.locator(".composer").count(), 0);
  await closePopup();

  // Finish scrolling before activating the next link. Scrolling dismisses the bar.
  const formattedLink = nativeEditor.getByText("two", { exact: true });
  await formattedLink.evaluate((element) =>
    element.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await formattedLink.click();
  const destination = page.locator(".link-bar input");
  await destination.fill("https://new.example");
  await destination.press("Enter");
  const savedLinks = await workspace.waitForSavedNote("Native.md", ({ text }) =>
    text.includes("https://new.example"),
  );
  assert.ok(!savedLinks.text.includes("https://old.example"));
  assert.match(savedLinks.text, /\*\*two\*\*/);

  const mathLine = nativeEditor
    .locator(":scope > p")
    .filter({ hasText: "and abc" });
  await mathLine.click();
  await page.keyboard.press("End");
  await page.keyboard.type("$y$");
  await workspace.waitForSavedNote("Native.md", ({ text }) =>
    text.includes("Before $x$ and abc$y$"),
  );

  const tableHandle = nativeEditor.locator(
    ".block-handle:has(+ .tableWrapper)",
  );
  await tableWrap.scrollIntoViewIfNeeded();
  await tableWrap.locator("td").first().hover();
  assert.equal(await css(tableHandle, "opacity"), "0");
  await tableHandle.hover();
  assert.equal(await css(tableHandle, "opacity"), "1");
  assert.equal(await css(tableHandle, "transitionDuration"), "0s");
  const tableId = await tableWrap.getAttribute("data-block-id");
  assert.ok(tableId);
  await tableHandle.dragTo(db, { steps: 12 });
  const moved = await workspace.waitForSavedNote(
    "Native.md",
    ({ document }) => document.blocks.at(-2).id === tableId,
  );
  assert.equal(
    moved.document.blocks.at(-2).node.content.length,
    rowsBefore + 1,
  );
  await page.keyboard.press("Control+z");
  await workspace.waitForSavedNote(
    "Native.md",
    ({ document }) => document.blocks.at(-1).id === tableId,
  );

  // 7. Verify Escape cancellation and synchronous draft-flush on immediate tab close across all native widgets.
  {
    const openWidgetDrafts = async () => {
      await title("WidgetDrafts.md").click();
      const view = page.locator(
        '.editor:visible[data-note-path="WidgetDrafts.md"] .spark-page',
      );
      await view.waitFor();
      return view;
    };
    const closeWidgetDraftsTab = async () => {
      const tab = page
        .locator(".dv-tab")
        .filter({ hasText: "WidgetDrafts.md" })
        .first();
      await tab.click({ button: "middle" });
      await tab.waitFor({ state: "detached" });
    };

    let widgets = await openWidgetDrafts();
    const beforeEscape = (await workspace.readNativeNote("WidgetDrafts.md"))
      .raw;

    // Escape cancels uncommitted drafts without saving across all audited widgets.
    const yamlOwner = widgets.locator('.yaml-val[aria-label="owner"]');
    await yamlOwner.fill("cancelled-owner");
    await yamlOwner.press("Escape");

    const calloutTitle = widgets.locator(".callout-title-input");
    await calloutTitle.fill("Cancelled title");
    await calloutTitle.press("Escape");

    await widgets.locator(".inline-math").first().click();
    const inlineInput = page.locator(".composer.inline textarea");
    await inlineInput.waitFor();
    await inlineInput.fill("z^9");
    await inlineInput.press("Escape");

    const draftHtmlCard = widgets.locator(".html-card");
    await draftHtmlCard
      .getByRole("button", { name: "Code", exact: true })
      .click();
    const htmlTextarea = draftHtmlCard.locator("textarea");
    await htmlTextarea.waitFor();
    await htmlTextarea.fill("<div>Cancelled HTML</div>");
    await htmlTextarea.press("Escape");

    const draftMermaidCard = widgets.locator(".diagram-card");
    await draftMermaidCard
      .getByRole("button", { name: "Code", exact: true })
      .click();
    const mermaidTextarea = draftMermaidCard.locator("textarea");
    await mermaidTextarea.waitFor();
    await mermaidTextarea.fill("flowchart LR\n  X --> Y");
    await mermaidTextarea.press("Escape");

    const draftEmbedCard = widgets.locator(".embed-card");
    await draftEmbedCard
      .getByRole("button", { name: "Change", exact: true })
      .click();
    const embedInput = draftEmbedCard.locator(".embed-target-input");
    await embedInput.waitFor();
    await embedInput.fill("Other");
    await embedInput.press("Escape");

    const footnoteInput = widgets.locator(".fn-inline-input").first();
    await footnoteInput.fill("Cancelled footnote");
    await footnoteInput.press("Escape");

    const refInput = widgets.locator(".ref-def-input");
    await refInput.fill("https://cancelled.example");
    await refInput.press("Escape");

    await closeWidgetDraftsTab();
    assert.equal(
      (await workspace.readNativeNote("WidgetDrafts.md")).raw,
      beforeEscape,
      "Escape-cancelled widget drafts must never modify the document on disk",
    );

    // Immediate tab close synchronously flushes each active widget draft without pressing Enter.
    const draftCases = [
      {
        label: "YAML property",
        edit: async (view) => {
          const input = view.locator('.yaml-val[aria-label="owner"]');
          await input.fill("bob");
        },
        check: (text) => text.includes("owner: bob"),
      },
      {
        label: "Callout title",
        edit: async (view) => {
          const input = view.locator(".callout-title-input");
          await input.fill("Flushed title");
        },
        check: (text) => text.includes("> [!tip] Flushed title"),
      },
      {
        label: "Inline equation",
        edit: async (view) => {
          await view.locator(".inline-math").first().click();
          const input = page.locator(".composer.inline textarea");
          await input.waitFor();
          await input.fill("y^2 + 1");
        },
        check: (text) => text.includes("$y^2 + 1$"),
      },
      {
        label: "HTML block",
        edit: async (view) => {
          const card = view.locator(".html-card");
          await card.getByRole("button", { name: "Code", exact: true }).click();
          const area = card.locator("textarea");
          await area.waitFor();
          await area.fill("<div>Flushed HTML</div>");
        },
        check: (text) => text.includes("<div>Flushed HTML</div>"),
      },
      {
        label: "Mermaid diagram",
        edit: async (view) => {
          const card = view.locator(".diagram-card");
          await card.getByRole("button", { name: "Code", exact: true }).click();
          const area = card.locator("textarea");
          await area.waitFor();
          await area.fill("flowchart LR\n  A --> C");
        },
        check: (text) => text.includes("A --> C"),
      },
      {
        label: "Embed target",
        edit: async (view) => {
          const card = view.locator(".embed-card");
          await card
            .getByRole("button", { name: "Change", exact: true })
            .click();
          const input = card.locator(".embed-target-input");
          await input.waitFor();
          await input.fill("Other");
        },
        check: (text) => text.includes("![[Other]]"),
      },
      {
        label: "Footnote",
        edit: async (view) => {
          const input = view.locator(".fn-inline-input").first();
          await input.fill("Flushed footnote");
        },
        check: (text) => text.includes("[^f1]: Flushed footnote"),
      },
      {
        label: "Link reference definition",
        edit: async (view) => {
          const input = view.locator(".ref-def-input");
          await input.fill("https://flushed.example");
        },
        check: (text) => text.includes("[ref]: https://flushed.example"),
      },
    ];

    for (const item of draftCases) {
      widgets = await openWidgetDrafts();
      await item.edit(widgets);
      await closeWidgetDraftsTab();
      await workspace.waitForSavedNote("WidgetDrafts.md", ({ text }) =>
        item.check(text),
      );
    }

    // Repeated widget edits, replacement, Undo/Redo, and tab close leave no stale flushers.
    widgets = await openWidgetDrafts();
    for (const nextOwner of ["carol", "dave"]) {
      const ownerInput = widgets.locator('.yaml-val[aria-label="owner"]');
      await ownerInput.fill(nextOwner);
      await ownerInput.press("Enter");
      await workspace.waitForSavedNote("WidgetDrafts.md", ({ text }) =>
        text.includes("owner: " + nextOwner),
      );
    }
    await widgets.locator(":scope > p").first().click();
    await page.keyboard.press("Control+z");
    await workspace.waitForSavedNote("WidgetDrafts.md", ({ text }) =>
      text.includes("owner: carol"),
    );
    await page.keyboard.press("Control+Shift+z");
    await workspace.waitForSavedNote("WidgetDrafts.md", ({ text }) =>
      text.includes("owner: dave"),
    );
    await closeWidgetDraftsTab();
    assert.ok(
      (await workspace.readNativeNote("WidgetDrafts.md")).text.includes(
        "owner: dave",
      ),
    );
  }

  assert.deepEqual(errors, []);
  console.log(
    "Verified native UI consistency, RTL alignment, contextual toolbar, menus, dialogs, configurable sidebar, and all native in-place widgets",
  );
} finally {
  await workspace.cleanup(app);
}
