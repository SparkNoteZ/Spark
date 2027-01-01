// Both the worker and the editor use the same positions and Markdown grammar.
import { unified } from "unified";
import parse from "remark-parse";
import gfm from "remark-gfm";
import frontmatter from "remark-frontmatter";
import math from "remark-math";

// CommonMark treats a bare run of hashes as an empty heading. Spark keeps
// that unfinished shortcut visible in Live, preview, export and the outline.
// Change the parsed node only, keeping every original source offset intact.
function requireHeadingSpace() {
  const parseMarkdown = this.parser;
  this.parser = (source, file) => {
    const tree = parseMarkdown(source, file);
    walk(tree, (node) => {
      if (node.type !== "heading") {
        return;
      }
      const { position } = node;
      const raw = source.slice(position.start.offset, position.end.offset);
      if (!/^#{1,6}$/.test(raw)) {
        return;
      }
      node.type = "paragraph";
      delete node.depth;
      node.children = [{ type: "text", value: raw, position }];
    });
    return tree;
  };
}

export const parser = unified()
  .use(parse)
  .use(frontmatter, ["yaml"])
  .use(gfm)
  .use(math)
  .use(requireHeadingSpace);
export function walk(node, visit) {
  visit(node);
  for (const child of node.children ?? []) {
    walk(child, visit);
  }
}

export function links(source, tree = parser.parse(source)) {
  const references = new Map();
  const result = [];
  walk(tree, (node) => {
    if (node.type === "definition") {
      references.set(node.identifier, node.url);
    }
  });
  walk(tree, (node) => {
    if (
      ["link", "image", "linkReference", "imageReference"].includes(node.type)
    ) {
      const target = node.url ?? references.get(node.identifier);
      if (target) {
        result.push({ target, embed: node.type.startsWith("image") });
      }
    }
    if (node.type === "html") {
      for (const match of node.value.matchAll(
        /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi,
      )) {
        result.push({ target: match[1], embed: /^src/i.test(match[0]) });
      }
    }
    if (node.type !== "text") {
      return;
    }
    for (const match of node.value.matchAll(
      /(!?)\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g,
    )) {
      result.push({ target: match[2], embed: Boolean(match[1]) });
    }
  });
  return result;
}
export function lookup(paths, root = "") {
  const exact = new Set(paths);
  const names = new Map();
  for (const path of exact) {
    const name = path.split("/").pop();
    if (!names.has(name)) {
      names.set(name, []);
    }
    names.get(name).push(path);
  }
  return { exact, names, root: root.replace(/\/+$/, "") };
}
export function resolveLink(index, origin, target) {
  if (/^https?:\/\//i.test(target)) {
    return [target];
  }
  let name = target.trim().split("#")[0];
  if (!name) {
    return [origin];
  }
  try {
    name = decodeURIComponent(name);
  } catch {
    return [];
  }
  // Absolute notebook references are still resolved exclusively against
  // indexed entries. Never hand a filesystem path from Markdown to IPC.
  name = name.replace(/(\.md):\d+$/i, "$1");
  if (index.root && name.startsWith(index.root + "/")) {
    name = name.slice(index.root.length + 1);
    return index.exact.has(name) ? [name] : [];
  }
  if (name.startsWith("/")) {
    name = name.slice(1);
    return [name, name + ".md"].filter((path) => index.exact.has(path));
  }
  const parts = origin.split("/").slice(0, -1);
  for (const segment of name.split("/")) {
    if (segment === "..") {
      parts.pop();
    } else if (segment && segment !== ".") {
      parts.push(segment);
    }
  }
  const local = parts.join("/");
  const candidatesByDistance = name.includes("/")
    ? [name, local]
    : [local, name];
  for (const candidate of candidatesByDistance) {
    if (index.exact.has(candidate)) {
      return [candidate];
    }
    if (index.exact.has(candidate + ".md")) {
      return [candidate + ".md"];
    }
  }
  const basename = name.split("/").pop();
  const candidates =
    index.names.get(basename) ?? index.names.get(basename + ".md") ?? [];
  if (!name.includes("/")) {
    return candidates;
  }
  return candidates.filter(
    (path) => path.endsWith("/" + name) || path.endsWith("/" + name + ".md"),
  );
}

