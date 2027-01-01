import { api, ask, edit, flush, get, openNote, t } from "./store";

// Always work against the current buffer, including unsaved edits. Exclusive
// creation and the normal revision check protect concurrent external changes.
export async function dailyNote(capture = false) {
  const { preferences: prefs, root } = get();
  const now = new Date();
  const date = now.toLocaleDateString("sv-SE");
  const [year, month, day] = date.split("-");
  const title = (prefs.dailyFormat || "YYYY-MM-DD")
    .replaceAll("YYYY", year)
    .replaceAll("MM", month)
    .replaceAll("DD", day);
  const time = now.toTimeString().slice(0, 5);
  const folder = prefs.dailyFolder ?? "Daily";
  const custom = capture && prefs.captureTarget;
  let name = custom || [folder, title].filter(Boolean).join("/");
  if (!/\.md$/i.test(name)) {
    name += ".md";
  }
  const value = capture ? await ask(t("Quick capture", "ثبت سریع")) : "";
  if (capture && !value) {
    return;
  }
  function expand(text: string) {
    return text
      .replaceAll("{{date}}", date)
      .replaceAll("{{time}}", time)
      .replaceAll("{{title}}", title);
  }
  if (get().root !== root) {
    return;
  }
  const existing = await api.note(name);
  if (existing.text === null) {
    let initial = "";
    if (!custom && prefs.dailyTemplate) {
      const template = await api.note(prefs.dailyTemplate);
      if (template.text === null) {
        throw Error("Template not found");
      }
      initial = expand(template.text);
    }
    if (get().root !== root) {
      return;
    }
    await api.file({ op: "create", name, initial });
  }
  if (get().root !== root) {
    return;
  }
  await openNote(name);
  if (!capture || get().root !== root) {
    return;
  }
  const note = get().notes.get(name);
  if (note.mode === "Read-only" || note.conflict) {
    throw Error("Cannot capture into a locked note");
  }
  const format = prefs.captureFormat || "- {{time}} {{text}}";
  let line = expand(format);
  if (!line.includes("{{text}}")) {
    line += " {{text}}";
  }
  line = line.replaceAll("{{text}}", () => value);
  const separator = note.text && !note.text.endsWith("\n") ? "\n" : "";
  const editor = (await import("../editor/Editor")).editors.get(name);
  if (editor) {
    const { appendCapture } = await import("../editor/blocks/commands");
    appendCapture(editor, line);
  } else {
    note.generation = (note.generation ?? 0) + 1;
    edit(note, note.text + separator + line + "\n");
  }
  await flush(note);
}
