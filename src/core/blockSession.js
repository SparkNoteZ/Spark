import { normalizeCalloutKind, calloutAccent } from "./callouts.js";
// Markdown is decoded at import boundaries only. Preserve each imported
// record until its own node changes, including opaque and extension content.
import { Fragment } from "prosemirror-model";
import { schema } from "./blockSchema.js";
import { parser, blocks } from "./markdown.js";
import { blockModel } from "./blockModel.js";

function plain(text, marks) {
  const result = [];
  let start = 0;
  for (const match of text.matchAll(
    /(!?)\[\[([^|\]\n]+)(?:\|([^\]\n]+))?\]\]/g,
  )) {
    if (match.index > start) {
      result.push(schema.text(text.slice(start, match.index), marks));
    }
    if (match[1]) {
      result.push(schema.nodes.token.create({ source: match[0] }));
    } else {
      result.push(
        schema.text(match[3] ?? match[2], [
          ...marks,
          schema.marks.link.create({ href: match[2], wiki: true }),
        ]),
      );
    }
    start = match.index + match[0].length;
  }
  if (start < text.length) {
    result.push(schema.text(text.slice(start), marks));
  }
  return result;
}

function parseInlineMarkOpen(html) {
  if (/^<u>$/i.test(html)) {
    return {
      close: /^<\/u>$/i,
      mark: schema.marks.underline.create(),
    };
  }
  const paint =
    /^<span\s+style=["'](background-color|color)\s*:\s*(#[a-f0-9]{6})\s*;?["']>$/i.exec(
      html,
    );
  if (paint) {
    return {
      close: /^<\/span>$/i,
      mark: schema.marks.paint.create({
        highlight: paint[1].toLowerCase() === "background-color",
        color: paint[2].toLowerCase(),
      }),
    };
  }
  return null;
}

function convertInlineChildren(children, source, definitions, marks) {
  const result = [];
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (child.type === "html") {
      const html = source
        .slice(child.position.start.offset, child.position.end.offset)
        .trim();
      const opening = parseInlineMarkOpen(html);
      if (opening) {
        let closeIndex = -1;
        for (let scan = index + 1; scan < children.length; scan++) {
          const candidate = children[scan];
          if (candidate.type !== "html") {
            continue;
          }
          const candidateRaw = source
            .slice(
              candidate.position.start.offset,
              candidate.position.end.offset,
            )
            .trim();
          if (opening.close.test(candidateRaw)) {
            closeIndex = scan;
            break;
          }
        }
        if (closeIndex > index) {
          const inner = children.slice(index + 1, closeIndex);
          result.push(
            ...convertInlineChildren(inner, source, definitions, [
              ...marks,
              opening.mark,
            ]),
          );
          index = closeIndex;
          continue;
        }
      }
    }
    const converted = convert(child, source, definitions, marks, false);
    if (Array.isArray(converted)) {
      result.push(...converted);
    } else {
      result.push(converted);
    }
  }
  return result;
}

