// Manage registered vaults: inspection, folder creation, in-place rename and safe removal.
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { digest, separate } from "./files.js";

const MAX_VAULT_NAME_LENGTH = 200;
const MAX_SCAN_ENTRIES = 1000;

async function statOrNull(targetPath) {
  return fs.lstat(targetPath).catch((error) => {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  });
}

export function validateVaultName(rawName) {
  if (typeof rawName !== "string") {
    throw Error("Enter a vault name");
  }
  const name = rawName.trim();
  if (!name) {
    throw Error("Enter a vault name");
  }
  if (name.length > MAX_VAULT_NAME_LENGTH) {
    throw Error("Vault name is too long");
  }
  if (
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(name)
  ) {
    throw Error("Vault name contains invalid characters");
  }
  return name;
}

export async function cleanupDisposableCache(base, vaultPath) {
  if (!base || !vaultPath) {
    return;
  }
  const prefix = path.join(base, digest(vaultPath) + ".sqlite");
  for (const suffix of ["", "-wal", "-shm"]) {
    await fs.rm(prefix + suffix, { force: true }).catch(() => {});
  }
}

export async function inspectVault(vaultPath, local) {
  const baseSummary = {
    path: vaultPath,
    name: path.basename(vaultPath) || vaultPath,
    parent: path.dirname(vaultPath),
    id: local.vaults?.[vaultPath] ?? "",
    lastOpened: local.opened?.[vaultPath] ?? null,
    modifiedAt: null,
    exists: false,
    format: "missing",
    noteCount: 0,
    noteCountCapped: false,
  };
  const status = await statOrNull(vaultPath);
  if (!status || status.isSymbolicLink() || !status.isDirectory()) {
    return baseSummary;
  }

  let sparkNotes = 0;
  let markdownNotes = 0;
  let visibleEntries = 0;
  let scanned = 0;
  let capped = false;
  const queue = [vaultPath];

  while (queue.length > 0 && !capped) {
    const current = queue.shift();
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || entry.name.startsWith(".")) {
        continue;
      }
      visibleEntries += 1;
      scanned += 1;
      if (scanned > MAX_SCAN_ENTRIES) {
        capped = true;
        break;
      }
      if (entry.isDirectory()) {
        queue.push(path.join(current, entry.name));
      } else if (entry.isFile()) {
        if (/\.md\.spark$/i.test(entry.name)) {
          sparkNotes += 1;
        } else if (/\.md$/i.test(entry.name)) {
          markdownNotes += 1;
        }
      }
    }
  }

  const isNative =
    Boolean(local.native?.[vaultPath]) ||
    sparkNotes > 0 ||
    visibleEntries === 0;
  return {
    ...baseSummary,
    exists: true,
    modifiedAt: status.mtimeMs,
    format: isNative ? "spark" : "markdown",
    noteCount: isNative ? sparkNotes : markdownNotes,
    noteCountCapped: capped,
  };
}

export async function listVaultSummaries(local) {
  const paths = Object.keys(local.vaults ?? {});
  const items = await Promise.all(
    paths.map((vaultPath) => inspectVault(vaultPath, local)),
  );
  items.sort((first, second) => {
    const openedDelta = (second.lastOpened ?? 0) - (first.lastOpened ?? 0);
    if (openedDelta !== 0) {
      return openedDelta;
    }
    const modifiedDelta = (second.modifiedAt ?? 0) - (first.modifiedAt ?? 0);
    if (modifiedDelta !== 0) {
      return modifiedDelta;
    }
    return first.name.localeCompare(second.name);
  });
  return items;
}

export async function createVaultFolder(
  parentFolder,
  rawName,
  { base, profile, local },
) {
  const name = validateVaultName(rawName);
  const parentStatus = await statOrNull(parentFolder);
  if (
    !parentStatus ||
    parentStatus.isSymbolicLink() ||
    !parentStatus.isDirectory()
  ) {
    throw Error("Choose an existing parent folder");
  }
  const parentReal = await fs.realpath(parentFolder);
  const target = path.join(parentReal, name);
  if (!separate(target, base) || !separate(target, profile)) {
    throw Error("Choose a vault separate from settings");
  }
  if (await statOrNull(target)) {
    throw Error("A folder or file with this name already exists");
  }
  if (
    Object.keys(local.vaults ?? {}).some(
      (existing) => !separate(target, existing),
    )
  ) {
    throw Error("Choose a location outside existing vaults");
  }
  await fs.mkdir(target);
  return fs.realpath(target);
}

