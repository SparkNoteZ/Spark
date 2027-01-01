import { exportMarkdown } from "../core/objectBlocks.js";
import fs from "node:fs/promises";
import path from "node:path";
import { importDocument, diskName, readSource } from "../core/document.js";
import { safe, separate } from "./files.js";
import { lookup, rewriteLinks, links, resolveLink } from "../core/markdown.js";

function initializeReport(target, source, destination) {
  target.source = source;
  target.destination = destination;
  target.status = "failed";
  target.converted = [];
  target.copied = [];
  target.folders = 0;
  target.warnings = [];
  target.errors = [];
  return target;
}

async function statOrNull(targetPath) {
  return fs.lstat(targetPath).catch((error) => {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  });
}

async function rollbackDestination(destination, createdDestination) {
  if (createdDestination) {
    await fs.rm(destination, { recursive: true, force: true });
    return;
  }
  const entries = await fs.readdir(destination).catch(() => []);
  for (const entry of entries) {
    await fs.rm(path.join(destination, entry), {
      recursive: true,
      force: true,
    });
  }
}

function createMigrationError(message, report) {
  const error = Error(message);
  error.report = report;
  return error;
}

export async function migrateFolder(
  source,
  destination,
  unresolved = [],
  report = undefined,
) {
  const details = initializeReport(report ?? {}, source, destination);
  let createdDestination = false;
  let canRollback = false;
  let resolvedDestination = destination;

  try {
    const sourceStatus = await statOrNull(source);
    if (!sourceStatus) {
      throw Error("Source vault does not exist");
    }
    if (sourceStatus.isSymbolicLink()) {
      throw Error("Symbolic links are disabled");
    }
    if (!sourceStatus.isDirectory()) {
      throw Error("Choose a source vault folder");
    }
    const resolvedSource = await fs.realpath(source);
    details.source = resolvedSource;

    const destinationStatus = await statOrNull(destination);
    if (destinationStatus === null) {
      const parentPath = await fs.realpath(path.dirname(destination));
      const candidate = path.join(parentPath, path.basename(destination));
      if (!separate(resolvedSource, candidate)) {
        throw Error("Choose a destination outside the source vault");
      }
      await fs.mkdir(candidate);
      createdDestination = true;
      canRollback = true;
      resolvedDestination = await fs.realpath(candidate);
    } else {
      if (destinationStatus.isSymbolicLink()) {
        throw Error("Symbolic links are disabled");
      }
      if (!destinationStatus.isDirectory()) {
        throw Error("Choose a destination folder");
      }
      resolvedDestination = await fs.realpath(destination);
      if (!separate(resolvedSource, resolvedDestination)) {
        throw Error("Choose a destination outside the source vault");
      }
      const existingEntries = await fs.readdir(resolvedDestination);
      if (existingEntries.length > 0) {
        throw Error("Choose an empty destination folder");
      }
      canRollback = true;
    }
    details.destination = resolvedDestination;

    const paths = [];
    async function inventory(relative) {
      const folder = relative
        ? await safe(resolvedSource, relative)
        : resolvedSource;
      for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
        const name = path.posix.join(relative, entry.name);
        if (entry.isSymbolicLink()) {
          details.errors.push({
            file: name,
            reason: "Symbolic links are disabled",
          });
          continue;
        }
        if (entry.isDirectory()) {
          paths.push(name);
          await inventory(name);
        } else if (entry.isFile()) {
          if (/\.md\.spark$/i.test(name)) {
            details.errors.push({
              file: name,
              reason: "Already a Spark document",
            });
            continue;
          }
          paths.push(name);
        } else {
          details.errors.push({
            file: name,
            reason: "Unsupported entry",
          });
        }
      }
    }

    await inventory("");
    if (details.errors.length > 0) {
      const first = details.errors[0];
      throw Error(first.reason + ": " + first.file);
    }

    const originalIndex = lookup(paths, resolvedSource);
    const convertedIndex = lookup(paths, resolvedDestination);

    async function copy(relative) {
      const folder = relative
        ? await safe(resolvedSource, relative)
        : resolvedSource;
      for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
        const name = path.posix.join(relative, entry.name);
        const file = await safe(resolvedSource, name);
        if (entry.isDirectory()) {
          await fs.mkdir(await safe(resolvedDestination, name));
          details.folders += 1;
          await copy(name);
        } else if (entry.isFile()) {
          const target = await safe(resolvedDestination, diskName(name, true));
          if (/\.md$/i.test(name)) {
            try {
              const text = new TextDecoder("utf-8", {
                fatal: true,
                ignoreBOM: true,
              }).decode(await fs.readFile(file));
              // Absolute vault paths need a portable destination. Relative paths
              // resolve against the same logical names after conversion.
              const imported = rewriteLinks(
                text,
                originalIndex,
                name,
                null,
                null,
                convertedIndex,
              );
              const before = links(text);
              const after = links(imported);
              if (before.length !== after.length) {
                throw Error("Link count changed");
              }
              for (const [index, link] of before.entries()) {
                const targets = resolveLink(originalIndex, name, link.target);
                const migrated = resolveLink(
                  convertedIndex,
                  name,
                  after[index].target,
                );
                if (
                  targets.length !== migrated.length ||
                  targets.some((item) => !migrated.includes(item))
                ) {
                  throw Error("Link destination changed: " + link.target);
                }
                if (targets.length !== 1) {
                  unresolved.push(name + " → " + link.target);
                  details.warnings.push({
                    file: name,
                    target: link.target,
                    kind: targets.length === 0 ? "missing" : "ambiguous",
                  });
                }
              }
              const raw = importDocument(imported);
              if (readSource(raw, true) !== imported) {
                throw Error("Conversion failed");
              }
              await fs.writeFile(target, raw, { flag: "wx" });
              details.converted.push(name);
            } catch (error) {
              details.errors.push({
                file: name,
                reason: error.message || String(error),
              });
            }
          } else {
            try {
              await fs.copyFile(file, target, fs.constants.COPYFILE_EXCL);
              details.copied.push(name);
            } catch (error) {
              details.errors.push({
                file: name,
                reason: error.message || String(error),
              });
            }
          }
        }
      }
    }

    await copy("");
    if (details.errors.length > 0) {
      const first = details.errors[0];
      throw Error(first.reason + ": " + first.file);
    }

    details.status = "success";
    return resolvedDestination;
  } catch (error) {
    if (canRollback) {
      await rollbackDestination(resolvedDestination, createdDestination);
    }
    if (details.errors.length === 0) {
      details.errors.push({
        file: "",
        reason: error.message || String(error),
      });
    }
    details.status = "failed";
    throw createMigrationError(error.message || String(error), details);
  }
}

