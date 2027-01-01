// One shared document per path. Views subscribe to immutable snapshots of the shell.
import { useSyncExternalStore } from "react";
import { project, reconcileDocument } from "../core/document.js";
import { lookup, resolveLink } from "../core/markdown.js";

declare global {
  interface Window {
    spark: Record<string, (data?: any) => any>;
  }
}
export const api = window.spark;
export type Mode = "Live" | "Read-only";
export type NativeDocument = {
  format: string;
  version: number;
  id: string;
  blocks: any[];
  trailing: string;
};
export type Note = {
  nativeDocument?: NativeDocument;
  vault: string;
  saveError?: string;
  name: string;
  text: string;
  revision: string;
  modifiedAt?: number | null;
  mode: Mode;

  scroll?: number;
  dirty?: boolean;
  conflict?: any;
  jump?: { offset: number; origin?: "outline" };
  saving?: Promise<void>;
  timer?: number;
  generation?: number;
};
export type Entry = {
  name: string;
  directory: boolean;
  revision?: string;
  tags?: string[];
  fields?: Record<string, unknown>;
};
export type VaultSummary = {
  path: string;
  name: string;
  parent: string;
  id: string;
  lastOpened: number | null;
  modifiedAt: number | null;
  exists: boolean;
  format: "spark" | "markdown" | "missing";
  noteCount: number;
  noteCountCapped: boolean;
};
export type ImportReportWarning = {
  file: string;
  target: string;
  kind: "missing" | "ambiguous";
};
export type ImportReportError = {
  file: string;
  reason: string;
};
export type ImportReportData = {
  source: string;
  destination: string;
  status: "success" | "failed";
  converted: string[];
  copied: string[];
  folders: number;
  warnings: ImportReportWarning[];
  errors: ImportReportError[];
  metadata?: {
    history: boolean;
    bookmarks: boolean;
    layout: boolean;
    workspace?: boolean;
  };
};
export type Shell = {
  native?: boolean;
  version?: string;
  canAutoUpdate?: boolean;
  section?: string;
  switching?: boolean;
  search?: { query: string; regex: boolean; filter: string };
  replaceInVault?: boolean;
  fileReveal?: { path: string };
  fileCreate?: { id: string; parent: string; directory: boolean };
  sidebarWidth?: number;
  inspector?: string;
  surface?: string;
  pdfJump?: { name: string; page: number; annotation?: string };
  root: string;
  id: string;
  vaults: string[];
  vaultItems?: VaultSummary[];
  importReport?: ImportReportData;
  profile: string;
  layout: any;
  plugins: Record<string, any>;
  corePlugins: Record<string, boolean>;
  preferences: Record<string, any>;
  snapshot: {
    entries: Entry[];
    edges: { from: string; to: string; type: string }[];
  };
  active: string;
  notes: Map<string, Note>;
  message: string;
  dialog?: any;
  ready: boolean;
};
let current: Shell = {
  root: "",
  id: "",
  vaults: [],
  vaultItems: [],
  profile: "",
  layout: null,
  plugins: {},
  corePlugins: {},
  preferences: {},
  snapshot: { entries: [], edges: [] },
  active: "",
  notes: new Map(),
  message: "",
  ready: false,
};
const subscribers = new Set<() => void>();
export function get() {
  return current;
}
export function refresh(patch: Partial<Shell> = {}) {
  current = { ...current, ...patch };
  subscribers.forEach((callback) => callback());
}
export function subscribe(callback: () => void) {
  subscribers.add(callback);
  return () => {
    subscribers.delete(callback);
  };
}
export function useShell() {
  return useSyncExternalStore(subscribe, get);
}
export function active() {
  return current.notes.get(current.active);
}
export function t(english: string, persian: string) {
  return current.preferences.language === "fa" ? persian : english;
}
let notification;
export function notify(error: unknown) {
  clearTimeout(notification);
  refresh({ message: String(error) });
  notification = setTimeout(() => refresh({ message: "" }), 6500);
}
export function ask(
  title: string,
  value = "",
  options?: string[],
  kind = "text",
): Promise<string | null> {
  return new Promise((resolve) =>
    refresh({
      dialog: { id: crypto.randomUUID(), title, value, options, kind, resolve },
    }),
  );
}
export async function settings(patch: Record<string, unknown>) {
  const preferences = await api.preferences(patch);
  refresh({ preferences });
}
export async function setCorePlugin(id: string, enabled: boolean) {
  const corePlugins = await api.corePlugin({ id, enabled });
  refresh({ corePlugins });
  return corePlugins;
}
export const panels = {
  open: (name: string) => {},
  note: (name: string) => {},
  close: (name: string) => {},
  layout: () => null,
};
export function edit(note: Note, text: string) {
  if (current.switching || note.mode === "Read-only") {
    return;
  }
  if (note.nativeDocument && project(note.nativeDocument) !== text) {
    note.nativeDocument = reconcileDocument(text, note.nativeDocument);
  }
  note.text = text;
  note.dirty = true;
  window.clearTimeout(note.timer);
  note.timer = window.setTimeout(
    () => flush(note),
    current.preferences.autosaveMs ?? 500,
  );
  refresh();
}
export async function flush(note: Note) {
  while (note.saving) {
    await note.saving;
  }
  if (!note.dirty || note.conflict) {
    return;
  }
  if (current.notes.get(note.name) !== note || note.vault !== current.root) {
    throw Error("Vault or document changed");
  }
  window.clearTimeout(note.timer);
  note.saveError = undefined;
  const { vault, name, text, revision, nativeDocument } = note;
  note.saving = api
    .save({ vault, name, text, revision, nativeSnapshot: nativeDocument })
    .then((result) => {
      if (result.conflict) {
        note.conflict = result;
      } else {
        note.revision = result.revision;
        if (result.modifiedAt !== undefined) {
          note.modifiedAt = result.modifiedAt;
        }
        note.dirty =
          note.text !== text || note.nativeDocument !== nativeDocument;
      }
    })
    .catch((error) => {
      note.saveError = String(error);
      throw error;
    })
    .finally(() => {
      note.saving = undefined;
      refresh();
    });
  refresh();
  await note.saving;
}
// Panel moves can emit removal and addition in the same turn. The caller
// checks the live dock again before releasing the shared document.
export async function releaseClosedNote(
  note: Note,
  isOpen: () => boolean,
  scope?: HTMLElement,
) {
  if (isOpen() || current.notes.get(note.name) !== note) {
    return;
  }
  if (scope) {
    finishWidgetEdit(scope);
  }
  try {
    await flush(note);
  } finally {
    if (!isOpen() && current.notes.get(note.name) === note) {
      if (note.dirty || note.saving) {
        panels.note(note.name);
      } else {
        window.clearTimeout(note.timer);
        current.notes.delete(note.name);
        refresh();
      }
    }
  }
}
type WidgetFlusher = {
  host: HTMLElement;
  flush: () => void;
};
const widgetFlushers = new Set<WidgetFlusher>();

