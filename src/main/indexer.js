// SQLite and synchronous parsing live exclusively in this worker.
import { readSource } from "../core/document.js";
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import { watch } from "chokidar";
import { links, resolveLink, lookup, parser } from "../core/markdown.js";
import {
  compileVaultQuery,
  foldSearchText,
  indexedTags,
  lineTypes,
  matchingColumn,
} from "../core/vaultSearch.js";
import { safe, digest, usesNativeFile } from "./files.js";
import { frontmatter } from "./frontmatter.js";
import { parse } from "yaml";
const { root, database, native } = workerData;
const db = new DatabaseSync(database);
db.exec(
  "CREATE VIRTUAL TABLE IF NOT EXISTS notes USING fts5(name UNINDEXED, body UNINDEXED, normalized, tokenize='trigram'); DELETE FROM notes",
);
// The initial crawl is one transaction. Per-file fsync makes large vaults slow.
db.exec("BEGIN");
const entries = new Map();
const references = new Map();
const remove = db.prepare("DELETE FROM notes WHERE name=?");
const insert = db.prepare("INSERT INTO notes VALUES(?,?,?)");
async function update(event, name) {
  if (!name || /\.spark-[\da-f-]{36}$/.test(name)) {
    return;
  }
  let diskPath = name;
  let nativeNote = false;
  if (native && !event.endsWith("Dir") && /\.md(?:\.spark)?$/i.test(name)) {
    name = name.replace(/\.spark$/i, "");
    nativeNote = await usesNativeFile(root, name, true);
    if (!nativeNote) {
      entries.delete(name);
      references.delete(name);
      remove.run(name);
      return;
    }
    diskPath = name + ".spark";
    if (
      event.startsWith("unlink") &&
      (await fs.stat(await safe(root, diskPath)).catch((error) => {
        if (error.code !== "ENOENT") {
          throw error;
        }
        return null;
      }))
    ) {
      event = "change";
    }
  }
  if (entries.has(name)) {
    entries.delete(name);
    references.delete(name);
    remove.run(name);
  }
  if (event.startsWith("unlink")) {
    return;
  }
  const file = await safe(root, diskPath);
  const directory = event === "addDir";
  const entry = { name, directory };
  entries.set(name, entry);
  if (directory || !/\.md$/i.test(name)) {
    return;
  }
  const raw = await fs.readFile(file, "utf8");
  entry.revision = digest(raw);
  const body = readSource(raw, nativeNote);
  const editorText = body.replace(/\r\n?/g, "\n");
  insert.run(name, editorText, foldSearchText(editorText));
  const tree = parser.parse(body);
  references.set(name, links(body, tree));
  const header = frontmatter(body);
  try {
    entry.fields = header?.[1].trim()
      ? parse(header[1], { maxAliasCount: 20 })
      : {};
  } catch {
    entry.invalid = true;
  }
  entry.tags = indexedTags(body, entry.fields, tree);
}
function snapshot() {
  const index = lookup(entries.keys(), root);
  const edges = [];
  for (const name of entries.keys()) {
    const parent = name.slice(0, name.lastIndexOf("/"));
    if (name.includes("/")) {
      edges.push({ from: parent, to: name, type: "folder" });
    }
    for (const link of references.get(name) ?? []) {
      const choices = resolveLink(index, name, link.target);
      let to = "?" + link.target;
      if (choices.length === 1) {
        to = choices[0];
      }
      edges.push({ from: name, to, type: link.embed ? "embed" : "link" });
    }
  }
  parentPort.postMessage({ entries: [...entries.values()], edges });
}
function search({ query, regex, filter, exclusions = [] }) {
  const { noteTests, terms, indexTerms, types } = compileVaultQuery(
    query,
    regex,
  );
  let rows;
  if (indexTerms.size) {
    const candidates = [...indexTerms]
      .map((term) => '"' + term.replaceAll('"', '""') + '"')
      .join(" AND ");
    rows = db
      .prepare("SELECT name,body FROM notes WHERE normalized MATCH ?")
      .iterate(candidates);
  } else {
    rows = db.prepare("SELECT name,body FROM notes").iterate();
  }
  const hits = [];
  for (const { name, body } of rows) {
    if (
      !name.includes(filter ?? "") ||
      exclusions.some(
        (folder) => name === folder || name.startsWith(folder + "/"),
      )
    ) {
      continue;
    }
    if (!noteTests.every((test) => test(entries.get(name)))) {
      continue;
    }
    const lines = body.split("\n");
    if (
      terms.some(
        ({ find, negate }) =>
          negate && lines.some((line) => find(foldSearchText(line), line) >= 0),
      )
    ) {
      continue;
    }
    if (!types.length && terms.every(({ negate }) => negate)) {
      if (hits.length === 500) {
        return { hits, truncated: true };
      }
      hits.push({ name, offset: 0, number: 0, line: "" });
      continue;
    }
    const kinds = types.length ? lineTypes(body) : new Map();
    let offset = 0;
    for (const [index, line] of lines.entries()) {
      const number = index + 1;
      const kindsOnLine = kinds.get(number);
      const position = matchingColumn(terms, line);
      if (
        position >= 0 &&
        types.every(
          ({ value, negate }) => Boolean(kindsOnLine?.has(value)) !== negate,
        )
      ) {
        if (hits.length === 500) {
          return { hits, truncated: true };
        }
        hits.push({
          name,
          offset: offset + position,
          number,
          line: line.slice(Math.max(0, position - 35), position + 90),
        });
      }
      offset += line.length + 1;
    }
  }
  return { hits, truncated: false };
}
let ready = false;
let pending = Promise.resolve();
let timer;
const watcher = watch(root, { cwd: root, followSymlinks: false, atomic: true });
watcher.on("all", (event, name) => {
  pending = pending
    .then(() => update(event, name))
    .catch((error) => {
      if (error.code !== "ENOENT") {
        parentPort.postMessage({ warning: error.message });
      }
    });
  if (ready) {
    clearTimeout(timer);
    timer = setTimeout(() => pending.then(snapshot), 150);
  }
});
watcher.on("ready", () => {
  ready = true;
  pending.then(() => {
    db.exec("COMMIT");
    snapshot();
  });
});
parentPort.on("message", ({ id, options, sync }) => {
  if (Array.isArray(sync)) {
    for (const item of sync) {
      pending = pending
        .then(() => update(item.event, item.name))
        .catch((error) => {
          if (error.code !== "ENOENT") {
            parentPort.postMessage({ warning: error.message });
          }
        });
    }
    if (ready) {
      clearTimeout(timer);
      pending.then(snapshot);
    }
    return;
  }
  try {
    parentPort.postMessage({ id, ...search(options) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
