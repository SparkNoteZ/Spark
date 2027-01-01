import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  CORE_PLUGINS,
  LOCAL_HISTORY_PLUGIN_ID,
  getCorePlugin,
  isCorePluginEnabled,
  isKnownCorePlugin,
  resolveCorePluginState,
} from "../../src/core/corePlugins.js";
import {
  loadLocalState,
  updateCorePluginState,
} from "../../src/main/localState.js";
import { digest, save } from "../../src/main/files.js";
import {
  importDocument,
  parseDocument,
  project,
} from "../../src/core/document.js";

describe("core plugin registry", () => {
  it("defines local-history as a built-in plugin disabled by default", () => {
    const entry = getCorePlugin(LOCAL_HISTORY_PLUGIN_ID);
    expect(entry).toBeDefined();
    expect(entry.id).toBe("local-history");
    expect(entry.title.en).toBe("Local history");
    expect(entry.title.fa).toBeTruthy();
    expect(entry.description.en).toBeTruthy();
    expect(entry.description.fa).toBeTruthy();
    expect(entry.defaultEnabled).toBe(false);
    expect(CORE_PLUGINS.map((plugin) => plugin.id)).toEqual(["local-history"]);
    expect(isKnownCorePlugin("local-history")).toBe(true);
    expect(isKnownCorePlugin("unknown-plugin")).toBe(false);
    expect(entry.isEnabled({})).toBe(false);
    expect(entry.isEnabled({ "local-history": true })).toBe(true);
    expect(entry.isEnabled({ "local-history": false })).toBe(false);
    expect(isCorePluginEnabled({ "local-history": true }, "unknown")).toBe(
      false,
    );
  });

  it("resolves fresh and upgraded core plugin state without overwriting explicit choices", () => {
    expect(
      resolveCorePluginState({
        corePlugins: undefined,
        hasPriorUsage: false,
        legacyPreferences: {},
      }),
    ).toEqual({
      corePlugins: { "local-history": false },
      changed: true,
      deferred: false,
    });

    expect(
      resolveCorePluginState({
        corePlugins: undefined,
        hasPriorUsage: true,
        legacyPreferences: { snapshots: true },
      }),
    ).toEqual({
      corePlugins: { "local-history": true },
      changed: true,
      deferred: false,
    });

    expect(
      resolveCorePluginState({
        corePlugins: undefined,
        hasPriorUsage: true,
        legacyPreferences: { snapshots: false },
      }),
    ).toEqual({
      corePlugins: { "local-history": false },
      changed: true,
      deferred: false,
    });

    expect(
      resolveCorePluginState({
        corePlugins: undefined,
        hasPriorUsage: true,
        legacyPreferences: {},
      }),
    ).toEqual({
      corePlugins: { "local-history": true },
      changed: true,
      deferred: false,
    });

    expect(
      resolveCorePluginState({
        corePlugins: undefined,
        hasPriorUsage: true,
        legacyPreferences: {},
        legacyPreferencesAvailable: false,
      }),
    ).toEqual({
      corePlugins: {},
      changed: false,
      deferred: true,
    });

    expect(
      resolveCorePluginState({
        corePlugins: { "local-history": false },
        hasPriorUsage: true,
        legacyPreferences: { snapshots: true },
      }),
    ).toEqual({
      corePlugins: { "local-history": false },
      changed: false,
      deferred: false,
    });

    expect(
      resolveCorePluginState({
        corePlugins: { "local-history": true },
        hasPriorUsage: true,
        legacyPreferences: { snapshots: false },
      }),
    ).toEqual({
      corePlugins: { "local-history": true },
      changed: false,
      deferred: false,
    });
  });
});

