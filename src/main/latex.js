import { calloutAccent } from "../core/callouts.js";
// Accept structured layout, never executable TeX or renderer-provided paths.
import { circuitSource } from "../core/circuit.js";
import { mathExpression } from "../core/print-math.js";
import { printFontSetup, stagePrintFonts } from "./printFonts.js";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
const execute = promisify(execFile);
function number(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw Error("Invalid print dimension");
  }
  return value.toFixed(2);
}
function escapeText(value) {
  // Older B fonts contain the single ezafe glyph but lack combining hamza.
  // Substitute only in the typeset copy.
  return value
    .replace(/هٔ/gu, "ۀ")
    .replace(/[\p{Cc}]/gu, " ")
    .replace(
      /[\\{}%$#&_~^]/g,
      (character) => "\\char" + character.charCodeAt(0) + "{}",
    );
}
// Keep joining controls, diacritics and spaces inside the same shaped run.
const persianRuns =
  /([\p{Script=Arabic}\p{M}\u200c\u200d]+(?:[ ،؛؟]+[\p{Script=Arabic}\p{M}\u200c\u200d]+)*[،؛؟]*)/gu;
// Numbers still read left to right inside a Persian quote or code comment.
function persianText(text) {
  return "\\rl{" + literal(text, true, false) + "}";
}
function literal(text, rtl, code) {
  if (code) {
    return text
      .replace(/\t/g, "    ")
      .split(persianRuns)
      .map((part, index) => {
        if (index % 2) {
          return persianText(part);
        }
        return escapeText(part)
          .replace(/([.,;])/g, "$1\\allowbreak{}")
          .replace(
            / +/g,
            (spaces) => "\\hspace*{" + (spaces.length * 0.6).toFixed(1) + "em}",
          );
      })
      .join("");
  }
  const pattern = rtl
    ? /([a-zA-Z0-9]+(?:[ .:/_-][a-zA-Z0-9]+)*|[۰-۹٠-٩]+(?:[٬٫./:-][۰-۹٠-٩]+)*)/g
    : persianRuns;
  return text
    .split(pattern)
    .map((part, index) => {
      if (index % 2 === 0) {
        return escapeText(part).replace(/[٪…–—]/gu, "{\\SparkSymbols $&}");
      }
      if (rtl && /[۰-۹٠-٩]/u.test(part)) {
        const digits = escapeText(part).replace(
          /[٫٬]/gu,
          "{\\SparkSymbols $&}",
        );
        return "\\LRE{" + digits + "}";
      }
      return rtl ? "\\lr{" + escapeText(part) + "}" : persianText(part);
    })
    .join("");
}
// Collapse adjacent block margins and suppress baseline glue around tall media.
function centeredBlock(content) {
  return (
    "\\par\\addvspace{12bp}\\nointerlineskip{\\centering " +
    content +
    "\\par}\\addvspace{12bp}\\nointerlineskip\n"
  );
}
function renderTable(node, render) {
  const rows = node.children
    .flatMap((child) =>
      ["tbody", "thead", "tfoot"].includes(child.tag)
        ? child.children
        : [child],
    )
    .filter((row) => row.tag === "tr");
  const cells = rows.map((row) =>
    row.children.filter((cell) => ["td", "th"].includes(cell.tag)),
  );
  const columns = Math.max(0, ...cells.map((row) => row.length));
  if (!columns) {
    return "";
  }
  if (columns > 100) {
    throw Error("Table too wide");
  }
  const lines = cells.map((row, index) => {
    const content = (node.rtl ? row.toReversed() : row)
      .map((cell) => render(cell, false, false))
      .join(" & ");
    const header =
      index === 0 && cells.length > 1 && row.some((cell) => cell.tag === "th");
    return content + " \\\\" + (header ? " \\midrule" : "");
  });
  return centeredBlock(
    "\\begin{tabularx}{0.94\\linewidth}{" +
      ">{\\centering\\arraybackslash}X".repeat(columns) +
      "}\\toprule\n" +
      lines.join("\n") +
      "\n\\bottomrule\\end{tabularx}",
  );
}
// Reserve the same gutter on wrapped lines and place the marker in it once.
function listPrefix(node, rtl) {
  const { marker, depth } = node;
  if (
    !Number.isSafeInteger(depth) ||
    depth < 1 ||
    typeof marker !== "string" ||
    !/^(?:-?\d{1,16}\.|[•☑☐])?$/.test(marker)
  ) {
    throw Error("Invalid print list item");
  }
  let label = marker;
  if (marker === "☑" || marker === "☐") {
    label =
      "\\begingroup\\setlength{\\fboxsep}{0.08em}\\fbox{\\makebox[0.6em]{\\rule{0pt}{0.6em}" +
      (marker === "☑"
        ? "\\raisebox{0.04em}{\\resizebox{0.52em}{!}{\\(\\checkmark\\)}}"
        : "") +
      "}}\\endgroup";
  } else if (marker === "•") {
    label = "{\\SparkSymbols •}";
  } else if (rtl && marker) {
    label =
      "\\LRE{" +
      marker
        .slice(0, -1)
        .replace(/[0-9]/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]) +
      "}.";
  }
  const indent = Math.min(depth, 8) * 2;
  return (
    (rtl ? "\\rightskip=" : "\\leftskip=") +
    indent +
    "em\\relax\\noindent\\hspace*{-2em}\\makebox[1.55em][" +
    (rtl ? "l" : "r") +
    "]{" +
    label +
    "}\\hspace{0.45em}"
  );
}

const safeDestinationPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const articleTitleRoles = new Set(["title", "author", "date"]);

function destinationId(value) {
  if (typeof value !== "string" || !safeDestinationPattern.test(value)) {
    throw Error("Invalid print destination");
  }
  return value;
}

function renderArticleTitle(node, titleFace) {
  if (!Array.isArray(node.lines) || node.lines.length > 3) {
    throw Error("Invalid print title");
  }
  const lines = [];
  for (const entry of node.lines) {
    if (
      !entry ||
      typeof entry !== "object" ||
      !articleTitleRoles.has(entry.role) ||
      typeof entry.text !== "string"
    ) {
      throw Error("Invalid print title");
    }
    const text = entry.text.trim();
    if (text) {
      lines.push({ role: entry.role, text, rtl: Boolean(entry.rtl) });
    }
  }
  if (!lines.length) {
    return "";
  }
  const parts = [
    node.cover ? "\\vspace*{0.22\\textheight}" : "\\par\\addvspace{8bp}",
  ];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (index > 0) {
      parts.push(
        lines[index - 1].role === "title" ? "\\vspace{13bp}" : "\\vspace{9bp}",
      );
    }
    let style = "\\fontsize{12bp}{18bp}\\selectfont ";
    if (line.role === "title") {
      style = "\\fontsize{17.28bp}{23bp}\\selectfont ";
      if (titleFace === "bold") {
        style += line.rtl ? "\\SparkHeading " : "\\bfseries ";
      } else if (titleFace !== "body") {
        style += line.rtl ? "\\SparkHeading " : "\\SparkArticleRoman ";
      }
    }
    const escaped = literal(line.text, line.rtl, false);
    const environment = line.rtl ? "persian" : "latin";
    parts.push(
      "{\\begin{" +
        environment +
        "}\\centering " +
        style +
        escaped +
        "\\par\\end{" +
        environment +
        "}}",
    );
  }
  if (!node.cover) {
    parts.push("\\par\\addvspace{14bp}");
  }
  return parts.join("\n") + "\n";
}

function renderTocTitle(node) {
  if (typeof node.text !== "string") {
    throw Error("Invalid print table of contents");
  }
  const text = node.text.trim();
  if (!text) {
    return "";
  }
  const rtl = Boolean(node.rtl);
  const environment = rtl ? "persian" : "latin";
  const style =
    "\\fontsize{14bp}{21bp}\\selectfont " +
    (rtl ? "\\SparkHeading " : "\\bfseries ");
  return (
    "\\par\\addvspace{10bp}\\begin{" +
    environment +
    "}" +
    style +
    literal(text, rtl, false) +
    "\\par\\end{" +
    environment +
    "}\\par\\addvspace{6bp}\n"
  );
}

