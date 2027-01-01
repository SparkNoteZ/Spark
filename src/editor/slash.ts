import type { EditorView } from "@codemirror/view";
import { anchored } from "./popover";
import { localize } from "../renderer/i18n";
import { t } from "../renderer/store";

const icons = {
  Paragraph: "¶",
  Heading: "H₁",
  "Heading 2": "H₂",
  "Heading 3": "H₃",
  List: "•",
  "Numbered list": "1.",
  Task: "☑",
  Quote: "❝",
  Callout: "ⓘ",
  Table: "▦",
  Divider: "―",
  Diagram: "⑂",
  Database: "▤",
  Columns: "◫",
  Gallery: "▧",
  Panel: "▣",
  "Vault query": "⌕",
  Formula: "∑",
  "Inline formula": "√",
  "Image / file": "▧",
  Embed: "↳",
  Code: "</>",
  Footnote: "¹",
  Date: "◷",
};
const hints = {
  Table: "3×4",
  Code: "python",
  Heading: "1–6",
  Callout: "warning",
  Embed: "…",
};
const shortcuts = {
  h1: "Heading",
  h2: "Heading 2",
  h3: "Heading 3",
  bullet: "List",
  numbered: "Numbered list",
  todo: "Task",
  math: "Formula",
  latex: "Formula",
  inline: "Inline formula",
  image: "Image / file",
  query: "Vault query",
};
type Choice = { name: string; argument: string };

// Search lives inside the popover. Canceling never writes a slash or query
// into the Markdown and the original selection stays intact.
export function slashMenu(
  view: EditorView,
  commands: string[],
  files?: string[],
): Promise<Choice | null> {
  return new Promise((resolve) => {
    const { panel, position, close, original } = anchored(
      view,
      view.state.selection.main.head,
      "slash-menu",
      () => resolve(null),
    );
    const doc = panel.ownerDocument;
    const search = doc.createElement("input");
    search.placeholder = files
      ? t("Find a file", "یافتن فایل")
      : t("Search blocks", "جستجوی بلوک");
    search.setAttribute("aria-label", search.placeholder);
    const list = doc.createElement("div");
    list.className = "slash-results";
    list.setAttribute("role", "listbox");
    const header = doc.createElement("label");
    header.append("/", search);
    panel.append(header, list);
    let selected = 0;
    let results: HTMLButtonElement[] = [];
    function highlight(index: number) {
      if (!results.length) {
        return;
      }
      selected = (index + results.length) % results.length;
      results.forEach((item, i) =>
        item.setAttribute("aria-selected", String(i === selected)),
      );
      results[selected].scrollIntoView({ block: "nearest" });
    }
    function render() {
      const query = search.value.trimStart();
      const [first, ...rest] = query.split(/\s+/);
      const key = first.toLowerCase();
      const exact =
        (Object.hasOwn(shortcuts, key) ? shortcuts[key] : undefined) ??
        commands.find(
          (name) => name.toLowerCase() === key || localize(name) === first,
        );
      const argument = exact ? rest.join(" ") : "";
      results = [];
      list.replaceChildren();
      for (const name of files ?? commands) {
        const title = files ? name : localize(name);
        if (!files && exact && name !== exact) {
          continue;
        }
        if (
          (files || !exact) &&
          !(name + " " + title)
            .toLowerCase()
            .includes(query.toLowerCase().trim())
        ) {
          continue;
        }
        const item = doc.createElement("button");
        item.setAttribute("role", "option");
        const icon = doc.createElement("b");
        icon.textContent = files ? "↳" : (icons[name] ?? "+");
        const text = doc.createElement("span");
        text.textContent = title;
        const hint = doc.createElement("small");
        hint.textContent = files ? "" : argument || hints[name] || "";
        item.append(icon, text, hint);
        const index = results.length;
        item.onmousemove = () => {
          if (index !== selected) {
            highlight(index);
          }
        };
        item.onmousedown = (event) => event.preventDefault();
        item.onclick = () => {
          close();
          if (
            view.state.doc !== original ||
            !view.dom.isConnected ||
            view.state.readOnly
          ) {
            resolve(null);
            return;
          }
          view.focus();
          resolve({ name, argument });
        };
        list.append(item);
        results.push(item);
        if (results.length >= 80) {
          break;
        }
      }
      if (!results.length) {
        list.textContent = t("No matches", "موردی پیدا نشد");
      }
      position();
      highlight(0);
    }
    search.oninput = render;
    search.onkeydown = (event) => {
      event.stopPropagation();
      if (event.isComposing) {
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        highlight(selected + (event.key === "ArrowDown" ? 1 : -1));
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        results[selected]?.click();
      } else if (event.key === "Backspace" && !search.value) {
        event.preventDefault();
        close();
        view.focus();
        resolve(null);
      } else if (event.key === "/" && !search.value && !files) {
        event.preventDefault();
        close();
        view.focus();
        resolve({ name: "/", argument: "" });
      }
    };
    render();
    search.focus({ preventScroll: true });
  });
}