describe("loadLocalState migration and persistence", () => {
  async function withTempDir(run) {
    const temp = await fs.mkdtemp(
      path.join(os.tmpdir(), "spark-core-plugins-"),
    );
    try {
      await run(temp);
    } finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  }

  it("defaults fresh installations to local-history disabled and persists once", async () => {
    await withTempDir(async (base) => {
      const first = await loadLocalState(base);
      expect(first.corePlugins).toEqual({ "local-history": false });

      // Even if preferences.json appears later without snapshots, repeated load keeps false.
      await fs.writeFile(
        path.join(base, "preferences.json"),
        JSON.stringify({ theme: "dark" }),
      );
      const second = await loadLocalState(base);
      expect(second.corePlugins).toEqual({ "local-history": false });
    });
  });

  it("preserves all three upgrade cases for existing users and keeps other local keys intact", async () => {
    // 1. Existing user with explicit snapshots: true
    await withTempDir(async (base) => {
      await fs.writeFile(
        path.join(base, "local.json"),
        JSON.stringify({
          last: "/vault/a",
          vaults: { "/vault/a": "uuid-a" },
          layouts: { "/vault/a": { grid: true } },
          plugins: { demo: { enabled: true } },
        }),
      );
      await fs.writeFile(
        path.join(base, "preferences.json"),
        JSON.stringify({ snapshots: true, theme: "dark" }),
      );
      const loaded = await loadLocalState(base);
      expect(loaded.corePlugins).toEqual({ "local-history": true });
      expect(loaded.last).toBe("/vault/a");
      expect(loaded.vaults).toEqual({ "/vault/a": "uuid-a" });
      expect(loaded.plugins).toEqual({ demo: { enabled: true } });
    });

    // 2. Existing user with explicit snapshots: false
    await withTempDir(async (base) => {
      await fs.writeFile(
        path.join(base, "local.json"),
        JSON.stringify({ vaults: {}, layouts: {}, plugins: {} }),
      );
      await fs.writeFile(
        path.join(base, "preferences.json"),
        JSON.stringify({ snapshots: false }),
      );
      const loaded = await loadLocalState(base);
      expect(loaded.corePlugins).toEqual({ "local-history": false });
    });

    // 3. Existing user without explicit snapshots key
    await withTempDir(async (base) => {
      await fs.writeFile(
        path.join(base, "local.json"),
        JSON.stringify({ vaults: { "/v": "id" }, layouts: {}, plugins: {} }),
      );
      await fs.writeFile(
        path.join(base, "preferences.json"),
        JSON.stringify({ language: "fa" }),
      );
      const loaded = await loadLocalState(base);
      expect(loaded.corePlugins).toEqual({ "local-history": true });
    });
  });

  it("reads legacy snapshots from a custom shared profile without modifying it", async () => {
    await withTempDir(async (root) => {
      const base = path.join(root, "userData");
      const shared = path.join(root, "shared");
      await fs.mkdir(base, { recursive: true });
      await fs.mkdir(shared, { recursive: true });

      const sharedPrefsPath = path.join(shared, "preferences.json");
      const sharedPrefsRaw = JSON.stringify({
        snapshots: false,
        theme: "dark",
      });
      await fs.writeFile(sharedPrefsPath, sharedPrefsRaw);
      await fs.writeFile(
        path.join(base, "local.json"),
        JSON.stringify({
          profile: shared,
          vaults: {},
          layouts: {},
          plugins: {},
        }),
      );

      const loaded = await loadLocalState(base);
      expect(loaded.corePlugins).toEqual({ "local-history": false });
      expect(await fs.readFile(sharedPrefsPath, "utf8")).toBe(sharedPrefsRaw);
    });
  });

  it("detects prior usage from preferences.json or history folder alone", async () => {
    await withTempDir(async (base) => {
      await fs.writeFile(
        path.join(base, "preferences.json"),
        JSON.stringify({ theme: "light" }),
      );
      const loaded = await loadLocalState(base);
      expect(loaded.corePlugins).toEqual({ "local-history": true });
    });

    await withTempDir(async (base) => {
      await fs.mkdir(path.join(base, "history"), { recursive: true });
      const loaded = await loadLocalState(base);
      expect(loaded.corePlugins).toEqual({ "local-history": true });
    });
  });

  it("does not overwrite a recorded local choice when repeated startup runs", async () => {
    await withTempDir(async (base) => {
      await fs.writeFile(
        path.join(base, "local.json"),
        JSON.stringify({
          vaults: {},
          layouts: {},
          plugins: {},
          corePlugins: { "local-history": false },
        }),
      );
      await fs.writeFile(
        path.join(base, "preferences.json"),
        JSON.stringify({ snapshots: true }),
      );
      const loaded = await loadLocalState(base);
      expect(loaded.corePlugins).toEqual({ "local-history": false });
    });
  });

  it("defers migration when a custom shared profile is offline and finalizes once reconnected", async () => {
    await withTempDir(async (root) => {
      const base = path.join(root, "userData");
      const offlineShared = path.join(root, "offline-shared");
      await fs.mkdir(base, { recursive: true });
      const localPath = path.join(base, "local.json");
      const initialLocal = {
        profile: offlineShared,
        vaults: { "/vault/a": "uuid-a" },
        layouts: {},
        plugins: {},
      };
      await fs.writeFile(localPath, JSON.stringify(initialLocal));

      // First launch while shared profile folder is unavailable:
      // must NOT enable history and must NOT finalize corePlugins in local.json.
      const whileOffline = await loadLocalState(base);
      expect(
        isCorePluginEnabled(whileOffline.corePlugins, LOCAL_HISTORY_PLUGIN_ID),
      ).toBe(false);
      expect(whileOffline.corePlugins).toBeUndefined();
      expect(JSON.parse(await fs.readFile(localPath, "utf8"))).toEqual({
        ...initialLocal,
        historyMigrationProfile: offlineShared,
      });

      // Simulate another unrelated local persistence (e.g. layout save) while still offline.
      whileOffline.layouts["/vault/a"] = { saved: true };
      await fs.writeFile(localPath, JSON.stringify(whileOffline));

      // Shared profile folder exists but preferences.json has not synced yet: still deferred.
      await fs.mkdir(offlineShared, { recursive: true });
      const whileUnsynced = await loadLocalState(base);
      expect(
        isCorePluginEnabled(whileUnsynced.corePlugins, LOCAL_HISTORY_PLUGIN_ID),
      ).toBe(false);
      expect(whileUnsynced.corePlugins).toBeUndefined();

      // Choosing another profile cannot resolve a migration from the old one.
      whileUnsynced.profile = base;
      await fs.writeFile(
        path.join(base, "preferences.json"),
        JSON.stringify({ theme: "light" }),
      );
      await fs.writeFile(localPath, JSON.stringify(whileUnsynced));
      expect((await loadLocalState(base)).corePlugins).toBeUndefined();

      // Shared profile reconnects with legacy snapshots: false -> finalizes to false.
      await fs.writeFile(
        path.join(offlineShared, "preferences.json"),
        JSON.stringify({ snapshots: false }),
      );
      const afterReconnect = await loadLocalState(base);
      expect(afterReconnect.corePlugins).toEqual({ "local-history": false });
      expect(
        JSON.parse(await fs.readFile(localPath, "utf8")).corePlugins,
      ).toEqual({ "local-history": false });
    });

    // Also verify deferred migration finalizes to true when reconnected shared profile had snapshots enabled.
    await withTempDir(async (root) => {
      const base = path.join(root, "userData");
      const offlineShared = path.join(root, "offline-shared-on");
      await fs.mkdir(base, { recursive: true });
      await fs.writeFile(
        path.join(base, "local.json"),
        JSON.stringify({
          profile: offlineShared,
          vaults: {},
          layouts: {},
          plugins: {},
        }),
      );

      const whileOffline = await loadLocalState(base);
      expect(
        isCorePluginEnabled(whileOffline.corePlugins, LOCAL_HISTORY_PLUGIN_ID),
      ).toBe(false);
      expect(whileOffline.corePlugins).toBeUndefined();

      await fs.mkdir(offlineShared, { recursive: true });
      await fs.writeFile(
        path.join(offlineShared, "preferences.json"),
        JSON.stringify({ snapshots: true }),
      );
      const afterReconnect = await loadLocalState(base);
      expect(afterReconnect.corePlugins).toEqual({ "local-history": true });
    });
  });

  it("defers migration when default preferences.json is corrupt or unreadable", async () => {
    await withTempDir(async (base) => {
      const localPath = path.join(base, "local.json");
      const prefsPath = path.join(base, "preferences.json");
      const initialLocal = { vaults: {}, layouts: {}, plugins: {} };
      await fs.writeFile(localPath, JSON.stringify(initialLocal));
      await fs.writeFile(prefsPath, "{corrupt");

      const whileCorrupt = await loadLocalState(base);
      expect(
        isCorePluginEnabled(whileCorrupt.corePlugins, LOCAL_HISTORY_PLUGIN_ID),
      ).toBe(false);
      expect(whileCorrupt.corePlugins).toBeUndefined();
      expect(JSON.parse(await fs.readFile(localPath, "utf8"))).toEqual({
        ...initialLocal,
        historyMigrationProfile: base,
      });

      // Once preferences.json is valid again with snapshots: false, migration finalizes accurately.
      await fs.writeFile(prefsPath, JSON.stringify({ snapshots: false }));
      const repaired = await loadLocalState(base);
      expect(repaired.corePlugins).toEqual({ "local-history": false });
    });
  });
});