function renderTocItem(node) {
  if (
    typeof node.text !== "string" ||
    !Number.isSafeInteger(node.depth) ||
    node.depth < 0 ||
    node.depth > 6 ||
    typeof node.page !== "string" ||
    !/^\d{0,6}$/.test(node.page)
  ) {
    throw Error("Invalid print table of contents");
  }
  const target =
    node.target !== undefined && node.target !== ""
      ? destinationId(node.target)
      : "";
  const text = node.text.trim();
  if (!text) {
    return "";
  }
  const rtl = Boolean(node.rtl);
  const indent = (node.depth * 1.4).toFixed(2) + "em";
  const label = literal(text, rtl, false);
  const pageBox = rtl
    ? "\\makebox[2.0em][l]{\\lr{" + node.page + "}}"
    : "\\makebox[2.0em][r]{" + node.page + "}";
  const row = rtl
    ? "\\begin{persian}\\rightskip=" +
      indent +
      "\\leftskip=2.8em\\parfillskip=-2.8em\\noindent " +
      label +
      "\\nobreak\\hspace{0.4em}\\SparkDots\\nobreak\\hspace{0.4em}" +
      pageBox +
      "\\par\\end{persian}"
    : "\\begin{latin}\\leftskip=" +
      indent +
      "\\rightskip=2.8em\\parfillskip=-2.8em\\noindent " +
      label +
      "\\nobreak\\hspace{0.4em}\\SparkDots\\nobreak\\hspace{0.4em}" +
      pageBox +
      "\\par\\end{latin}";
  if (target) {
    return "\\par\\addvspace{2bp}\\SparkLinkRow{" + target + "}{" + row + "}\n";
  }
  return "\\par\\addvspace{2bp}" + row + "\n";
}

// Each paginated fragment gets its own box. Its children retain normal TeX
// paragraphs, lists, equations and destinations inside the reduced line width.
function renderCallout(node, render) {
  const accent = calloutAccent(node.kind).slice(1);
  const title = node.title
    ? render({
        tag: "p",
        rtl: node.titleRtl,
        children: [{ tag: "strong", children: [node.title] }],
      })
    : "";
  const content = node.children.map((child) => render(child)).join("");
  const bar = "{\\color{SparkAccent}\\vrule width 2.5bp}";
  return (
    [
      "\\par\\addvspace{9bp}\\begingroup",
      "\\definecolor{SparkAccent}{HTML}{" + accent + "}",
      "\\setlength{\\fboxsep}{0pt}\\noindent\\colorbox{SparkAccent!8!SparkPaper}{\\hbox{",
      node.rtl ? "" : bar,
      "\\kern10bp\\vbox{\\hsize=\\dimexpr\\linewidth-22.5bp\\relax\\linewidth=\\hsize\\kern4bp",
      title ? "{\\color{SparkAccent!65!SparkInk}" + title + "}" : "",
      content,
      "\\par\\kern8bp}\\kern10bp",
      node.rtl ? bar : "",
      "}}\\par\\endgroup\\addvspace{9bp}",
    ].join("") + "\n"
  );
}