// Export into a fresh sibling. Never overwrite a Markdown attachment when its
// name collides with the projection of a native note.
export async function exportFolder(source, parent) {
  if (source === parent || parent.startsWith(source + "/")) {
    throw Error("Choose a destination outside the source vault");
  }
  const destination = await fs.mkdtemp(
    path.join(parent, path.basename(source) + "-Markdown-"),
  );
  async function copy(relative) {
    const folder = relative ? await safe(source, relative) : source;
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const name = path.posix.join(relative, entry.name);
      const file = await safe(source, name);
      if (entry.isDirectory()) {
        await fs.mkdir(await safe(destination, name));
        await copy(name);
      } else if (!entry.isFile()) {
        throw Error("Unsupported entry: " + name);
      } else if (/\.md\.spark$/i.test(name)) {
        const target = await safe(destination, name.slice(0, -6));
        const text = readSource(await fs.readFile(file, "utf8"), true);
        await fs.writeFile(target, exportMarkdown(text), { flag: "wx" });
      } else {
        await fs.copyFile(
          file,
          await safe(destination, name),
          fs.constants.COPYFILE_EXCL,
        );
      }
    }
  }
  try {
    await copy("");
    return destination;
  } catch (error) {
    await fs.rm(destination, { recursive: true, force: true });
    throw error;
  }
}
