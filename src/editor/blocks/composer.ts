import type { EditorState, Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { clean } from "../../core/render";
import { isCircuit } from "../../core/circuit.js";
import {
  previewCircuit,
  cancelCircuitPreview,
} from "../../core/circuit-preview";
import { formula } from "../../core/formula";
import { equationText, pastedEquation } from "../equationText.js";
import { codeLabel, languageMatches } from "../codeLanguages.js";
import { localize } from "../../renderer/i18n";
import { get, notify, registerWidgetFlusher, t } from "../../renderer/store";

export type ComposerKind =
  | "inline"
  | "math"
  | "foot"
  | "link"
  | "diagram"
  | "html"
  | "callout"
  | "embed"
  | "block";

type Anchor = HTMLElement | number;

type DraftTarget = Pick<EditorState, "doc" | "selection">;
let activePanel: {
  anchor: Anchor;
  close: () => void;
  view: EditorView;
  target?: DraftTarget;
} | null = null;

// Only advance across a verified attribute edit of a different leaf widget.
// These transactions leave all other positions intact, even if the widget
// committed on delayed blur between opening the composer and saving.
export function acceptWidgetUpdate(
  view: EditorView,
  tr: Transaction,
  pos: number,
  host: HTMLElement,
) {
  const panel = activePanel;
  const target = panel?.target;
  if (
    !target ||
    panel.view !== view ||
    tr.before !== target.doc ||
    tr.doc !== view.state.doc
  ) {
    return;
  }
  const before = tr.before.nodeAt(pos);
  const after = tr.doc.nodeAt(pos);
  if (
    !before?.isLeaf ||
    before.type !== after?.type ||
    before.nodeSize !== after.nodeSize
  ) {
    return;
  }
  if (typeof panel.anchor === "number") {
    const { from, to } = target.selection;
    if (from < pos + before.nodeSize && to > pos) {
      return;
    }
  } else if (host.contains(panel.anchor)) {
    return;
  }
  target.selection = target.selection.getBookmark().resolve(tr.doc);
  target.doc = tr.doc;
}

function makeButton(label: string, text: string, action: () => void) {
  const control = document.createElement("button");
  control.type = "button";
  control.title = label;
  control.setAttribute("aria-label", label);
  control.textContent = text;
  control.onclick = action;
  return control;
}

function mountAnchored(
  view: EditorView,
  anchor: Anchor,
  className: string,
  onCancel: () => void,
  draft?: DraftTarget,
) {
  activePanel?.close();
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  const scrollHost =
    view.dom.closest<HTMLElement>(".native-surface") ?? view.dom.parentElement;
  const original = view.state.doc;

  const panel = doc.createElement("div");
  panel.className = "context-card " + className;
  panel.dir = t("ltr", "rtl");
  panel.setAttribute("role", "dialog");
  doc.body.append(panel);

  const controller = new AbortController();
  const signal = controller.signal;

  function position() {
    if (!view.dom.isConnected || (!draft && view.state.doc !== original)) {
      cancel();
      return;
    }
    if (draft && view.state.doc !== draft.doc) {
      return;
    }
    const bounds = (scrollHost ?? view.dom).getBoundingClientRect();
    let target:
      { left: number; right: number; top: number; bottom: number } | undefined;
    if (typeof anchor === "number") {
      const gapMarker = view.dom.querySelector<HTMLElement>(".spark-gapcursor");
      if (gapMarker && anchor === view.state.selection.from) {
        target = gapMarker.getBoundingClientRect();
      } else {
        target = view.coordsAtPos(
          Math.min(anchor, view.state.doc.content.size),
        );
      }
    } else {
      target = anchor.getBoundingClientRect();
    }
    if (!target) {
      return;
    }
    const margin = 8;
    const leftEdge = Math.max(margin, bounds.left + margin);
    const rightEdge = Math.min(win.innerWidth - margin, bounds.right - margin);
    panel.style.maxWidth = Math.max(220, rightEdge - leftEdge) + "px";
    panel.style.maxHeight = Math.max(120, win.innerHeight - 24) + "px";

    const width =
      panel.offsetWidth || (className.includes("composer inline") ? 272 : 374);
    const height = panel.offsetHeight || 140;
    const inline = className.includes("composer inline");
    let desired = target.left;
    if (className.includes("math") && typeof anchor !== "number") {
      desired += (target.right - target.left - width) / 2;
    } else if (panel.dir === "rtl") {
      desired = target.right - width;
    }
    const x = Math.max(leftEdge, Math.min(desired, rightEdge - width));

    let y = target.bottom + 7;
    if (inline) {
      // Align the inline input with the text baseline, matching the original LaTeX prompt.
      y = target.top + (target.bottom - target.top - 38) / 2;
    } else if (
      y + height > win.innerHeight - margin &&
      target.top - height - 7 >= margin
    ) {
      y = target.top - height - 7;
    }
    panel.style.left = x + "px";
    panel.style.top =
      Math.max(margin, Math.min(y, win.innerHeight - height - margin)) + "px";
  }

  const resize = new ResizeObserver(position);

  function close() {
    if (signal.aborted) {
      return;
    }
    controller.abort();
    resize.disconnect();
    panel.remove();
    if (activePanel?.close === cancel) {
      activePanel = null;
    }
  }

  function cancel() {
    close();
    onCancel();
  }

  activePanel = { anchor, close: cancel, view, target: draft };
  resize.observe(panel);
  if (scrollHost) {
    resize.observe(scrollHost);
    scrollHost.addEventListener("scroll", position, { signal });
  }
  win.addEventListener("resize", position, { signal });
  doc.addEventListener(
    "pointerdown",
    (event) => {
      const targetNode = event.target as Node;
      if (
        panel.contains(targetNode) ||
        (anchor instanceof HTMLElement && anchor.contains(targetNode)) ||
        event.button === 1 ||
        (targetNode instanceof Element &&
          targetNode.closest(
            ".dv-tab, .dv-default-tab-action, .mode-switch, .vault-trigger, .action-popover, .action-list",
          ))
      ) {
        return;
      }
      cancel();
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

  return { panel, position, close, cancel, original };
}

export function isComposerOpenFor(anchor: HTMLElement) {
  return activePanel?.anchor === anchor;
}

function composerTitle(kind: ComposerKind, customTitle?: string) {
  if (customTitle) {
    return localize(customTitle);
  }
  switch (kind) {
    case "inline":
      return t("Inline formula", "فرمول درون‌خطی");
    case "math":
      return t("Equation", "فرمول");
    case "foot":
      return t("Footnote", "پانویس");
    case "link":
      return t("Link", "پیوند");
    case "diagram":
      return t("Diagram", "نمودار");
    case "html":
      return "HTML";
    case "callout":
      return t("Callout", "کادر توضیح");
    case "embed":
      return t("Embed", "تعبیه");
    default:
      return t("Edit block", "ویرایش بلوک");
  }
}

export function composeBlock(
  view: EditorView,
  kind: ComposerKind,
  initial = "",
  anchor: Anchor = view.state.selection.from,
  customTitle?: string,
  onCommit?: (value: string, fromFlush?: boolean) => void,
): Promise<string | null> {
  return new Promise((resolve) => {
    const isMath = kind === "inline" || kind === "math";
    const inline = kind === "inline";
    const isCode = isMath || kind === "diagram" || kind === "html";
    const isLink = kind === "link" || kind === "embed";
    const draft: DraftTarget = {
      doc: view.state.doc,
      selection: view.state.selection,
    };
    let settled = false;
    let unregisterFlush: (() => void) | null = null;
    const {
      panel,
      close: closeAnchored,
      cancel,
      position,
    } = mountAnchored(
      view,
      anchor,
      "composer " + kind,
      () => {
        if (settled) {
          return;
        }
        settled = true;
        unregisterFlush?.();
        unregisterFlush = null;
        resolve(null);
      },
      draft,
    );
    const close = () => {
      unregisterFlush?.();
      unregisterFlush = null;
      closeAnchored();
    };
    const title = composerTitle(kind, customTitle);
    panel.setAttribute("aria-label", title);

    const heading = document.createElement("strong");
    heading.textContent = title;
    heading.className = "grow";

    const input = document.createElement(isLink ? "input" : "textarea");
    if (input instanceof HTMLTextAreaElement) {
      input.rows = inline ? 1 : kind === "diagram" || kind === "html" ? 5 : 2;
    }
    input.dir = isCode || isLink ? "ltr" : "auto";
    input.value = initial;
    input.setAttribute("aria-label", title);
    if (isMath) {
      input.placeholder = "E = mc^2";
      input.spellcheck = false;
    } else if (kind === "foot") {
      input.placeholder = t("Write a footnote…", "متن پانویس را بنویسید…");
    } else if (kind === "link") {
      input.placeholder = t(
        "https://… or note name",
        "https://… یا نام یادداشت",
      );
    } else if (kind === "embed") {
      input.placeholder = t("Note or file name…", "نام یادداشت یا فایل…");
    } else if (kind === "diagram") {
      input.placeholder = "flowchart LR\n  A --> B";
      input.spellcheck = false;
    } else if (kind === "html") {
      input.placeholder = "<div>…</div>";
      input.spellcheck = false;
    }

    const preview = document.createElement("div");
    preview.className = "formula-preview";
    preview.dir = "ltr";

    const suggestions = document.createElement("div");
    suggestions.className = "composer-suggestions";

    function submit(explicit?: string, fromFlush = false) {
      if (settled) {
        return;
      }
      const raw = explicit ?? input.value;
      const trimmed = raw.trim();
      if (!trimmed) {
        return;
      }
      if (
        view.isDestroyed ||
        !view.editable ||
        view.state.doc !== draft.doc ||
        (!fromFlush && !view.dom.isConnected)
      ) {
        const error = Error(
          t(
            "The note changed. Copy the draft or cancel it before leaving.",
            "یادداشت تغییر کرده است. پیش از خروج پیش‌نویس را کپی یا لغو کنید.",
          ),
        );
        if (fromFlush) {
          throw error;
        }
        notify(error);
        return;
      }
      if (
        typeof anchor === "number" &&
        !draft.selection.eq(view.state.selection)
      ) {
        view.dispatch(view.state.tr.setSelection(draft.selection));
      }
      settled = true;
      unregisterFlush?.();
      unregisterFlush = null;
      close();
      const nextValue = isMath
        ? equationText(pastedEquation(trimmed, inline), inline).trim()
        : trimmed;
      if (onCommit) {
        onCommit(nextValue, fromFlush);
      }
      if (!fromFlush && view.dom.isConnected) {
        view.focus();
      }
      resolve(nextValue);
    }

    unregisterFlush = registerWidgetFlusher(view.dom, () => {
      if (settled) {
        return;
      }
      const trimmed = input.value.trim();
      if (trimmed && trimmed !== initial.trim()) {
        submit(undefined, true);
      }
    });

    const save = makeButton(t("Done", "تأیید"), t("Done", "تأیید") + " ↵", () =>
      submit(),
    );
    save.className = "primary";

    if (inline) {
      const row = document.createElement("div");
      row.className = "row inline-entry";
      save.textContent = "↵";
      input.title = t(
        "Enter or Tab to save · Escape to cancel",
        "تأیید با Enter یا Tab · لغو با Escape",
      );
      row.append(input, save);
      panel.append(row, preview);
    } else {
      const top = document.createElement("div");
      top.className = "row";
      top.append(
        heading,
        makeButton(t("Cancel", "لغو"), "×", () => {
          cancel();
          view.focus();
        }),
      );
      const bottom = document.createElement("div");
      bottom.className = "row";
      const hint = document.createElement("small");
      hint.className = "grow";
      if (isLink) {
        hint.textContent = t("Enter to apply", "تأیید با Enter");
      } else if (kind === "diagram" || kind === "html") {
        hint.textContent = t("Ctrl + Enter to apply", "تأیید با Ctrl + Enter");
      } else {
        hint.textContent = t(
          "Shift + Enter for a new line",
          "سطر جدید با Shift + Enter",
        );
      }
      bottom.append(hint, save);
      panel.append(top, input);
      if (isMath) {
        panel.append(preview);
      }
      if (isLink) {
        panel.append(suggestions);
      }
      panel.append(bottom);
    }

    function update() {
      save.disabled = !input.value.trim();
      if (isMath) {
        if (!inline && input instanceof HTMLTextAreaElement) {
          input.style.height = "auto";
          input.style.height = Math.min(input.scrollHeight + 2, 190) + "px";
        }
        const tex = pastedEquation(input.value.trim(), inline);
        preview.hidden = !tex;
        try {
          if (!inline && isCircuit(tex)) {
            previewCircuit(preview, tex, true);
          } else {
            cancelCircuitPreview(preview);
            preview.innerHTML = tex ? clean(formula(tex, !inline)) : "";
          }
        } catch (error) {
          preview.textContent = String(error);
        }
      } else if (isLink) {
        const query = input.value.trim().toLowerCase();
        suggestions.replaceChildren();
        if (!/^https?:/i.test(query)) {
          const matches = get()
            .snapshot.entries.filter(
              (entry) =>
                !entry.directory && entry.name.toLowerCase().includes(query),
            )
            .slice(0, 6);
          for (const entry of matches) {
            const item = document.createElement("button");
            item.type = "button";
            item.className = "composer-suggestion";
            item.textContent = entry.name.replace(/\.md$/i, "");
            item.title = entry.name;
            item.onmousedown = (event) => event.preventDefault();
            item.onclick = () => submit(entry.name);
            suggestions.append(item);
          }
        }
        suggestions.hidden = !suggestions.children.length;
      }
      position();
    }

    input.oninput = update;
    if (isMath && input instanceof HTMLTextAreaElement) {
      input.onpaste = (event) => {
        const text = event.clipboardData?.getData("text/plain");
        if (!text) {
          return;
        }
        const value = pastedEquation(text, inline);
        if (value === text) {
          return;
        }
        event.preventDefault();
        input.setRangeText(
          value,
          input.selectionStart,
          input.selectionEnd,
          "end",
        );
        update();
      };
    }

    input.onkeydown = (event) => {
      if (event.isComposing) {
        return;
      }
      if (isMath && event.key === "Tab" && !event.shiftKey) {
        event.preventDefault();
        submit();
        return;
      }
      if (inline && event.key === "Enter" && event.shiftKey) {
        event.preventDefault();
        return;
      }
      if (kind === "diagram" || kind === "html") {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          submit();
        }
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submit();
      }
    };

    update();
    input.focus({ preventScroll: true });
    if (initial && isMath) {
      input.setSelectionRange(initial.length, initial.length);
    } else {
      input.select();
    }
  });
}

export function pickCodeLanguage(
  view: EditorView,
  anchor: Anchor,
  current = "",
): Promise<string | null> {
  return new Promise((resolve) => {
    const { panel, close, position, original } = mountAnchored(
      view,
      anchor,
      "slash-menu code-picker",
      () => resolve(null),
    );
    const label = t("Code language", "زبان کد");
    panel.setAttribute("aria-label", label);
    const input = document.createElement("input");
    input.dir = "ltr";
    input.placeholder = t("Search languages…", "جستجوی زبان…");
    input.setAttribute("aria-label", label);
    input.value = current;

    const header = document.createElement("label");
    const badge = document.createElement("span");
    badge.textContent = "</>";
    badge.setAttribute("aria-hidden", "true");
    header.append(badge, input);

    const list = document.createElement("div");
    list.className = "slash-results";
    list.dir = "ltr";
    list.setAttribute("role", "listbox");
    panel.append(header, list);

    let selected = 0;
    function select(index: number) {
      const count = list.children.length;
      if (!count) {
        return;
      }
      selected = (index + count) % count;
      Array.from(list.children).forEach((row, i) =>
        row.setAttribute("aria-selected", String(i === selected)),
      );
      list.children[selected].scrollIntoView({ block: "nearest" });
    }

    function render() {
      list.replaceChildren();
      for (const id of languageMatches(input.value).slice(0, 60)) {
        const name = codeLabel(id) || t("Plain text", "متن ساده");
        const row = makeButton(name, "", () => {
          close();
          if (
            view.state.doc !== original ||
            !view.editable ||
            !view.dom.isConnected
          ) {
            resolve(null);
            return;
          }
          view.focus();
          resolve(id);
        });
        row.setAttribute("role", "option");
        const title = document.createElement("span");
        title.textContent = name;
        const tag = document.createElement("small");
        tag.textContent = id;
        row.append(title, tag);
        row.onmousedown = (event) => event.preventDefault();
        list.append(row);
      }
      position();
      select(0);
    }

    input.oninput = render;
    input.onkeydown = (event) => {
      event.stopPropagation();
      if (event.isComposing) {
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        select(selected + (event.key === "ArrowUp" ? -1 : 1));
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        (list.children[selected] as HTMLElement)?.click();
      }
    };

    render();
    input.focus({ preventScroll: true });
    input.select();
  });
}