// Decode printable URL escapes once. An encoded separator remains part of
// the filename, and a stray percent sign doesn't mask a nearby valid escape.
function decodeAttachmentPath(path) {
  const keepSeparators = (text) =>
    text.replace(/[/\\\p{Cc}]/gu, (character) => encodeURIComponent(character));
  return path.replace(/(?:%[\da-f]{2})+/gi, (escapes) => {
    try {
      return keepSeparators(decodeURIComponent(escapes));
    } catch {
      // Keep invalid UTF-8 bytes literal while honoring printable ASCII.
      return escapes.replace(/%[2-7][\da-f]/gi, (escape) =>
        keepSeparators(String.fromCharCode(parseInt(escape.slice(1), 16))),
      );
    }
  });
}

// Generate vault-relative guesses for an attachment that isn't in the index
// yet. Keep the indexed link resolver's note/root precedence for fallback.
export function attachmentPaths(root, origin, target) {
  const reference = target.trim().split("#", 1)[0];
  if (
    /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(reference) ||
    /[\\\p{Cc}]/u.test(reference)
  ) {
    return [];
  }
  const paths = new Set();
  const parent = origin.split("/").slice(0, -1);
  const append = (base, name) => {
    const parts = [...base];
    for (const segment of name.split("/")) {
      if (segment === "..") {
        if (!parts.length) {
          return;
        }
        parts.pop();
      } else if (segment && segment !== ".") {
        parts.push(segment);
      }
    }
    paths.add(parts.join("/"));
  };
  for (const name of new Set([decodeAttachmentPath(reference), reference])) {
    if (!/\.(png|jpe?g|gif|webp|svg|pdf)$/i.test(name)) {
      continue;
    }
    if (root && name.startsWith(root + "/")) {
      append([], name.slice(root.length + 1));
    } else if (name.startsWith("/")) {
      append([], name.slice(1));
    } else {
      if (
        name.includes("/") &&
        !name.split("/").some((part) => part === "." || part === "..")
      ) {
        append([], name);
      }
      append(parent, name);
      if (!name.includes("/")) {
        append([], name);
      }
    }
  }
  return [...paths];
}
export function normalize(text) {
  return text
    .replaceAll("ي", "ی")
    .replaceAll("ك", "ک")
    .replaceAll("\u200c", " ")
    .toLowerCase();
}
export { direction } from "./bidi.js";
// Directives stay attached to their contents when moving a block.
export function blocks(text) {
  const result = [];
  let end = 0;
  for (const node of parser.parse(text).children) {
    const from = node.position.start.offset;
    if (from < end) {
      continue;
    }
    end = node.position.end.offset;
    const wrapper = /^::: \{([^}\n]*)\}\r?\n([\s\S]*?)\r?\n:::(?=\r?\n|$)/.exec(
      text.slice(from),
    );
    let body = text.slice(from, end);
    const attrs = {};
    let type = node.type;
    let bodyOffset = 0;
    if (wrapper && node.type !== "code") {
      end = from + wrapper[0].length;
      body = wrapper[2];
      bodyOffset = wrapper[0].indexOf("\n") + 1;
      const inner = parser.parse(body).children;
      if (inner.length === 1) {
        type = inner[0].type;
      }
      for (const pair of wrapper[1].matchAll(/(dir|align|indent)=(\w+)/g)) {
        attrs[pair[1]] = pair[2];
      }
    }
    result.push({ from, to: end, body, bodyOffset, attrs, type });
  }
  return result;
}
export function wrap(body, attrs) {
  const options = Object.entries(attrs)
    .filter(([, value]) => value)
    .map(([key, value]) => key + "=" + value);
  if (!options.length) {
    return body;
  }
  return "::: {" + options.join(" ") + "}\n" + body + "\n:::";
}

// Append document references after each isolated block to preserve source offsets.
let lastDocument;
let definitions = "";
export function referenceDefinitions(source) {
  if (!source.includes("]:")) {
    return "";
  }
  if (source !== lastDocument) {
    lastDocument = source;
    const rows = [];
    walk(parser.parse(source), (node) => {
      if (node.type === "definition") {
        rows.push(
          source.slice(node.position.start.offset, node.position.end.offset),
        );
      }
    });
    definitions = rows.join("\n\n");
  }
  return definitions;
}
export function withDefinitions(body, source) {
  if (
    body === source ||
    !body.includes("[") ||
    /^ {0,3}(?:\x60{3,}|~{3,})/.test(body)
  ) {
    return body;
  }
  const references = referenceDefinitions(source);
  return references ? body + "\n\n" + references : body;
}

