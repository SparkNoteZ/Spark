import { expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { encodeDocument } from "../../src/core/document.js";
import { digest } from "../../src/main/files.js";
import {
  validateVaultName,
  createVaultFolder,
  renameVaultFolder,
  removeVaultEntry,
  listVaultSummaries,
} from "../../src/main/vaults.js";

it("validates vault names across English, Persian and unsafe characters", () => {
  expect(validateVaultName("  دفترچهٔ کار  ")).toBe("دفترچهٔ کار");
  expect(validateVaultName("Study Notes 2026")).toBe("Study Notes 2026");
  for (const invalid of [
    "",
    "   ",
    ".",
    "..",
    "a/b",
    "a\\b",
    "bad\0name",
    "line\nbreak",
    "x".repeat(201),
  ]) {
    expect(() => validateVaultName(invalid)).toThrow();
  }
});

it("creates, inspects, renames with history preservation, and removes vaults safely", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "spark-vaults-"));
  try {
    const base = path.join(temp, "app-data");
    const profile = path.join(temp, "profile");
    const parent = path.join(temp, "notebooks");
    await fs.mkdir(base, { recursive: true });
    await fs.mkdir(profile, { recursive: true });
    await fs.mkdir(parent, { recursive: true });

    const local = {
      vaults: {},
      native: {},
      layouts: {},
      opened: {},
      last: undefined,
    };

    // Create a new Spark vault folder.
    const created = await createVaultFolder(parent, "Journal", {
      base,
      profile,
      local,
    });
    expect(created).toBe(await fs.realpath(path.join(parent, "Journal")));
    local.vaults[created] = "uuid-journal";
    local.native[created] = true;
    local.layouts[created] = { documents: { grid: {} } };
    local.opened[created] = 2000;
    local.last = created;

    // Duplicate name or settings overlap is rejected.
    await expect(
      createVaultFolder(parent, "Journal", { base, profile, local }),
    ).rejects.toThrow(/already exists/i);
    await expect(
      createVaultFolder(temp, "profile", { base, profile, local }),
    ).rejects.toThrow(/separate/i);

    // Seed a note, a history directory and disposable sqlite cache files.
    await fs.writeFile(
      path.join(created, "Welcome.md.spark"),
      encodeDocument("# Welcome"),
    );
    const oldHistory = path.join(base, "history", digest(created), "note-hash");
    await fs.mkdir(oldHistory, { recursive: true });
    await fs.writeFile(path.join(oldHistory, "1.md.spark"), "snapshot");
    const oldDb = path.join(base, digest(created) + ".sqlite");
    await fs.writeFile(oldDb, "db");
    await fs.writeFile(oldDb + "-wal", "wal");

    // Add a legacy Markdown vault and a missing vault to verify inspection & sorting.
    const legacy = path.join(parent, "OldNotes");
    await fs.mkdir(legacy);
    await fs.writeFile(path.join(legacy, "One.md"), "# One");
    await fs.writeFile(path.join(legacy, "Two.md"), "# Two");
    const legacyReal = await fs.realpath(legacy);
    local.vaults[legacyReal] = "uuid-legacy";
    local.opened[legacyReal] = 1000;

    const missing = path.join(parent, "DeletedVault");
    local.vaults[missing] = "uuid-missing";
    local.opened[missing] = 500;

    const summaries = await listVaultSummaries(local);
    expect(summaries.map((item) => item.name)).toEqual([
      "Journal",
      "OldNotes",
      "DeletedVault",
    ]);
    expect(summaries[0]).toMatchObject({
      exists: true,
      format: "spark",
      noteCount: 1,
    });
    expect(summaries[1]).toMatchObject({
      exists: true,
      format: "markdown",
      noteCount: 2,
    });
    expect(summaries[2]).toMatchObject({
      exists: false,
      format: "missing",
      noteCount: 0,
    });

    // Rename vault folder on disk and verify UUID, history, layout and cache cleanup.
    const renamed = await renameVaultFolder(created, "دفترچه روزانه", {
      base,
      profile,
      local,
    });
    expect(renamed.unchanged).toBe(false);
    expect(renamed.id).toBe("uuid-journal");
    expect(path.basename(renamed.newPath)).toBe("دفترچه روزانه");
    expect(local.vaults[renamed.newPath]).toBe("uuid-journal");
    expect(local.vaults[created]).toBeUndefined();
    expect(local.native[renamed.newPath]).toBe(true);
    expect(local.layouts[renamed.newPath]).toEqual({
      documents: { grid: {} },
    });
    expect(local.last).toBe(renamed.newPath);
    expect(
      await fs.readFile(
        path.join(
          base,
          "history",
          digest(renamed.newPath),
          "note-hash",
          "1.md.spark",
        ),
        "utf8",
      ),
    ).toBe("snapshot");
    expect(await fs.lstat(oldDb).catch(() => null)).toBeNull();
    expect(await fs.lstat(oldDb + "-wal").catch(() => null)).toBeNull();

    // Forget removes from list without deleting files on disk.
    await removeVaultEntry(legacyReal, "forget", {
      base,
      local,
      trashItem: vi.fn(),
    });
    expect(local.vaults[legacyReal]).toBeUndefined();
    expect(await fs.readFile(path.join(legacyReal, "One.md"), "utf8")).toBe(
      "# One",
    );

    // Trash invokes trashItem handler and removes registry entry.
    const trashItem = vi.fn(async (target) => {
      await fs.rm(target, { recursive: true, force: true });
    });
    await removeVaultEntry(renamed.newPath, "trash", {
      base,
      local,
      trashItem,
    });
    expect(trashItem).toHaveBeenCalledWith(renamed.newPath);
    expect(local.vaults[renamed.newPath]).toBeUndefined();
    expect(local.last).toBeUndefined();
    expect(await fs.lstat(renamed.newPath).catch(() => null)).toBeNull();
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
