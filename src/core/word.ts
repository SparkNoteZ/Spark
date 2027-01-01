import { listParts } from "./export-lists";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  FootnotePosition,
  Header,
  PageNumber,
  PageOrientation,
  convertMillimetersToTwip,
  Paragraph,
  TextRun,
  FootnoteReferenceRun,
  ImageRun,
  ImportedXmlComponent,
  Packer,
  Tab,
  Table,
  TableRow,
  TableCell,
} from "docx";
import { mml2omml } from "mathml2omml";
import { mathml } from "./formula";
import { documentStyle, paperSizes, type ExportOptions } from "./export-themes";
import type { ExportFootnote } from "./export-pages";
import { notify } from "../renderer/store";
// Keep paragraphs, formulas and footnotes editable in the generated document.
export async function word(
  root: HTMLElement,
  notes: Map<string, ExportFootnote>,
  options: ExportOptions,
  title: string,
) {
  const style = documentStyle(options);
  const font = style.font
    .split(",")[0]
    .trim()
    .replace(/^["']|["']$/g, "");
  const size = Math.round(style.size * 1.5);
  const line = Math.round(style.lineHeight * 240);
  const paint = document.createElement("canvas").getContext("2d");
  function color(value: string, fallback: string) {
    paint.fillStyle = fallback;
    paint.fillStyle = value;
    const resolved = paint.fillStyle;
    return resolved.startsWith("#") ? resolved.slice(1) : fallback.slice(1);
  }
  const ink = color(style.color, "#242639");
  const accent = style.accent.slice(1);
  const footnotesById: Record<number, { children: Paragraph[] }> = {};
  let nextFootnote = 0;
  async function runs(node: Node, styling: any = {}): Promise<any[]> {
    if (node.nodeType === Node.TEXT_NODE) {
      return [new TextRun({ ...styling, text: node.textContent })];
    }
    const element = node as HTMLElement;
    const note = notes.get(element.dataset?.exportFoot);
    if (note) {
      // Separate native instances allow repeated references on different pages.
      const id = ++nextFootnote;
      const rtl = note.body.dir === "rtl";
      footnotesById[id] = {
        children: [
          new Paragraph({
            style: "FootnoteText",
            bidirectional: rtl,
            children: await runs(note.body, { rightToLeft: rtl }),
          }),
        ],
      };
      return [new FootnoteReferenceRun(id)];
    }
    if (element.dataset?.tex) {
      try {
        return [
          ImportedXmlComponent.fromXmlString(
            mml2omml(mathml(element.dataset.tex)),
          ),
        ];
      } catch {
        notify("Formula exported as SVG");
      }
    }
    if (element.tagName === "IMG" || element.tagName === "svg") {
      const image = new Image();
      if (element.tagName === "IMG") {
        image.src = (element as HTMLImageElement).src;
      } else {
        image.src =
          "data:image/svg+xml;charset=utf-8," +
          encodeURIComponent(new XMLSerializer().serializeToString(element));
      }
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d").drawImage(image, 0, 0);
      const printableWidth =
        ((style.width - options.left - options.right) * 96) / 25.4;
      const printableHeight =
        ((style.height - options.top - options.bottom - 24) * 96) / 25.4;
      const scale = Math.min(
        1,
        printableWidth / image.width,
        printableHeight / image.height,
      );
      const width = image.width * scale;
      const transformation = {
        width,
        height: (width * image.height) / image.width,
      };
      const png = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(Error("Unable to encode Word image"));
          }
        }, "image/png");
      });
      const data = await png.arrayBuffer();
      if (element.tagName === "svg") {
        return [
          new ImageRun({
            type: "svg",
            data: new TextEncoder().encode(
              new XMLSerializer().serializeToString(element),
            ),
            fallback: { type: "png", data },
            transformation,
          }),
        ];
      }
      return [new ImageRun({ type: "png", data, transformation })];
    }
    if (element instanceof HTMLInputElement && element.type === "checkbox") {
      return [new TextRun(element.checked ? "☑ " : "☐ ")];
    }
    if (element.tagName === "BR") {
      return [new TextRun({ break: 1 })];
    }
    const next = { ...styling };
    if (element.dir) {
      next.rightToLeft = element.dir === "rtl";
    }
    if (["PRE", "CODE"].includes(element.tagName)) {
      next.font = options.code.split(",")[0].trim();
    }
    if (["B", "STRONG"].includes(element.tagName)) {
      next.bold = true;
    }
    if (["I", "EM"].includes(element.tagName)) {
      next.italics = true;
    }
    if (element.tagName === "U") {
      next.underline = {};
    }
    const result = [];
    for (const child of node.childNodes) {
      result.push(...(await runs(child, next)));
    }
    const href = element.getAttribute?.("href");
    if (href && /^https?:\/\//i.test(href)) {
      return [new ExternalHyperlink({ link: href, children: result })];
    }
    return result;
  }
  const children = [];
  // Split containers around tables and list items. Retain the document order
  // of surrounding paragraphs, nested note sections and multiple tables.
  async function appendContent(section: Node, rtl = false, cover = false) {
    if (section instanceof HTMLElement) {
      cover ||= section.classList.contains("export-cover");
      if (section.dir) {
        rtl = section.dir === "rtl";
      }
    }
    if (
      section instanceof HTMLElement &&
      section.classList.contains("export-article-title")
    ) {
      const lines = Array.from(
        section.querySelectorAll<HTMLElement>(".export-title-line"),
      );
      for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        const lineRtl = line.dir === "rtl";
        const role = line.dataset.titleRole;
        const roleScales: Record<string, number> = {
          title: 1.5,
          author: 1.08,
          date: 0.96,
        };
        const lineSize = Math.round(size * (roleScales[role ?? ""] ?? 1));
        children.push(
          new Paragraph({
            bidirectional: lineRtl,
            alignment: AlignmentType.CENTER,
            pageBreakBefore: index === 0 ? previousWasCover : false,
            spacing: {
              before: index === 0 ? 120 : role === "date" ? 80 : 120,
              after: index === lines.length - 1 ? 220 : 40,
            },
            children: [
              new TextRun({
                text: line.textContent.trim(),
                bold: role === "title",
                size: lineSize,
                sizeComplexScript: lineSize,
                rightToLeft: lineRtl,
              }),
            ],
          }),
        );
      }
      previousWasCover = cover;
      return;
    }
    if (
      section instanceof HTMLElement &&
      section.classList.contains("export-toc")
    ) {
      const titleNode = section.querySelector<HTMLElement>(".export-toc-title");
      if (titleNode?.textContent.trim()) {
        const titleRtl = titleNode.dir === "rtl";
        children.push(
          new Paragraph({
            bidirectional: titleRtl,
            pageBreakBefore: previousWasCover,
            spacing: { before: 140, after: 80 },
            children: [
              new TextRun({
                text: titleNode.textContent.trim(),
                bold: true,
                color: accent,
                rightToLeft: titleRtl,
              }),
            ],
          }),
        );
        previousWasCover = false;
      }
      for (const item of section.querySelectorAll<HTMLElement>(
        ".export-toc-item",
      )) {
        const itemRtl = item.dir === "rtl";
        const depth = Number(item.dataset.tocDepth ?? 0);
        const label =
          item.querySelector(".export-toc-label")?.textContent.trim() ?? "";
        const page = item.dataset.pageNumber ?? "";
        if (!label) {
          continue;
        }
        const entryRuns = [new TextRun({ text: label, rightToLeft: itemRtl })];
        if (page) {
          entryRuns.push(
            new TextRun({ children: [new Tab(), page], rightToLeft: itemRtl }),
          );
        }
        children.push(
          new Paragraph({
            bidirectional: itemRtl,
            pageBreakBefore: previousWasCover,
            indent: { start: Math.max(0, depth) * 360 },
            children: entryRuns,
          }),
        );
        previousWasCover = false;
      }
      return;
    }
    if (section instanceof HTMLTableElement) {
      const table = section;
      const rows = [];
      for (const row of table.rows) {
        const cells = [];
        for (const cell of row.cells) {
          cells.push(
            new TableCell({
              children: [
                new Paragraph({
                  bidirectional: cell.dir === "rtl",
                  children: await runs(cell, {
                    rightToLeft: cell.dir === "rtl",
                  }),
                }),
              ],
            }),
          );
        }
        rows.push(new TableRow({ children: cells }));
      }
      children.push(
        new Table({ rows, visuallyRightToLeft: table.dir === "rtl" }),
      );
      return;
    }
    if (section instanceof HTMLElement && section.matches("li")) {
      const { parts, marker, depth } = listParts(section);
      for (const part of parts) {
        if (!Array.isArray(part)) {
          await appendContent(part, rtl);
          continue;
        }
        const content = [];
        if (part === parts[0] && marker) {
          content.push(
            new TextRun({ children: [marker, new Tab()], rightToLeft: rtl }),
          );
        }
        for (const child of part) {
          content.push(...(await runs(child, { rightToLeft: rtl })));
        }
        children.push(
          new Paragraph({
            bidirectional: rtl,
            pageBreakBefore: previousWasCover,
            indent: {
              start: depth * 480,
              hanging: part === parts[0] && marker ? 480 : 0,
            },
            tabStops: [{ type: "start", position: depth * 480 }],
            children: content,
          }),
        );
        previousWasCover = false;
      }
      return;
    }
    if (section instanceof HTMLElement && section.querySelector("table,li")) {
      for (const child of section.childNodes) {
        await appendContent(child, rtl, cover);
      }
      return;
    }
    if (section.nodeType === Node.TEXT_NODE && !section.textContent.trim()) {
      return;
    }
    const titles = "h1,h2,h3,h4,h5,h6";
    let heading: Element;
    if (section instanceof HTMLElement) {
      heading = section.matches(titles)
        ? section
        : section.querySelector(titles);
    }
    const alignment =
      section instanceof HTMLElement ? section.style.textAlign : "";
    const alignments = {
      center: AlignmentType.CENTER,
      right: AlignmentType.RIGHT,
      left: AlignmentType.LEFT,
      justify: AlignmentType.JUSTIFIED,
    };
    const paragraph = new Paragraph({
      bidirectional: rtl,
      alignment: alignments[alignment],
      pageBreakBefore: previousWasCover,
      heading: heading ? (("Heading" + heading.tagName[1]) as any) : undefined,
      children: await runs(section, { rightToLeft: rtl }),
    });
    children.push(paragraph);
    previousWasCover = cover;
  }
  let previousWasCover = false;
  for (const section of root.querySelectorAll(":scope > section")) {
    await appendContent(section);
  }
  const [width, height] = paperSizes[options.paper];
  const header = options.header || (options.theme === "Report" ? title : "");
  const runningStyle = { color: accent, size: Math.round(size * 0.75) };
  const headerChildren = [new TextRun({ text: header, ...runningStyle })];
  const footerChildren = [
    new TextRun({ text: options.footer, ...runningStyle }),
  ];
  if (options.pages) {
    footerChildren.push(
      new TextRun({
        children: [options.footer ? "  " : "", PageNumber.CURRENT],
        ...runningStyle,
      }),
    );
  }
  function headingStyle(scale: number) {
    const headingSize = Math.round(size * scale);
    return {
      run: {
        font,
        color: accent,
        bold: true,
        size: headingSize,
        sizeComplexScript: headingSize,
      },
      paragraph: { keepNext: true, spacing: { before: 150, after: 90 } },
    };
  }
  const documentFile = new Document({
    background: { color: color(options.background, "#ffffff") },
    footnotes: footnotesById,
    styles: {
      default: {
        document: {
          run: { font, size, sizeComplexScript: size, color: ink },
          paragraph: { spacing: { line, after: 105 } },
        },
        title: headingStyle(2),
        heading1: headingStyle(2),
        heading2: headingStyle(1.55),
        heading3: headingStyle(1.2),
        heading4: headingStyle(1.08),
        heading5: headingStyle(1),
        heading6: headingStyle(1),
        footnoteText: {
          run: { font, color: ink, size: Math.round(size * 0.82) },
          paragraph: { spacing: { after: 45 } },
        },
      },
    },
    sections: [
      {
        children,
        headers: header
          ? {
              default: new Header({
                children: [
                  new Paragraph({
                    children: headerChildren,
                    border:
                      options.theme === "Report"
                        ? {
                            bottom: {
                              color: accent,
                              style: BorderStyle.SINGLE,
                              size: 5,
                            },
                          }
                        : undefined,
                  }),
                ],
              }),
            }
          : undefined,
        footers:
          options.footer || options.pages
            ? {
                default: new Footer({
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.END,
                      children: footerChildren,
                    }),
                  ],
                }),
              }
            : undefined,
        properties: {
          footnoteProperties: { position: FootnotePosition.PAGE_BOTTOM },
          page: {
            size: {
              width: convertMillimetersToTwip(width),
              height: convertMillimetersToTwip(height),
              orientation: options.landscape
                ? PageOrientation.LANDSCAPE
                : PageOrientation.PORTRAIT,
            },
            margin: {
              top: convertMillimetersToTwip(options.top),
              right: convertMillimetersToTwip(options.right),
              bottom: convertMillimetersToTwip(options.bottom),
              left: convertMillimetersToTwip(options.left),
            },
          },
        },
      },
    ],
  });
  return new Uint8Array(
    await (await Packer.toBlob(documentFile)).arrayBuffer(),
  );
}