describe("updateCorePluginState atomic persistence", () => {
  it("leaves in-memory state unchanged when persisting local.json fails", async () => {
    const local = {
      vaults: { "/v": "id" },
      layouts: {},
      plugins: {},
      corePlugins: { "local-history": true },
    };

    await expect(
      updateCorePluginState(local, LOCAL_HISTORY_PLUGIN_ID, false, async () => {
        const error = new Error("ENOSPC: no space left on device");
        error.code = "ENOSPC";
        throw error;
      }),
    ).rejects.toThrow("ENOSPC");

    // In-memory state must remain true because the disk write failed.
    expect(local.corePlugins).toEqual({ "local-history": true });
    expect(
      isCorePluginEnabled(local.corePlugins, LOCAL_HISTORY_PLUGIN_ID),
    ).toBe(true);
  });

  it("persists before mutating in-memory state and preserves other local keys", async () => {
    const local = {
      last: "/vault",
      vaults: { "/vault": "uuid" },
      layouts: {},
      plugins: { demo: { enabled: true } },
      corePlugins: { "local-history": false },
    };
    let written = null;

    const updated = await updateCorePluginState(
      local,
      LOCAL_HISTORY_PLUGIN_ID,
      true,
      async (nextLocal) => {
        // Memory must not have mutated yet while writeLocal is running.
        expect(local.corePlugins).toEqual({ "local-history": false });
        written = nextLocal;
      },
    );

    expect(updated).toEqual({ "local-history": true });
    expect(local.corePlugins).toEqual({ "local-history": true });
    expect(written).toEqual({
      last: "/vault",
      vaults: { "/vault": "uuid" },
      layouts: {},
      plugins: { demo: { enabled: true } },
      corePlugins: { "local-history": true },
    });
  });
});

