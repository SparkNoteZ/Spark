import type { EditorView } from "prosemirror-view";
import { localize } from "../../renderer/i18n";
import { t } from "../../renderer/store";

type SlashItem = {
  name: string;
  group: "basic" | "layout" | "rich" | "advanced" | "plugin";
  icon: string;
  hint?: string;
  aliases?: string[];
  searchOnly?: boolean;
};

const standardItems: SlashItem[] = [
  { name: "Heading", group: "basic", icon: "H₁", aliases: ["h1"] },
  { name: "Heading 2", group: "basic", icon: "H₂", aliases: ["h2"] },
  { name: "Heading 3", group: "basic", icon: "H₃", aliases: ["h3"] },
  { name: "List", group: "basic", icon: "•", aliases: ["bullet", "ul"] },
  {
    name: "Numbered list",
    group: "basic",
    icon: "1.",
    aliases: ["ordered", "ol"],
  },
  { name: "Task", group: "basic", icon: "☑", aliases: ["todo", "check"] },
  { name: "Quote", group: "basic", icon: "❝", aliases: ["blockquote"] },
  { name: "Divider", group: "basic", icon: "―", aliases: ["hr", "line"] },

  {
    name: "Article title",
    group: "layout",
    icon: "T",
    aliases: ["title", "maketitle", "cover", "عنوان مقاله", "عنوان"],
  },
  {
    name: "Table of contents",
    group: "layout",
    icon: "≡",
    aliases: ["toc", "contents", "index", "فهرست مطالب", "فهرست"],
  },
  { name: "Table", group: "layout", icon: "▦", hint: "3×3", aliases: ["grid"] },
  { name: "Columns", group: "layout", icon: "◫", aliases: ["col", "layout"] },
  {
    name: "Callout",
    group: "layout",
    icon: "ⓘ",
    hint: "Note / Tip",
    aliases: ["note", "tip", "warning", "info", "alert"],
  },
  {
    name: "Panel",
    group: "layout",
    icon: "▣",
    aliases: ["box", "card"],
  },
  { name: "Gallery", group: "layout", icon: "▧", aliases: ["photos"] },

  {
    name: "Image / file",
    group: "rich",
    icon: "🖼",
    aliases: ["image", "photo", "file", "attachment"],
  },
  { name: "Code", group: "rich", icon: "</>", aliases: ["fence", "pre"] },
  {
    name: "Formula",
    group: "rich",
    icon: "∑",
    hint: "LaTeX",
    aliases: ["math", "latex", "equation"],
  },
  {
    name: "Inline formula",
    group: "rich",
    icon: "√",
    aliases: ["inline", "math"],
  },
  {
    name: "CircuitikZ",
    group: "rich",
    icon: "Ω",
    hint: "LaTeX",
    aliases: ["circuit", "tikz", "مدار"],
  },
  { name: "Footnote", group: "rich", icon: "¹", aliases: ["note", "ref"] },
  {
    name: "Diagram",
    group: "rich",
    icon: "⑂",
    hint: "Mermaid",
    aliases: ["mermaid", "flowchart"],
  },

  { name: "Database", group: "advanced", icon: "▤", aliases: ["db"] },
  {
    name: "Vault query",
    group: "advanced",
    icon: "⌕",
    aliases: ["query", "bases"],
  },
  { name: "Embed", group: "advanced", icon: "↳", aliases: ["transclude"] },
  {
    name: "HTML",
    group: "advanced",
    icon: "<>",
    aliases: ["raw"],
    searchOnly: true,
  },
];

const groupLabels = {
  basic: () => t("Basic blocks", "بلوک‌های پایه"),
  layout: () => t("Table & layout", "جدول و چیدمان"),
  rich: () => t("Media & rich content", "رسانه و محتوای پیشرفته"),
  advanced: () => t("Data & embeds", "داده و تعبیه"),
  plugin: () => t("Plugins", "افزونه‌ها"),
};

let activeDismiss: (() => void) | undefined;

