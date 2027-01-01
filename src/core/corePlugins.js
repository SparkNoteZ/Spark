// Built-in optional plugins registry and state helpers shared between main and renderer.
// Core plugins are toggled locally in local.json and never spawn external plugin workers.

export const LOCAL_HISTORY_PLUGIN_ID = "local-history";

export const CORE_PLUGINS = Object.freeze([
  Object.freeze({
    id: LOCAL_HISTORY_PLUGIN_ID,
    title: Object.freeze({
      en: "Local history",
      fa: "تاریخچهٔ محلی",
    }),
    description: Object.freeze({
      en: "Save previous revisions of edited notes on this device so you can compare and restore earlier versions.",
      fa: "نسخه‌های قبلی یادداشت‌های ویرایش‌شده را روی همین دستگاه ذخیره می‌کند تا بتوانید نسخه‌های پیشین را مقایسه و بازیابی کنید.",
    }),
    defaultEnabled: false,
    isEnabled(corePlugins) {
      return isCorePluginEnabled(corePlugins, LOCAL_HISTORY_PLUGIN_ID);
    },
  }),
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function getCorePlugin(id) {
  if (typeof id !== "string") {
    return undefined;
  }
  return CORE_PLUGINS.find((plugin) => plugin.id === id);
}

export function isKnownCorePlugin(id) {
  return Boolean(getCorePlugin(id));
}

export function isCorePluginEnabled(corePlugins, id) {
  const definition = getCorePlugin(id);
  if (!definition) {
    return false;
  }
  if (
    isPlainObject(corePlugins) &&
    Object.hasOwn(corePlugins, id) &&
    typeof corePlugins[id] === "boolean"
  ) {
    return corePlugins[id];
  }
  return definition.defaultEnabled;
}

// Resolve initial local core-plugin flags once without overwriting an explicit choice.
// Existing installations preserve legacy snapshots behavior; fresh installs start disabled.
// If legacy preferences cannot be read reliably, defer migration instead of finalizing a guess.
export function resolveCorePluginState({
  corePlugins,
  hasPriorUsage,
  legacyPreferences,
  legacyPreferencesAvailable = true,
}) {
  const existing = isPlainObject(corePlugins) ? { ...corePlugins } : {};
  let changed = !isPlainObject(corePlugins);

  if (typeof existing[LOCAL_HISTORY_PLUGIN_ID] !== "boolean") {
    if (hasPriorUsage) {
      if (!legacyPreferencesAvailable) {
        return { corePlugins: existing, changed: false, deferred: true };
      }
      const legacySnapshots = isPlainObject(legacyPreferences)
        ? legacyPreferences.snapshots
        : undefined;
      existing[LOCAL_HISTORY_PLUGIN_ID] = legacySnapshots !== false;
    } else {
      existing[LOCAL_HISTORY_PLUGIN_ID] = false;
    }
    changed = true;
  }

  return { corePlugins: existing, changed, deferred: false };
}
