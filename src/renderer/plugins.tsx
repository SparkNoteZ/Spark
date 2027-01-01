import { fieldDefinition, objectSource } from "../core/objectBlocks.js";
import { links } from "../core/markdown.js";
import sdk from "../../packages/plugin-sdk/index.js?raw";
import { objectFields, customBlocks, customFences } from "../core/extensions";
import { useEffect } from "react";
import {
  api,
  active,
  panels,
  refresh,
  useShell,
  get,
  settings,
  notify,
} from "./store";
import { editors } from "../editor/Editor";

export const commands = new Map<string, () => void>();
const contents = new Map<string, string>();
// Worker messages are untrusted. Check the installed manifest, never claims in a message.
function launch(id: string, plugin: any) {
  const url = URL.createObjectURL(
    new Blob([sdk, "\n;\n", plugin.code], { type: "text/javascript" }),
  );
  const channel = new Worker(url);
  const registered: string[] = [];
  const fences: string[] = [];
  const objects: string[] = [];
  const blocks: string[] = [];
  const permissions = new Set(plugin.manifest.permissions);
  const storageKey = "plugin-" + id;
  channel.onerror = (event) => notify(event.message);
  channel.onmessage = async ({ data }) => {
    const { method, value, request } = data;
    function reply(value: any) {
      channel.postMessage({ request, value });
    }
    try {
      if (method === "editor.object" && permissions.has("edit")) {
        const data = fieldDefinition(id, value);
        const label = id + " · " + value.name;
        objects.push(data.type);
        blocks.push(label);
        objectFields.set(data.type, {
          fields: Object.keys(data.values),
          actions: value.actions ?? [],
        });
        customBlocks.set(label, objectSource(data));
      } else if (method === "editor.block" && permissions.has("edit")) {
        const label = id + " · " + String(value.name);
        blocks.push(label);
        customBlocks.set(label, String(value.source));
      } else if (
        method === "markdown.fence" &&
        /^[a-z0-9-]+$/.test(value.language)
      ) {
        const language = id + "-" + value.language;
        fences.push(language);
        customFences.set(language, {
          title: String(value.title),
          color: String(value.color),
        });
      } else if (method === "commands.register") {
        const label = id + " · " + String(value);
        commands.set(label, () =>
          channel.postMessage({ event: "command", value }),
        );
        registered.push(label);
      } else if (method === "workspace.show") {
        const key = "plugin:" + id;
        contents.set(key, String(value));
        panels.open(key);
        refresh();
      } else if (method === "vault.read" && permissions.has("read")) {
        reply((await api.note(value)).text);
      } else if (method === "editor.insert" && permissions.has("edit")) {
        const note = active();
        const view = editors.get(note?.name);
        if (!get().switching && view && note.mode !== "Read-only") {
          view.dispatch(view.state.tr.insertText(String(value)));
        }
      } else if (method === "storage.get") {
        reply(await api.pluginStorage({ id }));
      } else if (method === "storage.set") {
        await api.pluginStorage({ id, value });
      } else if (method === "settings.get") {
        reply(get().preferences[storageKey]);
      } else if (method === "settings.set") {
        await settings({ [storageKey]: value });
      } else if (method === "markdown.links") {
        reply(links(String(value)));
      } else if (request) {
        throw Error("Permission denied");
      }
    } catch (error) {
      channel.postMessage({ request, error: String(error) });
    }
  };
  let previous = "";
  const timer = setInterval(() => {
    if (previous === get().active) {
      return;
    }
    previous = get().active;
    channel.postMessage({ event: "active", value: previous });
  }, 350);
  return () => {
    clearInterval(timer);
    channel.terminate();
    URL.revokeObjectURL(url);
    objects.forEach((type) => objectFields.delete(type));
    blocks.forEach((label) => customBlocks.delete(label));
    fences.forEach((language) => customFences.delete(language));
    registered.forEach((label) => commands.delete(label));
  };
}
export function PluginHost() {
  const { plugins } = useShell();
  useEffect(() => {
    const stop = Object.entries(plugins)
      .filter(([, plugin]) => plugin.enabled)
      .map(([id, plugin]) => launch(id, plugin));
    return () => stop.forEach((dispose) => dispose());
  }, [plugins]);
  return null;
}
export function PluginPanel({ id }) {
  useShell();
  return <pre className="panel">{contents.get(id)}</pre>;
}
