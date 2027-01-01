import {
  ARTICLE_TITLE_TYPE,
  TABLE_OF_CONTENTS_TYPE,
  noteBaseName,
  resolveArticleTitle,
} from "./articleBlocks.js";
import { direction } from "./bidi.js";
import { prepareLists } from "./export-lists";
import { printLayout, preparePrintLayout } from "./print-layout";
import { renderDocument } from "./render";
import { fitEquations } from "./print";
import { documentStyle, type ExportOptions } from "./export-themes";
import { paginate, type ExportFootnote } from "./export-pages";
import textFont from "../renderer/fonts/Vazirmatn.ttf?inline";
import codeFont from "../renderer/fonts/LiberationMono-Regular.ttf?inline";
import pageCss from "./export-page.css?raw";

export type ExportMetadata = {
  author?: string;
  modifiedAt?: number | null;
  language?: string;
};

type TocHeading = {
  id: string;
  level: number;
  text: string;
  rtl: boolean;
};

// A nested article owns its metadata. Never replace the surrounding paragraph
// or a whole transclusion when resolving a marker inside it.
function articleElements(root: HTMLElement, selector: string) {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    (element) =>
      element.closest(".embedded") ===
      (root.matches(".embedded") ? root : null),
  );
}

function resolveArticle(
  root: HTMLElement,
  name: string,
  metadata: ExportMetadata,
) {
  const titles = articleElements(
    root,
    `[data-spark-block="${ARTICLE_TITLE_TYPE}"]`,
  );
  const contents = articleElements(
    root,
    `[data-spark-block="${TABLE_OF_CONTENTS_TYPE}"]`,
  );
  const firstHeading = articleElements(root, "h1").find(
    (el) => !el.closest("[data-spark-block]"),
  );
  const heading = firstHeading?.textContent.trim() ?? "";
  const fallback = heading || noteBaseName(name);
  const [marker, ...duplicates] = titles;
  for (const duplicate of duplicates) {
    duplicate.remove();
  }
  if (!marker) {
    return { contents, title: fallback, section: null, hasTitle: false };
  }
  let data: unknown;
  try {
    data = JSON.parse(marker.dataset.sparkObject ?? "{}");
  } catch {
    data = {};
  }
  const resolved = resolveArticleTitle(data, {
    ...metadata,
    heading,
    fileName: name,
  });
  const hidden = resolved.config.title.mode === "hidden";
  if (firstHeading && (resolved.fromFirstH1 || hidden)) {
    const parent = firstHeading.closest("section.prose");
    firstHeading.remove();
    if (
      parent?.parentElement === root &&
      !parent.textContent.trim() &&
      !parent.querySelector("img,svg,table,hr,input,[data-spark-block]")
    ) {
      parent.remove();
    }
  }
  const section = resolved.lines.length
    ? buildArticleTitleSection(resolved.lines)
    : null;
  if (section) {
    marker.replaceWith(section);
  } else {
    marker.remove();
  }
  return {
    contents,
    title: hidden ? "" : resolved.title || fallback,
    section,
    hasTitle: true,
  };
}

function buildArticleTitleSection(
  lines: { role: string; text: string; rtl: boolean }[],
) {
  const section = document.createElement("section");
  section.className = "export-article-title";
  for (const line of lines) {
    const row = document.createElement("div");
    row.className =
      "export-title-line export-title-" +
      (line.role === "title" ? "main" : line.role);
    row.dataset.titleRole = line.role;
    row.dir = line.rtl ? "rtl" : "ltr";
    row.textContent = line.text;
    section.append(row);
  }
  return section;
}

function buildTocSection(
  headings: TocHeading[],
  language: string,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "export-toc";

  const rtlCount = headings.filter((heading) => heading.rtl).length;
  const tocRtl =
    headings.length > 0 ? rtlCount >= headings.length / 2 : language === "fa";
  const headingEl = document.createElement("div");
  headingEl.className = "export-toc-title";
  headingEl.dir = tocRtl ? "rtl" : "ltr";
  headingEl.textContent = tocRtl ? "فهرست مطالب" : "Table of Contents";
  section.append(headingEl);

  const minLevel = headings.length
    ? Math.min(...headings.map((heading) => heading.level))
    : 1;
  const list = document.createElement("ul");
  list.className = "export-toc-list";
  for (const heading of headings) {
    const depth = Math.max(0, heading.level - minLevel);
    const item = document.createElement("li");
    item.className = "export-toc-item";
    item.dataset.targetId = heading.id;
    item.dataset.tocDepth = String(depth);
    item.dir = heading.rtl ? "rtl" : "ltr";

    const link = document.createElement("a");
    link.className = "export-toc-link";
    link.href = "#" + heading.id;

    const label = document.createElement("span");
    label.className = "export-toc-label";
    label.textContent = heading.text;

    const leader = document.createElement("span");
    leader.className = "export-toc-leader";
    leader.setAttribute("aria-hidden", "true");

    // Reserve tabular width before pagination so filling actual page numbers never shifts line breaks.
    const pageNumber = document.createElement("span");
    pageNumber.className = "export-toc-page";
    pageNumber.textContent = "999";

    link.append(label, leader, pageNumber);
    item.append(link);
    list.append(item);
  }
  section.append(list);
  return section;
}