function convert(node, source, definitions, marks = [], blockLevel = false) {
  const { type, children = [], value } = node;
  const raw = () =>
    source.slice(node.position.start.offset, node.position.end.offset);
  const nestedBlocks = () =>
    children.flatMap((child) => convert(child, source, definitions, [], true));
  const nestedInline = (next = marks) =>
    convertInlineChildren(children, source, definitions, next);
  const create = (name, attrs = {}, content = nestedInline()) =>
    schema.nodes[name].createChecked(attrs, content);
  const mark = {
    strong: "strong",
    emphasis: "em",
    delete: "strike",
    link: "link",
  }[type];
  if (mark) {
    return nestedInline([
      ...marks,
      schema.marks[mark].create({ href: node.url, title: node.title }),
    ]);
  }
  switch (type) {
    case "text":
      return plain(value, marks);
    case "paragraph":
      return create("paragraph");
    case "heading":
      return create("heading", { level: node.depth });
    case "break":
      return create("hard_break");
    case "inlineCode":
      return value
        ? schema.text(value, [...marks, schema.marks.code.create()])
        : [];
    case "image":
      return create("image", {
        src: node.url,
        alt: node.alt,
        title: node.title,
      });
    case "thematicBreak":
      return create("horizontal_rule");
    case "blockquote": {
      const callout =
        /^[ \t]{0,3}>[ \t]*\[!([\w-]+)\]([+-])?[ \t]*([^\r\n]*)/.exec(raw());
      if (callout) {
        const kind = normalizeCalloutKind(callout[1]);
        const fold = callout[2] ?? null;
        const title = callout[3].trim() || null;
        const rest = raw()
          .slice(callout[0].length)
          .replace(/^\r?\n/, "")
          .replace(/^[ \t]{0,3}>[ \t]?/gm, "");
        const innerTree = parseWithDefinitions(rest, definitions);
        const bodyNodes = innerTree.children
          .flatMap((child) => convert(child, rest, definitions, [], true))
          .filter((child) => child.isBlock);
        return schema.nodes.panel.create(
          {
            kind,
            title,
            fold,
            accent: calloutAccent(kind),
          },
          bodyNodes.length ? bodyNodes : [schema.nodes.paragraph.create()],
        );
      }
      const innerBlocks = nestedBlocks().filter((child) => child.isBlock);
      return create(
        "blockquote",
        {},
        innerBlocks.length ? innerBlocks : [schema.nodes.paragraph.create()],
      );
    }
    case "list":
      return create(
        node.ordered ? "ordered_list" : "bullet_list",
        {
          order: node.start ?? 1,
        },
        nestedBlocks(),
      );
    case "listItem": {
      const innerBlocks = nestedBlocks().filter((child) => child.isBlock);
      if (
        !innerBlocks.length ||
        innerBlocks[0].type !== schema.nodes.paragraph
      ) {
        innerBlocks.unshift(schema.nodes.paragraph.create());
      }
      return create("list_item", { checked: node.checked }, innerBlocks);
    }
    case "table": {
      const rows = children.map((row, index) => {
        const cells = row.children.map((cell, column) =>
          create(
            index ? "table_cell" : "table_header",
            { align: node.align[column] },
            [
              create(
                "paragraph",
                {},
                convertInlineChildren(cell.children, source, definitions, []),
              ),
            ],
          ),
        );
        return create("table_row", {}, cells);
      });
      return create("table", {}, rows);
    }
    case "code":
      if (!/^(spark-|mermaid)/.test(node.lang ?? "")) {
        return create(
          "code_block",
          { language: [node.lang, node.meta].filter(Boolean).join(" ") },
          value ? [schema.text(value)] : [],
        );
      }
      return create("special", { source: raw() }, []);
    case "inlineMath":
    case "footnoteReference":
    case "linkReference":
    case "imageReference":
      return create("token", { source: raw() }, []);
    case "html":
      // The parser strips container prefixes from the value. The source
      // slice still contains them on continuation lines.
      return blockLevel
        ? create("special", { source: value }, [])
        : create("token", { source: raw() }, []);
    default:
      return create("special", { source: raw() }, []);
  }
}

// DOM reparsing collapses literal line endings to spaces during typing.
// Keep code blocks verbatim and retain the source spelling for prose.
function preserveSoftBreaks(node) {
  if (node.isLeaf || node.type.spec.code) {
    return node;
  }
  const children = [];
  let changed = false;
  node.forEach((child) => {
    if (child.isText && /[\r\n]/.test(child.text)) {
      changed = true;
      for (const part of child.text.split(/(\r\n?|\n)/)) {
        if (!part) {
          continue;
        }
        children.push(
          /^[\r\n]/.test(part)
            ? schema.nodes.hard_break.create({ softEnding: part })
            : schema.text(part, child.marks),
        );
      }
    } else {
      const next = preserveSoftBreaks(child);
      children.push(next);
      changed ||= next !== child;
    }
  });
  return changed ? node.copy(Fragment.fromArray(children)) : node;
}

// Supply definitions to the Markdown parser without adding the appended
// definition nodes to the editable block or changing its source offsets.
function definitionContext(records) {
  const definitions = [];
  for (const record of records) {
    if (record.data || (record.node && record.node.type !== "special")) {
      continue;
    }
    const body = blockModel(record).body;
    if (/^ {0,3}\[.+?\]:/.test(body)) {
      definitions.push(body);
    }
  }
  return definitions.join("\n\n");
}

