// Exercise the packaged UI against an isolated userData directory and a temporary vault.
import { _electron as electron } from "playwright";
import { importDocument, readSource } from "../../src/core/document.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "spark-test-"));
const vault = path.join(temporary, "vault");
const profile = path.join(temporary, "profile");
await fs.mkdir(vault);
await fs.mkdir(profile);
await fs.copyFile("resources/icon.png", path.join(vault, "picture.png"));
await fs.mkdir(path.join(vault, "images"));
for (const file of [
  "Pasted image (A).png",
  "Picture 100% #+ عکس.png",
  "Literal%20name.png",
]) {
  await fs.copyFile("resources/icon.png", path.join(vault, "images", file));
}
const example = {
  manifest: JSON.parse(
    await fs.readFile("plugins/example/manifest.json", "utf8"),
  ),
  code: await fs.readFile("plugins/example/index.js", "utf8"),
  enabled: true,
};

const content =
  "# Spark test\n\n- [ ] مطالعه\n\n[[Other|My Title]]\n\n" +
  "![Encoded filename](images/Pasted%20image%20%28A%29.png) " +
  "![[images/Picture%20100%%20%23%2B%20%D8%B9%DA%A9%D8%B3.png|Fallback filename|96]] " +
  '<img src="images/Literal%2520name.png" alt="Literal percent filename">\n\n' +
  "> [!warning] Check\n> Details\n\n$$\nx^2 + y^2\n$$\n\nHello [^a]\n\n[^a]: Example footnote\n\n$$\n" +
  Array(85).fill("a^2").join("+") +
  "\n$$\n\n![[picture.png|Example|120]]";
const exportContent =
  content
    .replace("Hello [^a]", "AnchorFirst [^a]")
    .replace("Example footnote", "Shared footnote words") +
  "\n\n" +
  "7. FirstReading\n\n8. SecondReading\n   - NestedReading\n\n- [x] CompletedReading\n\n" +
  Array.from({ length: 900 }, (_, index) => "Sample" + index).join(" ") +
  "\n\nجای پاورقی ۱۲۳۴۵ AnchorLast [^a] and AnotherAnchor [^b]\n\n" +
  "رتبهٔ $j=4$ در فهرست\n\n" +
  "| Item | Value |\n| --- | --- |\n| Test | TableValue |\n\n" +
  "~~~js\nconst example = 45; // فارسی\n~~~\n\n[External](https://example.com)\n\n[^b]: Second footnote text";