export function latexDocument({
  pages,
  width,
  height,
  left,
  right,
  top,
  bottom,
  size,
  leading,
  background,
  ink,
  pdfFonts = {},
}) {
  const assets = [];
  let hasCircuits = false;
  let hasDestinations = false;
  let hasTocItems = false;
  function render(node, rtl = false, code = false) {
    if (typeof node === "string") {
      if (code) {
        return node
          .split("\n")
          .map((line) => literal(line, false, true))
          .join("\\par\\leavevmode ");
      }
      return literal(node, rtl, false);
    }
    const { tag, children } = node;
    if (tag === "callout") {
      return renderCallout(node, render);
    }
    if (tag === "article-title") {
      return renderArticleTitle(node, pdfFonts.title);
    }
    if (tag === "toc-title") {
      return renderTocTitle(node);
    }
    if (tag === "toc-item") {
      const rendered = renderTocItem(node);
      if (rendered) {
        hasTocItems = true;
      }
      return rendered;
    }
    if (tag === "circuit") {
      hasCircuits = true;
      return centeredBlock(
        "\\SparkFitMath{" + circuitSource(node.circuit) + "}",
      );
    }
    if (tag === "formula") {
      const expression = mathExpression(node.tree);
      if (!expression) {
        throw Error("Invalid print formula");
      }
      const style = node.display ? "\\displaystyle " : "";
      const math = "\\(" + style + expression + "\\)";
      if (node.display) {
        return centeredBlock("\\SparkFitMath{" + math + "}");
      }
      return rtl ? "\\lr{" + math + "}" : math;
    }
    if (tag === "image") {
      if (
        typeof node.data !== "string" ||
        !node.data.startsWith("iVBORw0KGgo")
      ) {
        throw Error("Invalid print image");
      }
      const file = "image" + assets.length + ".png";
      assets.push({ file, bytes: Buffer.from(node.data, "base64") });
      const graphic =
        "\\includegraphics[width=" +
        number(node.width * 0.75, 0, 5000) +
        "bp,height=0.85\\textheight,keepaspectratio]{" +
        file +
        "}";
      if (node.baselineDepth !== undefined) {
        const depth = number(node.baselineDepth * 0.75, 0, 5000);
        return "\\raisebox{-" + depth + "bp}{" + graphic + "}";
      }
      return graphic;
    }
    if (tag === "display") {
      const lines = children
        .map((child) => render(child))
        .filter((line) => line.trim());
      return centeredBlock(lines.join("\\par "));
    }
    if (tag === "caption") {
      const label = children.map((child) => render(child, node.rtl)).join("");
      const caption = node.rtl ? "\\rl{" + label + "}" : label;
      return "\\par\\nointerlineskip\\vskip 4bp{\\small " + caption + "\\par}";
    }
    if (tag === "table") {
      return renderTable(node, render);
    }
    if (tag === "br") {
      return "\\newline{}";
    }
    if ((tag === "bdi" && !node.rtl) || (tag === "code" && !code)) {
      const inline = children.map((child) => render(child, false)).join("");
      const content = tag === "code" ? "\\ttfamily " + inline : inline;
      return rtl ? "\\lr{" + content + "}" : "{" + content + "}";
    }
    const paragraph = [
      "p",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "list-line",
      "blockquote",
      "pre",
    ].includes(tag);
    const cell = tag === "td" || tag === "th";
    const runningText =
      tag === "header" ||
      (tag === "span" &&
        node.rtl &&
        !rtl &&
        !code &&
        !children.some((child) => child.tag === "image"));
    const direction =
      paragraph || cell || runningText
        ? Boolean(node.rtl) && tag !== "pre"
        : rtl;
    const body = children
      .map((child) => render(child, direction, code || tag === "pre"))
      .join("");
    if (cell && direction) {
      return "\\rl{" + body + "}";
    }
    if (runningText && direction) {
      const label = "\\rl{" + body + "}";
      return tag === "header"
        ? "\\par{\\small\\hfill " + label + "\\par}"
        : label;
    }
    // RTL alone keeps the surrounding Latin font and leaves Persian letters disconnected.
    if (paragraph) {
      let prefix = "";
      const heading = /^h[1-6]$/.test(tag);
      let destination = "";
      if (heading) {
        if (node.dest !== undefined) {
          hasDestinations = true;
          destination = "\\SparkDest{" + destinationId(node.dest) + "}";
        }
        prefix = "\\fontsize{14bp}{21bp}\\selectfont ";
        prefix += direction ? "\\SparkHeading " : "\\bfseries ";
      }
      if (tag === "pre") {
        prefix = "\\small\\ttfamily ";
      }
      if (tag === "list-line") {
        prefix = listPrefix(node, direction);
      }
      const content = destination + prefix + body;
      return (
        "\\par\\addvspace{" +
        (heading ? "16bp" : "5bp") +
        "}" +
        (direction
          ? "\\begin{persian}" + content + "\\par\\end{persian}"
          : "\\begin{latin}" + content + "\\par\\end{latin}") +
        (heading ? "\\par\\addvspace{8bp}" : "") +
        "\n"
      );
    }
    if (tag === "notes") {
      return (
        "\\par\\medskip\\hrule\\smallskip{\\footnotesize " + body + "\\par}"
      );
    }
    if (tag === "footer") {
      return "\\par\\vfill\\vskip 12bp{\\small " + body + "\\par}";
    }
    if (tag === "header") {
      return "\\par{\\small " + body + "\\par}";
    }
    if (tag === "sup") {
      return "\\textsuperscript{" + body + "}";
    }
    if (tag === "strong" || tag === "b") {
      return "{\\bfseries " + body + "}";
    }
    if (tag === "em") {
      return "{\\itshape " + body + "}";
    }
    if (tag === "code") {
      return "{\\ttfamily " + body + "}";
    }
    if (typeof node.color === "string" && /^#[a-f0-9]{6}$/i.test(node.color)) {
      return "\\textcolor[HTML]{" + node.color.slice(1) + "}{" + body + "}";
    }
    return body;
  }
  const dimensions = Object.entries({
    paperwidth: width,
    paperheight: height,
    left,
    right,
    top,
    bottom,
  })
    .map(([key, v]) => key + "=" + number(v, 0, 500) + "mm")
    .join(",");
  // PDF points (bp) are 1/72 inch, unlike TeX points (1/72.27 inch).
  const font = number(size * 0.75, 3, 100);
  const line = number(size * 0.75 * leading, 3, 400);
  const sheets = pages
    .map(
      (page) =>
        "\\setbox0=\\vbox{\\hsize=\\linewidth\\fontsize{" +
        font +
        "bp}{" +
        line +
        "bp}\\selectfont " +
        render(page) +
        "\\par}\n" +
        "\\ifdim\\dimexpr\\ht0+\\dp0\\relax>\\textheight\\hbox to \\linewidth{\\hfil\\resizebox*{!}{0.995\\textheight}{\\box0}\\hfil}\\else\\vbox to \\textheight{\\unvbox0\\vss}\\fi\\clearpage",
    )
    .join("\n");
  const color = (value, fallback) =>
    typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
      ? value.slice(1)
      : fallback;
  const source = [
    "\\documentclass{article}",
    "\\usepackage{graphicx,xcolor,tabularx,booktabs}",
    "\\usepackage[" + dimensions + "]{geometry}",
    "\\usepackage{amsmath,unicode-math}",
    "\\setmathfont{latinmodern-math.otf}",
    hasCircuits ? "\\usepackage{circuitikz}" : "% No circuits",
    "\\usepackage{xepersian}",
    "\\providecommand{\\UseMathForPositioningText}{}",
    printFontSetup(pdfFonts),
    "\\definecolor{SparkPaper}{HTML}{" + color(background, "FFFFFF") + "}",
    "\\definecolor{SparkInk}{HTML}{" + color(ink, "242639") + "}",
    "\\newsavebox{\\SparkMathBox}",
    "\\newcommand{\\SparkFitMath}[1]{\\sbox{\\SparkMathBox}{#1}\\ifdim\\wd\\SparkMathBox>\\linewidth\\resizebox{\\linewidth}{!}{\\usebox{\\SparkMathBox}}\\else\\usebox{\\SparkMathBox}\\fi}",
    ...(hasDestinations
      ? [
          "\\newcommand{\\SparkDest}[1]{\\leavevmode\\smash{\\raise 14bp\\hbox{\\special{pdf:dest (#1) [@thispage /XYZ @xpos @ypos null]}}}}",
        ]
      : []),
    ...(hasTocItems
      ? [
          "\\newsavebox{\\SparkLinkBox}",
          "\\newcommand{\\SparkLinkRow}[2]{\\sbox{\\SparkLinkBox}{\\vbox{\\hsize=\\linewidth #2}}\\noindent\\special{pdf:ann width \\the\\wd\\SparkLinkBox\\space height \\the\\ht\\SparkLinkBox\\space depth \\the\\dp\\SparkLinkBox\\space << /Type /Annot /Subtype /Link /Border [0 0 0] /A << /S /GoTo /D (#1) >> >>}\\usebox{\\SparkLinkBox}\\par}",
          "\\newcommand{\\SparkDots}{\\cleaders\\hbox to 0.45em{\\hss.\\hss}\\hfill}",
        ]
      : []),
    "\\pagestyle{empty}\\setlength{\\parindent}{0pt}",
    "\\begin{document}\\begin{latin}\\sloppy",
    "\\pagecolor[HTML]{" +
      color(background, "FFFFFF") +
      "}\\color[HTML]{" +
      color(ink, "242639") +
      "}",
    sheets,
    "\\end{latin}\\end{document}",
  ].join("\n");
  return { source, assets };
}

