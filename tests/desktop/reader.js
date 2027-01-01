// Exercise native reader layout, scroll anchoring, PDF annotations, search, zoom and links.
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import {
  createDesktopWorkspace,
  createScenarioRunner,
  dismissOpenUi,
} from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-reader-", {
  vaultName: "Studio",
});
await fs.mkdir(path.join(workspace.vault, "Example folder"));

const paragraph =
  "در این پژوهش C++ و f(x) را با عدد 50% مقایسه می‌کنیم. ".repeat(9);
const blocks = Array.from(
  { length: 110 },
  (_, i) => "Section " + i + " " + "A paragraph with several words. ".repeat(6),
);
blocks[99] = "## مقصد آزمایشی";
blocks.splice(2, 0, "![[large.svg]]");

await fs.writeFile(
  path.join(workspace.vault, "large.svg"),
  '<svg xmlns="http://www.w3.org/2000/svg" width="650" height="730"><rect width="650" height="730" fill="orange"/></svg>',
);
const longMarkdown = blocks.join("\n\n");
const textMarkdown =
  paragraph.trim() +
  "\n\n[Line](" +
  workspace.vault +
  "/Long.md:17)\n\n[[Paper.pdf#page=2|Read paper]]";

await workspace.writeNativeNote("Long.md", longMarkdown);
await workspace.writeNativeNote("Text.md", textMarkdown);

const initialLongRaw = (await workspace.readNativeNote("Long.md")).raw;
const initialTextRaw = (await workspace.readNativeNote("Text.md")).raw;

const { app, page, errors } = await workspace.launchApp({
  viewport: { width: 1180, height: 780 },
  defaultTimeout: 7000,
});

const runner = createScenarioRunner("reader");

const title = (name) => page.getByTitle(name, { exact: true }).first();
function editorContent(noteName) {
  return page.locator(
    `.editor[data-note-path="${noteName}"] .spark-page:visible`,
  );
}

async function openNote(name) {
  await title(name + ".md").click();
  await editorContent(name + ".md").waitFor();
}

async function ensureMode(mode) {
  const button = page
    .locator('.mode-switch:visible [aria-label="' + mode + '"]')
    .last();
  await button.waitFor();
  if ((await button.getAttribute("aria-pressed")) !== "true") {
    await button.click();
  }
}

async function ensureOutlineOpen() {
  const destination = page.getByRole("button", { name: /مقصد آزمایشی/ });
  if (!(await destination.isVisible())) {
    await title("Outline").click();
    await destination.waitFor();
  }
  return destination;
}

async function resetUi() {
  await dismissOpenUi(page);
}

function glyphGeometry(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const positions = [];
  while (walker.nextNode()) {
    const text = walker.currentNode;
    if (text.parentElement?.closest("button")) {
      continue;
    }
    for (let index = 0; index < text.length; index++) {
      if (!text.data[index].trim() || text.data[index] === "\u200b") {
        continue;
      }
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + 1);
      const box = range.getBoundingClientRect();
      positions.push([box.x, box.y]);
    }
  }
  return positions;
}

