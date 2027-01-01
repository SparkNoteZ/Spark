// Keep channels private. The main process also checks the sender and method.
const { contextBridge, ipcRenderer, webFrame } = require("electron");
const bridge = {
  isWordMisspelled(word) {
    return (
      typeof word === "string" &&
      word.length <= 80 &&
      webFrame.isWordMisspelled(word)
    );
  },
  spellingSuggestions(word) {
    return typeof word === "string" && word.length <= 80
      ? webFrame.getWordSuggestions(word)
      : [];
  },
  listen(callback) {
    const listener = (_, message) => callback(message);
    ipcRenderer.on("event", listener);
    return () => ipcRenderer.removeListener("event", listener);
  },
};
for (const name of "init listVaults closeVault pickParent createVault renameVault deleteVault revealVault exportVault migrateVault importMarkdown pickVault vault profile bind preferences layout search note save history fields file asset attach external print export plugin corePlugin pluginStorage update close".split(
  " ",
)) {
  bridge[name] = (data) => ipcRenderer.invoke("spark", name, data);
}
contextBridge.exposeInMainWorld("spark", bridge);