export function registerWidgetFlusher(host: HTMLElement, flush: () => void) {
  const entry: WidgetFlusher = { host, flush };
  widgetFlushers.add(entry);
  return () => {
    widgetFlushers.delete(entry);
  };
}

export function activeWidgetFlusherCount() {
  return widgetFlushers.size;
}

export function clearWidgetFlushers(scope?: HTMLElement) {
  if (!scope) {
    widgetFlushers.clear();
    return;
  }
  for (const entry of [...widgetFlushers]) {
    if (scope.contains(entry.host) || !entry.host.isConnected) {
      widgetFlushers.delete(entry);
    }
  }
}

// Commit active widget drafts synchronously while the owning document can still accept edits.
export function finishWidgetEdit(scope?: HTMLElement) {
  for (const entry of [...widgetFlushers]) {
    if (scope) {
      if (scope.contains(entry.host)) {
        entry.flush();
        widgetFlushers.delete(entry);
      }
      continue;
    }
    if (!entry.host.isConnected) {
      widgetFlushers.delete(entry);
      continue;
    }
    entry.flush();
  }
  if (typeof document === "undefined") {
    return;
  }
  const field = document.activeElement;
  if (
    field instanceof HTMLElement &&
    (!scope || scope.contains(field)) &&
    field.closest(".grid-area,.spark-object,.media-frame,.database")
  ) {
    field.blur();
  }
}
export async function flushAll() {
  finishWidgetEdit();
  for (const note of current.notes.values()) {
    try {
      await flush(note);
    } catch (error) {
      panels.note(note.name);
      throw error;
    }
    if (note.conflict || note.dirty) {
      panels.note(note.name);
      throw Error("Resolve pending edits before leaving");
    }
  }
  if (current.root && current.native !== false) {
    await api.layout(panels.layout());
  }
}
export async function openNote(
  name: string,
  offset?: number,
  origin?: "outline",
) {
  if (!name) {
    return;
  }
  if (!/\.md$/i.test(name)) {
    panels.open("asset:" + name);
    return;
  }
  let note = current.notes.get(name);
  if (!note) {
    const documents = current.notes;
    const result = await api.note(name);
    if (documents !== current.notes || result.vault !== current.root) {
      return;
    }
    if (result.text === null) {
      throw Error("Missing file: " + name);
    }
    note = current.notes.get(name) ?? {
      ...result,
      text: editorText(result.text),
      mode:
        current.preferences.editorMode === "Read-only" ? "Read-only" : "Live",
    };
    current.notes.set(name, note);
  }
  note.jump = offset === undefined ? undefined : { offset, origin };
  refresh({ active: name });
  panels.note(name);
}
export async function follow(target: string, origin = current.active) {
  if (/^https?:\/\//i.test(target)) {
    return api.external(target);
  }
  const matches = resolveLink(
    lookup(
      current.snapshot.entries.map((entry) => entry.name),
      current.root,
    ),
    origin,
    target,
  );
  let name = matches[0];
  if (!name) {
    notify("Unresolved link: " + target);
    return;
  }
  if (matches.length > 1) {
    name = await ask("Choose destination", "", matches);
  }
  if (!name) {
    return;
  }
  if (
    current.snapshot.entries.find((entry) => entry.name === name)?.directory
  ) {
    return api.file({ op: "reveal", name });
  }
  if (/\.pdf$/i.test(name) && target.includes("#")) {
    const params = new URLSearchParams(target.split("#")[1] ?? "");
    const page = Number(params.get("page"));
    refresh({
      pdfJump: {
        name,
        page: Number.isInteger(page) && page > 0 ? page : 1,
        annotation: params.get("annotation") ?? undefined,
      },
    });
  }
  await openNote(name);
  if (!/\.md$/i.test(name) || !current.notes.has(name)) {
    return;
  }
  const line = target.match(/\.md:(\d+)(?:#|$)/i);
  if (line) {
    const note = current.notes.get(name);
    const lines = note.text.split("\n");
    const number = Math.min(lines.length, Math.max(1, Number(line[1])));
    const offset = lines
      .slice(0, number - 1)
      .reduce((total, row) => total + row.length + 1, 0);
    note.jump = { offset };
    refresh();
  } else if (target.includes("#")) {
    const note = current.notes.get(name);
    let heading = target.slice(target.indexOf("#") + 1);
    try {
      heading = decodeURIComponent(heading);
    } catch {
      notify("Invalid heading link");
      return;
    }
    const normalized = heading.toLowerCase().replaceAll("-", " ");
    const headings = Array.from(note.text.matchAll(/^#{1,6}\s+(.+)$/gm));
    const match = headings.find(
      (row) => row[1].trim().toLowerCase().replaceAll("-", " ") === normalized,
    );
    const offset =
      match?.index ??
      Math.max(0, note.text.toLowerCase().indexOf(heading.toLowerCase()));
    note.jump = { offset };
    refresh();
  }
}
export function editorText(text: string) {
  return text.replace(/\r\n?/g, "\n");
}
export function revealInFiles(path: string) {
  panels.open("Files");
  refresh({ fileReveal: { path } });
}
function moveVaultStorage(oldPath: string, newPath: string) {
  if (typeof localStorage === "undefined" || oldPath === newPath) {
    return;
  }
  for (const prefix of ["spark.tree.", "spark.graph.collapsed."]) {
    const oldKey = prefix + oldPath;
    const value = localStorage.getItem(oldKey);
    if (value !== null) {
      localStorage.setItem(prefix + newPath, value);
      localStorage.removeItem(oldKey);
    }
  }
}
function clearVaultStorage(vaultPath: string) {
  if (typeof localStorage === "undefined") {
    return;
  }
  for (const prefix of ["spark.tree.", "spark.graph.collapsed."]) {
    localStorage.removeItem(prefix + vaultPath);
  }
}
export async function switchVault(path?: string) {
  if (current.switching || (path && path === current.root)) {
    return;
  }
  const target = path || (await api.pickVault());
  if (!target || target === current.root || current.switching) {
    return;
  }
  finishWidgetEdit();
  refresh({ switching: true });
  try {
    await flushAll();
    for (const note of current.notes.values()) {
      if (note.dirty || note.conflict || note.saving) {
        throw Error("Resolve pending edits before leaving");
      }
      window.clearTimeout(note.timer);
    }
    const result = await api.vault(target);
    if (result && result.root !== current.root) {
      refresh({
        ...result,
        active: "",
        notes: new Map(),
        search: undefined,
        replaceInVault: false,
        fileReveal: undefined,
        fileCreate: undefined,
        pdfJump: undefined,
        importReport: undefined,
      });
    }
  } finally {
    refresh({ switching: false });
  }
}
export async function leaveVault() {
  if (current.switching) {
    return;
  }
  if (!current.root) {
    refresh({ importReport: undefined });
    await refreshVaults();
    return;
  }
  finishWidgetEdit();
  refresh({ switching: true });
  try {
    await flushAll();
    for (const note of current.notes.values()) {
      if (note.dirty || note.conflict || note.saving) {
        throw Error("Resolve pending edits before leaving");
      }
      window.clearTimeout(note.timer);
    }
    const result = await api.closeVault();
    refresh({
      ...result,
      root: "",
      id: "",
      native: false,
      active: "",
      notes: new Map(),
      snapshot: { entries: [], edges: [] },
      search: undefined,
      replaceInVault: false,
      fileReveal: undefined,
      pdfJump: undefined,
      section: undefined,
      inspector: undefined,
      surface: undefined,
      importReport: undefined,
    });
  } finally {
    refresh({ switching: false });
  }
}
export async function refreshVaults() {
  const result = await api.listVaults();
  if (result) {
    refresh({ vaults: result.vaults, vaultItems: result.vaultItems });
  }
}
export async function createVault(name: string, parent?: string) {
  if (current.switching) {
    return false;
  }
  refresh({ switching: true });
  try {
    const result = await api.createVault({ name, parent });
    if (!result) {
      return false;
    }
    refresh({
      ...result,
      active: "",
      notes: new Map(),
      search: undefined,
      replaceInVault: false,
      fileReveal: undefined,
      pdfJump: undefined,
      importReport: undefined,
    });
    return true;
  } finally {
    refresh({ switching: false });
  }
}
export async function renameVault(oldPath: string, name: string) {
  const result = await api.renameVault({ path: oldPath, name });
  if (result) {
    if (!result.unchanged && result.oldPath && result.newPath) {
      moveVaultStorage(result.oldPath, result.newPath);
    }
    refresh({ vaults: result.vaults, vaultItems: result.vaultItems });
  }
  return result;
}
export async function deleteVault(vaultPath: string, mode: "forget" | "trash") {
  const result = await api.deleteVault({ path: vaultPath, mode });
  clearVaultStorage(vaultPath);
  if (result) {
    refresh({ vaults: result.vaults, vaultItems: result.vaultItems });
  }
  return result;
}
export async function create(folder = "", directory = false) {
  if (!current.root || !current.native) {
    return;
  }
  let parent = folder.trim().replace(/^\/+|\/+$/g, "");
  if (!parent && !directory) {
    parent = String(current.preferences.newFolder || "")
      .trim()
      .replace(/^\/+|\/+$/g, "");
  }
  panels.open("Files");
  refresh({
    fileCreate: {
      id: crypto.randomUUID(),
      parent,
      directory,
    },
  });
}
async function reconcile() {
  for (const note of current.notes.values()) {
    if (note.saving) {
      await note.saving;
    }
    let other;
    try {
      other = await api.note(note.name);
    } catch (error) {
      notify(error);
      continue;
    }
    if (other.vault !== current.root || current.notes.get(note.name) !== note) {
      continue;
    }
    if (note.saving || other.revision === note.revision) {
      continue;
    }
    if (note.dirty || other.text === null) {
      note.conflict = other;
    } else {
      Object.assign(note, other, {
        text: editorText(other.text),

        generation: (note.generation ?? 0) + 1,
      });
    }
  }
  refresh();
}
export async function closeWorkspace() {
  if (current.switching) {
    return;
  }
  finishWidgetEdit();
  refresh({ switching: true });
  try {
    await flushAll();
    await api.close();
  } catch (error) {
    refresh({ switching: false });
    throw error;
  }
}
export async function initialize() {
  window.addEventListener("unhandledrejection", (event) =>
    notify(event.reason),
  );
  api.listen(async ({ event, data }) => {
    if (event === "closing") {
      await closeWorkspace().catch(notify);
    } else if (event === "snapshot") {
      refresh({ snapshot: data });
      await reconcile().catch(notify);
    } else if (event === "preferences") {
      refresh({ preferences: data });
    } else if (event === "corePlugins") {
      refresh({ corePlugins: data });
    } else if (event !== "spelling-ready") {
      notify(data);
    }
  });
  refresh({ ...(await api.init()), ready: true });
}

export function exclusions() {
  const paths: string[] =
    current.preferences.excludedFolders?.split(/[,،\n]/) ?? [];
  return paths.map((value) => value.trim().replace(/\/+$/, "")).filter(Boolean);
}
export function excluded(name: string) {
  return exclusions().some(
    (folder) => name === folder || name.startsWith(folder + "/"),
  );
}
export function fallbackDirection() {
  const direction = current.preferences.fallbackDirection;
  if (direction === "rtl" || direction === "ltr") {
    return direction;
  }
  return current.preferences.language === "fa" ? "rtl" : "ltr";
}
