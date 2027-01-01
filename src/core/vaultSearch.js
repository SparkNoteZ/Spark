import { isScalar, isSeq, parseDocument } from "yaml";
import { normalize, parser, walk } from "./markdown.js";

// Keep source offsets by scanning each Markdown text node in its original text.
export function indexedTags(source, fields, tree = parser.parse(source)) {
  const tags = new Set();
  const append = (value) => {
    const tag = normalize(value.replace(/^#/, ""));
    if (/^[\p{L}\p{N}_/-]+$/u.test(tag) && /\p{L}/u.test(tag)) {
      tags.add(tag);
    }
  };
  const property = fields?.tags;
  if (typeof property === "string") {
    property.split(/[,\s]+/u).forEach(append);
  } else if (Array.isArray(property)) {
    property.filter((value) => typeof value === "string").forEach(append);
  }
  walkInlineTags(source, tree, append);
  return [...tags];
}

function walkInlineTags(source, tree, visit) {
  walk(tree, (node) => {
    if (node.type === "text") {
      const raw = source.slice(
        node.position.start.offset,
        node.position.end.offset,
      );
      for (const match of raw.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)) {
        const offset = node.position.start.offset + match.index;
        if (
          !match[0].startsWith("#") ||
          offset === 0 ||
          /\s/.test(source[offset - 1])
        ) {
          const start = offset + match[0].indexOf("#") + 1;
          visit(match[1], start, start + match[1].length);
        }
      }
    }
  });
}

// Apply only tag source ranges, including the scalar values of a YAML tags field.
export function renameTagInSource(source, oldTag, newTag) {
  const ranges = [];
  const matchTag = (value, start, end) => {
    const normalized = normalize(value);
    if (normalized === oldTag || normalized.startsWith(oldTag + "/")) {
      const suffix = value.split("/").slice(oldTag.split("/").length);
      ranges.push({ start, end, text: [newTag, ...suffix].join("/") });
    }
  };
  const tree = parser.parse(source);
  walkInlineTags(source, tree, matchTag);
  const header = tree.children.find((node) => node.type === "yaml");
  if (header) {
    const bodyStart = source.indexOf("\n", header.position.start.offset) + 1;
    const document = parseDocument(
      source
        .slice(bodyStart, header.position.end.offset)
        .replace(/(?:^|\n)---$/, ""),
    );
    if (!document.errors.length) {
      const tags = document.get("tags", true);
      for (const scalar of isSeq(tags) ? tags.items : [tags]) {
        if (
          !isScalar(scalar) ||
          typeof scalar.value !== "string" ||
          !scalar.range
        ) {
          continue;
        }
        const start = bodyStart + scalar.range[0];
        const raw = source.slice(start, bodyStart + scalar.range[1]);
        for (const match of raw.matchAll(
          /(?:^|[\s,"'])#?([\p{L}\p{N}_/-]+)(?=$|[\s,"'])/gu,
        )) {
          const offset =
            start + match.index + match[0].length - match[1].length;
          matchTag(match[1], offset, offset + match[1].length);
        }
      }
    }
  }
  let text = source;
  for (const { start, end, text: replacement } of ranges.sort(
    (a, b) => b.start - a.start,
  )) {
    text = text.slice(0, start) + replacement + text.slice(end);
  }
  return text;
}

export function tagMatches(tags, target) {
  const query = normalize(target);
  return tags.some((tag) => tag === query || tag.startsWith(query + "/"));
}

// Fold accents and compatibility forms while retaining a map to original
// UTF-16 columns for results whose normalized length differs from the source.
export function foldSearchText(source, offsets) {
  if (/^[\x00-\x7f]*$/.test(source)) {
    return source.toLowerCase();
  }
  let result = "";
  let index = 0;
  for (const grapheme of source.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    let value = grapheme[0].normalize("NFKD");
    if (
      /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}]/u.test(
        value,
      )
    ) {
      value = value.replace(/\p{M}/gu, "");
    }
    value = normalize(value);
    if (offsets) {
      for (let i = 0; i < value.length; i++) {
        offsets.push(index);
      }
    }
    result += value;
    index += grapheme[0].length;
  }
  return result;
}

// Quoted values and regex literals can contain whitespace within a term.
export function compileVaultQuery(query, regex = false) {
  const noteTests = [];
  const terms = [];
  const types = [];
  const indexTerms = new Set();
  if (regex) {
    const pattern = new RegExp(query, "iu");
    terms.push({
      find: (_, line) => line.search(pattern),
      negate: false,
      raw: true,
    });
  } else {
    const tokens = query.matchAll(
      /(-?)(?:(tag|path|file|prop|type):)?(?:"([^"]*)"|\/(?!\s)((?:\\.|[^/\\])+)\/([a-z]*)|([^\s]+))/gi,
    );
    for (const [, minus, prefix, phrase, expression, flags, word] of tokens) {
      let kind = prefix?.toLowerCase();
      let value = phrase ?? expression ?? word ?? "";
      const negate = minus === "-";
      if (!kind && value.startsWith("#") && expression === undefined) {
        kind = "tag";
        value = value.slice(1);
      }
      if (kind === "type") {
        types.push({ value: normalize(value), negate });
      } else if (kind) {
        const test = noteFilter(kind, normalize(value));
        noteTests.push((entry) => test(entry) !== negate);
      } else if (expression !== undefined) {
        const pattern = new RegExp(expression, flags);
        terms.push({
          find: (_, line) => line.search(pattern),
          negate,
          raw: true,
        });
      } else {
        const term = foldSearchText(value);
        terms.push({ find: (line) => line.indexOf(term), negate });
        if (!negate && term.length >= 3) {
          indexTerms.add(term);
        }
      }
    }
  }
  return { noteTests, terms, types, indexTerms };
}