function parseWithDefinitions(body, definitions) {
  const context = body.includes("[") && definitions ? "\n\n" + definitions : "";
  const tree = parser.parse(body + context);
  if (context) {
    tree.children = tree.children.filter(
      (child) => child.position.start.offset < body.length,
    );
    // An unclosed fence can swallow the definitions. Resolve references
    // before that block separately and read the tail from the body alone.
    const last = tree.children.at(-1);
    if (last && last.position.end.offset > body.length) {
      const start = last.position.start.offset;
      const isolated = parser.parse(body);
      const head = parseWithDefinitions(body.slice(0, start), definitions);
      tree.children = [
        ...head.children,
        ...isolated.children.filter(
          (child) => child.position.start.offset >= start,
        ),
      ];
    }
  }
  return tree;
}

function normalizeIndent(value) {
  const level = Number(value);
  return Number.isInteger(level) && level >= 1 && level <= 8 ? level : null;
}

export function importBlock(source, definitions = "") {
  const item = blocks(source)[0];
  const body = item?.body ?? source;
  const acceptsReferences = [
    "paragraph",
    "heading",
    "table",
    "list",
    "blockquote",
  ].includes(item?.type);
  const tree = parseWithDefinitions(body, acceptsReferences ? definitions : "");
  if (tree.children.length === 1) {
    try {
      const node = convert(tree.children[0], body, definitions, [], true);
      if (node.isBlock) {
        return node.type.create(
          {
            ...node.attrs,
            direction: item?.attrs.dir,
            alignment: item?.attrs.align,
            indent: normalizeIndent(item?.attrs.indent),
          },
          node.content,
        );
      }
    } catch {
      // Unrepresentable nesting stays readable and round-trippable.
    }
  }
  return schema.nodes.special.create({ source });
}

// Upgrade pre-redesign v3 callouts, quotes, and lists in memory so they become
// native ProseMirror panels/blockquotes/lists without altering untouched files.
function upgradeLegacyNode(node, record, definitions) {
  // Older panels stored the fold marker in the title. Only the original
  // header distinguishes it from a literal title starting with + or -.
  if (
    node.type.name === "panel" &&
    !Object.hasOwn(record.node.attrs ?? {}, "fold") &&
    typeof record.original === "string"
  ) {
    const body = blocks(record.original)[0]?.body ?? record.original;
    const header = /^[ \t]{0,3}>[ \t]*\[![\w-]+\]([+-])([^\r\n]*)/.exec(body);
    if (header && node.attrs.title === (header[1] + header[2]).trim()) {
      return node.type.create(
        { ...node.attrs, fold: header[1], title: header[2].trim() || null },
        node.content,
      );
    }
  }
  if (node.type.name === "special" && typeof node.attrs.source === "string") {
    const items = blocks(node.attrs.source);
    if (items.length === 1 && ["blockquote", "list"].includes(items[0].type)) {
      const next = importBlock(node.attrs.source, definitions);
      if (next.type.name !== "special") {
        return next.type.create(
          {
            ...next.attrs,
            direction: next.attrs.direction ?? node.attrs.direction ?? null,
            alignment: next.attrs.alignment ?? node.attrs.alignment ?? null,
            indent: next.attrs.indent ?? node.attrs.indent ?? null,
          },
          next.content,
        );
      }
    }
  }
  if (node.type.name === "component" && node.attrs.kind === "Callout") {
    const body = String(node.attrs.value ?? "");
    const tree = parseWithDefinitions(body, definitions);
    const bodyNodes = tree.children
      .flatMap((child) => convert(child, body, definitions, [], true))
      .filter((child) => child.isBlock);
    return schema.nodes.panel.create(
      {
        kind: "note",
        title: null,
        fold: null,
        accent: calloutAccent("note"),
        direction: node.attrs.direction ?? null,
        alignment: node.attrs.alignment ?? null,
        indent: node.attrs.indent ?? null,
      },
      bodyNodes.length ? bodyNodes : [schema.nodes.paragraph.create()],
    );
  }
  if (node.type.name === "blockquote" && typeof record.original === "string") {
    const originalBody = blocks(record.original)[0]?.body ?? record.original;
    if (/^[ \t]{0,3}>[ \t]*\[!([\w-]+)\]/.test(originalBody.trimStart())) {
      const next = importBlock(record.original, definitions);
      if (next.type.name === "panel") {
        return next.type.create(
          {
            ...next.attrs,
            direction: next.attrs.direction ?? node.attrs.direction ?? null,
            alignment: next.attrs.alignment ?? node.attrs.alignment ?? null,
            indent: next.attrs.indent ?? node.attrs.indent ?? null,
          },
          next.content,
        );
      }
    }
  }
  return null;
}

