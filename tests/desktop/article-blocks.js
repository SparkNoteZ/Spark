import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createDesktopWorkspace } from "./desktop-helper.js";
import {
  defaultArticleTitle,
  defaultTableOfContents,
} from "../../src/core/articleBlocks.js";
import { objectSource } from "../../src/core/objectBlocks.js";

const workspace = await createDesktopWorkspace("spark-article-blocks-");
const longFiller = Array.from(
  { length: 240 },
  (_, index) => "FillerWord" + index,
).join(" ");

const titleBlockMd = objectSource(defaultArticleTitle());
const tocBlockMd = objectSource(defaultTableOfContents());

await workspace.writeNativeNote(
  "EmbeddedArticle.md",
  [
    "# InnerDocument",
    titleBlockMd,
    tocBlockMd,
    "InsideLeft",
    "## Nested topic",
    "InsideRight",
  ].join("\n\n"),
);
await workspace.writeNativeNote(
  "ParentArticle.md",
  [
    "# ParentDocument",
    titleBlockMd,
    titleBlockMd,
    tocBlockMd,
    "BeforeEmbed",
    "![[EmbeddedArticle]]",
    "AfterEmbed",
    "## LocalTopic",
    "> [!warning]- Folded warning\n> Keep this message.",
  ].join("\n\n"),
);
await workspace.writeNativeNote(
  "HiddenArticle.md",
  [
    "# SecretHeading",
    objectSource({
      ...defaultArticleTitle(),
      title: { mode: "hidden", value: "" },
    }),
    tocBlockMd,
    "## First topic",
    "VisibleBody",
  ].join("\n\n"),
);

// Acceptance note starts empty after the first H1 so we insert /title and /toc via slash menu.
await workspace.writeNativeNote("Acceptance.md", "");

// Duplicate H1 note with two identical H1s ("Overview") and two identical H2s ("Details") on separate pages.
const duplicateSource = [
  "# Overview",
  titleBlockMd,
  tocBlockMd,
  "Opening paragraph before body sections.",
  longFiller,
  "# Overview",
  "## Details",
  longFiller,
  "## Details",
  "Final section body.",
].join("\n\n");
await workspace.writeNativeNote("Duplicates.md", duplicateSource);

// Bilingual long title + missing author/hidden date note.
const bilingualTitle = objectSource({
  type: "article-title",
  version: 1,
  title: {
    mode: "manual",
    value:
      "تحلیل مدارهای الکتریکی پیشرفته — Advanced Electric Circuit Analysis and Signal Processing",
  },
  author: { mode: "auto", value: "" },
  date: { mode: "hidden", value: "" },
});
await workspace.writeNativeNote(
  "Bilingual.md",
  [
    bilingualTitle,
    tocBlockMd,
    "## مقدمهٔ فارسی",
    "پاراگراف نمونه برای آزمایش دوزبانه.",
    "## English Summary",
    "Body text for bilingual verification.",
  ].join("\n\n"),
);

// Multi-page TOC note (48 headings so the TOC itself spans multiple pages).
const multiPageSections = [];
for (let i = 1; i <= 48; i++) {
  multiPageSections.push(`## Section Heading Number ${i}`);
  if (i % 6 === 0) {
    multiPageSections.push(longFiller);
  } else {
    multiPageSections.push(`Content paragraph for section ${i}.`);
  }
}
await workspace.writeNativeNote(
  "MultiPageToc.md",
  ["# Long Monograph", titleBlockMd, tocBlockMd, ...multiPageSections].join(
    "\n\n",
  ),
);

// Pin fixed mtime on Acceptance.md so initial auto date is deterministic.
const fixedDate = new Date("2026-12-30T12:00:00Z");
await fs.utimes(
  path.join(workspace.vault, "Acceptance.md.spark"),
  fixedDate,
  fixedDate,
);

const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 15000,
});