describe("save behavior when local-history is disabled", () => {
  it("writes main native file, preserves conflict detection, and leaves history folder untouched", async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "spark-no-history-"));
    try {
      const vault = path.join(temp, "vault");
      const history = path.join(temp, "history");
      await fs.mkdir(vault, { recursive: true });
      const initialRaw = importDocument("Initial text");
      const notePath = path.join(vault, "Note.md.spark");
      await fs.writeFile(notePath, initialRaw);

      let revision = digest(initialRaw);
      const first = await save(
        vault,
        history,
        { name: "Note.md", text: "First edit", revision },
        false,
        true,
      );
      expect(first.conflict).toBeUndefined();
      revision = first.revision;

      const second = await save(
        vault,
        history,
        { name: "Note.md", text: "Second edit", revision },
        false,
        true,
      );
      expect(second.conflict).toBeUndefined();

      const stored = parseDocument(await fs.readFile(notePath, "utf8"));
      expect(project(stored)).toBe("Second edit");

      // History directory must not be created when snapshots are disabled.
      await expect(fs.lstat(history)).rejects.toMatchObject({ code: "ENOENT" });

      // Conflict detection must still catch stale revisions.
      const stale = await save(
        vault,
        history,
        { name: "Note.md", text: "Conflicting edit", revision },
        false,
        true,
      );
      expect(stale.conflict).toBe(true);
      await expect(fs.lstat(history)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  });
});