export class BlockSession {
  constructor(document) {
    this.document = document;
    this.originals = new Map();
    this.separator = document.blocks.some((block) =>
      block.before.includes("\r\n"),
    )
      ? "\r\n\r\n"
      : "\n\n";
    const definitions = definitionContext(document.blocks);
    const nodes = document.blocks.map((record) => {
      let node;
      let upgraded = false;
      if (record.node) {
        node = schema.nodeFromJSON(record.node);
        node.check();
        const legacy = upgradeLegacyNode(node, record, definitions);
        if (legacy) {
          node = legacy;
          upgraded = true;
        } else if (
          definitions &&
          record.original?.includes("[") &&
          node.type.name !== "special"
        ) {
          // Earlier v3 imports stored unresolved references as ordinary text.
          // Only reinterpret unchanged imports, never literal native typing.
          const isolated = importBlock(record.original);
          if (
            isolated.eq(
              node.type.create({ ...node.attrs, id: null }, node.content),
            )
          ) {
            node = importBlock(record.original, definitions);
          }
        }
      } else if (record.data) {
        node = schema.nodes.object.create({ data: record.data });
      } else {
        node = importBlock(blockModel(record).body, definitions);
      }
      if (!record.node || record.original !== undefined || upgraded) {
        node = preserveSoftBreaks(node);
      }
      node = node.type.create({ ...node.attrs, id: record.id }, node.content);
      this.originals.set(record.id, { node, record });
      return node;
    });
    if (!nodes.length) {
      nodes.push(schema.nodes.paragraph.create({ id: crypto.randomUUID() }));
    }
    this.doc = schema.nodes.doc.createChecked(null, nodes);
  }

  snapshot(doc) {
    const records = [];
    doc.forEach((node, offset, index) => {
      const id = node.attrs.id;
      const original = this.originals.get(id);
      const slot = this.document.blocks[index];
      let before = slot?.before ?? "";
      // Preserve the exact gap on reorder, except when newly adjacent blocks
      // need a blank line to remain separate Markdown paragraphs.
      if (
        index &&
        (slot?.id !== id ||
          this.document.blocks[index - 1]?.id !== records[index - 1].id) &&
        !/\n[ \t]*\r?\n/.test(before)
      ) {
        before = this.separator;
      }
      if (original?.node.eq(node)) {
        records.push({ ...original.record, before });
      } else if (node.type.name === "object") {
        records.push({
          id,
          before,
          version: 1,
          type: node.attrs.data.type,
          data: node.attrs.data,
        });
      } else {
        records.push({
          id,
          before,
          version: 1,
          type: node.type.name,
          node: node.toJSON(),
        });
      }
    });
    return { ...this.document, version: 3, blocks: records };
  }
}

// Decode once during import. Source spelling is retained solely for projecting
// an unchanged imported block to Markdown. Editing replaces that provenance.
export function upgradeDocument(document) {
  const session = new BlockSession(document);
  const records = document.blocks.map((record, index) => {
    if (record.node || record.data) {
      return record;
    }
    const node = session.doc.child(index).toJSON();
    return {
      id: record.id,
      before: record.before,
      type: node.type,
      version: 1,
      node,
      original: blockModel(record).body,
    };
  });
  return { ...document, version: 3, blocks: records };
}
