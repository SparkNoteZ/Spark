import { inlineMathMetrics } from "../../src/core/print-layout";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stagePrintFonts } from "../../src/main/printFonts.js";
import { it, expect } from "vitest";
import { changes, historyTime } from "../../src/core/history.js";
import { tokensFor } from "../../src/core/syntax";
it("labels legacy archives and compares successive and current saves", () => {
  expect(historyTime("1734000000000-012aabb-001.md.spark")).toBe(1734000000000);
  expect(historyTime("2025-01-01T12-34-56Z.md")).toBe(
    Date.parse("2025-01-01T12:34:56Z"),
  );
  expect(historyTime("unknown.md")).toBeNull();
  expect(changes("الف", "ب")).toMatchObject({ added: 1, removed: 1 });
  expect(changes("ب", "ب\nج")).toMatchObject({ added: 1, removed: 0 });
});
it("uses light and dark grammars without rewriting code", async () => {
  const code = "const n = 10;\n// فارسی";
  const tokens = await tokensFor(code, "js");
  expect(tokens.some((token) => token.light !== token.dark)).toBe(true);
  for (const token of tokens) {
    expect(code.slice(token.offset, token.offset + token.content.length)).toBe(
      token.content,
    );
  }
  expect(await tokensFor(code, "my-unknown-lang")).toEqual([]);
});

import { createPdfPrinter, latexDocument } from "../../src/main/latex.js";
it("centers real TeX tables and treats note text as literal content", () => {
  const row = {
    tag: "tr",
    children: [
      { tag: "td", children: ["سلام 100%"] },
      { tag: "td", children: ["a&b"] },
    ],
  };
  const layout = {
    width: 210,
    height: 297,
    left: 15,
    right: 15,
    top: 15,
    bottom: 15,
    size: 16,
    leading: 1.6,
    pages: [
      {
        tag: "div",
        children: [
          { tag: "p", rtl: true, children: ["\\input{secret} ^^ فارسی"] },
          { tag: "table", children: [row] },
        ],
      },
    ],
  };
  const { source } = latexDocument(layout);
  expect(source).toContain("\\centering \\begin{tabularx}");
  expect(source).toContain("\\begin{tabularx}");
  expect(source).toContain("\\toprule");
  expect(source).toContain("\\bottomrule");
  expect(source).not.toContain("\\midrule");
  expect(source).not.toContain("\\hline");
  expect(source).not.toContain("\\input{secret}");
  expect(source).not.toContain("^^");
  expect(() => latexDocument({ ...layout, width: "\\input" })).toThrow();
});

function printPage(...children) {
  return {
    width: 210,
    height: 297,
    left: 18,
    right: 18,
    top: 18,
    bottom: 18,
    size: 16,
    leading: 1.6,
    pages: [{ tag: "section", children }],
  };
}

it("selects Persian shaping and preserves mixed inline runs and RTL columns", () => {
  const { source } = latexDocument(
    printPage(
      {
        tag: "p",
        rtl: true,
        children: [
          "می‌توانیم نسخهٔ ",
          { tag: "bdi", rtl: false, children: ["Spark (v1.2)"] },
          " را با ",
          { tag: "code", children: ["foo(x, y)"] },
          " و ۱۲۳٬۴۵۶٫۷۸ ببینیم.",
        ],
      },
      {
        tag: "table",
        rtl: true,
        children: [
          {
            tag: "tr",
            children: [
              { tag: "td", rtl: true, children: ["سلام ۱۲۳"] },
              { tag: "td", children: ["Value"] },
            ],
          },
        ],
      },
      { tag: "pre", children: ["// سلام دنیا ۱۲۳"] },
    ),
  );
  expect(source).toContain("\\begin{persian}می‌توانیم نسخۀ \\lr{Spark (v1.2)}");
  expect(source).toContain("\\lr{\\ttfamily foo(x, y)}");
  expect(source).toContain(
    "\\LRE{۱۲۳{\\SparkSymbols ٬}۴۵۶{\\SparkSymbols ٫}۷۸}",
  );
  expect(source).toContain("Value & \\rl{سلام \\LRE{۱۲۳}}");
  expect(source).toContain("\\rl{سلام دنیا \\LRE{۱۲۳}}");
});

