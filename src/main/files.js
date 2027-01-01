import { changes } from "../core/history.js";
// Accept only vault-relative paths. Never follow links, including intermediate directories.
import {
  parseDocument,
  project,
  encodeDocument,
  diskName,
  readSource,
} from "../core/document.js";

import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
export function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}
export async function safe(root, name) {
  if (!root || !name || typeof name !== "string" || name.includes("\0")) {
    throw Error("Invalid path");
  }
  let current = root;
  for (const part of name.split("/")) {
    if (!part || part === "." || part === ".." || part.includes("\\")) {
      throw Error("Invalid path");
    }
    current = path.join(current, part);
    const status = await fs.lstat(current).catch(missing);
    if (status?.isSymbolicLink()) {
      throw Error("Symbolic links are disabled");
    }
  }
  return current;
}
function missing(error) {
  if (error.code !== "ENOENT") {
    throw error;
  }
  return null;
}
export async function read(file) {
  return fs.readFile(file, "utf8").catch(missing);
}

// Retry briefly when an external tool replaces a native JSON file non-atomically
// (truncate then write), avoiding transient SyntaxError mid-write reads.
export async function readDocumentFile(file, isNative) {
  const delays = [25, 50, 100];
  for (let attempt = 0; ; attempt++) {
    const raw = await read(file);
    const status = raw === null ? null : await fs.lstat(file).catch(missing);
    const modifiedAt = status ? status.mtimeMs : null;
    if (!isNative || raw === null) {
      return {
        raw,
        text: readSource(raw, isNative),
        nativeDocument: undefined,
        modifiedAt,
      };
    }
    try {
      const nativeDocument = JSON.parse(raw);
      return { raw, text: readSource(raw, true), nativeDocument, modifiedAt };
    } catch (error) {
      if (!(error instanceof SyntaxError) || attempt >= delays.length) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

// A synced folder can contain legacy notes alongside native documents.
// Prefer the native file when both spellings occupy the same logical path.
export async function usesNativeFile(root, name, native) {
  if (!native || !/\.md$/i.test(name)) {
    return false;
  }
  const legacy = await fs.lstat(await safe(root, name)).catch(missing);
  if (!legacy) {
    return true;
  }
  if (legacy.isDirectory()) {
    return false;
  }
  return Boolean(
    await fs.lstat(await safe(root, diskName(name, true))).catch(missing),
  );
}

export async function firstAttachment(root, names) {
  if (names.length > 4) {
    throw Error("Too many attachment paths");
  }
  for (const name of names) {
    const bytes = await fs.readFile(await safe(root, name)).catch(missing);
    if (bytes !== null) {
      return { name, bytes };
    }
  }
  return null;
}
export async function atomic(
  file,
  data,
  checkBeforeReplace = undefined,
  exclusive = false,
) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = file + ".spark-" + randomUUID();
  try {
    const existing = await fs.lstat(file).catch(missing);
    await fs.writeFile(temporary, data, {
      flag: "wx",
      mode: existing?.mode ?? 0o600,
    });
    if (checkBeforeReplace) {
      const conflict = await checkBeforeReplace();
      if (conflict) {
        return conflict;
      }
    }
    if (exclusive) {
      // Publish a fully staged new file without replacing a concurrent creation.
      try {
        await fs.link(temporary, file);
      } catch (error) {
        if (error.code !== "EEXIST") {
          throw error;
        }
        const conflict = await checkBeforeReplace();
        if (conflict) {
          return conflict;
        }
        throw error;
      }
    } else {
      await fs.rename(temporary, file);
    }
  } finally {
    await fs.unlink(temporary).catch(missing);
  }
}
export async function save(
  root,
  history,
  { name, text, revision, nativeSnapshot, preserveLineEndings = false },
  snapshots = true,
  native = false,
) {
  if (!/\.md$/i.test(name) || typeof text !== "string") {
    throw Error("Expected Markdown");
  }
  native = await usesNativeFile(root, name, native);
  const file = await safe(root, diskName(name, native));
  const initial = await readDocumentFile(file, native);
  const previous = initial.raw;
  const actual = previous === null ? null : digest(previous);
  if (actual !== revision) {
    return {
      conflict: true,
      text: initial.text,
      nativeDocument: initial.nativeDocument,
      revision: actual,
      modifiedAt: initial.modifiedAt,
    };
  }
  const source = initial.text;
  // Legacy text-only commands use LF internally. Native trees retain separators.
  if (
    nativeSnapshot?.version !== 3 &&
    !preserveLineEndings &&
    source?.includes("\r\n")
  ) {
    text = text.replace(/\r?\n/g, "\r\n");
  }
  if (native) {
    if (nativeSnapshot) {
      const raw = JSON.stringify(nativeSnapshot, null, 2);
      const document = parseDocument(raw);
      if (
        (previous !== null && document.id !== parseDocument(previous).id) ||
        project(document).replace(/\r\n/g, "\n") !== text.replace(/\r\n/g, "\n")
      ) {
        throw Error("Native document does not match the edit");
      }
      text = project(document) === text ? raw : encodeDocument(text, raw);
    } else {
      text = encodeDocument(text, previous);
    }
  }
  if (previous !== text) {
    let archive;
    if (snapshots && previous !== null) {
      const extension = native ? ".md.spark" : ".md";
      archive = path.join(
        history,
        digest(name),
        Date.now() + "-" + randomUUID() + extension,
      );
      await atomic(archive, previous);
    }
    // External tools do not participate in the IPC queue. Check again after
    // both history and the temporary file have been written.
    async function checkRevision() {
      const current = await readDocumentFile(
        await safe(root, diskName(name, native)),
        native,
      );
      if (current.raw !== previous) {
        return {
          conflict: true,
          text: current.text,
          nativeDocument: current.nativeDocument,
          revision: current.raw === null ? null : digest(current.raw),
          modifiedAt: current.modifiedAt,
        };
      }
    }
    const conflict = await atomic(file, text, checkRevision, previous === null);
    if (conflict) {
      return conflict;
    }
    // Only completed writes get an after-image. A failed history write must
    // never report the already committed note as an unsuccessful save.
    if (native && archive) {
      try {
        const summary = changes(source, readSource(text, true));
        const counts = summary
          ? summary.added + "-" + summary.removed
          : "unknown";
        await atomic(archive + "." + counts + ".after", text);
      } catch (error) {
        console.warn("Could not record history comparison", error.code);
      }
    }
  }
  const status = await fs.lstat(file).catch(missing);
  return {
    revision: digest(text),
    modifiedAt: status ? status.mtimeMs : initial.modifiedAt,
  };
}
export async function renameInPlace(root, history, name, target) {
  if (
    typeof name !== "string" ||
    typeof target !== "string" ||
    path.posix.dirname(name) !== path.posix.dirname(target)
  ) {
    throw Error("Rename requires a destination in the same folder");
  }
  await renameWithHistory(root, history, name, target);
}
// Move legacy path-keyed history alongside files. Keep displaced destination
// histories archived, and undo staged directory moves if publication fails.
export async function renameWithHistory(root, history, name, target) {
  const source = await safe(root, name);
  const destination = await safe(root, target);
  if (await fs.lstat(destination).catch(missing)) {
    throw Error("Destination exists");
  }
  const staged = [];
  async function stage(from, to) {
    await fs.rename(from, to);
    staged.push({ from, to });
  }
  async function transfer(relative, status) {
    if (status.isDirectory()) {
      for (const entry of await fs.readdir(path.join(root, relative), {
        withFileTypes: true,
      })) {
        await transfer(relative + "/" + entry.name, entry);
      }
      return;
    }
    if (!status.isFile()) {
      return;
    }
    const logical = (file) => file.replace(/(\.md)\.spark$/i, "$1");
    const oldFolder = path.join(history, digest(logical(relative)));
    const newFolder = path.join(
      history,
      digest(logical(target + relative.slice(name.length))),
    );
    if (await fs.lstat(newFolder).catch(missing)) {
      await stage(newFolder, path.join(history, "archived-" + randomUUID()));
    }
    if (await fs.lstat(oldFolder).catch(missing)) {
      await stage(oldFolder, newFolder);
    }
  }
  try {
    if (await fs.lstat(history).catch(missing)) {
      await transfer(name, await fs.lstat(source));
    }
    // A directory walk may take long enough for another app to create the target.
    if (await fs.lstat(destination).catch(missing)) {
      throw Error("Destination exists");
    }
    await fs.rename(source, destination);
  } catch (error) {
    for (const { from, to } of staged.reverse()) {
      await fs.rename(to, from);
    }
    throw error;
  }
}
export function separate(first, second) {
  if (!first || !second) {
    return true;
  }
  if (first === "/" || second === "/") {
    return false;
  }
  return !(
    first === second ||
    first.startsWith(second + "/") ||
    second.startsWith(first + "/")
  );
}
