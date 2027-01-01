import { blocks } from "./markdown.js";
// The same data drives the Live controls and portable Markdown fallback.
export function objectSource(value) {
  return ["```spark-object", JSON.stringify(value), "```"].join("\n");
}

export function fieldDefinition(owner, definition) {
  if (
    typeof definition?.name !== "string" ||
    !/^[a-z][a-z0-9-]{0,63}$/.test(definition?.name) ||
    !Array.isArray(definition.fields) ||
    !definition.fields.length ||
    definition.fields.length > 32
  ) {
    throw Error("Invalid block definition");
  }
  const fields = definition.fields;
  if (
    new Set(fields).size !== fields.length ||
    fields.some(
      (key) =>
        typeof key !== "string" || !/^[\p{L}][\p{L}\p{N} _-]{0,63}$/u.test(key),
    )
  ) {
    throw Error("Invalid block field");
  }
  const actions = definition.actions ?? [];
  if (
    !Array.isArray(actions) ||
    actions.length > 16 ||
    actions.some(
      (action) =>
        !fields.includes(action?.field) ||
        typeof action.label !== "string" ||
        !action.label.trim() ||
        action.label.length > 80 ||
        typeof action.value !== "string" ||
        action.value.length > 1024,
    )
  ) {
    throw Error("Invalid block action");
  }
  return {
    type: owner + "/" + definition.name,
    version: 1,
    values: Object.fromEntries(fields.map((key) => [key, ""])),
  };
}

export function fallback(value) {
  if (value.version !== 1) {
    return objectSource(value);
  }
  if (value.type === "columns" && Array.isArray(value.children)) {
    return value.children
      .map((child) =>
        child.type === "paragraph" ? child.text : fallback(child),
      )
      .join("\n\n");
  }
  if (value.type === "gallery" && Array.isArray(value.images)) {
    return value.images.map((name) => "![](<" + name + ">)").join("\n\n");
  }
  if (value.type === "panel") {
    return String(value.text).replace(/^/gm, "> ");
  }
  if (value.values) {
    return Object.entries(value.values)
      .map(([label, text]) => label + ": " + text)
      .join("\n\n");
  }
  return objectSource(value);
}

export function exportMarkdown(text) {
  let result = "";
  let offset = 0;
  for (const block of blocks(text)) {
    if (block.type !== "code") {
      continue;
    }
    const match = /^\x60{3}spark-object\r?\n([^\r\n]+)\r?\n`{3}$/.exec(
      block.body,
    );
    if (!match) {
      continue;
    }
    try {
      const value = JSON.parse(match[1]);
      if (value.version !== 1) {
        continue;
      }
      const replacement = fallback(value);
      result += text.slice(offset, block.from + block.bodyOffset) + replacement;
      offset = block.from + block.bodyOffset + block.body.length;
    } catch {
      // Preserve unfinished source and unknown payloads exactly.
    }
  }
  return result + text.slice(offset);
}