export async function prepareExport(
  text: string,
  name: string,
  options: ExportOptions,
  metadata: ExportMetadata = {},
) {
  const root = document.createElement("article");
  root.append(await renderDocument(text, name, [name], true));
  root
    .querySelectorAll(".database-bar,.database>button,.database>input")
    .forEach((control) => control.remove());
  root
    .querySelectorAll<HTMLInputElement>("input[type=checkbox]")
    .forEach((input) => input.toggleAttribute("checked", input.checked));
  root
    .querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      "input:not([type=checkbox]),select",
    )
    .forEach((input) => {
      if (input instanceof HTMLSelectElement && input.multiple) {
        input.replaceWith(
          Array.from(input.selectedOptions, (option) => option.value).join(
            ", ",
          ),
        );
      } else {
        input.replaceWith(input.value);
      }
    });
  root
    .querySelectorAll("button")
    .forEach((button) => button.replaceWith(button.textContent));
  const dark = /^#[0-7][0-9a-f]{5}$/i.test(options.background);
  root
    .querySelectorAll<HTMLElement>("code span[data-light]")
    .forEach((token) => {
      token.dataset.printColor = dark
        ? token.dataset.dark
        : token.dataset.light;
      token.style.color = token.dataset.printColor;
    });
  const definitions = new Map<string, HTMLElement>();
  root
    .querySelectorAll<HTMLElement>("section[data-definition]")
    .forEach((definition) => {
      const marker = definition.querySelector<HTMLElement>("sup[data-foot]");
      if (marker) {
        const key = JSON.stringify([
          marker.dataset.foot,
          marker.dataset.preview,
        ]);
        const body = document.createElement("div");
        body.dir = definition.dir;
        body.append(...definition.childNodes);
        marker.remove();
        definitions.set(key, body);
      }
      definition.remove();
    });
  const notes = new Map<string, ExportFootnote>();
  root.querySelectorAll<HTMLElement>("sup[data-foot]").forEach((marker) => {
    const key = JSON.stringify([marker.dataset.foot, marker.dataset.preview]);
    const body = definitions.get(key);
    marker.removeAttribute("role");
    marker.removeAttribute("tabindex");
    marker.removeAttribute("aria-label");
    if (!body) {
      return;
    }
    if (!notes.has(key)) {
      notes.set(key, { number: notes.size + 1, body });
    }
    marker.dataset.exportFoot = key;
    marker.textContent = String(notes.get(key).number);
  });

  const language = metadata.language === "fa" ? "fa" : "en";
  const fallbackDir = language === "fa" ? "rtl" : "ltr";
  for (const nested of root.querySelectorAll<HTMLElement>(
    ".embedded[data-note-name]",
  )) {
    const inner = resolveArticle(nested, nested.dataset.noteName, {
      ...metadata,
      modifiedAt: nested.dataset.modifiedAt
        ? Number(nested.dataset.modifiedAt)
        : null,
    });
    delete nested.dataset.noteName;
    delete nested.dataset.modifiedAt;
    // The surrounding document owns pagination and its table of contents.
    for (const marker of inner.contents) {
      marker.remove();
    }
  }
  const {
    title: documentTitle,
    section: primaryTitleSection,
    contents: tocPlaceholders,
    hasTitle,
  } = resolveArticle(root, name, metadata);

  // Assign a unique destination identifier to every remaining H1–H3 heading so
  // identically named headings resolve to distinct pages and destinations.
  const headings: TocHeading[] = [];
  let headingIndex = 0;
  for (const heading of root.querySelectorAll<HTMLElement>("h1,h2,h3")) {
    if (
      heading.closest(
        ".embedded, .export-article-title, .export-cover, .export-toc, [data-spark-block]",
      )
    ) {
      continue;
    }
    const label = heading.textContent.trim();
    if (!label) {
      continue;
    }
    headingIndex += 1;
    const id = "spark-heading-" + headingIndex;
    heading.id = id;
    heading.dataset.exportHeadingId = id;
    headings.push({
      id,
      level: Number(heading.tagName[1]),
      text: label,
      rtl: direction(label, fallbackDir) === "rtl",
    });
  }

  if (tocPlaceholders.length) {
    for (const placeholder of tocPlaceholders) {
      if (headings.length) {
        placeholder.replaceWith(buildTocSection(headings, language));
      } else {
        placeholder.remove();
      }
    }
  } else if (options.contents && headings.length) {
    root.prepend(buildTocSection(headings, language));
  }

  prepareLists(root);

  if (options.title) {
    if (primaryTitleSection) {
      // Relocate the existing title block to a standalone cover without leaving
      // any duplicate, blank gap, or extra page break at its prior position.
      primaryTitleSection.classList.add("export-cover");
      root.prepend(primaryTitleSection);
    } else if (!hasTitle) {
      const section = document.createElement("section");
      const title = document.createElement("h1");
      section.className = "export-cover";
      title.dir = "auto";
      title.textContent = documentTitle;
      section.append(title);
      root.prepend(section);
    }
  }
  const style = documentStyle(options);
  fitEquations(root, options, style.size);
  return { root, notes, title: documentTitle };
}

