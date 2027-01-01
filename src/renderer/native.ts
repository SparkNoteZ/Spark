import {
  api,
  get,
  refresh,
  flushAll,
  finishWidgetEdit,
  openNote,
  notify,
} from "./store";
import { exportMarkdown } from "../core/objectBlocks.js";

// Logical paths stay stable. Copy only keys belonging to the selected vault.
function copyWorkspace(from: string, to: string, oldId: string, id: string) {
  if (typeof localStorage === "undefined") {
    return false;
  }
  let copied = false;
  const keys = Object.keys(localStorage);
  for (const key of keys) {
    let next = "";
    if (
      key === "spark.tree." + from ||
      key === "spark.graph.collapsed." + from
    ) {
      next = key.slice(0, -from.length) + to;
    } else if (
      oldId &&
      (key === "spark-reviews-" + oldId ||
        key.startsWith("spark-comments-" + oldId + "-") ||
        key.startsWith("draft:spark-comments-" + oldId + "-") ||
        key.startsWith('spark-pdf:["' + oldId + '",'))
    ) {
      next = key.replace(oldId, id);
    }
    if (next) {
      localStorage.setItem(next, localStorage.getItem(key));
      copied = true;
    }
  }
  return copied;
}

export async function migrate(sourcePath?: string) {
  const { root, switching } = get();
  if (switching) {
    return;
  }
  const requestedSource = sourcePath === undefined ? root : sourcePath;
  if (sourcePath === undefined && !root) {
    return;
  }
  if (root) {
    finishWidgetEdit();
  }
  refresh({ switching: true });
  try {
    if (root) {
      await flushAll();
      for (const note of get().notes.values()) {
        if (note.dirty || note.conflict || note.saving) {
          throw Error("Resolve pending changes before import");
        }
      }
    }
    const result = await api.migrateVault(
      requestedSource ? { source: requestedSource } : {},
    );
    if (!result) {
      return;
    }
    if (result.ok) {
      const copiedWorkspace = copyWorkspace(
        result.source,
        result.destination,
        result.oldId ?? "",
        result.id,
      );
      const report = {
        ...result.report,
        metadata: {
          history: Boolean(result.report?.metadata?.history),
          bookmarks: Boolean(result.report?.metadata?.bookmarks),
          layout: Boolean(result.report?.metadata?.layout),
          workspace: copiedWorkspace,
        },
      };
      refresh({
        preferences: { ...get().preferences, ...(result.patch ?? {}) },
        vaults: result.vaults ?? get().vaults,
        vaultItems: result.vaultItems ?? get().vaultItems,
        importReport: report,
      });
    } else if (result.report) {
      refresh({ importReport: result.report });
    }
  } finally {
    refresh({ switching: false });
  }
}

export async function importNote() {
  const name = await api.importMarkdown();
  if (name) {
    await openNote(name);
  }
}

export async function exportNote() {
  finishWidgetEdit();
  const note = get().notes.get(get().active);
  if (!note) {
    return;
  }
  const bytes = new TextEncoder().encode(exportMarkdown(note.text));
  const result = await api.export({
    note: note.name,
    files: [{ extension: "md", bytes }],
  });
  if (result.written.length) {
    notify(result.written[0]);
  }
}

export async function exportVault() {
  const { root, native, switching } = get();
  if (!native || switching) {
    return;
  }
  finishWidgetEdit();
  refresh({ switching: true });
  try {
    await flushAll();
    const destination = await api.exportVault(root);
    if (destination) {
      notify(destination);
    }
  } finally {
    refresh({ switching: false });
  }
}