it("shares identical PDF work and invalidates on text, geometry or image changes", async () => {
  let calls = 0;
  const print = createPdfPrinter(async () => ++calls);
  const image = { tag: "image", width: 24, data: "iVBORw0KGgoAAA==" };
  const page = printPage("سلام", image);
  expect(
    await Promise.all([print(page), print(structuredClone(page))]),
  ).toEqual([1, 1]);
  expect(await print(page)).toBe(1);
  image.data = "iVBORw0KGgoBBB==";
  expect(await print(page)).toBe(2);
  expect(await print({ ...page, left: 20 })).toBe(3);
  expect(await print({ ...printPage("درود", image), left: 20 })).toBe(4);
});

it("retries a failed PDF compilation", async () => {
  let attempts = 0;
  const print = createPdfPrinter(async () => {
    if (++attempts === 1) {
      throw Error("failed");
    }
    return "PDF";
  });
  await expect(print(printPage("test"))).rejects.toThrow("failed");
  expect(await print(printPage("test"))).toBe("PDF");
});

it("selects different fonts for Persian and English headings and preserves the note", () => {
  const page = printPage(
    { tag: "h1", rtl: true, children: ["پیشینۀ پژوهش"] },
    { tag: "h2", rtl: false, children: ["Research Methods"] },
    { tag: "p", rtl: true, children: ["نسخهٔ دوم ۲۰٪"] },
  );
  const original = structuredClone(page);
  const { source } = latexDocument(page);
  expect(source).toContain("\\fontsize{12.00bp}{19.20bp}");
  expect(source).not.toContain("Scale=1.18");
  expect(source.match(/\\fontsize\{14bp\}\{21bp\}/g)).toHaveLength(2);
  expect(source.match(/\\addvspace\{16bp\}/g)).toHaveLength(2);
  expect(source.match(/\\addvspace\{8bp\}/g)).toHaveLength(2);
  expect(source).toContain("\\SparkHeading پیشینۀ پژوهش");
  expect(source).toContain("\\bfseries Research Methods");
  expect(source).toContain("نسخۀ دوم \\LRE{۲۰}{\\SparkSymbols ٪}");
  expect(page).toEqual(original);
});