try {
  // Generate a 3-page PDF fixture inside Electron and wait for vault indexing.
  const pdfBytes = await app.evaluate(async ({ BrowserWindow }) => {
    const source = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true },
    });
    try {
      const fixture =
        "<style>section{break-before:page}</style><h1>Introduction</h1><section><h1>Research</h1><p>Selected text for the second page</p></section><section>Final page</section>";
      await source.loadURL("data:text/html," + encodeURIComponent(fixture));
      return Array.from(await source.webContents.printToPDF({}));
    } finally {
      source.destroy();
    }
  });
  await fs.writeFile(
    path.join(workspace.vault, "Paper.pdf"),
    Buffer.from(pdfBytes),
  );
  await title("Paper.pdf").waitFor();

  await runner.run(
    "Folder, file and tab context menus open in-window",
    async () => {
      await openNote("Text");
      await title("Example folder").click({ button: "right" });
      await page.getByRole("menuitem", { name: "New note inside" }).waitFor();
      await page.keyboard.press("Escape");

      await title("Text.md").click({ button: "right" });
      await page.getByRole("menuitem", { name: "Copy", exact: true }).waitFor();
      assert.equal(await page.locator(".modal").count(), 0);
      await page.keyboard.press("Escape");

      await page
        .locator(".dv-tab")
        .filter({ hasText: "Text.md" })
        .first()
        .click({ button: "right" });
      await page
        .locator(".dv-context-menu-item")
        .filter({ hasText: "Close other tabs" })
        .waitFor();
      assert.equal(app.windows().length, 1);
      await page.keyboard.press("Escape");
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "Persian and English glyph stability across viewport widths (delta < 2px)",
    async () => {
      await openNote("Text");
      const textContent = editorContent("Text.md");
      const sample = textContent.locator(":scope > p").first();
      await sample.waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => true));

      const textSurface = page.locator(
        '.editor[data-note-path="Text.md"] .native-surface:visible',
      );
      async function waitForStableLayout(
        element,
        expectedWidth,
        previousSurfaceWidth,
      ) {
        await page.waitForFunction(
          (targetWidth) => window.innerWidth === targetWidth,
          expectedWidth,
        );
        await workspace.waitForCondition(async () => {
          const surfaceBox = await textSurface.boundingBox();
          if (
            previousSurfaceWidth !== null &&
            (!surfaceBox ||
              Math.abs(surfaceBox.width - previousSurfaceWidth) < 20)
          ) {
            return false;
          }
          const first = await element.boundingBox();
          await page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          );
          const second = await element.boundingBox();
          return (
            first &&
            second &&
            Math.abs(first.width - second.width) < 0.5 &&
            Math.abs(first.x - second.x) < 0.5
          );
        }, "stable layout at width " + expectedWidth);
        return (await textSurface.boundingBox()).width;
      }

      let delta = 0;
      let lastSurfaceWidth = (await textSurface.boundingBox()).width;
      for (const width of [820, 1540, 1180]) {
        await page.setViewportSize({ width, height: 780 });
        lastSurfaceWidth = await waitForStableLayout(
          sample,
          width,
          lastSurfaceWidth,
        );
        const before = await sample.evaluate(glyphGeometry);
        await sample.click();
        const after = await sample.evaluate(glyphGeometry);
        assert.equal(before.length, after.length);
        const change = Math.max(
          ...before.map(([x, y], i) =>
            Math.hypot(x - after[i][0], y - after[i][1]),
          ),
        );
        console.log("Largest change in glyph position at width", width, change);
        delta = Math.max(delta, change);
        if (width !== 1180) {
          await page.keyboard.press("Escape");
        }
      }
      assert.ok(delta < 2, "Glyph displacement exceeded 2px: " + delta);

      // Native editor resolves RTL direction on Persian text and omits Source mode.
      assert.equal(await sample.getAttribute("dir"), "rtl");
      assert.equal(
        await sample.evaluate((element) => getComputedStyle(element).direction),
        "rtl",
      );
      assert.equal(
        await page.locator('.mode-switch button[aria-label="Source"]').count(),
        0,
      );
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "Link opening contract in Read-only and Live modes",
    async () => {
      await openNote("Text");
      const textContent = editorContent("Text.md");

      await ensureMode("Read-only");
      assert.equal(await textContent.getAttribute("contenteditable"), "false");
      await textContent.getByText("Read paper", { exact: true }).click();
      await page.locator(".pdf-reader").waitFor();
      await page.locator('.page[data-page-number="2"] canvas').waitFor();
      assert.equal(
        (await workspace.readNativeNote("Text.md")).raw,
        initialTextRaw,
      );
      await page.locator(".fixed-panel.surface .fixed-title button").click();
      await page.locator(".pdf-reader").waitFor({ state: "detached" });

      await ensureMode("Live");
      await textContent.getByText("Read paper", { exact: true }).click();
      assert.equal(await page.locator(".pdf-reader").count(), 0);
      await textContent
        .getByText("Read paper", { exact: true })
        .click({ modifiers: ["Control"] });
      await page.locator(".pdf-reader").waitFor();
      await page.locator('.page[data-page-number="2"] canvas').waitFor();
      await page.locator(".fixed-panel.surface .fixed-title button").click();
      await page.locator(".pdf-reader").waitFor({ state: "detached" });
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "PDF annotations (area, highlight, note), jump cue, zoom, search and persistence",
    async () => {
      await openNote("Text");
      await ensureMode("Live");
      const textContent = editorContent("Text.md");
      await textContent
        .getByText("Read paper", { exact: true })
        .click({ modifiers: ["Control"] });
      await page.locator(".pdf-reader").waitFor();
      await page.locator('.page[data-page-number="2"] canvas').waitFor();

      const pageInput = page.locator(".pdf-bar input");
      assert.equal(await pageInput.inputValue(), "2");
      const secondPage = page.locator('.page[data-page-number="2"]');

      await title("Select area").click();
      await secondPage.evaluate((el) =>
        el.scrollIntoView({ block: "start", behavior: "instant" }),
      );
      await page.waitForFunction(() => {
        const page = document.querySelector(
          '.pdf-reader .page[data-page-number="2"]',
        );
        if (!page) {
          return false;
        }
        const bounds = page.getBoundingClientRect();
        return page.contains(
          document.elementFromPoint(bounds.x + 55, bounds.y + 112),
        );
      });
      const bounds = await secondPage.boundingBox();
      await page.mouse.move(bounds.x + 55, bounds.y + 112);
      await page.mouse.down();
      await page.mouse.move(bounds.x + 241, bounds.y + 151, { steps: 10 });
      await page.mouse.up();
      await page.locator(".pdf-mark.area").waitFor();
      await page.locator(".pdf-card").first().getByTitle("Delete").click();

      await title("Highlight").click();
      const phrase = secondPage
        .getByText("Selected text for the second page")
        .first();
      const line = await phrase.boundingBox();
      await page.mouse.move(line.x + 1, line.y + line.height / 2);
      await page.mouse.down();
      await page.mouse.move(line.x + line.width - 1, line.y + line.height / 2, {
        steps: 12,
      });
      await page.mouse.up();
      await page.locator(".pdf-mark.highlight").first().waitFor();
      await page.locator(".pdf-card").first().getByTitle("Delete").click();

      await title("Add note").click();
      await secondPage.click({ position: { x: 120, y: 170 } });
      await page.locator(".pdf-card textarea").fill("Test annotation");

      await page.emulateMedia({ reducedMotion: "no-preference" });
      await pageInput.fill("1");
      await pageInput.press("Enter");
      await page.locator(".pdf-jump").first().click();
      const pdfCue = secondPage.locator(".pdf-mark.note.jump-destination");
      await pdfCue.waitFor();
      assert.equal(
        await pdfCue.evaluate(
          (element) => getComputedStyle(element).animationName,
        ),
        "jump-emphasis",
      );
      await secondPage
        .locator(".jump-destination")
        .waitFor({ state: "detached" });
      await page.locator(".pdf-jump").first().click();
      await secondPage.locator(".pdf-mark.note.jump-destination").waitFor();

      await title("Zoom in").click();
      await page.locator(".pdf-mark.note").waitFor();

      await page.keyboard.press("Control+f");
      await page.getByPlaceholder("Find in PDF").fill("Research");
      await page.locator(".pdf-search").filter({ hasText: "1 / 1" }).waitFor();
      await page.getByPlaceholder("Find in PDF").press("Escape");
      await page.locator(".pdf-search").waitFor({ state: "hidden" });

      await page.locator(".fixed-panel.surface .fixed-title button").click();
      await title("Paper.pdf").click();
      await page.locator(".pdf-mark.note").waitFor();
      assert.equal(
        await page.locator(".pdf-card textarea").inputValue(),
        "Test annotation",
      );
      await page.locator(".fixed-panel.surface .fixed-title button").click();
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "Absolute line link opens Long.md only with Ctrl+click in Live mode",
    async () => {
      await openNote("Text");
      await ensureMode("Live");
      const textContent = editorContent("Text.md");
      await textContent.getByText("Line", { exact: true }).click();
      assert.equal(
        await page.locator('[data-note-path="Long.md"]:visible').count(),
        0,
      );
      await textContent
        .getByText("Line", { exact: true })
        .click({ modifiers: ["Control"] });
      await page.locator('[data-note-path="Long.md"]:visible').waitFor();
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "Scroll anchor stability when preceding media resizes (|drift| < 3px) and top/bottom scroll",
    async () => {
      await openNote("Long");
      const scroll = page.locator(
        '.editor[data-note-path="Long.md"] .native-surface:visible',
      );
      const mediaImg = scroll
        .locator("img:not(.ProseMirror-separator)")
        .first();
      await mediaImg.waitFor({ state: "visible" });
      await workspace.waitForCondition(
        () =>
          mediaImg.evaluate(
            (image) => image.complete && image.naturalHeight > 0,
          ),
        "large.svg decode",
      );
      const label = scroll.getByText("Section 5 ", { exact: false }).first();
      await label.evaluate((element) =>
        element.scrollIntoView({ block: "start" }),
      );
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      const top = (await label.boundingBox()).y;
      await mediaImg.evaluate((element) => {
        element.style.height = "410px";
      });
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      const drift = (await label.boundingBox()).y - top;
      console.log("Anchor displacement after resizing preceding media", drift);
      assert.ok(
        Math.abs(drift) < 3,
        "Scroll anchor drifted when preceding media resized: " + drift,
      );

      await scroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await scroll
        .getByText("Section 109 ", { exact: false })
        .first()
        .waitFor();
      await scroll.evaluate((element) => {
        element.scrollTop = 0;
      });
      await mediaImg.waitFor();
      assert.ok(
        await scroll.evaluate((element) => element.scrollTop < 3),
        "Scroll did not return to top (< 3px)",
      );
    },
    { afterEach: resetUi },
  );

  const longScroll = page.locator(
    '.editor[data-note-path="Long.md"] .native-surface:visible',
  );
  const persianHeading = longScroll
    .locator("h2")
    .filter({ hasText: "مقصد آزمایشی" });

  async function headingVisibility() {
    return persianHeading.evaluate((element) => {
      const row = element.getBoundingClientRect();
      const viewport = element
        .closest(".native-surface")
        .getBoundingClientRect();
      const scrollTop = element.closest(".native-surface").scrollTop;
      return {
        visible: row.bottom > viewport.top && row.top < viewport.bottom,
        top: Math.round(row.top),
        viewportTop: Math.round(viewport.top),
        viewportBottom: Math.round(viewport.bottom),
        scrollTop: Math.round(scrollTop),
      };
    });
  }

  await runner.run(
    "Outline scroll to Persian heading in Live mode",
    async () => {
      await openNote("Long");
      await ensureMode("Live");
      await longScroll.evaluate((element) => {
        element.scrollTop = 0;
      });
      const destination = await ensureOutlineOpen();
      await destination.click();
      await workspace
        .waitForCondition(
          async () => (await headingVisibility()).visible,
          "Live Outline heading scroll",
          2500,
        )
        .catch(async () => {
          const info = await headingVisibility();
          throw new Error(
            `Live Outline jump did not scroll heading into viewport (scrollTop=${info.scrollTop}, headingTop=${info.top}, viewport=[${info.viewportTop}..${info.viewportBottom}])`,
          );
        });
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "Outline destination highlight cue in Live mode",
    async () => {
      await openNote("Long");
      await ensureMode("Live");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const destination = await ensureOutlineOpen();
      await destination.click();
      const cue = longScroll.locator(".jump-destination");
      await cue.waitFor({ timeout: 2500 });
      assert.match(await cue.innerText(), /مقصد آزمایشی/);
      assert.equal(
        await cue.evaluate(
          (element) => getComputedStyle(element).animationName,
        ),
        "jump-emphasis",
      );
      await cue.waitFor({ state: "detached" });
      await destination.click();
      await cue.waitFor({ timeout: 2500 });
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "Outline scroll to Persian heading in Read-only mode",
    async () => {
      await openNote("Long");
      await ensureMode("Read-only");
      await longScroll.evaluate((element) => {
        element.scrollTop = 0;
      });
      const destination = await ensureOutlineOpen();
      await destination.click();
      await workspace
        .waitForCondition(
          async () => (await headingVisibility()).visible,
          "Read-only Outline heading scroll",
          2500,
        )
        .catch(async () => {
          const info = await headingVisibility();
          throw new Error(
            `Read-only Outline jump did not scroll heading into viewport (scrollTop=${info.scrollTop}, headingTop=${info.top}, viewport=[${info.viewportTop}..${info.viewportBottom}])`,
          );
        });
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "Outline destination highlight cue in Read-only mode (reduced motion)",
    async () => {
      await openNote("Long");
      await ensureMode("Read-only");
      await page.emulateMedia({ reducedMotion: "reduce" });
      const destination = await ensureOutlineOpen();
      await destination.click();
      const cue = longScroll.locator(".jump-destination");
      await cue.waitFor({ timeout: 2500 });
      assert.match(await cue.innerText(), /مقصد آزمایشی/);
      const styles = await cue.evaluate((element) => ({
        animation: getComputedStyle(element).animationName,
        shadow: getComputedStyle(element).boxShadow,
      }));
      assert.equal(styles.animation, "none");
      assert.notEqual(styles.shadow, "none");
      await cue.waitFor({ state: "detached" });
      await destination.click();
      await cue.waitFor({ timeout: 2500 });
    },
    { afterEach: resetUi },
  );

  await runner.run(
    "Reading and navigation preserve native disk bytes and vault file list",
    async () => {
      const finalLong = await workspace.readNativeNote("Long.md");
      assert.equal(finalLong.raw, initialLongRaw);
      assert.equal(finalLong.text, longMarkdown);
      assert.equal(
        (await workspace.readNativeNote("Text.md")).raw,
        initialTextRaw,
      );
      assert.deepEqual((await fs.readdir(workspace.vault)).sort(), [
        "Example folder",
        "Long.md.spark",
        "Paper.pdf",
        "Text.md.spark",
        "large.svg",
      ]);
    },
  );

  await runner.run(
    "Content zoom remains available without the PDF magnifier",
    async () => {
      await openNote("Text");
      const content = editorContent("Text.md");
      for (const mode of ["Live", "Read-only"]) {
        await ensureMode(mode);
        const paragraph = content.locator("p").first();
        await paragraph.dispatchEvent("wheel", {
          ctrlKey: true,
          deltaY: -100,
          clientY: 180,
        });
        assert.equal(
          await content.evaluate((el) => getComputedStyle(el).zoom),
          "1.1",
        );
        await title("Reset zoom").click();
      }
      assert.equal(await title("Magnifier").count(), 0);
      assert.equal(
        (await workspace.readNativeNote("Text.md")).raw,
        initialTextRaw,
      );
    },
  );
  runner.finish(errors);
} finally {
  await workspace.cleanup(app);
}
