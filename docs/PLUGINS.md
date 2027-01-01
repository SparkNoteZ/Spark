# Plugin SDK v1

Install the plugins/example folder from Settings, then enable Date stamp. Ctrl+K exposes its command. Installed code is copied into local application storage, shared by all vaults on that device. Disabling a plugin terminates its worker and unregisters its commands.

A folder supplies manifest.json and a single worker entry script. The manifest declares api 1, an id with lowercase letters, digits and hyphens, name, version, main and permissions. Review plugin code before installation. The worker runs without Node or direct DOM access. The SDK is injected before the entry script. Network access to remote origins is blocked by the application content policy.

| Method | Contract |
|---|---|
| spark.commands.register(name, handler) | Add a namespaced command to the palette |
| spark.events.on('active', handler) | Receive active path changes and return an unsubscribe function |
| spark.workspace.show(text) | Show plain text in a dockable panel |
| spark.vault.read(path) | Read relative Markdown asynchronously with read permission |
| spark.editor.insert(text) | Insert at the current selection with edit permission |
| spark.editor.registerBlock({name,source}) | Add a slash template with edit permission |
| spark.markdown.links(text) | Return a promise for parsed links |
| spark.markdown.registerFence({language,title,color}) | Decorate a fenced code block with a heading. Use the plugin id followed by a hyphen and the language as the fence tag |
| spark.settings.get() and .set(value) | Use the shared profile namespace |
| spark.storage.get() and .set(value) | Use device-local JSON data |

The message bridge uses method, value and an optional request ID. Replies echo the ID with a value or error. Keep payloads JSON-compatible. The host checks permissions independently of SDK helpers. Plugin code and grant decisions are never installed from shared preferences automatically.

For single-file distribution use a UTF-8 JSON object with the manifest under the manifest key and the worker script as a string under code. Save it with the .spark-plugin extension and use Install package. The same permission checks apply to both installation methods.

## Host-rendered object blocks

A worker with edit permission can register an independent block via the following declaration.

```js
spark.editor.registerObject({
  name: "decision",
  fields: ["Title", "Status"],
  actions: [{ label: "Approve", field: "Status", value: "Approved" }],
});
```

Spark namespaces the type with the installed plugin ID and adds a slash command. Each block keeps its own values. The host renders text fields and buttons. A button can set one declared field to a fixed text value. Definitions allow up to 32 unique field names and 16 actions. A missing plugin leaves a static display of saved values. Reopening with the plugin enabled restores the controls. The existing `registerBlock` API continues to insert source templates.