it("stages only recognized local print faces and keeps bundled fallbacks", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-fonts-"));
  try {
    const folder = path.join(root, "print");
    await fs.mkdir(folder);
    await stagePrintFonts("src/renderer/fonts", folder, []);
    expect((await fs.readdir(folder)).sort()).toEqual(["Vazirmatn.ttf"]);
    for (const name of [
      "BNazanin.ttf",
      "BNaznnBd.ttf",
      "B Titr Bold_0.ttf",
      "times.ttf",
      "Other.ttf",
    ]) {
      await fs.writeFile(path.join(root, name), name);
    }
    await stagePrintFonts("src/renderer/fonts", folder, [root]);
    expect((await fs.readdir(folder)).sort()).toEqual([
      "Nazanin.ttf",
      "NazaninBold.ttf",
      "Titr.ttf",
      "Vazirmatn.ttf",
    ]);
    expect(await fs.readFile(path.join(folder, "Titr.ttf"), "utf8")).toBe(
      "B Titr Bold_0.ttf",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("uses Latin Modern and separates the header from the table body once", () => {
  const row = (tag, text) => ({
    tag: "tr",
    children: [{ tag, children: [text] }],
  });
  const { source } = latexDocument(
    printPage({
      tag: "table",
      children: [
        { tag: "thead", children: [row("th", "Rank")] },
        { tag: "tbody", children: [row("td", "First"), row("td", "Second")] },
      ],
    }),
  );
  expect(source).toContain("lmroman12-regular.otf");
  expect(source).toContain("lmroman12-bold.otf");
  expect(source).toContain("lmmono12-regular.otf");
  expect(source).toContain("Rank \\\\ \\midrule\nFirst");
  expect(source.match(/\\midrule/g)).toHaveLength(1);
});

it("scales inline math from its em box and lowers only the depth below the baseline", () => {
  const metrics = inlineMathMetrics({ width: 2245.6, height: 881, y: -677 });
  expect(metrics.widthEm).toBeCloseTo(1.8863, 4);
  expect(metrics.depthEm).toBeCloseTo(0.17136, 5);
  expect(metrics.depthRatio).toBeCloseTo(204 / 881);
  expect(inlineMathMetrics({ width: 1000, height: 500, y: -500 }).depthEm).toBe(
    0,
  );
  expect(inlineMathMetrics({ width: 10, height: 0, y: 0 })).toBeUndefined();
  const graphic = { tag: "image", width: 32, data: "iVBORw0KGgoAAA==" };
  const page = printPage(
    {
      tag: "p",
      rtl: true,
      children: ["رتبه ", { ...graphic, baselineDepth: 4 }, " است."],
    },
    graphic,
  );
  const { source } = latexDocument(page);
  expect(source).toContain(
    "\\raisebox{-3.00bp}{\\includegraphics[width=24.00bp",
  );
  expect(source.match(/\\raisebox/g)).toHaveLength(1);
  expect(() =>
    latexDocument(printPage({ ...graphic, baselineDepth: "\\input" })),
  ).toThrow("Invalid print dimension");
});

it("centers display lines and captioned images with matching margins, leaving inline images alone", () => {
  const image = { tag: "image", width: 64, data: "iVBORw0KGgoAAA==" };
  const page = printPage(
    { tag: "display", children: [image, image] },
    {
      tag: "display",
      children: [
        {
          tag: "span",
          rtl: true,
          children: [image, { tag: "caption", rtl: true, children: ["تصویر"] }],
        },
      ],
    },
    { tag: "p", children: ["Icon ", image, " here"] },
  );
  const { source } = latexDocument(page);
  expect(source.match(/\\addvspace\{12bp\}/g)).toHaveLength(4);
  expect(source.match(/\\centering /g)).toHaveLength(2);
  expect(source).toContain("image0.png}\\par \\includegraphics");
  expect(source).toContain("\\vskip 4bp{\\small \\rl{تصویر}");
  expect(source).toContain("Icon \\includegraphics");
});

it("prints structured math as native inline and display formulas without bitmaps", () => {
  const variable = { tag: "mi", value: "x" };
  const fraction = {
    tag: "mfrac",
    children: [
      { tag: "msup", children: [variable, { tag: "mn", value: "2" }] },
      { tag: "msqrt", children: [variable] },
    ],
  };
  const formula = {
    tag: "formula",
    tree: { tag: "math", children: [fraction] },
  };
  const { source, assets } = latexDocument(
    printPage(
      { tag: "p", rtl: true, children: ["مقدار ", formula] },
      { ...formula, display: true },
    ),
  );
  expect(assets).toHaveLength(0);
  expect(source).toContain("\\lr{\\(\\frac{{x}^{2}}{\\sqrt{x}}\\)}");
  expect(source).toContain("\\SparkFitMath{\\(\\displaystyle \\frac");
});

it("rejects executable strings and malformed math nodes at the main process boundary", () => {
  for (const tree of [
    { tag: "mtext", value: "\\input{test}" },
    { tag: "mi", value: "^^5c" },
    { tag: "mo", value: "$" },
    { tag: "mfrac", children: [] },
    { tag: "raw", value: "abc" },
    {
      tag: "mrow",
      fenced: true,
      children: [
        { tag: "mo", value: "\\input" },
        { tag: "mo", value: ")" },
      ],
    },
  ]) {
    expect(() => latexDocument(printPage({ tag: "formula", tree }))).toThrow(
      "Invalid print formula",
    );
  }
});

it("places RTL and LTR list markers in hanging gutters without accepting raw TeX", () => {
  const print = (marker, rtl = true, depth = 2) =>
    latexDocument({
      width: 210,
      height: 297,
      left: 18,
      right: 18,
      top: 18,
      bottom: 18,
      size: 16,
      leading: 1.6,
      pages: [{ tag: "list-line", marker, depth, rtl, children: ["item"] }],
    }).source;
  expect(print("12.")).toContain("\\rightskip=4em");
  expect(print("12.")).toContain("\\LRE{۱۲}.");
  expect(print("3.", false, 1)).toContain("\\leftskip=2em");
  expect(print("☑")).toContain("\\checkmark");
  expect(print("☐")).not.toContain("\\checkmark");
  expect(print("")).not.toContain("•");
  expect(() => print("\\input{x}")).toThrow("Invalid print list item");
  expect(() => print("1.", false, -2)).toThrow("Invalid print list item");
});

it("emits safe article titles, TOC dot leaders, and validated PDF destinations without raw TeX", async () => {
  const { compilePdf, texBin } = await import("../../src/main/latex.js");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");

  const layout = {
    width: 210,
    height: 297,
    left: 18,
    right: 18,
    top: 18,
    bottom: 18,
    size: 16,
    leading: 1.6,
    pages: [
      {
        tag: "section",
        children: [
          {
            tag: "article-title",
            cover: false,
            lines: [
              {
                role: "title",
                rtl: false,
                text: "Introduction to Electric Circuits \\input{bad}",
              },
              { role: "author", rtl: true, text: "نویسندهٔ فارسی" },
              {
                role: "date",
                rtl: false,
                text: "Last updated: December 30, 2026",
              },
            ],
          },
          { tag: "p", rtl: false, children: ["Body paragraph at 12pt."] },
          { tag: "toc-title", rtl: false, text: "Table of Contents" },
          {
            tag: "toc-item",
            target: "spark-heading-1",
            depth: 0,
            page: "2",
            rtl: false,
            text: "Overview",
          },
          {
            tag: "toc-item",
            target: "spark-heading-2",
            depth: 1,
            page: "2",
            rtl: true,
            text: "بخش دوم",
          },
          {
            tag: "toc-item",
            target: "spark-heading-3",
            depth: 0,
            page: "3",
            rtl: false,
            text: "Overview",
          },
        ],
      },
      {
        tag: "section",
        children: [
          {
            tag: "h1",
            rtl: false,
            dest: "spark-heading-1",
            children: ["Overview"],
          },
          { tag: "p", rtl: false, children: ["First overview content."] },
          {
            tag: "h2",
            rtl: true,
            dest: "spark-heading-2",
            children: ["بخش دوم"],
          },
        ],
      },
      {
        tag: "section",
        children: [
          {
            tag: "h1",
            rtl: false,
            dest: "spark-heading-3",
            children: ["Overview"],
          },
        ],
      },
    ],
  };

  const { source } = latexDocument(layout);
  expect(source).toContain(
    "\\fontsize{17.28bp}{23bp}\\selectfont \\SparkArticleRoman",
  );
  expect(source).toContain("\\fontsize{12.00bp}{19.20bp}\\selectfont");
  expect(source).toContain("\\fontsize{14bp}{21bp}\\selectfont");
  expect(source).not.toContain("\\input{bad}");
  expect(source).toContain("\\begin{persian}\\centering");
  expect(source).toContain("\\SparkDest{spark-heading-1}");
  expect(source).toContain("\\SparkDest{spark-heading-3}");
  expect(source).toContain("\\SparkLinkRow{spark-heading-1}");
  expect(source).toContain("\\SparkLinkRow{spark-heading-2}");
  expect(source).toContain("\\SparkLinkRow{spark-heading-3}");

  // Empty lines inside article-title are omitted without extra vertical spacing.
  const sparse = latexDocument(
    printPage({
      tag: "article-title",
      cover: true,
      lines: [
        { role: "title", rtl: false, text: "Only Title" },
        { role: "author", rtl: false, text: "   " },
      ],
    }),
  ).source;
  expect(sparse).toContain("\\vspace*{0.22\\textheight}");
  expect(sparse).not.toContain("\\vspace{8bp}");

  // Main-process validation rejects malicious destination IDs, roles, depths, and pages.
  expect(() =>
    latexDocument(
      printPage({ tag: "h1", dest: "bad) \\input{x}", children: ["H"] }),
    ),
  ).toThrow("Invalid print destination");
  expect(() =>
    latexDocument(
      printPage({
        tag: "toc-item",
        target: "bad id",
        depth: 0,
        page: "1",
        text: "H",
      }),
    ),
  ).toThrow("Invalid print destination");
  expect(() =>
    latexDocument(
      printPage({
        tag: "toc-item",
        target: "spark-heading-1",
        depth: 9,
        page: "1",
        text: "H",
      }),
    ),
  ).toThrow("Invalid print table of contents");
  expect(() =>
    latexDocument(
      printPage({
        tag: "toc-item",
        target: "spark-heading-1",
        depth: 0,
        page: "1\\input",
        text: "H",
      }),
    ),
  ).toThrow("Invalid print table of contents");
  expect(() =>
    latexDocument(
      printPage({
        tag: "article-title",
        lines: [{ role: "evil", text: "x" }],
      }),
    ),
  ).toThrow("Invalid print title");

  // Compile with bundled XeLaTeX when staged and verify actual PDF destinations and font sizes.
  const stagedTex = path.resolve("vendor/texlive");
  const hasStaged = await fs.stat(stagedTex).catch(() => false);
  if (hasStaged) {
    const bin = await texBin(stagedTex);
    const pdf = await compilePdf(layout, "src/renderer/fonts", bin);
    const documentPdf = await getDocument({
      data: new Uint8Array(pdf),
      isEvalSupported: false,
    }).promise;
    try {
      expect(documentPdf.numPages).toBe(3);
      const firstPage = await documentPdf.getPage(1);
      const annotations = await firstPage.getAnnotations();
      expect(annotations).toHaveLength(3);
      const destinations = await Promise.all(
        annotations.map(async (annot) => {
          const dest = await documentPdf.getDestination(annot.dest);
          const pageIndex = await documentPdf.getPageIndex(dest[0]);
          return { page: pageIndex + 1, y: Math.round(dest[3]) };
        }),
      );
      expect(destinations.map((entry) => entry.page)).toEqual([2, 2, 3]);
      expect(destinations[0].y).toBeGreaterThan(destinations[1].y);

      const firstItems = (await firstPage.getTextContent()).items;
      const bodyItem = firstItems.find((item) =>
        item.str?.includes("Body paragraph"),
      );
      expect(Math.abs(bodyItem.height - 12)).toBeLessThan(0.05);

      const secondPage = await documentPdf.getPage(2);
      const secondItems = (await secondPage.getTextContent()).items;
      const headingItem = secondItems.find((item) =>
        item.str?.includes("Overview"),
      );
      expect(Math.abs(headingItem.height - 14)).toBeLessThan(0.05);
    } finally {
      await documentPdf.destroy();
    }
  }
});

it("PDF callouts keep selectable text and font presets use fixed templates", () => {
  const page = printPage({
    tag: "callout",
    kind: "danger",
    title: "Danger",
    rtl: true,
    titleRtl: false,
    children: [{ tag: "p", rtl: true, children: ["هشدار"] }],
  });
  const source = latexDocument({
    ...page,
    pdfFonts: { latin: "sans", persian: "vazir", heading: "body" },
  }).source;
  expect(source).toContain("lmsans12-regular.otf");
  expect(source).not.toContain("Nazanin.ttf");
  expect(source).not.toContain("Titr.ttf");
  expect(source).toContain("\\definecolor{SparkAccent}{HTML}{d14b5a}");
  expect(source).toContain("\\colorbox");
  expect(source).toContain("Danger");
  expect(source).toContain("هشدار");
  expect(source.indexOf("\\vrule width 2.5bp")).toBeGreaterThan(
    source.indexOf("هشدار"),
  );
  const unsafe = "\\input{unexpected}";
  expect(
    latexDocument({
      ...page,
      pdfFonts: {
        latin: unsafe,
        persian: unsafe,
        title: unsafe,
        heading: unsafe,
      },
    }).source,
  ).toEqual(latexDocument(page).source);
});
