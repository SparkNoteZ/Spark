// Store semantic children and the exact separators between them. A link label
// or table cell can change without regenerating its neighbors or delimiters.
import { richText } from "./richText.js";
import { parser } from "./markdown.js";
import { objectSource } from "./objectBlocks.js";

function capture(node, body) {
  const { position, children, value, ...properties } = node;
  let start = position.start.offset;
  const end = position.end.offset;
  if (!children) {
    return { ...properties, text: body.slice(start, end) };
  }
  const gaps = [];
  const content = [];
  for (const child of children) {
    const offset = child.position.start.offset;
    if (offset < start || child.position.end.offset > end) {
      return { type: "literal", text: body.slice(position.start.offset, end) };
    }
    gaps.push(body.slice(start, offset));
    content.push(capture(child, body));
    start = child.position.end.offset;
  }
  gaps.push(body.slice(start, end));
  return { ...properties, gaps, children: content };
}

function materialize(node, start = 0) {
  if (!node || typeof node.type !== "string") {
    throw Error("Invalid native content");
  }
  const { gaps, children, text, ...attributes } = node;
  let body = text;
  if (Array.isArray(children)) {
    if (
      !Array.isArray(gaps) ||
      gaps.length !== children.length + 1 ||
      gaps.some((gap) => typeof gap !== "string")
    ) {
      throw Error("Invalid native separators");
    }
    body = gaps[0];
    attributes.children = children.map((child, index) => {
      const result = materialize(child, start + body.length);
      body += result.body + gaps[index + 1];
      return result.node;
    });
  }
  if (typeof body !== "string") {
    throw Error("Invalid native text");
  }
  attributes.position = {
    start: { offset: start },
    end: { offset: start + body.length },
  };
  return { body, node: attributes };
}

export class DocumentBlock {
  constructor(record) {
    this.record = record;
    this.body = record.node
      ? (record.original ?? richText(record.node))
      : record.source;
    this.type = record.type;
  }
  duplicate() {
    return { ...this.record, id: crypto.randomUUID(), before: "\n\n" };
  }
  describe(from) {
    return {
      from,
      to: from + this.body.length,
      type: this.type,
      body: this.body,
      attrs: {},
      bodyOffset: 0,
      id: this.record.id,
    };
  }
}

export class ContentBlock extends DocumentBlock {
  constructor(record) {
    super(record);
    const { body, node } = materialize(record.content);
    this.body = body;
    this.tree = node;
  }
  describe(from) {
    return { ...super.describe(from), tree: this.tree };
  }
}

export class LayoutBlock extends DocumentBlock {
  constructor(record) {
    super(record);
    this.body = objectSource(record.data);
    this.type = "code";
  }
  describe(from) {
    return { ...super.describe(from), object: this.record.data };
  }
}

const instances = new WeakMap();
export function blockModel(record) {
  if (!instances.has(record)) {
    let Model = DocumentBlock;
    if (record.content) {
      Model = ContentBlock;
    } else if (record.data && record.source === undefined) {
      Model = LayoutBlock;
    }
    instances.set(record, new Model(record));
  }
  return instances.get(record);
}

export function contentRecord(source, type) {
  const tree = parser.parse(source);
  const first = tree.children[0];
  if (
    tree.children.length !== 1 ||
    first.type !== type ||
    first.position.start.offset !== 0 ||
    first.position.end.offset !== source.length ||
    source.startsWith("::: {")
  ) {
    return { source };
  }
  return { content: capture(first, source) };
}

export function describeDocument(document) {
  let offset = 0;
  return document.blocks.map((record) => {
    offset += record.before.length;
    const item = blockModel(record).describe(offset);
    offset = item.to;
    return item;
  });
}

// Structural commands operate on stable identities, including adjacent blocks
// with identical content. Keep the leading whitespace at the start of the file.
export function arrange(document, index, action, target = index) {
  const blocks = document.blocks.slice();
  const current = blocks[index];
  if (
    !current ||
    current.type === "yaml" ||
    !blocks[target] ||
    blocks[target].type === "yaml"
  ) {
    return;
  }
  const leading = blocks[0].before;
  if (action === "duplicate") {
    blocks.splice(index + 1, 0, blockModel(current).duplicate());
  } else if (action === "delete") {
    blocks.splice(index, 1);
  } else if (action === "move" && index !== target) {
    blocks.splice(index, 1);
    blocks.splice(target, 0, current);
  } else {
    return;
  }
  return {
    ...document,
    blocks: blocks.map((block, position) => {
      let before = block.before;
      if (position === 0) {
        before = leading;
      } else if (
        document.blocks[position] !== block ||
        document.blocks[position - 1] !== blocks[position - 1]
      ) {
        if (!before.includes("\n")) {
          before = "\n\n" + before;
        } else if (!before.includes("\n\n")) {
          before = "\n" + before;
        }
      }
      return block.before === before ? block : { ...block, before };
    }),
  };
}

// A plain word edit inside a text run cannot introduce new block syntax.
// Leave Markdown shortcuts and boundary changes to the import grammar.
function editRun(node, from, to, insert) {
  if (
    node.type === "text" &&
    /^[\p{L}\p{M}\p{N} ]+$/u.test(node.text) &&
    from >= 0 &&
    to <= node.text.length
  ) {
    const text = node.text.slice(0, from) + insert + node.text.slice(to);
    if (text.trim() && !/^\s|\s$/.test(text)) {
      return { ...node, text };
    }
  }
  if (!node.children) {
    return;
  }
  let offset = node.gaps[0].length;
  for (const [index, child] of node.children.entries()) {
    const end = offset + materialize(child).body.length;
    if (from >= offset && to <= end) {
      const replacement = editRun(child, from - offset, to - offset, insert);
      if (replacement) {
        const children = node.children.slice();
        children[index] = replacement;
        return { ...node, children };
      }
    }
    offset = end + node.gaps[index + 1].length;
  }
}

export function editTextRun(document, from, to, insert) {
  if (!/^[\p{L}\p{M}\p{N} ]*$/u.test(insert)) {
    return;
  }
  let offset = 0;
  for (const [index, record] of document.blocks.entries()) {
    offset += record.before.length;
    const end = offset + blockModel(record).body.length;
    if (record.content && from >= offset && to <= end) {
      const content = editRun(
        record.content,
        from - offset,
        to - offset,
        insert,
      );
      if (content) {
        const blocks = document.blocks.slice();
        blocks[index] = { ...record, content };
        return { ...document, blocks };
      }
      return;
    }
    offset = end;
  }
}
