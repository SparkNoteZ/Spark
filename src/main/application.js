import { supportsUpdates } from "./updates.js";
import { createPdfPrinter, texBin } from "./latex.js";
import { historyTime } from "../core/history.js";
import {
  LOCAL_HISTORY_PLUGIN_ID,
  isCorePluginEnabled,
} from "../core/corePlugins.js";
import {
  loadLocalState,
  readJsonFileStatus,
  updateCorePluginState,
} from "./localState.js";
// The main process is the only authority for vault roots, dialogs and writes.
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  Menu,
  protocol,
  net,
} from "electron";
import {
  importDocument,
  copyDocument,
  diskName,
  readSource,
} from "../core/document.js";
import { migrateFolder, exportFolder } from "./native.js";
import {
  listVaultSummaries,
  createVaultFolder,
  renameVaultFolder,
  removeVaultEntry,
} from "./vaults.js";
import { Worker } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { watch } from "chokidar";
import updater from "electron-updater";
import {
  atomic,
  read,
  readDocumentFile,
  safe,
  digest,
  firstAttachment,
  usesNativeFile,
  save,
  separate,
  renameInPlace,
  renameWithHistory,
} from "./files.js";
import { setField } from "./frontmatter.js";
import { fileURLToPath } from "node:url";

const base = app.getPath("userData");
const localFile = path.join(base, "local.json");
// Use a stable, secure origin for local renderer state and bundled resources.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "spark",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);
const page = new URL("spark://app/index.html");
const distribution = new URL("../../dist/", import.meta.url);
let local = await loadLocalState(base);
let window, worker, profileWatcher, root, history;
let pickedVault, pickedParent, lastImportDestination;
let native = false;
let closing = false;
let updateReady = false;
let snapshot = { entries: [], edges: [] };
const canAutoUpdate = supportsUpdates(
  app.isPackaged,
  process.platform,
  process.env.APPIMAGE,
);
const requests = new Map();
const persist = () => atomic(localFile, JSON.stringify(local));
const profileFile = () => path.join(local.profile || base, "preferences.json");
async function preferences() {
  const result = await readJsonFileStatus(profileFile());
  return result.status === "ok" ? result.data : {};
}
function send(event, data) {
  if (window && !window.isDestroyed()) {
    window.webContents.send("event", { event, data });
  }
}
function state() {
  return {
    root,
    native,
    version: app.getVersion(),
    canAutoUpdate,
    id: local.vaults[root],
    vaults: Object.keys(local.vaults),
    profile: local.profile,
    layout: local.layouts[root],
    plugins: local.plugins,
    corePlugins: { ...(local.corePlugins ?? {}) },
    snapshot,
  };
}
async function stateWithVaults() {
  return {
    ...state(),
    vaultItems: await listVaultSummaries(local),
  };
}
let compilePdf = createPdfPrinter();
async function releaseActiveVault() {
  compilePdf = createPdfPrinter();
  if (worker) {
    await worker.terminate();
    worker = undefined;
  }
  for (const request of requests.values()) {
    request.reject(Error("Vault changed"));
  }
  requests.clear();
  root = undefined;
  native = false;
  history = undefined;
  snapshot = { entries: [], edges: [] };
}
async function detectNativeDirectory(folder) {
  if (local.native?.[folder]) {
    return true;
  }
  if (
    !Object.hasOwn(local.vaults, folder) &&
    (await fs.readdir(folder)).length === 0
  ) {
    return true;
  }
  for await (const file of fs.glob("**/*.[mM][dD].spark", {
    cwd: folder,
  })) {
    if ((await fs.lstat(await safe(folder, file))).isFile()) {
      return true;
    }
  }
  return false;
}
async function selectVault(folder) {
  const selected = await fs.realpath(folder);
  if (!separate(selected, local.profile) || !separate(selected, base)) {
    throw Error("Choose a vault separate from settings");
  }
  // Detect format before closing the current vault, including on a second device.
  const isNative = await detectNativeDirectory(selected);
  await releaseActiveVault();
  root = selected;
  native = isNative;
  if (native) {
    local.native ??= {};
    local.native[root] = true;
  }
  local.last = root;
  local.vaults[root] ??= randomUUID();
  local.opened ??= {};
  local.opened[root] = Date.now();
  await persist();
  history = path.join(base, "history", digest(root));
  snapshot = { entries: [], edges: [] };
  worker = new Worker(new URL("./indexer.js", import.meta.url), {
    workerData: {
      root,
      native,
      database: path.join(base, digest(root) + ".sqlite"),
    },
  });
  worker.on("error", (error) => send("warning", error.message));
  worker.on("message", (message) => {
    if (message.id) {
      const request = requests.get(message.id);
      if (message.error) {
        request?.reject(Error(message.error));
      } else {
        request?.resolve({ hits: message.hits, truncated: message.truncated });
      }
      requests.delete(message.id);
    } else if (message.warning) {
      send("warning", message.warning);
    } else {
      snapshot = message;
      send("snapshot", snapshot);
    }
  });
  return stateWithVaults();
}
async function folderDialog(title) {
  const result = await dialog.showOpenDialog(window, {
    title,
    properties: ["openDirectory", "createDirectory"],
  });
  if (!result.canceled) {
    return fs.realpath(result.filePaths[0]);
  }
}
function prepareSpelling(prefs) {
  if (!prefs.spellcheck || process.platform === "darwin") {
    return;
  }
  const session = window.webContents.session;
  const enabled = session.getSpellCheckerLanguages();
  const additional = session.availableSpellCheckerLanguages.filter(
    (language) =>
      (language === "en-US" || /^fa(?:-|$)/.test(language)) &&
      !enabled.includes(language),
  );
  if (additional.length) {
    session.setSpellCheckerLanguages([...enabled, ...additional]);
  }
}
async function observeProfile() {
  await profileWatcher?.close();
  profileWatcher = watch(profileFile(), {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 250 },
  });
  profileWatcher.on("error", (error) => send("warning", error.message));
  profileWatcher.on("all", async (event) => {
    if (event === "unlink") {
      return;
    }
    try {
      const prefs = await preferences();
      prepareSpelling(prefs);
      send("preferences", prefs);
    } catch (error) {
      send("warning", error.message);
    }
  });
}
async function note(name) {
  if (!/\.md$/i.test(name)) {
    throw Error("Expected Markdown");
  }
  const vault = root;
  const isNative = await usesNativeFile(vault, name, native);
  const { raw, text, nativeDocument, modifiedAt } = await readDocumentFile(
    await safe(vault, diskName(name, isNative)),
    isNative,
  );
  return {
    vault,
    name,
    text,
    nativeDocument,
    modifiedAt,
    revision: raw === null ? null : digest(raw),
  };
}
async function createFile(name, bytes) {
  const file = await safe(root, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes, { flag: "wx" });
  return name;
}
const options = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
};
async function print(layout) {
  const root = app.isPackaged ? process.resourcesPath : app.getAppPath();
  const tex = path.join(root, app.isPackaged ? "texlive" : "vendor/texlive");
  const fonts = path.join(
    root,
    app.isPackaged ? "fonts" : "src/renderer/fonts",
  );
  const bin =
    app.isPackaged || (await fs.stat(tex).catch(() => false))
      ? await texBin(tex)
      : undefined;
  return compilePdf(layout, fonts, bin);
}
const actions = {
  async init() {
    const prefs = await preferences();
    prepareSpelling(prefs);
    if (prefs.uiZoom) {
      window.webContents.setZoomFactor(
        Math.min(1.4, Math.max(0.8, Number(prefs.uiZoom) / 100)),
      );
    }
    return { ...(await stateWithVaults()), preferences: prefs };
  },
  async listVaults() {
    return {
      vaults: Object.keys(local.vaults),
      vaultItems: await listVaultSummaries(local),
    };
  },
  async closeVault() {
    await releaseActiveVault();
    delete local.last;
    await persist();
    return stateWithVaults();
  },
  async pickParent() {
    pickedParent = await folderDialog("Choose folder for new vault");
    return pickedParent;
  },
  async createVault(request) {
    const { name, parent: chosenParent } = request ?? {};
    let parent = chosenParent;
    if (parent) {
      if (parent !== pickedParent) {
        throw Error("Choose a folder first");
      }
    } else {
      parent = await folderDialog("Choose folder for new vault");
      if (!parent) {
        return;
      }
    }
    pickedParent = undefined;
    const folder = await createVaultFolder(parent, name, {
      base,
      profile: local.profile,
      local,
    });
    return selectVault(folder);
  },
  async renameVault(request) {
    const { path: vaultPath, name } = request ?? {};
    if (!vaultPath || vaultPath === root) {
      throw Error("Close this vault before renaming it");
    }
    const renamed = await renameVaultFolder(vaultPath, name, {
      base,
      profile: local.profile,
      local,
    });
    await persist();
    return { ...renamed, ...(await stateWithVaults()) };
  },
  async deleteVault(request) {
    const { path: vaultPath, mode } = request ?? {};
    if (!vaultPath || vaultPath === root) {
      throw Error("Close this vault before removing it");
    }
    await removeVaultEntry(vaultPath, mode, {
      base,
      local,
      trashItem: (target) => shell.trashItem(target),
    });
    await persist();
    return stateWithVaults();
  },
  async revealVault(vaultPath) {
    if (
      !vaultPath ||
      (!Object.hasOwn(local.vaults, vaultPath) &&
        vaultPath !== lastImportDestination)
    ) {
      throw Error("Unknown vault");
    }
    const error = await shell.openPath(vaultPath);
    if (error) {
      throw Error(error);
    }
  },
  async importMarkdown() {
    if (!native) {
      throw Error("Import this Markdown vault before editing");
    }
    const picker = await dialog.showOpenDialog(window, {
      properties: ["openFile"],
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (picker.canceled) {
      return;
    }
    const source = picker.filePaths[0];
    const name = path.basename(source);
    if (!/\.md$/i.test(name)) {
      throw Error("Expected Markdown");
    }
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(await fs.readFile(source));
    if (native && !(await usesNativeFile(root, name, native))) {
      throw Error("A Markdown note with this name already exists");
    }
    await createFile(diskName(name, native), importDocument(text));
    return name;
  },
  async exportVault(vault) {
    if (!native || root !== vault) {
      throw Error("Vault changed");
    }
    const parent = await folderDialog();
    if (!parent || root !== vault) {
      return;
    }
    if (
      [base, local.profile].some(
        (folder) =>
          folder && (folder === parent || parent.startsWith(folder + "/")),
      )
    ) {
      throw Error("Choose a destination outside app data");
    }
    return exportFolder(vault, parent);
  },
  async migrateVault(request) {
    const failedReport = (source, destination, reason) => ({
      ok: false,
      report: {
        source: source ?? "",
        destination: destination ?? "",
        status: "failed",
        converted: [],
        copied: [],
        folders: 0,
        warnings: [],
        errors: [{ file: "", reason }],
      },
    });
    const requestedSource =
      typeof request === "string" ? request : request?.source;
    let source;
    if (requestedSource) {
      if (
        requestedSource !== root &&
        !Object.hasOwn(local.vaults, requestedSource)
      ) {
        throw Error("Unknown vault");
      }
      source = await fs.realpath(requestedSource);
    } else {
      source = await folderDialog("Select Markdown vault to import");
      if (!source) {
        return;
      }
    }
    if (!separate(source, base) || !separate(source, local.profile)) {
      return failedReport(
        source,
        "",
        "Choose a source vault separate from settings",
      );
    }
    if (await detectNativeDirectory(source)) {
      return failedReport(
        source,
        "",
        "This folder is already a Spark vault or empty",
      );
    }
    const destination = await folderDialog(
      "Choose an empty destination folder for the Spark vault",
    );
    if (!destination) {
      return;
    }
    if (!separate(destination, base)) {
      return failedReport(
        source,
        destination,
        "Choose a destination outside app data",
      );
    }
    if (!separate(destination, local.profile)) {
      return failedReport(
        source,
        destination,
        "Choose a destination outside the profile",
      );
    }
    if (!separate(source, destination)) {
      return failedReport(
        source,
        destination,
        "Choose a destination outside the source vault",
      );
    }
    if ((await fs.readdir(destination)).length > 0) {
      return failedReport(
        source,
        destination,
        "Choose an empty destination folder",
      );
    }
    const choice = await dialog.showMessageBox(window, {
      message: "Create Spark vault in this folder?",
      detail:
        destination +
        "\n\nCopies notes, attachments, and available history, layout, bookmarks, comments, study and PDF data from this installation. The original folder stays unchanged.",
      buttons: ["Cancel", "Create copy"],
      cancelId: 0,
      defaultId: 1,
    });
    if (choice.response !== 1) {
      return;
    }
    const unresolved = [];
    const report = {};
    let convertedDestination;
    try {
      convertedDestination = await migrateFolder(
        source,
        destination,
        unresolved,
        report,
      );
    } catch (error) {
      return {
        ok: false,
        report: error.report ?? {
          source,
          destination,
          status: "failed",
          converted: [],
          copied: [],
          folders: 0,
          warnings: [],
          errors: [{ file: "", reason: error.message || String(error) }],
        },
      };
    }

    const id = randomUUID();
    const oldId = local.vaults[source];
    const prefs = await preferences();
    const patch = {};
    let copiedBookmarks = false;
    if (oldId) {
      for (const prefix of ["marks-", "bookmark-layout-"]) {
        const key = prefix + oldId;
        if (Object.hasOwn(prefs, key)) {
          patch[prefix + id] = prefs[key];
          copiedBookmarks = true;
        }
      }
    }
    const sourceHistory = path.join(base, "history", digest(source));
    const targetHistory = path.join(
      base,
      "history",
      digest(convertedDestination),
    );
    let copiedHistory = false;
    if (
      await fs.stat(sourceHistory).catch((error) => {
        if (error.code !== "ENOENT") {
          throw error;
        }
      })
    ) {
      await fs.cp(sourceHistory, targetHistory, {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
      copiedHistory = true;
    }
    let copiedLayout = false;
    local.native ??= {};
    local.native[convertedDestination] = true;
    local.vaults[convertedDestination] = id;
    local.opened ??= {};
    local.opened[convertedDestination] = Date.now();
    if (local.layouts[source]) {
      local.layouts[convertedDestination] = local.layouts[source];
      copiedLayout = true;
    }
    lastImportDestination = convertedDestination;
    await persist();
    if (Object.keys(patch).length > 0) {
      await actions.preferences(patch);
    }
    report.metadata = {
      history: copiedHistory,
      bookmarks: copiedBookmarks,
      layout: copiedLayout,
    };
    const summary = await stateWithVaults();
    return {
      ok: true,
      destination: convertedDestination,
      source,
      id,
      oldId,
      patch,
      report,
      vaults: summary.vaults,
      vaultItems: summary.vaultItems,
    };
  },
  async pickVault() {
    pickedVault = await folderDialog();
    return pickedVault;
  },
  async vault(name) {
    if (!name || (name !== pickedVault && !Object.hasOwn(local.vaults, name))) {
      throw Error("Unknown vault");
    }
    pickedVault = undefined;
    if (name === root) {
      return stateWithVaults();
    }
    return selectVault(name);
  },
  async profile() {
    const folder = await folderDialog();
    if (!folder) {
      return;
    }
    if (Object.keys(local.vaults).some((vault) => !separate(folder, vault))) {
      throw Error("Keep profile outside vaults");
    }
    const previous = await preferences();
    const candidate = await safe(folder, "preferences.json");
    const contents = await read(candidate);
    if (contents === null) {
      if (
        local.historyMigrationProfile &&
        path.resolve(folder) === path.resolve(local.historyMigrationProfile)
      ) {
        throw Error(
          "Preferences are unavailable. Restore the profile before selecting it.",
        );
      }
      await atomic(candidate, JSON.stringify(previous));
    } else {
      const next = JSON.parse(contents);
      if (!next || typeof next !== "object" || Array.isArray(next)) {
        throw Error("Invalid preferences");
      }
    }
    await atomic(localFile, JSON.stringify({ ...local, profile: folder }));
    local.profile = folder;
    await observeProfile();
    return actions.init();
  },
  async bind(id) {
    if (!/^[a-f0-9-]{36}$/.test(id)) {
      throw Error("Invalid shared ID");
    }
    local.vaults[root] = id;
    await persist();
    return id;
  },
  async preferences(patch) {
    const file = profileFile();
    const result = await readJsonFileStatus(file);
    const pendingProfile = local.historyMigrationProfile;
    if (
      result.status === "invalid" ||
      result.status === "unreadable" ||
      (result.status === "missing" &&
        pendingProfile &&
        path.resolve(pendingProfile) === path.resolve(path.dirname(file)))
    ) {
      throw Error(
        "Preferences are unavailable. Restore the profile before changing settings.",
      );
    }
    const updated = { ...result.data, ...patch };
    await atomic(file, JSON.stringify(updated, null, 2));
    if (patch.uiZoom) {
      window.webContents.setZoomFactor(
        Math.min(1.4, Math.max(0.8, Number(patch.uiZoom) / 100)),
      );
    }
    prepareSpelling(updated);
    return updated;
  },
  async layout(layout) {
    local.layouts[root] = layout;
    await persist();
  },
  search(options) {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      requests.set(id, { resolve, reject });
      worker.postMessage({ id, options });
    });
  },
  note,
  async save(change) {
    if (!native) {
      throw Error("Import this Markdown vault before editing");
    }
    if (change.vault !== root) {
      throw Error("Vault changed");
    }
    if (!(await usesNativeFile(root, change.name, true))) {
      throw Error("Import this Markdown note before editing");
    }
    return save(
      root,
      history,
      change,
      isCorePluginEnabled(local.corePlugins, LOCAL_HISTORY_PLUGIN_ID),
      native,
    );
  },
  async history({ name, version, structured = false, timeline = false }) {
    if (!isCorePluginEnabled(local.corePlugins, LOCAL_HISTORY_PLUGIN_ID)) {
      throw Error("Local history is disabled");
    }
    if (!history) {
      throw Error("No active vault");
    }
    const folder = path.join(history, digest(name));
    if (version) {
      const raw = await read(await safe(folder, version));
      const nativeVersion =
        version.endsWith(".md.spark") || version.endsWith(".after");
      const text = readSource(raw, nativeVersion);
      if (structured) {
        return { text, model: nativeVersion ? JSON.parse(raw) : null };
      }
      return text;
    }
    const files = await fs.readdir(folder).catch((error) => {
      if (error.code === "ENOENT") {
        return [];
      }
      throw error;
    });
    const versions = files
      .filter((file) => /\.md(?:\.spark)?$/i.test(file))
      .sort(
        (a, b) =>
          (historyTime(b) ?? 0) - (historyTime(a) ?? 0) || b.localeCompare(a),
      );
    if (!timeline) {
      return versions;
    }
    const paired = new Map();
    for (const file of files) {
      const match = /^(.+\.md\.spark)\.(?:(\d+)-(\d+)|unknown)\.after$/.exec(
        file,
      );
      if (match) {
        paired.set(match[1], {
          after: file,
          added: match[2],
          removed: match[3],
        });
      }
    }
    return versions.map((file) => ({ file, ...paired.get(file) }));
  },
  async fields({ vault, name, key, value, revision }) {
    if (vault !== root) {
      throw Error("Vault changed");
    }
    if (!key || ["__proto__", "constructor", "prototype"].includes(key)) {
      throw Error("Invalid field");
    }
    const original = await note(name);
    if (original.revision !== revision || original.text === null) {
      return { conflict: true };
    }
    const text = setField(original.text, key, value);
    return actions.save({ ...original, text });
  },
  async file({ op, name, target, initial = "" }) {
    if (!native) {
      throw Error("Import this Markdown vault before editing");
    }
    if (op === "reveal" && name === "" && root) {
      const error = await shell.openPath(root);
      if (error) {
        throw Error(error);
      }
      return;
    }
    const logical = name;
    const nativeNote = await usesNativeFile(root, name, native);
    if (
      !nativeNote &&
      /\.md$/i.test(name) &&
      op !== "mkdir" &&
      op !== "reveal" &&
      !(await fs.lstat(await safe(root, name)).catch(() => null))?.isDirectory()
    ) {
      throw Error("Import this Markdown note before editing");
    }
    if (nativeNote && op !== "mkdir") {
      name = diskName(name, true);
      if (target) {
        target = diskName(target, true);
      }
    }
    const syncIndexer = (items) => {
      if (worker) {
        worker.postMessage({ sync: items });
      }
    };
    const file = await safe(root, name);
    if (op === "mkdir") {
      await fs.mkdir(file, { recursive: true });
      syncIndexer([{ event: "addDir", name }]);
      return;
    }
    if (op === "create") {
      const value = typeof initial === "string" ? initial : "";
      await createFile(name, nativeNote ? importDocument(value) : value);
      syncIndexer([{ event: "add", name }]);
      return logical;
    }
    if (op === "trash") {
      const wasDir = (await fs.lstat(file).catch(() => null))?.isDirectory();
      await shell.trashItem(file);
      if (!wasDir) {
        syncIndexer([{ event: "unlink", name }]);
      }
      return;
    }
    if (op === "reveal") {
      return shell.showItemInFolder(file);
    }
    if (op === "copy") {
      const destination = await safe(root, target);
      if (nativeNote) {
        await createFile(target, copyDocument(await read(file)));
        syncIndexer([{ event: "add", name: target }]);
        return target;
      }
      await fs.cp(file, destination, {
        recursive: true,
        force: false,
        errorOnExist: true,
      });
      if ((await fs.lstat(destination).catch(() => null))?.isFile()) {
        syncIndexer([{ event: "add", name: target }]);
      }
      return;
    }
    if (op === "rename") {
      await renameInPlace(root, history, name, target);
      const destination = await safe(root, target);
      if ((await fs.lstat(destination).catch(() => null))?.isFile()) {
        syncIndexer([
          { event: "unlink", name },
          { event: "add", name: target },
        ]);
      }
      return;
    }
    if (op === "move") {
      if (
        typeof target !== "string" ||
        path.posix.basename(name) !== path.posix.basename(target)
      ) {
        throw Error("Move requires the original file or folder name");
      }
      await renameWithHistory(root, history, name, target);
      const destination = await safe(root, target);
      if ((await fs.lstat(destination).catch(() => null))?.isFile()) {
        syncIndexer([
          { event: "unlink", name },
          { event: "add", name: target },
        ]);
      }
      return;
    }
  },
  async asset(name) {
    if (Array.isArray(name)) {
      return firstAttachment(root, name);
    }
    const file = await safe(root, name);
    return fs.readFile(file);
  },
  async attach({ name, bytes }) {
    if (!native) {
      throw Error("Import this Markdown vault before editing");
    }
    return createFile(name, Buffer.from(bytes));
  },
  async external(url) {
    if (/^https?:\/\//i.test(url)) {
      await shell.openExternal(new URL(url).href);
    }
  },
  print,
  async export({ note, files }) {
    const extensions = new Set(["pdf", "html", "docx", "md"]);
    if (
      typeof note !== "string" ||
      !/\.md$/i.test(note) ||
      !Array.isArray(files) ||
      !files.length ||
      files.some(
        ({ extension, bytes }) =>
          !extensions.has(extension) || !(bytes instanceof Uint8Array),
      ) ||
      new Set(files.map(({ extension }) => extension)).size !== files.length
    ) {
      throw Error("Invalid export files");
    }
    const vault = root;
    const prefs = await preferences();
    const stem = path.basename(note).replace(/\.md$/i, "") || "Note";
    let folder;
    if (prefs.exportFolder === "root") {
      folder = vault;
    }
    if (prefs.exportFolder === "note") {
      folder = path.dirname(await safe(vault, note));
    }
    const written = [];
    const failed = [];
    if (files.length === 1) {
      const [{ extension, bytes }] = files;
      const filename = stem + "." + extension;
      const result = await dialog.showSaveDialog(window, {
        defaultPath: folder ? path.join(folder, filename) : filename,
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      });
      if (result.canceled) {
        return { canceled: true, written, failed };
      }
      const suffix = path.extname(result.filePath);
      if (suffix && suffix.toLowerCase() !== "." + extension) {
        throw Error("Choose a ." + extension + " file");
      }
      const output = suffix
        ? result.filePath
        : result.filePath + "." + extension;
      if (extension === "md" && output === path.join(vault, note)) {
        throw Error("Choose a separate Markdown copy");
      }
      await atomic(output, bytes);
      written.push(output);
    } else {
      const result = await dialog.showOpenDialog(window, {
        defaultPath: folder,
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled) {
        return { canceled: true, written, failed };
      }
      const destination = await fs.realpath(result.filePaths[0]);
      for (const { extension, bytes } of files) {
        const filename = stem + "." + extension;
        try {
          const output = await safe(destination, filename);
          const checkCollision = async () =>
            (await fs.lstat(output).catch((error) => {
              if (error.code !== "ENOENT") {
                throw error;
              }
              return null;
            })) && "exists";
          const conflict = await atomic(output, bytes, checkCollision, true);
          if (conflict) {
            failed.push({ filename, reason: conflict });
          } else {
            written.push(output);
          }
        } catch (error) {
          failed.push({ filename, reason: error.message });
        }
      }
    }
    if (prefs.openAfterExport) {
      await Promise.all(written.map((file) => shell.openPath(file)));
    }
    return { canceled: false, written, failed };
  },
  async pluginStorage({ id, value }) {
    if (!Object.hasOwn(local.plugins, id) || !local.plugins[id].enabled) {
      throw Error("Plugin disabled");
    }
    const file = path.join(base, "plugin-data", digest(id) + ".json");
    if (value === undefined) {
      return JSON.parse((await read(file)) ?? "null");
    }
    await atomic(file, JSON.stringify(value));
  },
  async plugin({ op, id }) {
    if (op === "install" || op === "bundle") {
      let manifest;
      let code;
      if (op === "bundle") {
        const picker = await dialog.showOpenDialog(window, {
          properties: ["openFile"],
          filters: [{ name: "Spark plugin", extensions: ["spark-plugin"] }],
        });
        if (picker.canceled) {
          return local.plugins;
        }
        const bundle = JSON.parse(await read(picker.filePaths[0]));
        manifest = bundle.manifest;
        code = bundle.code;
      } else {
        const folder = await folderDialog();
        if (!folder) {
          return local.plugins;
        }
        manifest = JSON.parse(await read(await safe(folder, "manifest.json")));
        code = await read(await safe(folder, manifest.main));
      }
      if (
        !/^[a-z][a-z0-9-]{1,60}$/.test(manifest.id) ||
        manifest.api !== 1 ||
        !Array.isArray(manifest.permissions) ||
        !manifest.permissions.every((permission) =>
          ["read", "edit"].includes(permission),
        )
      ) {
        throw Error("Invalid plugin manifest");
      }
      if (typeof code !== "string" || !code) {
        throw Error("Missing plugin entry");
      }
      local.plugins[manifest.id] = { manifest, code, enabled: false };
    } else if (op === "remove") {
      delete local.plugins[id];
    } else if (Object.hasOwn(local.plugins, id)) {
      const plugin = local.plugins[id];
      if (!plugin.enabled) {
        const result = await dialog.showMessageBox(window, {
          message: "Enable " + id + "?",
          detail: "Permissions: " + plugin.manifest.permissions.join(", "),
          buttons: ["Cancel", "Enable"],
        });
        if (result.response !== 1) {
          return local.plugins;
        }
      }
      plugin.enabled = !plugin.enabled;
    }
    await persist();
    return local.plugins;
  },
  async corePlugin({ id, enabled } = {}) {
    const updated = await updateCorePluginState(local, id, enabled, (next) =>
      atomic(localFile, JSON.stringify(next)),
    );
    send("corePlugins", updated);
    return updated;
  },
  async update(action) {
    if (action === "install") {
      if (!updateReady) {
        throw Error("Download an update first");
      }
      closing = true;
      updater.autoUpdater.quitAndInstall();
      return;
    }
    if (!canAutoUpdate) {
      throw Error("Updates require a supported installed build");
    }
    if (action === "download") {
      await updater.autoUpdater.downloadUpdate();
      return;
    }
    await updater.autoUpdater.checkForUpdates();
  },
  close() {
    closing = true;
    window.close();
  },
};
// Serialize writes so two requests cannot both pass the same revision check.
let queue = Promise.resolve();
ipcMain.handle("spark", (event, method, data) => {
  if (
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    !Object.hasOwn(actions, method)
  ) {
    throw Error("Invalid request");
  }
  if (
    [
      "init",
      "listVaults",
      "revealVault",
      "note",
      "asset",
      "search",
      "history",
      "print",
      "external",
      "export",
    ].includes(method)
  ) {
    return actions[method](data);
  }
  const operation = queue.then(() => actions[method](data));
  queue = operation.catch(() => {});
  return operation;
});
app
  .whenReady()
  .then(async () => {
    protocol.handle("spark", (request) => {
      const url = new URL(request.url);
      if (
        url.host !== "app" ||
        !/^\/(?:index\.html|pdfjs\/(?:cmaps|standard_fonts)\/[a-zA-Z0-9._-]+|assets\/[a-zA-Z0-9._-]+)$/.test(
          url.pathname,
        )
      ) {
        return new Response("Not found", { status: 404 });
      }
      return net.fetch(new URL(url.pathname.slice(1), distribution).href);
    });
    Menu.setApplicationMenu(null);
    window = new BrowserWindow({
      width: 1380,
      height: 890,
      minWidth: 820,
      minHeight: 520,
      backgroundColor: "#17191f",
      icon: fileURLToPath(new URL("../../resources/icon.png", import.meta.url)),
      webPreferences: {
        ...options,
        preload: fileURLToPath(
          new URL("../preload/bridge.cjs", import.meta.url),
        ),
      },
    });
    const session = window.webContents.session;
    session.on("spellcheck-dictionary-initialized", () =>
      send("spelling-ready"),
    );
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.on("close", (event) => {
      if (!closing) {
        event.preventDefault();
        send("closing");
      }
    });
    app.on("window-all-closed", () => app.quit());
    const startupPrefs = await preferences();
    if (local.last && !startupPrefs.startOnVaultHub) {
      await selectVault(local.last).catch(() => {
        root = undefined;
      });
    }
    await observeProfile();
    updater.autoUpdater.autoDownload = false;
    updater.autoUpdater.on("update-downloaded", () => {
      updateReady = true;
    });
    for (const event of [
      "update-available",
      "update-not-available",
      "update-downloaded",
      "error",
    ]) {
      updater.autoUpdater.on(event, (info) =>
        send("update", event + " " + (info?.message ?? info?.version ?? "")),
      );
    }
    await window.loadURL(page.href);
    if (canAutoUpdate && (await preferences()).automatic) {
      updater.autoUpdater.autoDownload = true;
      actions.update("check").catch((error) => send("warning", error.message));
    }
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