function noteFilter(kind, value) {
  if (kind === "tag") {
    return (entry) => tagMatches(entry.tags ?? [], value.replace(/^#/, ""));
  }
  if (kind === "path") {
    return (entry) => normalize(entry.name).includes(value);
  }
  if (kind === "file") {
    return (entry) => normalize(entry.name.split("/").pop()).includes(value);
  }
  const [property, ...rest] = value.split("=");
  const wanted = rest.join("=");
  return (entry) =>
    Object.entries(entry.fields ?? {}).some(([name, field]) => {
      if (normalize(name) !== property) {
        return false;
      }
      return (
        !rest.length ||
        [field].flat().some((item) => normalize(String(item)) === wanted)
      );
    });
}

export function lineTypes(source) {
  const found = new Map();
  function add(node, kind) {
    for (
      let line = node.position.start.line;
      line <= node.position.end.line;
      line++
    ) {
      if (!found.has(line)) {
        found.set(line, new Set());
      }
      found.get(line).add(kind);
    }
  }
  walk(parser.parse(source), (node) => {
    if (
      [
        "heading",
        "code",
        "blockquote",
        "link",
        "linkReference",
        "image",
        "imageReference",
      ].includes(node.type)
    ) {
      let kind = node.type;
      if (kind === "blockquote") {
        kind = "quote";
      } else if (kind !== "heading" && kind !== "code") {
        kind = "link";
      }
      add(node, kind);
    } else if (node.type === "listItem" && typeof node.checked === "boolean") {
      const taskLine = {
        position: { start: node.position.start, end: node.position.start },
      };
      add(taskLine, "task");
      add(taskLine, node.checked ? "done" : "todo");
    } else if (node.type === "text" && /\[\[.+?\]\]/.test(node.value)) {
      for (const [offset, line] of node.value.split("\n").entries()) {
        if (/\[\[.+?\]\]/.test(line)) {
          const position = { line: node.position.start.line + offset };
          add({ position: { start: position, end: position } }, "link");
        }
      }
    }
  });
  return found;
}

export function matchingColumn(terms, line) {
  const offsets = [];
  const folded = foldSearchText(line, offsets);
  let offset = Infinity;
  for (const { find, negate, raw } of terms) {
    const column = find(folded, line);
    if (!negate && column < 0) {
      return -1;
    }
    if (!negate) {
      offset = Math.min(offset, raw ? column : (offsets[column] ?? column));
    }
  }
  return Number.isFinite(offset) ? offset : 0;
}
