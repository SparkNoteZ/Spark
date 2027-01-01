// The host injects this small API before the plugin's entry script in its own worker.
const spark = (() => {
  const pending = new Map();
  const handlers = new Map();
  function send(method, value) {
    postMessage({ method, value });
  }
  function request(method, value) {
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      postMessage({ method, value, request: id });
    });
  }
  function on(event, handler) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event).add(handler);
    return () => handlers.get(event).delete(handler);
  }
  addEventListener("message", ({ data }) => {
    if (data.request) {
      const callback = pending.get(data.request);
      pending.delete(data.request);
      if (data.error) callback?.reject(Error(data.error));
      else callback?.resolve(data.value);
      return;
    }
    for (const handler of handlers.get(data.event) ?? []) handler(data.value);
  });
  return Object.freeze({
    commands: {
      register(name, handler) {
        send("commands.register", name);
        on("command", (selected) => {
          if (selected === name) handler();
        });
      },
    },
    workspace: { show: (text) => send("workspace.show", text) },
    vault: { read: (path) => request("vault.read", path) },
    editor: {
      insert: (text) => send("editor.insert", text),
      registerObject: (definition) => send("editor.object", definition),
      registerBlock: (block) => send("editor.block", block),
    },
    markdown: {
      links: (text) => request("markdown.links", text),
      registerFence: (rule) => send("markdown.fence", rule),
    },
    events: { on },
    settings: {
      get: () => request("settings.get"),
      set: (value) => send("settings.set", value),
    },
    storage: {
      get: () => request("storage.get"),
      set: (value) => send("storage.set", value),
    },
  });
})();
