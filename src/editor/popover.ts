import { equationText, pastedEquation } from "./equationText.js";
// Position tools against the current editor inside its split.
import type { EditorView } from "@codemirror/view";
import { t } from "../renderer/store";
import { clean } from "../core/render";
import { formula } from "../core/formula";

export function button(label: string, text: string, action: () => void) {
  const control = document.createElement("button");
  control.type = "button";
  control.title = label;
  control.setAttribute("aria-label", label);
  control.textContent = text;
  control.onclick = action;
  return control;
}
type Anchor = HTMLElement | number;
const dismissals = new WeakMap<Document, () => void>();
export function anchored(
  view: EditorView,
  anchor: Anchor,
  kind: string,
  onCancel: () => void,
) {
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  dismissals.get(doc)?.();
  const panel = doc.createElement("div");
  panel.className = "context-card " + kind;
  panel.dir = t("ltr", "rtl");
  panel.setAttribute("role", "dialog");
  doc.body.append(panel);
  const controller = new AbortController();
  const signal = controller.signal;
  const original = view.state.doc;
  function position() {
    if (
      !view.dom.isConnected ||
      view.state.doc !== original ||
      !view.dom.getClientRects().length
    ) {
      cancel();
      return;
    }
    const bounds = view.scrollDOM.getBoundingClientRect();
    const target =
      typeof anchor === "number"
        ? view.coordsAtPos(anchor)
        : anchor.getBoundingClientRect();
    if (!target) {
      return;
    }
    const left = Math.max(8, bounds.left + 8);
    const right = Math.min(win.innerWidth - 8, bounds.right - 8);
    panel.style.maxWidth = Math.max(150, right - left) + "px";
    panel.style.maxHeight = Math.max(110, bounds.height - 12) + "px";
    const inline = kind === "composer inline";
    let desired = target.left;
    if (kind.includes("math") && typeof anchor !== "number") {
      desired += (target.right - target.left - panel.offsetWidth) / 2;
    }
    if (panel.dir === "rtl" && typeof anchor === "number") {
      desired = target.right - panel.offsetWidth;
    }
    const x = Math.min(desired, right - panel.offsetWidth);
    let y = target.bottom + 7;
    if (inline) {
      // Align the input with the text being edited, even on a Persian line.
      y = target.top + (target.bottom - target.top - 38) / 2;
    }
    if (!inline && y + panel.offsetHeight > bounds.bottom - 6) {
      y = target.top - panel.offsetHeight - 7;
    }
    panel.style.left = Math.max(left, x) + "px";
    panel.style.top =
      Math.max(
        bounds.top + 6,
        Math.min(y, bounds.bottom - panel.offsetHeight - 6),
      ) + "px";
  }
  const resize = new ResizeObserver(position);
  function close() {
    if (signal.aborted) {
      return;
    }
    controller.abort();
    resize.disconnect();
    panel.remove();
    dismissals.delete(doc);
  }
  function cancel() {
    close();
    onCancel();
  }
  dismissals.set(doc, cancel);
  resize.observe(panel);
  resize.observe(view.scrollDOM);
  view.scrollDOM.addEventListener("scroll", position, { signal });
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
  return { panel, position, close, cancel, original };
}
export function compose(
  view: EditorView,
  kind: "math" | "inline" | "foot",
  initial = "",
  anchor: Anchor = view.state.selection.main.head,
): Promise<string | null> {
  return new Promise((resolve) => {
    const { panel, close, cancel, position, original } = anchored(
      view,
      anchor,
      "composer " + kind,
      () => resolve(null),
    );
    const isMath = kind !== "foot";
    const inline = kind === "inline";
    const heading = document.createElement("strong");
    heading.textContent = isMath
      ? t("Equation", "فرمول")
      : t("Footnote", "پانویس");
    if (inline) {
      heading.textContent = t("Inline formula", "فرمول درون‌خطی");
    }
    panel.setAttribute("aria-label", heading.textContent);
    const input = document.createElement("textarea");
    input.rows = inline ? 1 : 2;
    input.dir = isMath ? "ltr" : "auto";
    input.value = initial;
    input.placeholder = isMath
      ? "E = mc^2"
      : t("Write a footnote…", "متن پانویس را بنویسید…");
    input.setAttribute("aria-label", heading.textContent);
    const preview = document.createElement("div");
    preview.className = "formula-preview";
    preview.dir = "ltr";
    function submit() {
      if (
        !input.value.trim() ||
        view.state.doc !== original ||
        !view.dom.isConnected
      ) {
        return;
      }
      close();
      view.focus();
      resolve(equationText(input.value, inline).trim());
    }
    const save = button(t("Done", "تأیید"), t("Done", "تأیید") + " ↵", submit);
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
      heading.className = "grow";
      top.append(
        heading,
        button(t("Cancel", "لغو"), "×", () => {
          cancel();
          view.focus();
        }),
      );
      const bottom = document.createElement("div");
      bottom.className = "row";
      const hint = document.createElement("small");
      hint.className = "grow";
      hint.textContent = t(
        "Shift + Enter for a new line",
        "سطر جدید با Shift + Enter",
      );
      bottom.append(hint, save);
      panel.append(top, input);
      if (isMath) {
        panel.append(preview);
      }
      panel.append(bottom);
    }
    function update() {
      save.disabled = !input.value.trim();
      if (!isMath) {
        return;
      }
      // Let multiline display TeX grow, then scroll inside the field.
      if (!inline) {
        input.style.height = "auto";
        input.style.height = Math.min(input.scrollHeight + 2, 190) + "px";
      }
      preview.hidden = save.disabled;
      try {
        preview.innerHTML = save.disabled
          ? ""
          : clean(formula(input.value, !inline));
      } catch (error) {
        preview.textContent = String(error);
      }
    }
    input.oninput = update;
    if (isMath) {
      input.spellcheck = false;
      input.onpaste = (event) => {
        const text = event.clipboardData.getData("text/plain");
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
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    };
    update();
    position();
    input.focus({ preventScroll: true });
    if (initial && isMath) {
      input.setSelectionRange(initial.length, initial.length);
    } else {
      input.select();
    }
  });
}