// Attach offsets to parsed tasks so unrelated checkboxes cannot shift a toggle.
export function markTasks(tree, body, original = body) {
  const offsets = new Set();
  // Callouts remove their heading and quote prefixes but retain the lines.
  const lines = original !== body ? original.split("\n") : null;
  let lineIndex = 0;
  let lineStart = 0;
  walk(tree, (node) => {
    if (node.type !== "listItem" || typeof node.checked !== "boolean") {
      return;
    }
    const start = node.position.start.offset;
    const prefix = body
      .slice(start)
      .match(/^(?:[-+*]|\d+[.)])[ \t]+\[([ xX])\]/);
    if (!prefix) {
      return;
    }
    let offset = start + prefix[0].length - 2;
    if (lines) {
      while (lineIndex < node.position.start.line - 1) {
        lineStart += lines[lineIndex].length + 1;
        lineIndex++;
      }
      const quote = lines[lineIndex].match(/^> ?/)?.[0] ?? "";
      offset =
        lineStart +
        quote.length +
        node.position.start.column -
        1 +
        prefix[0].length -
        2;
    }
    if (!/^\[[ xX]\]$/.test(original.slice(offset - 1, offset + 2))) {
      return;
    }
    offsets.add(offset);
    node.data = {
      ...node.data,
      hProperties: { "data-task-offset": offset },
    };
  });
  return offsets;
}

// Restrict filename changes to parsed link targets so examples and labels stay intact.
function movedPath(path, previous, next) {
  if (
    previous != null &&
    (path === previous || path.startsWith(previous + "/"))
  ) {
    return next + path.slice(previous.length);
  }
  return path;
}
export function renamedIndex(index, previous, next) {
  return lookup(
    Array.from(index.exact, (path) => movedPath(path, previous, next)),
    index.root,
  );
}
export function rewriteLinks(
  source,
  index,
  origin,
  previous,
  next,
  after = renamedIndex(index, previous, next),
) {
  const changes = [];
  const newOrigin = movedPath(origin, previous, next);
  const add = (start, target, encode = false) => {
    const choices = resolveLink(index, origin, target);
    if (choices.length !== 1) {
      return;
    }
    const path = choices[0];
    const destination = movedPath(path, previous, next);
    if (
      destination === path &&
      newOrigin === origin &&
      index.root === after.root
    ) {
      return;
    }
    if (target.startsWith("#")) {
      return;
    }
    const unchanged = resolveLink(after, newOrigin, target);
    if (unchanged.length === 1 && unchanged[0] === destination) {
      return;
    }
    let replacement = destination
      .replaceAll("%", "%25")
      .replaceAll("#", "%23")
      .replaceAll("]", "%5D")
      .replaceAll("|", "%7C");
    if (encode) {
      replacement = replacement.replace(
        /[ ()"'<>]/g,
        (character) => "%" + character.charCodeAt(0).toString(16),
      );
    }
    const choicesAfter = resolveLink(after, newOrigin, replacement);
    if (choicesAfter.length !== 1 || choicesAfter[0] !== destination) {
      replacement = "/" + replacement;
    }
    const fragment = target.indexOf("#");
    const lineSuffix = target.split("#")[0].match(/\.md(:\d+)$/i)?.[1] ?? "";
    const length =
      (fragment < 0 ? target.length : fragment) - lineSuffix.length;
    changes.push({ start, end: start + length, replacement });
  };
  walk(parser.parse(source), (node) => {
    if (!node.position) {
      return;
    }
    const offset = node.position.start.offset;
    const raw = source.slice(offset, node.position.end.offset);
    if (node.type === "text") {
      for (const match of raw.matchAll(/\[\[([^|\]]+)(?:\|[^\]]*)?\]\]/g)) {
        add(offset + match.index + 2, match[1]);
      }
    } else if (["link", "image", "definition"].includes(node.type)) {
      const marker = node.type === "definition" ? "]:" : "](";
      const markerIndex = raw.lastIndexOf(marker);
      if (markerIndex < 0) {
        return;
      }
      const position = raw.indexOf(node.url, markerIndex + 2);
      if (position !== -1) {
        add(offset + position, node.url, true);
      }
    } else if (node.type === "html") {
      for (const match of raw.matchAll(
        /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi,
      )) {
        add(
          offset + match.index + match[0].length - match[1].length - 1,
          match[1],
          true,
        );
      }
    }
  });
  for (const change of changes.sort((a, b) => b.start - a.start)) {
    source =
      source.slice(0, change.start) +
      change.replacement +
      source.slice(change.end);
  }
  return source;
}