// Share the latest in-flight or completed print within one vault. Hash the
// validated template and length-delimited images so attachment edits invalidate it.
export function createPdfPrinter(compile = compileDocument) {
  let latest;
  return async (layout, fonts, bin) => {
    const document = latexDocument(layout);
    const hash = createHash("sha256");
    hash.update(JSON.stringify([fonts, bin, document.source]));
    for (const { bytes } of document.assets) {
      hash.update(String(bytes.length) + ":");
      hash.update(bytes);
    }
    const key = hash.digest("hex");
    if (latest?.key === key) {
      return latest.result;
    }
    const result = compile(document, fonts, bin);
    latest = { key, result };
    try {
      return await result;
    } catch (error) {
      if (latest?.result === result) {
        latest = undefined;
      }
      throw error;
    }
  };
}

export async function compilePdf(layout, fonts, bin) {
  return compileDocument(latexDocument(layout), fonts, bin);
}

async function compileDocument({ source, assets }, fonts, bin) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "spark-print-"));
  try {
    await stagePrintFonts(fonts, folder);
    for (const asset of assets) {
      await fs.writeFile(path.join(folder, asset.file), asset.bytes);
    }
    await fs.writeFile(path.join(folder, "note.tex"), source);
    const env = {
      PATH: bin || process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: folder,
      TEMP: folder,
      TMP: folder,
      TEXMFHOME: folder,
      TEXMFVAR: folder,
      TEXMFCONFIG: folder,
      openin_any: "p",
      openout_any: "p",
      shell_escape: "f",
    };
    const run = async (name, args) => {
      const file = process.platform === "win32" ? name + ".exe" : name;
      try {
        await execute(bin ? path.join(bin, file) : file, args, {
          env,
          cwd: folder,
          timeout: 30000,
          windowsHide: true,
          maxBuffer: 2000000,
        });
      } catch (error) {
        throw Error(
          "LaTeX: " +
            name +
            " " +
            (error.code === "ENOENT"
              ? "not installed"
              : error.killed
                ? "timed out"
                : "failed to typeset this document " +
                  (error.stdout?.match(/^! .*$/m)?.[0] ?? "")),
          { cause: error },
        );
      }
    };
    await run("xelatex", [
      "-no-shell-escape",
      "-no-pdf",
      "-interaction=nonstopmode",
      "-halt-on-error",
      "note.tex",
    ]);
    await run("xdvipdfmx", ["-q", "-o", "note.pdf", "note.xdv"]);
    return await fs.readFile(path.join(folder, "note.pdf"));
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

export async function texBin(root) {
  const directories = await fs.readdir(path.join(root, "bin"));
  const platform = {
    linux: "x86_64-linux",
    darwin: "universal-darwin",
    win32: "windows",
  }[process.platform];
  const name = directories.find(
    (folder) =>
      folder === platform ||
      (process.platform === "darwin" && folder === "arm64-darwin"),
  );
  if (!name) {
    throw Error("Missing platform TeX engine");
  }
  return path.join(root, "bin", name);
}
