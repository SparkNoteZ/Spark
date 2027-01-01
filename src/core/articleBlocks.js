// Shared data model and metadata resolution for Article title and Table of contents blocks.
import { direction } from "./bidi.js";
import { blocks, parser } from "./markdown.js";

export const ARTICLE_TITLE_TYPE = "article-title";
export const TABLE_OF_CONTENTS_TYPE = "table-of-contents";
export const ARTICLE_FIELD_MODES = ["auto", "manual", "hidden"];

function normalizeField(field) {
  const mode = ARTICLE_FIELD_MODES.includes(field?.mode) ? field.mode : "auto";
  const value = typeof field?.value === "string" ? field.value : "";
  return { mode, value };
}

export function defaultArticleTitle() {
  return {
    type: ARTICLE_TITLE_TYPE,
    version: 1,
    title: { mode: "auto", value: "" },
    author: { mode: "auto", value: "" },
    date: { mode: "auto", value: "" },
  };
}

export function defaultTableOfContents() {
  return {
    type: TABLE_OF_CONTENTS_TYPE,
    version: 1,
  };
}

export function isArticleTitleBlock(data) {
  return Boolean(
    data &&
    typeof data === "object" &&
    data.type === ARTICLE_TITLE_TYPE &&
    data.version === 1,
  );
}

export function isTableOfContentsBlock(data) {
  return Boolean(
    data &&
    typeof data === "object" &&
    data.type === TABLE_OF_CONTENTS_TYPE &&
    data.version === 1,
  );
}

export function normalizeArticleTitle(data) {
  return {
    type: ARTICLE_TITLE_TYPE,
    version: 1,
    title: normalizeField(data?.title),
    author: normalizeField(data?.author),
    date: normalizeField(data?.date),
  };
}

export function noteBaseName(fileName) {
  if (typeof fileName !== "string" || !fileName.trim()) {
    return "";
  }
  const leaf = fileName.split("/").pop() ?? "";
  return leaf.replace(/\.md$/i, "").trim();
}

export function formatUpdatedDate(modifiedAt, language = "en") {
  if (typeof modifiedAt !== "number" || !Number.isFinite(modifiedAt)) {
    return "";
  }
  const date = new Date(modifiedAt);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  if (language === "fa") {
    const formatted = new Intl.DateTimeFormat("fa-IR", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date);
    return "آخرین ویرایش: " + formatted;
  }
  const formatted = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
  return "Last updated: " + formatted;
}

export function resolveArticleTitle(data, context = {}) {
  const normalized = normalizeArticleTitle(data);
  const language = context.language === "fa" ? "fa" : "en";
  const fallbackDir = language === "fa" ? "rtl" : "ltr";
  const firstHeading =
    typeof context.heading === "string" ? context.heading.trim() : "";
  const fallbackTitle = noteBaseName(context.fileName);

  let title = "";
  let fromFirstH1 = false;
  if (normalized.title.mode === "manual") {
    title = normalized.title.value.trim();
  } else if (normalized.title.mode === "auto") {
    if (firstHeading) {
      title = firstHeading;
      fromFirstH1 = true;
    } else {
      title = fallbackTitle;
    }
  }

  let author = "";
  if (normalized.author.mode === "manual") {
    author = normalized.author.value.trim();
  } else if (normalized.author.mode === "auto") {
    author = typeof context.author === "string" ? context.author.trim() : "";
  }

  let date = "";
  if (normalized.date.mode === "manual") {
    date = normalized.date.value.trim();
  } else if (normalized.date.mode === "auto") {
    date = formatUpdatedDate(context.modifiedAt, language);
  }

  const lines = [];
  if (title) {
    lines.push({
      role: "title",
      text: title,
      rtl: direction(title, fallbackDir) === "rtl",
    });
  }
  if (author) {
    lines.push({
      role: "author",
      text: author,
      rtl: direction(author, fallbackDir) === "rtl",
    });
  }
  if (date) {
    lines.push({
      role: "date",
      text: date,
      rtl: direction(date, fallbackDir) === "rtl",
    });
  }

  return {
    config: normalized,
    title,
    author,
    date,
    fromFirstH1,
    lines,
  };
}

function headingPlainText(node) {
  if (!node) {
    return "";
  }
  if (typeof node.value === "string") {
    return node.value.replace(
      /(!?)\[\[([^|\]]+)(?:\|([^\]]*))?\]\]/g,
      (_, embedded, target, label) => (embedded ? "" : label || target),
    );
  }
  if (Array.isArray(node.children)) {
    return node.children.map(headingPlainText).join("");
  }
  return "";
}

// Compute live outline metadata from Markdown source for editor previews without
// storing heading copies inside the TOC block.
export function extractDocumentOutline(source, fallbackDir = "ltr") {
  let firstH1 = "";
  let titleMode;
  const rawHeadings = [];

  for (const item of blocks(source ?? "")) {
    if (item.type === "code") {
      const match = /^\x60{3}spark-object\r?\n([^\r\n]+)\r?\n\x60{3}$/.exec(
        item.body,
      );
      if (match) {
        try {
          const parsed = JSON.parse(match[1]);
          if (isArticleTitleBlock(parsed) && !titleMode) {
            titleMode = normalizeArticleTitle(parsed).title.mode;
          }
        } catch {
          // Ignore malformed object fences.
        }
      }
      continue;
    }
    if (item.type !== "heading") {
      continue;
    }
    const tree = parser.parse(item.body);
    const headingNode = tree.children[0];
    if (!headingNode || headingNode.type !== "heading") {
      continue;
    }
    const text = headingPlainText(headingNode).trim();
    if (!text) {
      continue;
    }
    if (headingNode.depth === 1 && !firstH1) {
      firstH1 = text;
    }
    if (headingNode.depth >= 1 && headingNode.depth <= 3) {
      rawHeadings.push({
        level: headingNode.depth,
        text,
        rtl: direction(text, fallbackDir) === "rtl",
      });
    }
  }

  const hasAutoTitleBlock = titleMode === "auto";
  let skippedFirstH1 = false;
  const headings = rawHeadings.filter((heading) => {
    if (
      (hasAutoTitleBlock || titleMode === "hidden") &&
      !skippedFirstH1 &&
      heading.level === 1
    ) {
      skippedFirstH1 = true;
      return false;
    }
    return true;
  });

  return { firstH1, headings, hasAutoTitleBlock };
}
