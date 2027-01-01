// Load device-local application state, perform safe one-time core plugin migration
// before default files are created in userData, and persist core plugin changes atomically.
import fs from "node:fs/promises";
import path from "node:path";
import { atomic, read } from "./files.js";
import {
  LOCAL_HISTORY_PLUGIN_ID,
  isKnownCorePlugin,
  resolveCorePluginState,
} from "../core/corePlugins.js";

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function pathExists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

export async function readJsonFileStatus(file) {
  let raw;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      return { status: "missing" };
    }
    return { status: "unreadable", error };
  }
  try {
    const data = JSON.parse(raw);
    if (!isPlainObject(data)) {
      return { status: "invalid" };
    }
    return { status: "ok", data };
  } catch (error) {
    return { status: "invalid", error };
  }
}

export async function loadLocalState(base) {
  const localFile = path.join(base, "local.json");
  const defaultProfileFile = path.join(base, "preferences.json");
  const historyRoot = path.join(base, "history");

  // Detect prior Spark usage before writing any default files to userData.
  const [localRaw, defaultPrefsResult, hasHistoryFolder] = await Promise.all([
    read(localFile),
    readJsonFileStatus(defaultProfileFile),
    pathExists(historyRoot),
  ]);

  const hasPriorUsage =
    localRaw !== null ||
    defaultPrefsResult.status !== "missing" ||
    hasHistoryFolder;

  const parsedLocal = localRaw ? JSON.parse(localRaw) : {};
  const local = {
    vaults: {},
    layouts: {},
    plugins: {},
    ...(isPlainObject(parsedLocal) ? parsedLocal : {}),
  };
  if (!isPlainObject(local.vaults)) {
    local.vaults = {};
  }
  if (!isPlainObject(local.layouts)) {
    local.layouts = {};
  }
  if (!isPlainObject(local.plugins)) {
    local.plugins = {};
  }

  let legacyPreferences = {};
  let legacyPreferencesAvailable = true;
  const hasRecordedHistoryState =
    isPlainObject(local.corePlugins) &&
    typeof local.corePlugins[LOCAL_HISTORY_PLUGIN_ID] === "boolean";

  let migrationProfile;
  if (hasPriorUsage && !hasRecordedHistoryState) {
    migrationProfile = local.historyMigrationProfile || local.profile || base;
    const hasCustomProfile =
      path.resolve(migrationProfile) !== path.resolve(base);

    const activePrefsResult = hasCustomProfile
      ? await readJsonFileStatus(
          path.join(migrationProfile, "preferences.json"),
        )
      : defaultPrefsResult;

    if (activePrefsResult.status === "ok") {
      legacyPreferences = activePrefsResult.data;
    } else if (
      activePrefsResult.status === "missing" &&
      !hasCustomProfile &&
      !local.historyMigrationProfile
    ) {
      // On the default local profile, a missing preferences.json simply means no preference was saved yet.
      legacyPreferences = {};
    } else {
      // An unreachable/missing shared profile or unreadable/corrupt preferences file must not finalize migration.
      legacyPreferencesAvailable = false;
    }
  }

  const { corePlugins, changed, deferred } = resolveCorePluginState({
    corePlugins: local.corePlugins,
    hasPriorUsage,
    legacyPreferences,
    legacyPreferencesAvailable,
  });

  if (deferred) {
    // Keep local.corePlugins unrecorded so later saves (such as layouts or vaults) do not lock in a guess.
    if (isPlainObject(local.corePlugins)) {
      local.corePlugins = corePlugins;
    } else {
      delete local.corePlugins;
    }
    if (!local.historyMigrationProfile) {
      // A later profile switch must not substitute a different migration source.
      local.historyMigrationProfile = migrationProfile;
      await atomic(localFile, JSON.stringify(local));
    }
    return local;
  }

  local.corePlugins = corePlugins;

  const hadPendingMigration = Object.hasOwn(local, "historyMigrationProfile");
  delete local.historyMigrationProfile;
  if (changed || hadPendingMigration) {
    await atomic(localFile, JSON.stringify(local));
  }

  return local;
}

export async function updateCorePluginState(local, id, enabled, writeLocal) {
  if (!isKnownCorePlugin(id) || typeof enabled !== "boolean") {
    throw Error("Invalid core plugin");
  }
  const nextCorePlugins = {
    ...(isPlainObject(local.corePlugins) ? local.corePlugins : {}),
    [id]: enabled,
  };
  const nextLocal = {
    ...local,
    corePlugins: nextCorePlugins,
  };
  // Persist to disk before mutating in-memory state so a write failure never
  // leaves runtime enforcement and UI out of sync with local.json.
  if (id === LOCAL_HISTORY_PLUGIN_ID) {
    delete nextLocal.historyMigrationProfile;
  }
  await writeLocal(nextLocal);
  if (id === LOCAL_HISTORY_PLUGIN_ID) {
    delete local.historyMigrationProfile;
  }
  local.corePlugins = nextCorePlugins;
  return { ...nextCorePlugins };
}