export async function exportPages(
  prepared: Awaited<ReturnType<typeof prepareExport>>,
  options: ExportOptions,
  comments: string[],
  signal?: AbortSignal,
  includePdf = true,
) {
  const { title } = prepared;
  signal?.throwIfAborted();
  const style = documentStyle(options);
  const frame = document.createElement("iframe");
  frame.sandbox.add("allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;left:-100000px;border:0";
  const loaded = new Promise<void>((resolve) =>
    frame.addEventListener("load", () => resolve(), { once: true }),
  );
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
    <style>@font-face{font-family:SparkSans;src:url("${textFont}");font-weight:100 900}@font-face{font-family:SparkMono;src:url("${codeFont}")}${pageCss}@page{size:${style.width}mm ${style.height}mm;margin:0}</style>
    <title></title></head><body></body></html>`;
  document.body.append(frame);
  try {
    await loaded;
    signal?.throwIfAborted();
    const pageDocument = frame.contentDocument;
    pageDocument.title = title;
    const body = pageDocument.body;
    body.dataset.theme = options.theme;
    // The print dialog stores explicit overrides in CSS pixels. 16px is 12 PDF points.
    const size = includePdf ? options.size || 16 : style.size;
    if (includePdf) {
      body.dataset.print = "pdf";
      body.dataset.titleFace = options.pdfTitle;
    }
    const properties = {
      "--paper-width": style.width + "mm",
      "--paper-height": style.height + "mm",
      "--margins": [options.top, options.right, options.bottom, options.left]
        .map((value) => value + "mm")
        .join(" "),
      "--ink": CSS.supports("color", style.color) ? style.color : "#242639",
      "--accent": style.accent,
      "--font":
        options.font && CSS.supports("font-family", options.font)
          ? options.font
          : "SparkSans",
      "--code-font":
        options.code !== "monospace" &&
        CSS.supports("font-family", options.code)
          ? options.code
          : "SparkMono,SparkSans",
      "--size": size + "px",
      "--leading": String(style.lineHeight),
      "--paper-color": CSS.supports("color", options.background)
        ? options.background
        : "#fff",
      "--max-media-height":
        Math.max(20, style.height - options.top - options.bottom - 24) + "mm",
    };
    for (const [property, value] of Object.entries(properties)) {
      body.style.setProperty(property, value);
    }
    const source = pageDocument.importNode(prepared.root, true);
    const definitions = pageDocument.createElement("div");
    for (const note of prepared.notes.values()) {
      definitions.append(pageDocument.importNode(note.body, true));
    }
    body.append(source, definitions);
    if (includePdf) {
      preparePrintLayout(body);
    }
    await Promise.allSettled([
      pageDocument.fonts.ready,
      ...Array.from(body.querySelectorAll("img"), (image) => image.decode()),
    ]);
    signal?.throwIfAborted();
    source.remove();
    definitions.remove();
    paginate(
      body,
      [...source.children] as HTMLElement[],
      prepared.notes,
      options,
      title,
    );
    const html = "<!doctype html>\n" + pageDocument.documentElement.outerHTML;
    if (comments.length) {
      // The existing PDF-only comment setting adds an appendix after the shared pages.
      const appendix = comments.map((text) => {
        const block = pageDocument.createElement("section");
        const paragraph = pageDocument.createElement("blockquote");
        paragraph.dir = "auto";
        paragraph.textContent = text;
        block.append(paragraph);
        return block;
      });
      paginate(body, appendix, prepared.notes, options, title);
    }
    return {
      html,
      layout: {
        pages: includePdf ? await printLayout(body) : [],
        width: style.width,
        height: style.height,
        size,
        pdfFonts: {
          latin: options.pdfLatin,
          persian: options.pdfPersian,
          heading: options.pdfHeading,
          title: options.pdfTitle,
        },
        leading: style.lineHeight,
        ink: style.color,
        background: options.background,
        left: options.left,
        right: options.right,
        top: options.top,
        bottom: options.bottom,
      },
    };
  } finally {
    frame.remove();
  }
}