async function writeNote(name, value) {
  await fs.writeFile(path.join(vault, name + ".spark"), importDocument(value));
}
async function readNote(name) {
  return readSource(
    await fs.readFile(path.join(vault, name + ".spark"), "utf8"),
    true,
  );
}
await writeNote("Test.md", content);
await writeNote("Export.md", exportContent);
await writeNote(
  "Oversized.md",
  "Anchor [^long]\n\n[^long]: " + "A footnote that cannot fit. ".repeat(550),
);
await writeNote("Other.md", "# Other");
await fs.writeFile(
  path.join(profile, "local.json"),
  JSON.stringify({
    last: vault,
    vaults: {},
    layouts: {},
    plugins: { "date-stamp": example },
  }),
);
const args = ["--user-data-dir=" + profile, "--disable-gpu"];
if (!process.env.SPARK_BINARY) {
  args.push(".");
}
const app = await electron.launch({
  args,
  executablePath: process.env.SPARK_BINARY,
  timeout: 15000,
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(7500);
  page.on("pageerror", (error) => console.error("UI error", error));
  const directImageRequests = [];
  page.on("request", (request) => {
    if (request.url().startsWith("spark://app/images/")) {
      directImageRequests.push(request.url());
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      console.error(message.text());
    }
  });
  await page.waitForLoadState("domcontentloaded");
  console.log(await page.title());
  await page.getByTitle("Test.md", { exact: true }).first().click();
  await page.locator(".spark-page h1").first().waitFor();
  await page.getByText("My Title", { exact: true }).waitFor();
  for (const alt of [
    "Encoded filename",
    "Fallback filename",
    "Literal percent filename",
  ]) {
    const image = page.getByRole("img", { name: alt, exact: true });
    await image.waitFor();
    assert.ok(await image.evaluate((element) => element.naturalWidth > 0));
  }
  assert.equal(await readNote("Test.md"), content);
  assert.deepEqual(directImageRequests, []);
  await page.locator(".equation svg").first().waitFor();
  await page
    .locator(".spark-page img:not(.ProseMirror-separator)")
    .first()
    .waitFor();
  const photo = page.getByRole("img", {
    name: "Encoded filename",
    exact: true,
  });
  await photo.hover();
  await photo.locator("..").getByTitle("Edit caption").click();
  await page.getByLabel("Image caption").fill("Changed caption");
  await page.getByLabel("Image caption").press("Enter");
  await page
    .getByRole("img", { name: "Changed caption", exact: true })
    .waitFor();
  await page.keyboard.press("Control+z");
  await photo.waitFor();
  await page.locator(".task-toggle").check();
  await page.waitForTimeout(800);
  assert.match(await readNote("Test.md"), /\[x\]/);
  await page.locator('.mode-switch button[aria-label="Read-only"]').click();
  assert.ok(await page.locator(".task-toggle").isDisabled());
  assert.equal(
    await page.locator('.mode-switch button[aria-label="Source"]').count(),
    0,
  );
  assert.match(await readNote("Test.md"), /\[\[Other/);
  await page.locator('.mode-switch button[aria-label="Live"]').click();
  await page.getByTitle("Export.md", { exact: true }).first().click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const exportPanel = page.locator(".export");
  const preview = exportPanel.locator(".preview");
  const firstPage = preview.locator('[data-page-number="1"]');
  const secondPage = preview.locator('[data-page-number="2"]');
  await firstPage
    .locator("canvas")
    .waitFor({ timeout: 22000 })
    .catch(async (error) => {
      console.error(
        await exportPanel.locator('[role="alert"]').allTextContents(),
      );
      throw error;
    });
  const magnifier = exportPanel.getByRole("button", { name: "Magnifier" });
  const glass = page.locator(".pdf-magnifier");
  await magnifier.click();
  assert.equal(await magnifier.getAttribute("aria-pressed"), "true");
  await firstPage.locator(".textLayer span").first().hover({ force: true });
  await glass.waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".pdf-magnifier");
    const pixels = canvas
      .getContext("2d")
      .getImageData(0, 0, canvas.width, canvas.height).data;
    return pixels.some(
      (channel, i) => i % 4 === 0 && channel < 180 && pixels[i + 3] > 0,
    );
  });
  await magnifier.hover();
  await glass.waitFor({ state: "hidden" });
  await secondPage.scrollIntoViewIfNeeded();
  await secondPage.locator("canvas").waitFor();
  await secondPage.locator("canvas").first().hover({ force: true });
  await glass.waitFor();
  assert.ok(await preview.evaluate((element) => element.scrollTop > 0));
  await firstPage.scrollIntoViewIfNeeded();
  await firstPage.locator("canvas").waitFor();
  const fitWidth = (await firstPage.boundingBox()).width;
  await exportPanel
    .getByRole("button", { name: "Zoom in", exact: true })
    .click();
  await page.waitForFunction(
    (width) =>
      document
        .querySelector('.export .page[data-page-number="1"]')
        .getBoundingClientRect().width > width,
    fitWidth,
  );
  await firstPage.locator("canvas").first().hover({ force: true });
  await glass.waitFor();
  await page.keyboard.press("Escape");
  await glass.waitFor({ state: "detached" });
  assert.equal(await magnifier.getAttribute("aria-pressed"), "false");
  await exportPanel
    .getByRole("button", { name: "Fit width", exact: true })
    .click();
  await page.waitForFunction(
    (width) =>
      Math.abs(
        document
          .querySelector('.export .page[data-page-number="1"]')
          .getBoundingClientRect().width - width,
      ) < 2,
    fitWidth,
  );
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
  }, temporary);

  const selectTheme = exportPanel.getByRole("button", {
    name: "Document theme",
    exact: true,
  });
  const openExport = exportPanel.getByRole("button", {
    name: "Export files",
    exact: true,
  });
  const saveBatch = exportPanel.getByRole("button", {
    name: "Save 3 files",
    exact: true,
  });
  await openExport.click();
  await exportPanel
    .getByRole("checkbox", { name: "HTML", exact: true })
    .check();
  await page.screenshot({ path: "/tmp/spark-export-preview.png" });
  await exportPanel
    .getByRole("checkbox", { name: "Word", exact: true })
    .check();
  await page.keyboard.press("Escape");
  await selectTheme.click();
  assert.equal(await page.getByRole("menuitem").count(), 7);
  await page.getByRole("menuitem", { name: "Handout", exact: true }).click();
  await selectTheme.click();
  await page.getByRole("menuitem", { name: "Report", exact: true }).click();
  assert.equal(
    await page.locator('.mode-switch button[aria-label="Source"]').count(),
    0,
  );
  assert.ok(
    (await readNote("Export.md")) === exportContent,
    "opening the export preview should preserve the Markdown",
  );
  await page.locator(".spark-page:visible .block-handle").last().click();
  await page.getByText("Add paragraph below", { exact: true }).click();
  await page.keyboard.insertText("LatestExportText");
  await openExport.click();
  await saveBatch.click();
  await page
    .getByText("Saved · 3", { exact: true })
    .waitFor({ timeout: 25000 });

  const html = await fs.readFile(path.join(temporary, "Export.html"), "utf8");
  assert.match(html, /data:image\/png;base64/);
  for (const alt of [
    "Encoded filename",
    "Fallback filename",
    "Literal percent filename",
  ]) {
    assert.ok(html.includes('alt="' + alt + '"'));
  }
  assert.match(html, /data-theme="Report"/);
  assert.match(html, /<title>Spark test<\/title>/);
  assert.match(html, /data-ordinal="7"/);
  assert.match(html, /LatestExportText/);
  assert.match(html, /TableValue/);
  assert.match(html, /data-print-color="#[a-f0-9]{6}"/i);
  assert.match(html, /href="https:\/\/example.com"/);
  const htmlPages = await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, "text/html");
    const picture = doc.querySelector('img[alt="Example"]');
    if (!picture?.closest(".print-figure")) {
      throw Error("Standalone pictures should be centered with their captions");
    }
    const inline = doc.querySelector(".inline-math svg");
    if (
      !inline?.style.width.endsWith("em") ||
      !inline.style.verticalAlign.startsWith("-") ||
      !inline.style.verticalAlign.endsWith("em")
    ) {
      throw Error("Inline math should be sized and aligned before pagination");
    }
    return [...doc.querySelectorAll(".export-paper")].map((sheet) => ({
      body: sheet.querySelector(".export-flow").textContent,
      notes: sheet.querySelector(".export-notes").textContent,
      links: [...sheet.querySelectorAll("sup a")].every((link) =>
        [...sheet.querySelectorAll(".export-note")].some(
          (note) => "#" + note.id === link.getAttribute("href"),
        ),
      ),
    }));
  }, html);
  const first = htmlPages.findIndex(({ body }) => body.includes("AnchorFirst"));
  const last = htmlPages.findIndex(({ body }) => body.includes("AnchorLast"));
  assert.ok(first >= 0 && last > first);
  assert.match(htmlPages[first].notes, /Shared footnote words/);
  assert.match(htmlPages[last].notes, /Shared footnote words/);
  assert.match(htmlPages[last].notes, /Second footnote text/);
  assert.ok(htmlPages.every(({ links }) => links));
  const htmlWords = htmlPages
    .map(({ body }) => body.match(/Sample\d+/g) ?? [])
    .flat();
  assert.deepEqual(
    htmlWords,
    Array.from({ length: 900 }, (_, index) => "Sample" + index),
  );

  const pdf = await fs.readFile(path.join(temporary, "Export.pdf"));
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  const documentPdf = await getDocument({
    data: new Uint8Array(pdf),
    isEvalSupported: false,
  }).promise;
  try {
    assert.match((await documentPdf.getMetadata()).info.Creator, /XeTeX/);
    assert.equal(documentPdf.numPages, htmlPages.length);
    const firstSheet = await documentPdf.getPage(1);
    const firstText = (await firstSheet.getTextContent()).items;
    const heading = firstText.find(
      (item) => item.str?.includes("Spark test") && item.height > 11,
    );
    const paragraph = firstText.find((item) => item.str?.includes("My Title"));
    assert.ok(Math.abs(heading?.height - 14) < 0.01, "14 pt PDF heading");
    assert.ok(Math.abs(paragraph?.height - 12) < 0.01, "12 pt PDF body");
    for (const [pageIndex, anchor, footnote] of [
      [first, "AnchorFirst", "Shared footnote words"],
      [last, "AnchorLast", "Shared footnote words"],
      [last, "AnotherAnchor", "Second footnote text"],
    ]) {
      const sheet = await documentPdf.getPage(pageIndex + 1);
      const { items } = await sheet.getTextContent();
      const location = items.find((item) => item.str?.includes(anchor));
      const explanation = items.find((item) => item.str?.includes(footnote));
      assert.ok(
        location &&
          explanation &&
          explanation.transform[5] < location.transform[5],
        anchor + " and its footnote should be on PDF page " + (pageIndex + 1),
      );
    }
    const pages = await Promise.all(
      Array.from({ length: documentPdf.numPages }, async (_, index) =>
        (await (await documentPdf.getPage(index + 1)).getTextContent()).items
          .map((item) => item.str)
          .join(" "),
      ),
    );
    assert.match(pages.join(" "), /LatestExportText/);
    assert.match(pages.join(" "), /۱۲۳۴۵/);
    // XeTeX maps joined letters to presentation forms. Normalize for comparison.
    // B Nazanin maps the final yeh glyph to Arabic yeh in the PDF text layer.
    const normalized = pages.join(" ").normalize("NFKC").replaceAll("ي", "ی");
    assert.match(normalized, /پاورقی/);
    assert.match(
      normalized,
      /7\.\s*FirstReading\s*8\.\s*SecondReading\s*•\s*NestedReading/,
    );
    assert.match(normalized, /CompletedReading/);
    assert.match(normalized, /j\s*=\s*4/, "Inline math should be PDF text");
  } finally {
    await documentPdf.destroy();
  }

  const archive = await JSZip.loadAsync(
    await fs.readFile(path.join(temporary, "Export.docx")),
  );
  assert.ok(Object.keys(archive.files).some((file) => file.endsWith(".png")));
  const wordNotes = await archive.file("word/footnotes.xml").async("string");
  const wordDoc = await archive.file("word/document.xml").async("string");
  assert.equal([...wordNotes.matchAll(/Shared footnote words/g)].length, 2);
  assert.match(wordNotes, /Second footnote text/);
  assert.match(wordDoc, /w:pos w:val="pageBottom"/);
  assert.equal([...wordDoc.matchAll(/<w:footnoteReference w:id="/g)].length, 3);
  assert.match(wordDoc, /LatestExportText/);
  assert.match(wordDoc, /m:oMath/);
  assert.match(wordDoc, /w:start="960"/);
  assert.match(wordDoc, /☑/);
  assert.match(wordDoc, /<w:tab\/>/);
  assert.match(
    await archive.file("word/header1.xml").async("string"),
    />Spark test</,
  );
  assert.match(
    await archive.file("word/styles.xml").async("string"),
    /30549c/i,
  );

  // Retrying a batch keeps existing files and still saves missing formats.
  await page.waitForFunction(async () =>
    (await window.spark.note("Export.md")).text.includes("LatestExportText"),
  );
  const editedSource = await readNote("Export.md");
  await fs.unlink(path.join(temporary, "Export.html"));
  await openExport.click();
  await saveBatch.click();
  await page
    .getByText(/Export\.pdf — File already exists/)
    .waitFor({ timeout: 25000 });
  assert.deepEqual(await fs.readFile(path.join(temporary, "Export.pdf")), pdf);
  assert.match(
    await fs.readFile(path.join(temporary, "Export.html"), "utf8"),
    /LatestExportText/,
  );
  await exportPanel
    .getByRole("button", { name: "Page & typography", exact: true })
    .click();
  await exportPanel.getByRole("button", { name: "Save preset" }).click();
  await page.locator(".modal input").fill("Custom report");
  await page.locator(".modal input").press("Enter");
  let preferences;
  for (let attempt = 0; attempt < 30; attempt++) {
    const saved = await fs
      .readFile(path.join(profile, "preferences.json"), "utf8")
      .catch(() => "{}");
    preferences = JSON.parse(saved);
    if (preferences.presets?.["Custom report"]) {
      break;
    }
    await page.waitForTimeout(100);
  }
  assert.equal(preferences.presets?.["Custom report"]?.theme, "Report");
  assert.ok(
    (await readNote("Export.md")) === editedSource,
    "export should preserve the exact source after the user's edit",
  );

  await page.getByTitle("Oversized.md", { exact: true }).first().click();
  await exportPanel
    .getByRole("alert")
    .filter({ hasText: "does not fit on a page" })
    .waitFor();
  await openExport.click();
  await saveBatch.click();
  await page
    .locator(".toast")
    .filter({ hasText: "does not fit on a page" })
    .waitFor();
  assert.equal(
    (await fs.readdir(temporary)).some((name) => name.startsWith("Oversized.")),
    false,
  );

  await page.getByTitle("Files", { exact: true }).first().click();
  assert.equal(await page.locator(".sidebar").count(), 0);
  await page.getByTitle("Search", { exact: true }).first().click();
  await page.getByPlaceholder("Find in vault").fill("مطالعه");
  await page.locator(".result").first().waitFor();
  await page.getByTitle("Graph", { exact: true }).first().click();
  await page.locator(".graph-canvas canvas").first().waitFor();
  await page.getByTitle("Graph options", { exact: true }).click();
  await page.locator(".graph-panel").waitFor();
  await page.locator(".graph-canvas canvas").hover();
  await page.mouse.wheel(0, -140);
  await page.getByTitle("Fit to screen", { exact: true }).click();
  await page.screenshot({ path: "/tmp/spark-graph.png" });
  const createInlineNote = async (name) => {
    if ((await page.locator(".explorer-header").count()) === 0) {
      await page.getByTitle("Files", { exact: true }).first().click();
    }
    await page
      .locator(".explorer-header")
      .getByTitle("New note", { exact: true })
      .click();
    const input = page.locator(".file-create-input");
    await input.waitFor();
    await input.fill(name);
    await input.press("Enter");
  };
  await page.getByTitle("Files", { exact: true }).first().click();
  await createInlineNote("New");
  await page
    .locator(".editor:visible")
    .filter({ hasText: "New" })
    .locator(".spark-page")
    .first()
    .waitFor();
  const contentArea = page.locator(".spark-page:visible").last();
  await contentArea.click();
  await page.keyboard.type("Sample text");
  await page.keyboard.press("Control+a");
  await page
    .locator(".selection-toolbar")
    .getByTitle("Bold", { exact: true })
    .click();
  await page.waitForTimeout(800);
  assert.equal(await readNote("New.md"), "**Sample text**");
  await page
    .locator(".selection-toolbar")
    .getByTitle("Bold", { exact: true })
    .click();
  await page.waitForTimeout(800);
  assert.equal(await readNote("New.md"), "Sample text");
  await page.keyboard.press("Control+k");
  await page.getByText("date-stamp · Insert date", { exact: true }).click();
  await page.waitForTimeout(800);
  assert.match(await readNote("New.md"), /\d{4}-\d{2}-\d{2}/);
  await writeNote("New.md", "# Updated externally");
  await page.getByText("Updated externally", { exact: true }).waitFor();
  await page.getByTitle("Outline", { exact: true }).first().click();
  await page.keyboard.press("Control+k");

  assert.equal(
    await page.getByText("Move to new window", { exact: true }).count(),
    0,
  );
  await page.keyboard.press("Escape");
  await page
    .getByTitle("New.md", { exact: true })
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy", exact: true }).waitFor();
  assert.equal(await page.locator(".modal").count(), 0);
  assert.equal(app.windows().length, 1);
  await page.keyboard.press("Escape");
  await createInlineNote("Blocks");
  await page
    .locator(".editor:visible")
    .filter({ hasText: "Blocks" })
    .locator(".spark-page")
    .first()
    .waitFor();
  await page.locator(".spark-page:visible").last().click();
  await page.keyboard.type("/");
  await page
    .locator(".slash-menu")
    .getByText("Database", { exact: true })
    .click();
  await page
    .locator(".database tbody input:visible")
    .first()
    .fill("Updated row");
  await page.locator(".database tbody input:visible").first().press("Tab");
  await page.waitForTimeout(800);
  assert.match(await readNote("Blocks.md"), /Updated row/);
  await createInlineNote("Conflicts");
  await page
    .locator(".editor:visible")
    .filter({ hasText: "Conflicts" })
    .locator(".spark-page")
    .first()
    .waitFor();
  await page.locator(".spark-page:visible").last().click();
  await page.keyboard.type("Local change");
  await writeNote("Conflicts.md", "External change");
  await page.getByText("Keep both", { exact: true }).click();
  assert.equal(await readNote("Conflicts.md"), "External change");
  const localCopy = (await fs.readdir(vault)).find((name) =>
    name.startsWith("Conflicts-local-"),
  );
  assert.equal(
    readSource(await fs.readFile(path.join(vault, localCopy), "utf8"), true),
    "Local change",
  );
  await createInlineNote("Math");
  await page
    .locator(".editor:visible")
    .filter({ hasText: "Math" })
    .locator(".spark-page")
    .first()
    .waitFor();
  await page.locator(".spark-page:visible").last().click();
  await page.keyboard.press("Control+Shift+m");
  await page.locator(".composer textarea").fill("x^2");
  await page.locator(".composer button.primary").click();
  await page.locator(".spark-page:visible .equation svg").first().waitFor();
  await page.waitForTimeout(700);
  assert.equal(await readNote("Math.md"), "$$\nx^2\n$$\n\n");
  await page.keyboard.insertText("ادامه");
  await page.waitForTimeout(700);
  assert.equal(await readNote("Math.md"), "$$\nx^2\n$$\n\nادامه");
  await createInlineNote("Query");
  await page
    .locator(".editor:visible")
    .filter({ hasText: "Query" })
    .locator(".spark-page")
    .first()
    .waitFor();
  await page.locator(".spark-page:visible").last().click();
  await page.keyboard.type("/");
  await page
    .locator(".slash-menu")
    .getByText("Vault query", { exact: true })
    .click();
  const cell = page
    .locator(".database:visible tr")
    .filter({ hasText: "Other.md" })
    .locator("input");
  await cell.fill("Complete");
  await cell.press("Tab");
  await page.waitForTimeout(650);
  assert.match(await readNote("Other.md"), /status: Complete/);
  console.log("Verified toolbar math dialog and YAML query edits");
  console.log("Verified preservation of simultaneous local and external edits");
  console.log("Verified slash menu and database persistence");
  console.log("Verified plugin, external change and in-window menu");
  console.log("Verified search, graph, creation and formatting");
  console.log("Verified HTML, PDF and DOCX in", temporary);
  console.log(
    "Verified live mode, native persistence, task saving, read-only and PDF preview",
  );
} catch (error) {
  const page = await app.firstWindow();
  console.error((await page.locator("body").innerText()).slice(0, 800));
  await page.screenshot({ path: "/tmp/spark-error.png" });
  throw error;
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
