// Markdown is a reversible editing projection. Keep whitespace between blocks
// verbatim, so opening a document never reformats user-authored Markdown.
import { upgradeDocument } from "./blockSession.js";
import { blockModel, contentRecord } from "./blockModel.js";
import { objectSource } from "./objectBlocks.js";
import { blocks } from "./markdown.js";

export function parseDocument(raw) {
  const document = JSON.parse(raw);
  if (
    document.format !== "spark" ||
    ![1, 2, 3].includes(document.version) ||
    typeof document.id !== "string" ||
    !Array.isArray(document.blocks) ||
    typeof document.trailing !== "string"
  ) {
    throw Error("Unsupported Spark document");
  }
  const ids = new Set();
  for (const block of document.blocks) {
    if (
      !block ||
      (block.node &&
        (document.version !== 3 ||
          block.node.type !== block.type ||
          block.node.attrs?.id !== block.id ||
          block.content ||
          block.data ||
          block.source !== undefined ||
          (block.original !== undefined &&
            typeof block.original !== "string"))) ||
      typeof block.id !== "string" ||
      ids.has(block.id) ||
      typeof block.before !== "string" ||
      typeof block.type !== "string" ||
      (!block.node &&
        typeof block.source !== "string" &&
        (!block.data || block.data.type !== block.type) &&
        (!block.content || block.content.type !== block.type))
    ) {
      throw Error("Invalid Spark block");
    }
    if (block.content) {
      blockModel(block);
    }
    ids.add(block.id);
  }
  return document;
}

function blockSource(block) {
  return blockModel(block).body;
}

export function project(document) {
  return (
    document.blocks.map((block) => block.before + blockSource(block)).join("") +
    document.trailing
  );
}

export function importDocument(text) {
  return JSON.stringify(upgradeDocument(reconcileDocument(text)), null, 2);
}

export function copyDocument(raw) {
  const model = parseDocument(raw);
  model.id = crypto.randomUUID();
  for (const block of model.blocks) {
    block.id = crypto.randomUUID();
    if (block.node) {
      block.node.attrs.id = block.id;
    }
  }
  return JSON.stringify(model, null, 2);
}

export function encodeDocument(text, previous = null) {
  const old = previous ? parseDocument(previous) : null;
  if (old && project(old) === text) {
    return previous;
  }
  const result = reconcileDocument(text, old);
  if (old?.version === 3) {
    // Multi-block layouts can share a projection with unrelated paragraphs.
    // Refuse a text-only rewrite that would discard a native container.
    const kept = new Set(
      result.blocks.filter((block) => block.node).map((block) => block.id),
    );
    for (const record of old.blocks) {
      if (!record.node || kept.has(record.id)) {
        continue;
      }
      if (
        ["panel", "columns"].includes(record.type) ||
        (record.type === "table" &&
          record.node.content?.some((row) =>
            row.content?.some(
              (cell) => cell.attrs?.colspan > 1 || cell.attrs?.rowspan > 1,
            ),
          ))
      ) {
        throw Error("Use the block editor to change this layout");
      }
    }
    return JSON.stringify(upgradeDocument(result), null, 2);
  }
  return JSON.stringify(result, null, 2);
}

export function reconcileDocument(text, old = null) {
  old ??= { format: "spark", id: crypto.randomUUID(), blocks: [] };
  let offset = 0;
  const bySource = new Map();
  for (const block of old.blocks) {
    const source = blockSource(block);
    if (!bySource.has(source)) {
      bySource.set(source, []);
    }
    bySource.get(source).push(block);
  }
  const used = new Set();
  const parts = blocks(text).map((item) => {
    const source = text.slice(item.from, item.to);
    const before = text.slice(offset, item.from);
    offset = item.to;
    const match = bySource.get(source)?.shift();
    if (match) {
      used.add(match.id);
    }
    return { match, before, source, type: item.type };
  });
  const result = parts.map(({ match, before, source, type }, index) => {
    if (match) {
      if (old.version >= 2 || match.data) {
        return match.before === before ? match : { ...match, before };
      }
      return {
        id: match.id,
        version: 1,
        type,
        before,
        ...contentRecord(source, type),
      };
    }
    const prior = old.blocks[index];
    let id = crypto.randomUUID();
    if (prior && !used.has(prior.id)) {
      id = prior.id;
    }
    const block = {
      id,
      version: 1,
      type,
      before,
      ...contentRecord(source, type),
    };
    const data = /^\x60{3}spark-object\r?\n([\s\S]+)\r?\n\x60{3}$/.exec(source);
    if (data) {
      try {
        const value = JSON.parse(data[1]);
        if (typeof value?.type === "string" && objectSource(value) === source) {
          block.type = value.type;
          block.data = value;
          delete block.source;
          delete block.content;
        }
      } catch {
        // Keep incomplete object fences editable as ordinary source.
      }
    }
    return block;
  });
  return {
    ...old,
    version: Math.max(old.version ?? 2, 2),
    blocks: result,
    trailing: text.slice(offset),
  };
}

// Keep the logical Markdown path stable for links, plugins and review keys.
export function diskName(name, native) {
  if (native && /\.md$/i.test(name)) {
    return name + ".spark";
  }
  return name;
}
export function readSource(raw, native) {
  if (raw === null || !native) {
    return raw;
  }
  return project(parseDocument(raw));
}