async function waitPreviewReady(panel) {
  await panel.locator(".export-status-ready").waitFor({ timeout: 25000 });
  await panel.locator('.preview [data-page-number="1"] canvas').waitFor({
    timeout: 25000,
  });
}

async function exportPdf(panel, fileName) {
  const target = path.join(workspace.root, fileName);
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, target);
  await panel
    .getByRole("button", { name: "Export files", exact: true })
    .click();
  await panel.getByRole("button", { name: "Save 1 file", exact: true }).click();
  await page.getByText("Saved · 1", { exact: true }).waitFor({
    timeout: 25000,
  });
  return target;
}

async function inspectPdf(filePath) {
  const bytes = await fs.readFile(filePath);
  assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
  const doc = await getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
  }).promise;
  try {
    const pages = [];
    const links = [];
    for (let index = 1; index <= doc.numPages; index++) {
      const sheet = await doc.getPage(index);
      const textContent = await sheet.getTextContent();
      const text = textContent.items.map((item) => item.str).join(" ");
      pages.push({ page: index, text, items: textContent.items });
      const annots = await sheet.getAnnotations();
      for (const annot of annots) {
        if (!annot.dest) {
          continue;
        }
        const dest = await doc.getDestination(annot.dest);
        const destPage = dest ? (await doc.getPageIndex(dest[0])) + 1 : -1;
        links.push({
          fromPage: index,
          destPage,
          destY: dest ? Math.round(dest[3]) : null,
          rect: annot.rect,
        });
      }
    }
    return { numPages: doc.numPages, pages, links };
  } finally {
    await doc.destroy();
  }
}

