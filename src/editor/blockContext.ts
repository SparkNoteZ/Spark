import {
  StateEffect,
  StateField,
  type EditorState,
  type Text,
} from "@codemirror/state";
import { blocks, parser } from "../core/markdown.js";

type Blocks = ReturnType<typeof blocks>;

export const documents = new WeakMap<Text, Blocks>();

export function documentBlocks(doc: Text) {
  let items = documents.get(doc);
  if (!items) {
    items = blocks(doc.toString());
    documents.set(doc, items);
  }
  return items;
}

export const pointAtWidget = StateEffect.define<number>();
export const widgetPosition = StateField.define<number | null>({
  create: () => null,
  update(position, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(pointAtWidget)) {
        return effect.value;
      }
    }
    if (transaction.selection || transaction.reconfigured) {
      return null;
    }
    return position === null ? null : transaction.changes.mapPos(position, -1);
  },
});

export function blockAt(state: EditorState, position: number) {
  const item = documentBlocks(state.doc).find((block) => position <= block.to);
  if (item && state.doc.lineAt(item.from).from <= position) {
    return item;
  }
}

const blockLabels: Record<string, string> = {
  definition: "Link definition",
  footnoteDefinition: "Footnote",
  html: "HTML",
  math: "Formula",
  table: "Table",
  thematicBreak: "Divider",
  yaml: "Properties",
};

export function blockLabel(state: EditorState) {
  const position = state.field(widgetPosition) ?? state.selection.main.head;
  const item = blockAt(state, position);
  if (!item) {
    return "Normal text";
  }
  switch (item.type) {
    case "heading": {
      const heading = parser.parse(item.body).children[0];
      return heading?.type === "heading"
        ? "Heading " + heading.depth
        : "Heading";
    }
    case "list":
      if (/^(?:[-+*]|\d+[.)])\s+\[[ xX]\]/.test(item.body)) {
        return "Task";
      }
      return /^\d+[.)]\s/.test(item.body) ? "Numbered list" : "List";
    case "blockquote":
      return /^>\s*\[!/.test(item.body) ? "Callout" : "Quote";
    case "code": {
      const language = item.body.match(/^(?:`{3,}|~{3,})\s*([^\s`~]+)/)?.[1];
      if (language === "mermaid") {
        return "Diagram";
      }
      if (language === "spark-object") {
        try {
          const value = JSON.parse(item.body.split("\n")[1]);
          const labels = {
            columns: "Columns",
            gallery: "Gallery",
            panel: "Panel",
            "article-title": "Article title",
            "table-of-contents": "Table of contents",
          };
          if (Object.hasOwn(labels, value.type)) {
            return labels[value.type];
          }
          if (typeof value.type === "string") {
            return value.type;
          }
        } catch {
          return "Code";
        }
      }
      if (language === "spark-db") {
        return "Database";
      }
      return language === "spark-query" ? "Vault query" : "Code";
    }
    case "paragraph":
      if (/^!\[\[[^\n]+\]\]$/.test(item.body)) {
        return /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)(?:\||\]\])/i.test(
          item.body,
        )
          ? "Image / file"
          : "Embed";
      }
      if (/^!\[[^\n]*\]\(/.test(item.body)) {
        const paragraph = parser.parse(item.body).children[0];
        if (
          paragraph?.type === "paragraph" &&
          paragraph.children.length === 1 &&
          paragraph.children[0].type === "image"
        ) {
          return "Image / file";
        }
      }
      return "Normal text";
    default:
      return blockLabels[item.type] ?? "Normal text";
  }
}