function moveRegistryKey(record, oldPath, newPath) {
  if (record && Object.hasOwn(record, oldPath)) {
    record[newPath] = record[oldPath];
    delete record[oldPath];
  }
}

export async function renameVaultFolder(
  oldPath,
  rawName,
  { base, profile, local },
) {
  if (!oldPath || !Object.hasOwn(local.vaults ?? {}, oldPath)) {
    throw Error("Unknown vault");
  }
  const name = validateVaultName(rawName);
  const currentStatus = await statOrNull(oldPath);
  if (!currentStatus) {
    throw Error("Vault folder does not exist on disk");
  }
  if (currentStatus.isSymbolicLink() || !currentStatus.isDirectory()) {
    throw Error("Vault path is not a regular folder");
  }
  const newPath = path.join(path.dirname(oldPath), name);
  if (newPath === oldPath) {
    return { oldPath, newPath, id: local.vaults[oldPath], unchanged: true };
  }
  if (!separate(newPath, base) || !separate(newPath, profile)) {
    throw Error("Choose a vault separate from settings");
  }
  if (
    Object.keys(local.vaults ?? {}).some(
      (existing) => existing !== oldPath && !separate(newPath, existing),
    )
  ) {
    throw Error("A vault already exists at this location");
  }
  if (await statOrNull(newPath)) {
    throw Error("A folder or file with this name already exists");
  }

  await fs.rename(oldPath, newPath);

  const oldHistory = path.join(base, "history", digest(oldPath));
  const newHistory = path.join(base, "history", digest(newPath));
  let archivedHistory = null;
  try {
    if (await statOrNull(oldHistory)) {
      if (await statOrNull(newHistory)) {
        archivedHistory = path.join(
          base,
          "history",
          "archived-" + randomUUID(),
        );
        await fs.rename(newHistory, archivedHistory);
      }
      await fs.rename(oldHistory, newHistory);
    }
  } catch (error) {
    if (archivedHistory && (await statOrNull(archivedHistory))) {
      await fs.rename(archivedHistory, newHistory).catch(() => {});
    }
    await fs.rename(newPath, oldPath).catch(() => {});
    throw error;
  }

  await cleanupDisposableCache(base, oldPath);
  moveRegistryKey(local.vaults, oldPath, newPath);
  moveRegistryKey(local.native, oldPath, newPath);
  moveRegistryKey(local.layouts, oldPath, newPath);
  moveRegistryKey(local.opened, oldPath, newPath);
  if (local.last === oldPath) {
    local.last = newPath;
  }
  return { oldPath, newPath, id: local.vaults[newPath], unchanged: false };
}

export async function removeVaultEntry(
  vaultPath,
  mode,
  { base, local, trashItem },
) {
  if (!vaultPath || !Object.hasOwn(local.vaults ?? {}, vaultPath)) {
    throw Error("Unknown vault");
  }
  if (mode !== "forget" && mode !== "trash") {
    throw Error("Invalid vault removal mode");
  }
  if (mode === "trash") {
    const status = await statOrNull(vaultPath);
    if (!status) {
      throw Error("Vault folder does not exist on disk");
    }
    if (status.isSymbolicLink() || !status.isDirectory()) {
      throw Error("Vault path is not a regular folder");
    }
    await trashItem(vaultPath);
  }
  delete local.vaults[vaultPath];
  if (local.native) {
    delete local.native[vaultPath];
  }
  if (local.layouts) {
    delete local.layouts[vaultPath];
  }
  if (local.opened) {
    delete local.opened[vaultPath];
  }
  if (local.last === vaultPath) {
    delete local.last;
  }
  await cleanupDisposableCache(base, vaultPath);
}