try {
  const openNote = (name) =>
    page.getByTitle(name, { exact: true }).first().click();

  // 0. Configure Author name in Settings -> PDF & preview.
  await page.getByTitle("Settings", { exact: true }).first().click();
  await page.getByRole("button", { name: "PDF & preview" }).click();
  const authorInput = page.getByLabel("Author name", { exact: true });
  await authorInput.fill("Seyediman Seyedarab");
  await authorInput.press("Enter");
  await page.waitForTimeout(250);
  await page.getByTitle("Settings", { exact: true }).first().click();

  // 1. Acceptance Scenario: build note interactively using slash menu (/h1, /title, /toc, /h2).
  await openNote("Acceptance.md");
  const editor = page.locator(
    '.editor:visible[data-note-path="Acceptance.md"] .spark-page',
  );
  await editor.click();
  await page.keyboard.type("/");
  await page.locator(".slash-menu input").fill("h1");
  await page.locator(".slash-menu input").press("Enter");
  await page.keyboard.type("Introduction to Electric Circuits");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await page.locator(".slash-menu input").fill("title");
  await page.locator(".slash-menu input").press("Enter");
  await editor.locator(".spark-article-title .article-title-main").waitFor();

  await page.keyboard.type("Introductory overview paragraph for page one.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await page.locator(".slash-menu input").fill("toc");
  await page.locator(".slash-menu input").press("Enter");
  await editor.locator(".spark-toc").waitFor();

  await page.keyboard.type("/");
  await page.locator(".slash-menu input").fill("h2");
  await page.locator(".slash-menu input").press("Enter");
  await page.keyboard.type("First Section");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText(longFiller);
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await page.locator(".slash-menu input").fill("h2");
  await page.locator(".slash-menu input").press("Enter");
  await page.keyboard.type("Second Section");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Closing notes for second section.");

  await workspace.waitForSavedNote(
    "Acceptance.md",
    ({ text }) =>
      text.includes('"type":"article-title"') &&
      text.includes('"type":"table-of-contents"') &&
      text.includes("Closing notes for second section."),
  );

  // Verify live editor previews for both blocks.
  const editorTitleText = await editor
    .locator(".spark-article-title .article-title-preview")
    .innerText();
  assert.match(editorTitleText, /Introduction to Electric Circuits/);
  assert.match(editorTitleText, /Seyediman Seyedarab/);
  assert.match(editorTitleText, /Last updated:/);

  const editorTocItems = await editor
    .locator(".spark-toc .toc-block-item")
    .allTextContents();
  assert.deepEqual(editorTocItems, ["First Section", "Second Section"]);

  const acceptanceBeforeExport =
    await workspace.readNativeNote("Acceptance.md");

  // Open Export panel with Title Page OFF.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const panel = page.locator(".export");
  await waitPreviewReady(panel);

  const pdfOffPath = await exportPdf(panel, "acceptance-off.pdf");
  const pdfOff = await inspectPdf(pdfOffPath);

  // Title Page OFF: Title + Author + Date + Intro + TOC all appear on Page 1; title has NO TOC entry.
  assert.match(pdfOff.pages[0].text, /Introduction to Electric Circuits/);
  assert.match(pdfOff.pages[0].text, /Seyediman Seyedarab/);
  assert.match(pdfOff.pages[0].text, /Last updated:/);
  assert.match(
    pdfOff.pages[0].text,
    /Introductory overview paragraph for page one\./,
  );
  assert.match(pdfOff.pages[0].text, /Table of Contents/);
  // Title appears once (not duplicated as a body heading or TOC entry).
  assert.equal(
    [
      ...pdfOff.pages
        .map((p) => p.text)
        .join(" ")
        .matchAll(/Introduction to Electric Circuits/g),
    ].length,
    1,
  );
  // TOC stays after Intro paragraph on Page 1.
  assert.ok(
    pdfOff.pages[0].text.indexOf("Introductory overview") <
      pdfOff.pages[0].text.indexOf("Table of Contents"),
  );
  // Two TOC links pointing to real heading pages, and dot leaders present.
  assert.equal(pdfOff.links.length, 2);
  assert.match(pdfOff.pages[0].text, /\.\s+\.\s+\./);
  for (const [idx, headingName] of [
    "First Section",
    "Second Section",
  ].entries()) {
    const destPageText = pdfOff.pages[pdfOff.links[idx].destPage - 1].text;
    assert.ok(
      destPageText.includes(headingName),
      `Link ${idx} should target page containing "${headingName}"`,
    );
  }
  // Body text stays 12pt and normal heading stays 14pt.
  const bodySample = pdfOff.pages[0].items.find((item) =>
    item.str?.includes("Introductory overview"),
  );
  const headingSample = pdfOff.pages[pdfOff.links[0].destPage - 1].items.find(
    (item) => item.str?.includes("First Section") && item.height > 12.5,
  );
  assert.ok(
    Math.abs(bodySample.height - 12) < 0.05,
    "Body text must stay 12pt",
  );
  assert.ok(
    Math.abs(headingSample.height - 14) < 0.05,
    "Normal headings must stay 14pt",
  );

  // Preview page count matches saved PDF.
  const previewPagesOff = await panel.locator(".preview .page").count();
  assert.equal(previewPagesOff, pdfOff.numPages);

  // Toggle Title Page ON.
  const settingsBtn = panel.getByRole("button", {
    name: "Page & typography",
    exact: true,
  });
  await settingsBtn.click();
  const titlePageBox = panel.getByLabel("Title page", { exact: true });
  await titlePageBox.check();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await waitPreviewReady(panel);

  const pdfOnPath = await exportPdf(panel, "acceptance-on.pdf");
  const pdfOn = await inspectPdf(pdfOnPath);

  // Title Page ON: Page 1 has ONLY title/author/date; Intro starts on Page 2; TOC stays after Intro.
  assert.equal(pdfOn.numPages, pdfOff.numPages + 1);
  assert.match(pdfOn.pages[0].text, /Introduction to Electric Circuits/);
  assert.match(pdfOn.pages[0].text, /Seyediman Seyedarab/);
  assert.doesNotMatch(pdfOn.pages[0].text, /Introductory overview/);
  assert.doesNotMatch(pdfOn.pages[0].text, /Table of Contents/);
  assert.match(
    pdfOn.pages[1].text,
    /Introductory overview paragraph for page one\./,
  );
  assert.match(pdfOn.pages[1].text, /Table of Contents/);
  assert.ok(
    pdfOn.pages[1].text.indexOf("Introductory overview") <
      pdfOn.pages[1].text.indexOf("Table of Contents"),
  );
  // Title still appears only once in the entire PDF (not duplicated at old /title spot, not in TOC).
  assert.equal(
    [
      ...pdfOn.pages
        .map((p) => p.text)
        .join(" ")
        .matchAll(/Introduction to Electric Circuits/g),
    ].length,
    1,
  );
  // TOC links shifted by +1 page and still point to real heading pages.
  assert.equal(pdfOn.links.length, 2);
  assert.equal(pdfOn.links[0].destPage, pdfOff.links[0].destPage + 1);
  assert.equal(pdfOn.links[1].destPage, pdfOff.links[1].destPage + 1);

  // Click a TOC link inside the live PDF preview annotationLayer and verify viewer jumps to target page!
  const secondPreviewPage = panel.locator('.preview [data-page-number="2"]');
  await secondPreviewPage.scrollIntoViewIfNeeded();
  const previewLinks = secondPreviewPage.locator(".annotationLayer a");
  await previewLinks.last().waitFor({ timeout: 10000 });
  const targetPageForLastHeading = pdfOn.links[1].destPage;
  await previewLinks.last().click();
  await page.waitForFunction((expected) => {
    const target = document.querySelector(
      `.export .preview [data-page-number="${expected}"]`,
    );
    if (!target) {
      return false;
    }
    const container = document.querySelector(".export .preview");
    const targetRect = target.getBoundingClientRect();
    const boxRect = container.getBoundingClientRect();
    return targetRect.top <= boxRect.bottom && targetRect.bottom >= boxRect.top;
  }, targetPageForLastHeading);

  // Toggle Title Page OFF again -> layout returns to original, saved source unchanged!
  await settingsBtn.click();
  await titlePageBox.uncheck();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await waitPreviewReady(panel);
  const pdfOffAgainPath = await exportPdf(panel, "acceptance-off-again.pdf");
  const pdfOffAgain = await inspectPdf(pdfOffAgainPath);
  assert.equal(pdfOffAgain.numPages, pdfOff.numPages);
  assert.match(pdfOffAgain.pages[0].text, /Introductory overview/);
  assert.equal(
    (await workspace.readNativeNote("Acceptance.md")).text,
    acceptanceBeforeExport.text,
    "Toggling Title Page off/on/off must not modify saved note Markdown",
  );
  console.log(
    "Passed Scenario 1: Acceptance scenario (Title Page OFF/ON/OFF, preview links, unchanged source)",
  );

  await openNote("ParentArticle.md");
  await page.waitForTimeout(500);
  await waitPreviewReady(panel);
  const parent = await inspectPdf(await exportPdf(panel, "parent.pdf"));
  const text = parent.pages
    .map((p) => p.text)
    .join("")
    .replace(/\s/g, "");
  assert.equal(parent.links.length, 1);
  assert.equal(text.match(/ParentDocument/g)?.length, 1);
  assert.match(
    text,
    /BeforeEmbed.*InnerDocument.*InsideLeft.*InsideRight.*AfterEmbed/,
  );
  assert.match(text, /FoldedwarningKeepthismessage/);
  assert.ok(!text.includes("[!warning]"));
  await openNote("HiddenArticle.md");
  await page.waitForTimeout(500);
  await waitPreviewReady(panel);
  const hidden = await inspectPdf(await exportPdf(panel, "hidden.pdf"));
  assert.equal(hidden.links.length, 1);
  const visible = hidden.pages
    .map((p) => p.text)
    .join("")
    .replace(/\s/g, "");
  assert.match(visible, /VisibleBody/);
  assert.doesNotMatch(visible, /SecretHeading/);

  // 2. Duplicate H1s & H2s, independent field controls, manual override vs Settings refresh, delete /title restores H1.
  await openNote("Duplicates.md");
  await page.waitForTimeout(500);
  await waitPreviewReady(panel);
  const dupPdfPath = await exportPdf(panel, "duplicates.pdf");
  const dupPdf = await inspectPdf(dupPdfPath);

  // 3 TOC links: second "Overview" (H1), first "Details" (H2), second "Details" (H2). First "Overview" was merged.
  assert.equal(dupPdf.links.length, 3);
  assert.ok(dupPdf.links[0].destPage >= 2);
  assert.ok(
    dupPdf.links[2].destPage > dupPdf.links[1].destPage ||
      dupPdf.links[2].destY < dupPdf.links[1].destY,
    "Duplicate headings must resolve to distinct destinations",
  );

  // Edit /title fields: set Author -> Manual ("Custom Researcher"), Date -> Hidden.
  const dupEditor = page.locator(
    '.editor:visible[data-note-path="Duplicates.md"] .spark-page',
  );
  const dupTitleCard = dupEditor.locator(".spark-article-title");
  await dupTitleCard
    .getByLabel("Author mode", { exact: true })
    .selectOption("manual");
  const manualAuthor = dupTitleCard.getByLabel("Manual author", {
    exact: true,
  });
  await manualAuthor.fill("Custom Researcher");
  await manualAuthor.press("Enter");
  await dupTitleCard
    .getByLabel("Date mode", { exact: true })
    .selectOption("hidden");
  await workspace.waitForSavedNote(
    "Duplicates.md",
    ({ text }) =>
      text.includes("Custom Researcher") && text.includes('"mode":"hidden"'),
  );

  // Change Settings author -> manual author must stay fixed in preview/PDF!
  await page.getByTitle("Settings", { exact: true }).first().click();
  await page.getByRole("button", { name: "PDF & preview" }).click();
  await page
    .getByLabel("Author name", { exact: true })
    .fill("Updated Auto Author");
  await page.getByLabel("Author name", { exact: true }).press("Enter");
  await page.waitForTimeout(250);
  await page.getByTitle("Settings", { exact: true }).first().click();

  await page.waitForTimeout(500);
  await waitPreviewReady(panel);
  const manualPdf = await inspectPdf(
    await exportPdf(panel, "duplicates-manual.pdf"),
  );
  assert.match(manualPdf.pages[0].text, /Custom Researcher/);
  assert.doesNotMatch(manualPdf.pages[0].text, /Updated Auto Author/);
  assert.doesNotMatch(manualPdf.pages[0].text, /Last updated:/);

  // Switch Author back to Auto -> picks up "Updated Auto Author"!
  await dupTitleCard
    .getByLabel("Author mode", { exact: true })
    .selectOption("auto");
  await page.waitForTimeout(600);
  await waitPreviewReady(panel);
  const autoAuthorPdf = await inspectPdf(
    await exportPdf(panel, "duplicates-auto.pdf"),
  );
  assert.match(autoAuthorPdf.pages[0].text, /Updated Auto Author/);

  // Reopen note after closing/switching -> config preserved, then delete /title -> first H1 returns!
  await openNote("Bilingual.md");
  await openNote("Duplicates.md");
  await dupEditor.locator(".spark-article-title").waitFor();
  assert.match(
    await dupEditor.locator(".spark-article-title").innerText(),
    /Updated Auto Author/,
  );

  // Delete /title block via block menu -> first H1 reappears in TOC (now 4 TOC links!).
  const titleHandle = dupEditor
    .locator('.block-handle + [data-block-type="object"]')
    .first()
    .locator(
      "xpath=preceding-sibling::button[contains(@class,'block-handle')][1]",
    );
  await titleHandle.click();
  await page
    .getByRole("menuitem", { name: "Delete block", exact: true })
    .click();
  await page.waitForTimeout(600);
  await waitPreviewReady(panel);
  const deletedTitlePdf = await inspectPdf(
    await exportPdf(panel, "duplicates-no-title.pdf"),
  );
  assert.equal(
    deletedTitlePdf.links.length,
    4,
    "Deleting /title must restore the first H1 into body and TOC",
  );
  // Undo restores /title block!
  await dupEditor.click();
  await page.keyboard.press("Control+z");
  await dupEditor.locator(".spark-article-title").waitFor();
  console.log(
    "Passed Scenario 2: Duplicate H1s, independent field controls, Settings refresh, delete & Undo",
  );

  // 3. Bilingual long title, missing metadata, all 7 themes, paper size change, and multi-page TOC.
  await openNote("Bilingual.md");
  await page.waitForTimeout(500);
  await waitPreviewReady(panel);
  const themeTrigger = panel.getByRole("button", {
    name: "Document theme",
    exact: true,
  });
  for (const theme of [
    "Standard",
    "Academic",
    "Minimal",
    "Technical",
    "Persian",
    "Handout",
    "Report",
  ]) {
    await themeTrigger.click();
    await page.getByRole("menuitem", { name: theme, exact: true }).click();
    await page.waitForTimeout(350);
    await waitPreviewReady(panel);
  }
  const bilingualPdf = await inspectPdf(
    await exportPdf(panel, "bilingual.pdf"),
  );
  assert.equal(bilingualPdf.links.length, 2);
  const bilingualNorm = bilingualPdf.pages[0].text
    .normalize("NFKC")
    .replaceAll("ي", "ی")
    .replaceAll("ك", "ک");
  assert.match(bilingualNorm, /Advanced Electric Circuit Analysis/);
  assert.match(bilingualNorm, /الکتریکی/);
  assert.doesNotMatch(bilingualNorm, /Last updated:/);

  // Multi-page TOC + paper size change re-syncing TOC page numbers.
  await openNote("MultiPageToc.md");
  await page.waitForTimeout(600);
  await waitPreviewReady(panel);
  const multiA4 = await inspectPdf(await exportPdf(panel, "multipage-a4.pdf"));
  assert.equal(multiA4.links.length, 48);
  // TOC spans at least 2 pages (links appear on both page 1 and page 2).
  assert.ok(multiA4.links.some((link) => link.fromPage === 1));
  assert.ok(multiA4.links.some((link) => link.fromPage >= 2));
  // First body heading starts AFTER the multi-page TOC!
  assert.ok(multiA4.links[0].destPage >= 2);
  // Every single link's destination page actually contains its corresponding heading text!
  for (let i = 0; i < 48; i++) {
    const destText = multiA4.pages[multiA4.links[i].destPage - 1].text;
    assert.ok(
      destText.includes(`Section Heading Number ${i + 1}`),
      `Multi-page TOC link ${i + 1} should point to page with its heading`,
    );
  }

  // Change paper orientation to Landscape -> page count changes and TOC numbers still match real destinations!
  await settingsBtn.click();
  await panel.getByLabel("Landscape", { exact: true }).check();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  await waitPreviewReady(panel);
  const multiLandscape = await inspectPdf(
    await exportPdf(panel, "multipage-landscape.pdf"),
  );
  assert.equal(multiLandscape.links.length, 48);
  assert.notEqual(
    multiLandscape.links[47].destPage,
    multiA4.links[47].destPage,
    "Changing paper geometry should recompute TOC page numbers",
  );
  for (const idx of [0, 23, 47]) {
    const destText =
      multiLandscape.pages[multiLandscape.links[idx].destPage - 1].text;
    assert.ok(destText.includes(`Section Heading Number ${idx + 1}`));
  }

  assert.deepEqual(errors, []);
  console.log(
    "Passed Scenario 3: All 7 themes, bilingual long title, missing metadata, multi-page TOC & landscape re-pagination",
  );
} catch (error) {
  console.error((await page.locator("body").innerText()).slice(-900));
  throw error;
} finally {
  await workspace.cleanup(app);
}