// Searchable block picker anchored to the ProseMirror caret or toolbar trigger.
export function openSlashMenu(
  view: EditorView,
  customNames: string[],
  anchor?: HTMLElement,
): Promise<string | null> {
  activeDismiss?.();
  return new Promise((resolve) => {
    const doc = view.dom.ownerDocument;
    const win = doc.defaultView;
    const original = view.state.doc;
    const panel = doc.createElement("div");
    panel.className = "context-card slash-menu";
    panel.dir = t("ltr", "rtl");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", localize("Insert block"));

    const search = doc.createElement("input");
    search.placeholder = t("Search blocks…", "جستجوی بلوک…");
    search.setAttribute("aria-label", search.placeholder);

    const header = doc.createElement("label");
    const slashGlyph = doc.createElement("span");
    slashGlyph.textContent = "/";
    slashGlyph.setAttribute("aria-hidden", "true");
    header.append(slashGlyph, search);

    const list = doc.createElement("div");
    list.className = "slash-results";
    list.setAttribute("role", "menu");

    panel.append(header, list);
    doc.body.append(panel);

    const items: SlashItem[] = [
      ...standardItems,
      ...customNames.map((name) => ({
        name,
        group: "plugin" as const,
        icon: "+",
      })),
    ];

    const controller = new AbortController();
    const signal = controller.signal;
    let settled = false;
    let selected = 0;
    let buttons: HTMLButtonElement[] = [];

    function finish(value: string | null) {
      if (settled) {
        return;
      }
      settled = true;
      controller.abort();
      resize.disconnect();
      panel.remove();
      if (activeDismiss === cancel) {
        activeDismiss = undefined;
      }
      resolve(value);
    }

    function cancel() {
      finish(null);
    }
    activeDismiss = cancel;

    function position() {
      if (!view.dom.isConnected || view.state.doc !== original) {
        cancel();
        return;
      }
      const margin = 8;
      const rect = anchor
        ? anchor.getBoundingClientRect()
        : view.coordsAtPos(view.state.selection.from);
      const rtl = panel.dir === "rtl";
      const width = panel.offsetWidth || 296;
      const height = panel.offsetHeight || 340;
      let x = rtl ? rect.right - width : rect.left;
      let y = rect.bottom + 6;
      if (
        y + height > win.innerHeight - margin &&
        rect.top - height - 6 >= margin
      ) {
        y = rect.top - height - 6;
      }
      panel.style.left =
        Math.max(margin, Math.min(x, win.innerWidth - width - margin)) + "px";
      panel.style.top =
        Math.max(margin, Math.min(y, win.innerHeight - height - margin)) + "px";
    }

    function highlight(index: number) {
      if (!buttons.length) {
        return;
      }
      selected = (index + buttons.length) % buttons.length;
      buttons.forEach((button, idx) =>
        button.setAttribute("aria-selected", String(idx === selected)),
      );
      buttons[selected].scrollIntoView({ block: "nearest" });
    }

    function render() {
      const rawQuery = search.value.trim();
      const query = rawQuery.toLowerCase();
      const space = rawQuery.search(/\s+/);
      const head = space > 0 ? rawQuery.slice(0, space).toLowerCase() : "";
      const arg = space > 0 ? rawQuery.slice(space).trim() : "";
      buttons = [];
      list.replaceChildren();
      let currentGroup = "";
      function matchesFor(needle: string) {
        if (!needle) {
          return items.filter((item) => !item.searchOnly);
        }
        const exact: SlashItem[] = [];
        const partial: SlashItem[] = [];
        for (const item of items) {
          const terms = [
            item.name,
            localize(item.name),
            ...(item.aliases ?? []),
          ].map((term) => term.toLowerCase());
          if (terms.includes(needle)) {
            exact.push(item);
          } else if (terms.join(" ").includes(needle)) {
            partial.push(item);
          }
        }
        return [...exact, ...partial];
      }
      let matched = matchesFor(query);
      let passArg = "";
      if (!matched.length && head && arg) {
        matched = matchesFor(head);
        passArg = arg;
      }
      for (const item of matched) {
        const title = localize(item.name);
        if (!query && item.group !== currentGroup) {
          currentGroup = item.group;
          const groupHeading = doc.createElement("div");
          groupHeading.className = "slash-group-label";
          groupHeading.textContent = groupLabels[item.group]();
          list.append(groupHeading);
        }
        const button = doc.createElement("button");
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.setAttribute("aria-label", title);
        const icon = doc.createElement("b");
        icon.textContent = item.icon;
        icon.setAttribute("aria-hidden", "true");
        const label = doc.createElement("span");
        label.textContent = title;
        button.append(icon, label);
        if (passArg || item.hint) {
          const hint = doc.createElement("small");
          hint.textContent = passArg || item.hint;
          hint.setAttribute("aria-hidden", "true");
          button.append(hint);
        }
        const index = buttons.length;
        button.onmousemove = () => {
          if (index !== selected) {
            highlight(index);
          }
        };
        button.onmousedown = (event) => event.preventDefault();
        button.onclick = () => {
          if (
            view.isDestroyed ||
            view.state.doc !== original ||
            !view.editable
          ) {
            finish(null);
            return;
          }
          finish(passArg ? item.name + "\0" + passArg : item.name);
        };
        list.append(button);
        buttons.push(button);
      }
      if (!buttons.length) {
        const empty = doc.createElement("div");
        empty.className = "slash-empty";
        empty.textContent = t("No matching blocks", "بلوکی پیدا نشد");
        list.append(empty);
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
        buttons[selected]?.click();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancel();
        view.focus();
      } else if (event.key === "Backspace" && !search.value) {
        event.preventDefault();
        cancel();
        view.focus();
      } else if (event.key === "/" && !search.value && !anchor) {
        event.preventDefault();
        finish("/");
      }
    };

    const resize = new ResizeObserver(position);
    resize.observe(panel);
    win.addEventListener("resize", position, { signal });
    doc.addEventListener(
      "pointerdown",
      (event) => {
        if (!panel.contains(event.target as Node)) {
          cancel();
        }
      },
      { capture: true, signal },
    );
    doc.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancel();
          view.focus();
        }
      },
      { capture: true, signal },
    );

    render();
    search.focus({ preventScroll: true });
  });
}
