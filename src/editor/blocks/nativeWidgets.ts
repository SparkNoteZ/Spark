import type { NodeViewConstructor } from "prosemirror-view";
import {
  isMap,
  parseDocument as parseYamlDocument,
  stringify as stringifyYaml,
} from "yaml";
import DOMPurify from "dompurify";
import { clean, renderBlock } from "../../core/render";
import { blocks } from "../../core/markdown.js";
import { isCircuit } from "../../core/circuit.js";
import {
  previewCircuit,
  cancelCircuitPreview,
} from "../../core/circuit-preview";
import { formula } from "../../core/formula";
import { equationText, pastedEquation } from "../equationText.js";
import { chooseAction } from "../../renderer/menu";
import {
  follow,
  get,
  notify,
  registerWidgetFlusher,
  t,
} from "../../renderer/store";

const calloutCatalog = [
  { kind: "note", icon: "ⓘ", accent: "#4388cd", en: "Note", fa: "یادداشت" },
  { kind: "info", icon: "ℹ", accent: "#4388cd", en: "Info", fa: "اطلاعات" },
  {
    kind: "abstract",
    icon: "≡",
    accent: "#4388cd",
    en: "Abstract",
    fa: "چکیده",
  },
  { kind: "todo", icon: "☐", accent: "#4388cd", en: "Todo", fa: "کارها" },
  { kind: "tip", icon: "✦", accent: "#2c9f6b", en: "Tip", fa: "نکته" },
  {
    kind: "success",
    icon: "✓",
    accent: "#2c9f6b",
    en: "Success",
    fa: "موفق",
  },
  {
    kind: "important",
    icon: "★",
    accent: "#7c5cd6",
    en: "Important",
    fa: "مهم",
  },
  {
    kind: "example",
    icon: "❖",
    accent: "#7c5cd6",
    en: "Example",
    fa: "مثال",
  },
  {
    kind: "warning",
    icon: "⚠",
    accent: "#d08a24",
    en: "Warning",
    fa: "هشدار",
  },
  {
    kind: "caution",
    icon: "▲",
    accent: "#d08a24",
    en: "Caution",
    fa: "احتیاط",
  },
  {
    kind: "question",
    icon: "?",
    accent: "#d08a24",
    en: "Question",
    fa: "پرسش",
  },
  { kind: "danger", icon: "⨯", accent: "#d14b5a", en: "Danger", fa: "خطر" },
  { kind: "bug", icon: "⚑", accent: "#d14b5a", en: "Bug", fa: "اشکال" },
  { kind: "quote", icon: "❝", accent: "#6e7a8a", en: "Quote", fa: "نقل‌قول" },
] as const;

const panelAccents = [
  { value: "#4388cd", label: () => t("Blue", "آبی") },
  { value: "#2c9f6b", label: () => t("Green", "سبز") },
  { value: "#d08a24", label: () => t("Amber", "کهربایی") },
  { value: "#7c5cd6", label: () => t("Purple", "بنفش") },
  { value: "#d14b5a", label: () => t("Red", "قرمز") },
];

function calloutMeta(kind: string | null) {
  return (
    calloutCatalog.find((entry) => entry.kind === kind) ?? calloutCatalog[0]
  );
}

// Native ProseMirror NodeView for panels and editable callouts.
export function panelView(editable: boolean): NodeViewConstructor {
  return (initialNode, view, getPos) => {
    let current = initialNode;
    const dom = document.createElement("aside");
    const header = document.createElement("div");
    header.className = "panel-header";
    header.contentEditable = "false";

    const body = document.createElement("div");
    body.className = "panel-body";

    dom.append(header, body);

    function commit(patch: Record<string, unknown>) {
      const pos = getPos();
      if (
        !editable ||
        view.isDestroyed ||
        !view.editable ||
        pos === undefined ||
        view.state.doc.nodeAt(pos) !== current
      ) {
        return;
      }
      view.dispatch(
        view.state.tr.setNodeMarkup(pos, undefined, {
          ...current.attrs,
          ...patch,
        }),
      );
    }

    let unregTitleFlush: (() => void) | null = null;
    function sync() {
      unregTitleFlush?.();
      unregTitleFlush = null;
      const kind: string | null = current.attrs.kind ?? null;
      const fold: string | null = current.attrs.fold ?? null;
      const accent = /^#[a-f0-9]{6}$/i.test(current.attrs.accent)
        ? current.attrs.accent
        : "#4388cd";
      dom.className =
        "native-panel" +
        (kind ? " callout-panel " + kind : " plain-panel") +
        (fold === "-" ? " is-collapsed" : "");
      dom.style.borderInlineStartColor = accent;
      dom.style.setProperty("--panel-accent", accent);
      body.hidden = fold === "-";
      header.replaceChildren();

      if (kind) {
        const meta = calloutMeta(kind);
        if (fold === "+" || fold === "-") {
          const foldBtn = document.createElement("button");
          foldBtn.type = "button";
          foldBtn.className = "callout-fold-btn";
          foldBtn.textContent = fold === "-" ? "▸" : "▾";
          foldBtn.title =
            fold === "-"
              ? t("Expand callout", "باز کردن کادر")
              : t("Collapse callout", "جمع کردن کادر");
          foldBtn.setAttribute("aria-expanded", String(fold !== "-"));
          foldBtn.onmousedown = (event) => event.preventDefault();
          foldBtn.onclick = (event) => {
            event.stopPropagation();
            if (editable) {
              commit({ fold: fold === "-" ? "+" : "-" });
            } else {
              const collapsed = !body.hidden;
              body.hidden = collapsed;
              dom.classList.toggle("is-collapsed", collapsed);
              foldBtn.textContent = collapsed ? "▸" : "▾";
              foldBtn.setAttribute("aria-expanded", String(!collapsed));
            }
          };
          header.append(foldBtn);
        }
        const typeButton = document.createElement("button");
        typeButton.type = "button";
        typeButton.className = "callout-kind-btn";
        typeButton.disabled = !editable;
        typeButton.textContent = meta.icon + " " + t(meta.en, meta.fa);
        typeButton.title = t("Change callout type", "تغییر نوع کادر");
        typeButton.onmousedown = (event) => event.preventDefault();
        typeButton.onclick = async (event) => {
          event.stopPropagation();
          const chosen = await chooseAction(
            typeButton,
            calloutCatalog.map((item) => ({
              value: item.kind,
              label: item.icon + " " + t(item.en, item.fa),
              literal: true,
              selected: item.kind === kind,
            })),
          );
          if (chosen) {
            const next = calloutMeta(chosen);
            commit({ kind: next.kind, accent: next.accent });
          }
        };
        header.append(typeButton);

        if (editable) {
          const titleInput = document.createElement("input");
          titleInput.className = "callout-title-input";
          titleInput.dir = "auto";
          titleInput.value = current.attrs.title ?? "";
          titleInput.placeholder = t("Optional title…", "عنوان اختیاری…");
          titleInput.setAttribute(
            "aria-label",
            t("Callout title", "عنوان کادر"),
          );
          const commitTitle = () => {
            const next = titleInput.value.trim() || null;
            if (next !== (current.attrs.title ?? null)) {
              commit({ title: next });
            }
          };
          titleInput.onkeydown = (event) => {
            event.stopPropagation();
            if (event.key === "Escape") {
              event.preventDefault();
              titleInput.value = current.attrs.title ?? "";
              titleInput.blur();
            } else if (event.key === "Enter") {
              event.preventDefault();
              titleInput.blur();
            }
          };
          titleInput.onblur = commitTitle;
          unregTitleFlush = registerWidgetFlusher(titleInput, commitTitle);
          header.append(titleInput);
        } else if (current.attrs.title) {
          const titleSpan = document.createElement("strong");
          titleSpan.className = "callout-title-text";
          titleSpan.dir = "auto";
          titleSpan.textContent = current.attrs.title;
          header.append(titleSpan);
        }
      } else if (editable) {
        const swatches = document.createElement("div");
        swatches.className = "panel-swatch-row";
        for (const color of panelAccents) {
          const dot = document.createElement("button");
          dot.type = "button";
          dot.className = "panel-swatch-dot";
          dot.title = color.label();
          dot.style.background = color.value;
          dot.setAttribute("aria-pressed", String(accent === color.value));
          dot.onmousedown = (event) => event.preventDefault();
          dot.onclick = (event) => {
            event.stopPropagation();
            commit({ accent: color.value });
          };
          swatches.append(dot);
        }
        const toCallout = document.createElement("button");
        toCallout.type = "button";
        toCallout.className = "panel-convert-btn";
        toCallout.textContent = t("+ Title", "+ عنوان");
        toCallout.onmousedown = (event) => event.preventDefault();
        toCallout.onclick = (event) => {
          event.stopPropagation();
          commit({ kind: "note", title: null, accent });
        };
        header.append(swatches, toCallout);
      }
      header.hidden = !header.childElementCount;
    }

    sync();

    return {
      dom,
      contentDOM: body,
      update(nextNode) {
        if (nextNode.type !== current.type) {
          return false;
        }
        const changed =
          nextNode.attrs.kind !== current.attrs.kind ||
          nextNode.attrs.accent !== current.attrs.accent ||
          nextNode.attrs.title !== current.attrs.title ||
          nextNode.attrs.fold !== current.attrs.fold;
        current = nextNode;
        if (changed) {
          sync();
        }
        return true;
      },
      stopEvent(event) {
        return header.contains(event.target as Node);
      },
      ignoreMutation(mutation) {
        return header.contains(mutation.target);
      },
      destroy() {
        unregTitleFlush?.();
        unregTitleFlush = null;
      },
    };
  };
}

// Native in-place YAML frontmatter properties editor (preserves untouched bytes).
export function renderYamlProperties(
  source: string,
  editable: boolean,
  onSave: (nextSource: string) => void,
  registerCleanup?: (fn: () => void) => void,
) {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const bodyMatch = /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(source);
  const yamlText = bodyMatch ? bodyMatch[1] : "";
  const yaml = parseYamlDocument(yamlText);
  let parsed = new Map<unknown, unknown>();
  let validObject =
    Boolean(bodyMatch) &&
    !yaml.errors.length &&
    (!yaml.contents || isMap(yaml.contents));
  if (validObject) {
    try {
      // Keep typed keys distinct when editing or deleting a property.
      parsed = yaml.toJS({ mapAsMap: true }) ?? new Map();
      validObject = Array.from(parsed.keys()).every((key) => yaml.has(key));
    } catch {
      validObject = false;
    }
  }

  const card = document.createElement("section");
  card.className = "yaml-properties";
  card.dir = t("ltr", "rtl");

  if (!validObject) {
    const pre = document.createElement("pre");
    pre.className = "yaml-raw";
    pre.textContent = source;
    card.append(pre);
    return card;
  }

  const head = document.createElement("div");
  head.className = "yaml-header";

  let collapsed = false;
  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "yaml-toggle";
  const count = parsed.size;
  toggleBtn.textContent =
    "▾ " + t("Properties", "ویژگی‌ها") + (count ? " · " + count : "");

  const list = document.createElement("div");
  list.className = "yaml-rows";

  toggleBtn.onclick = () => {
    collapsed = !collapsed;
    list.hidden = collapsed;
    toggleBtn.textContent =
      (collapsed ? "▸ " : "▾ ") +
      t("Properties", "ویژگی‌ها") +
      (parsed.size ? " · " + parsed.size : "");
  };
  head.append(toggleBtn);

  function commitRecord() {
    // Update the YAML tree so unrelated comments and nested values survive.
    const body = yaml.toString({ lineWidth: 0 }).replace(/\r?\n/g, eol);
    onSave("---" + eol + body + "---");
  }

  const yamlFlushers: (() => void)[] = [];
  function renderRows() {
    yamlFlushers.length = 0;
    list.replaceChildren();
    for (const [key, val] of parsed) {
      const row = document.createElement("div");
      row.className = "yaml-row";

      const keyLabel = document.createElement("span");
      keyLabel.className = "yaml-key";
      keyLabel.dir = "auto";
      keyLabel.textContent = String(key);
      row.append(keyLabel);

      const simpleList =
        Array.isArray(val) &&
        val.every(
          (item) =>
            typeof item === "string" &&
            item.trim() === item &&
            item &&
            !/[,،\r\n]/.test(item),
        );
      if (
        (typeof val === "object" && val !== null && !simpleList) ||
        (typeof val === "string" && /[\r\n]/.test(val))
      ) {
        const preview = document.createElement("pre");
        preview.className = "yaml-raw";
        preview.textContent = stringifyYaml(val).trimEnd();
        row.append(preview);
      } else if (typeof val === "boolean") {
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = val;
        box.disabled = !editable;
        box.onchange = () => {
          yaml.set(key, box.checked);
          commitRecord();
        };
        row.append(box);
      } else {
        const input = document.createElement("input");
        input.className = "yaml-val";
        input.dir = "auto";
        input.disabled = !editable;
        const isArray = Array.isArray(val);
        input.value = isArray
          ? val.map(String).join(", ")
          : val == null
            ? ""
            : String(val);
        const originalValue = input.value;
        input.setAttribute("aria-label", String(key));
        const commitField = () => {
          if (input.value === originalValue) {
            return;
          }
          const text = input.value.trim();
          let nextValue: unknown = text;
          if (isArray) {
            nextValue = text
              ? text
                  .split(/[,،]/)
                  .map((part) => part.trim())
                  .filter(Boolean)
              : [];
          } else if (
            typeof val === "number" &&
            text !== "" &&
            !Number.isNaN(Number(text))
          ) {
            nextValue = Number(text);
          }
          if (JSON.stringify(nextValue) !== JSON.stringify(val)) {
            yaml.set(key, nextValue);
            commitRecord();
          }
        };
        input.onkeydown = (event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            input.value = originalValue;
            input.blur();
          } else if (event.key === "Enter") {
            event.preventDefault();
            input.blur();
          }
        };
        input.onblur = commitField;
        if (editable) {
          yamlFlushers.push(commitField);
        }
        row.append(input);
      }

      if (editable) {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "yaml-del";
        del.title = t("Remove property", "حذف ویژگی");
        del.textContent = "×";
        del.onclick = () => {
          yaml.delete(key);
          commitRecord();
        };
        row.append(del);
      }
      list.append(row);
    }

    if (editable) {
      const addRow = document.createElement("div");
      addRow.className = "yaml-add-row";
      const newKey = document.createElement("input");
      newKey.className = "yaml-new-key";
      newKey.dir = "auto";
      newKey.placeholder = t("+ Add property…", "+ افزودن ویژگی…");
      newKey.setAttribute("aria-label", t("Property name", "نام ویژگی"));
      const newVal = document.createElement("input");
      newVal.className = "yaml-new-val";
      newVal.dir = "auto";
      newVal.placeholder = t("Value", "مقدار");
      newVal.setAttribute("aria-label", t("Property value", "مقدار ویژگی"));
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "yaml-add-btn";
      addBtn.textContent = t("Add", "افزودن");

      const submitNew = () => {
        const k = newKey.value.trim().replace(/[:\r\n]/g, "");
        if (!k) {
          return;
        }
        if (yaml.has(k)) {
          newKey.focus();
          newKey.select();
          return;
        }
        yaml.set(k, newVal.value.trim());
        commitRecord();
      };
      addBtn.onclick = submitNew;
      newKey.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          newKey.value = "";
          newVal.value = "";
          newKey.blur();
        } else if (event.key === "Enter") {
          event.preventDefault();
          newVal.focus();
        }
      };
      newVal.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          newKey.value = "";
          newVal.value = "";
          newVal.blur();
        } else if (event.key === "Enter") {
          event.preventDefault();
          submitNew();
        }
      };
      yamlFlushers.push(() => {
        const k = newKey.value.trim().replace(/[:\r\n]/g, "");
        if (k && !yaml.has(k)) {
          yaml.set(k, newVal.value.trim());
          commitRecord();
        }
      });
      addRow.append(newKey, newVal, addBtn);
      list.append(addRow);
    }
  }

  renderRows();
  card.append(head, list);
  if (editable) {
    const unreg = registerWidgetFlusher(card, () => {
      for (const fn of [...yamlFlushers]) {
        if (!card.isConnected) {
          break;
        }
        fn();
      }
    });
    registerCleanup?.(unreg);
  }
  return card;
}

// Native in-place inline math editor inside the sentence flow (no separate dialog).
export function mountInPlaceInlineMath(
  host: HTMLElement,
  initialTex: string,
  editable: boolean,
  onSave: (tex: string) => void,
  onCancelEmpty?: () => void,
  autoEdit = false,
) {
  let editing = false;
  let unregisterFlush: (() => void) | null = null;

  function renderView() {
    editing = false;
    host.replaceChildren();
    const span = document.createElement("span");
    span.className = "inline-math";
    span.dataset.tex = initialTex;
    span.innerHTML = clean(formula(initialTex || "\\square", false));
    if (editable) {
      span.title = t("Click to edit formula", "برای ویرایش فرمول کلیک کنید");
      span.onclick = (event) => {
        if (event.shiftKey || !window.getSelection()?.isCollapsed) {
          return;
        }
        event.stopPropagation();
        openInPlace();
      };
    }
    host.append(span);
  }

  function openInPlace() {
    if (!editable || editing) {
      return;
    }
    editing = true;
    host.replaceChildren();

    const wrap = document.createElement("span");
    wrap.className = "math-inline-editor composer inline";
    wrap.dir = "ltr";

    const input = document.createElement("textarea");
    input.rows = 1;
    input.dir = "ltr";
    input.spellcheck = false;
    input.value = initialTex;
    input.placeholder = "x^2";
    input.setAttribute("aria-label", t("Inline formula", "فرمول درون‌خطی"));

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "primary";
    applyBtn.title = t("Apply", "تأیید");
    applyBtn.textContent = "↵";

    const preview = document.createElement("span");
    preview.className = "formula-preview math-inline-preview";
    preview.dir = "ltr";

    function syncSizeAndPreview() {
      input.style.width =
        Math.max(4, Math.min(34, input.value.length + 2)) + "ch";
      const tex = pastedEquation(input.value.trim(), true);
      applyBtn.disabled = !tex;
      preview.hidden = !tex;
      try {
        preview.innerHTML = tex ? clean(formula(tex, false)) : "";
      } catch (error) {
        preview.textContent = String(error);
      }
    }

    let settled = false;
    let blurred = false;
    unregisterFlush?.();
    unregisterFlush = null;
    function commit() {
      if (settled) {
        return;
      }
      const raw = input.value.trim();
      if (!raw) {
        cancel();
        return;
      }
      settled = true;
      unregisterFlush?.();
      unregisterFlush = null;
      const cleaned = equationText(pastedEquation(raw, true), true).trim();
      if (cleaned !== initialTex || autoEdit) {
        onSave(cleaned);
      } else {
        renderView();
      }
    }

    function cancel() {
      if (settled) {
        return;
      }
      settled = true;
      unregisterFlush?.();
      unregisterFlush = null;
      if (!initialTex && onCancelEmpty) {
        onCancelEmpty();
      } else {
        renderView();
      }
    }

    applyBtn.onmousedown = (event) => event.preventDefault();
    applyBtn.onclick = (event) => {
      event.stopPropagation();
      commit();
    };
    input.oninput = syncSizeAndPreview;
    input.onpaste = (event) => {
      const text = event.clipboardData?.getData("text/plain");
      if (!text) {
        return;
      }
      const cleaned = pastedEquation(text, true);
      if (cleaned !== text) {
        event.preventDefault();
        input.setRangeText(
          cleaned,
          input.selectionStart,
          input.selectionEnd,
          "end",
        );
        syncSizeAndPreview();
      }
    };
    input.onkeydown = (event) => {
      event.stopPropagation();
      if (event.isComposing) {
        return;
      }
      if (event.key === "$" && !input.value && onCancelEmpty) {
        event.preventDefault();
        settled = true;
        unregisterFlush?.();
        unregisterFlush = null;
        onCancelEmpty();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      } else if (
        (event.key === "Enter" && !event.shiftKey) ||
        (event.key === "Tab" && !event.shiftKey)
      ) {
        event.preventDefault();
        commit();
      } else if (event.key === "Enter" && event.shiftKey) {
        event.preventDefault();
      }
    };
    input.onblur = () => {
      blurred = true;
      window.setTimeout(() => {
        if (!settled && !wrap.contains(document.activeElement)) {
          if (input.value.trim() && input.value.trim() !== initialTex) {
            commit();
          } else {
            cancel();
          }
        }
      }, 60);
    };

    wrap.append(input, applyBtn, preview);
    host.append(wrap);
    unregisterFlush = registerWidgetFlusher(wrap, () => {
      if (settled) {
        return;
      }
      if (input.value.trim()) {
        commit();
      } else if (!initialTex) {
        cancel();
      }
    });
    syncSizeAndPreview();
    requestAnimationFrame(() => {
      if (
        !settled &&
        !blurred &&
        wrap.isConnected &&
        document.activeElement !== input
      ) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
  }

  if (autoEdit && editable) {
    openInPlace();
  } else {
    renderView();
  }
  return () => {
    unregisterFlush?.();
    unregisterFlush = null;
  };
}

// Native in-place display equation editor card (live SVG preview + direct TeX input).
export function mountInPlaceDisplayMath(
  host: HTMLElement,
  initialTex: string,
  editable: boolean,
  onSave: (tex: string, interactive?: boolean) => void,
  autoEdit = false,
  onCancelEmpty?: () => void,
  onFinishInteractive?: () => void,
) {
  let editing = false;
  let unregisterFlush: (() => void) | null = null;

  function renderView() {
    editing = false;
    host.replaceChildren();
    const block = document.createElement("div");
    block.className = "equation";
    block.dataset.tex = initialTex;
    if (isCircuit(initialTex)) {
      previewCircuit(block, initialTex, false);
    } else {
      block.innerHTML = clean(formula(initialTex || "\\square", true));
    }
    if (editable) {
      block.title = t("Click to edit equation", "برای ویرایش فرمول کلیک کنید");
      block.onclick = (event) => {
        if (event.shiftKey || !window.getSelection()?.isCollapsed) {
          return;
        }
        event.stopPropagation();
        openInPlace();
      };
    }
    host.append(block);
  }

  function openInPlace() {
    if (!editable || editing) {
      return;
    }
    editing = true;
    host.replaceChildren();

    const card = document.createElement("div");
    card.className = "math-block-editor composer math";
    card.dir = t("ltr", "rtl");

    const preview = document.createElement("div");
    preview.className = "formula-preview";
    preview.dir = "ltr";

    const input = document.createElement("textarea");
    input.rows = Math.max(2, initialTex.split("\n").length);
    input.dir = "ltr";
    input.spellcheck = false;
    input.value = initialTex;
    input.placeholder = "E = mc^2";
    input.setAttribute("aria-label", t("Equation", "فرمول"));

    const footer = document.createElement("div");
    footer.className = "row math-block-footer";
    const hint = document.createElement("small");
    hint.className = "grow";
    hint.textContent = t(
      "Enter to apply · Shift + Enter for new line",
      "تأیید با Enter · سطر جدید با Shift + Enter",
    );

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "outline";
    cancelBtn.textContent = t("Cancel", "لغو");

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "primary";
    applyBtn.textContent = t("Apply", "تأیید") + " ↵";

    function syncPreview() {
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight + 2, 220) + "px";
      const tex = pastedEquation(input.value.trim(), false);
      applyBtn.disabled = !tex;
      try {
        if (isCircuit(tex)) {
          previewCircuit(preview, tex, true);
        } else {
          cancelCircuitPreview(preview);
          preview.innerHTML = tex ? clean(formula(tex, true)) : "";
        }
      } catch (error) {
        preview.textContent = String(error);
      }
    }

    let settled = false;
    let blurred = false;
    unregisterFlush?.();
    unregisterFlush = null;
    function cancel() {
      if (settled) {
        return;
      }
      settled = true;
      unregisterFlush?.();
      unregisterFlush = null;
      if (!initialTex && onCancelEmpty) {
        onCancelEmpty();
      } else {
        renderView();
      }
    }

    function commit(interactive = false) {
      if (settled) {
        return;
      }
      const raw = input.value.trim();
      if (!raw) {
        cancel();
        return;
      }
      settled = true;
      unregisterFlush?.();
      unregisterFlush = null;
      const cleaned = equationText(pastedEquation(raw, false), false).trim();
      if (cleaned !== initialTex || autoEdit) {
        onSave(cleaned, interactive);
      } else {
        renderView();
        if (interactive) {
          onFinishInteractive?.();
        }
      }
    }

    cancelBtn.onmousedown = (event) => event.preventDefault();
    cancelBtn.onclick = (event) => {
      event.stopPropagation();
      cancel();
    };
    applyBtn.onmousedown = (event) => event.preventDefault();
    applyBtn.onclick = (event) => {
      event.stopPropagation();
      commit(true);
    };
    input.oninput = syncPreview;
    input.onpaste = (event) => {
      const text = event.clipboardData?.getData("text/plain");
      if (!text) {
        return;
      }
      const cleaned = pastedEquation(text, false);
      if (cleaned !== text) {
        event.preventDefault();
        input.setRangeText(
          cleaned,
          input.selectionStart,
          input.selectionEnd,
          "end",
        );
        syncPreview();
      }
    };
    input.onkeydown = (event) => {
      event.stopPropagation();
      if (event.isComposing) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      } else if (
        (event.key === "Enter" && !event.shiftKey) ||
        (event.key === "Tab" && !event.shiftKey)
      ) {
        event.preventDefault();
        commit(true);
      }
    };

    input.onblur = () => {
      blurred = true;
      window.setTimeout(() => {
        if (
          !settled &&
          card.isConnected &&
          !card.contains(document.activeElement)
        ) {
          if (input.value.trim()) {
            commit(false);
          } else {
            cancel();
          }
        }
      }, 60);
    };

    footer.append(hint, cancelBtn, applyBtn);
    card.append(preview, input, footer);
    host.append(card);
    unregisterFlush = registerWidgetFlusher(card, () => {
      if (settled) {
        return;
      }
      if (input.value.trim()) {
        commit(false);
      } else if (!initialTex) {
        cancel();
      }
    });
    syncPreview();
    requestAnimationFrame(() => {
      if (
        !settled &&
        !blurred &&
        card.isConnected &&
        document.activeElement !== input
      ) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
  }

  if (autoEdit && editable) {
    openInPlace();
  } else {
    renderView();
  }
  return () => {
    unregisterFlush?.();
    unregisterFlush = null;
  };
}

// Native in-place footnote definition row (type directly without a modal).
export function renderInPlaceFootnote(
  footId: string,
  badgeNumber: string,
  initialBody: string,
  editable: boolean,
  onSave: (nextSource: string, interactive?: boolean) => void,
  onJumpToRef?: () => void,
  registerCleanup?: (fn: () => void) => void,
  onFinishInteractive?: () => void,
) {
  const section = document.createElement("section");
  section.className = "prose native-footnote";
  section.dataset.definition = footId;
  section.dir = "auto";

  const badge = document.createElement("sup");
  badge.className = "fn-badge";
  badge.dataset.foot = footId;
  badge.textContent = badgeNumber;
  badge.title = t("Jump to reference", "رفتن به ارجاع");
  badge.onclick = (event) => {
    event.stopPropagation();
    onJumpToRef?.();
  };

  section.append(badge);

  if (!editable) {
    const text = document.createElement("span");
    text.className = "fn-readonly-text";
    text.dir = "auto";
    text.textContent = initialBody;
    section.append(text);
    return section;
  }

  const input = document.createElement("textarea");
  input.className = "fn-inline-input";
  input.rows = 1;
  input.dir = "auto";
  input.value = initialBody;
  input.placeholder = t("Write footnote text…", "متن پانویس را بنویسید…");
  input.setAttribute("aria-label", t("Footnote", "پانویس") + " " + badgeNumber);

  const resize = () => {
    input.style.height = "auto";
    input.style.height = Math.max(24, input.scrollHeight) + "px";
  };

  let committedOnEnter = false;
  function commit(interactive = false) {
    const value = input.value.trim();
    if (!value || value === initialBody) {
      input.value = initialBody;
      resize();
      if (interactive) {
        onFinishInteractive?.();
      }
      return;
    }
    const nextSource = /^\[\^[^\]]+\]:/.test(value)
      ? value
      : "[^" + footId + "]: " + value.replaceAll("\n", "\n    ");
    onSave(nextSource, interactive);
  }

  input.oninput = resize;
  input.onkeydown = (event) => {
    event.stopPropagation();
    if (event.isComposing) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      input.value = initialBody;
      resize();
      input.blur();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      committedOnEnter = true;
      commit(true);
    }
  };
  input.onblur = () => {
    if (committedOnEnter) {
      committedOnEnter = false;
      return;
    }
    commit(false);
  };
  const unreg = registerWidgetFlusher(section, () => commit(false));
  registerCleanup?.(unreg);

  section.append(input);
  requestAnimationFrame(resize);
  return section;
}

// Native in-place Mermaid diagram card with Preview / Code / Split modes.
export function mountInPlaceMermaid(
  host: HTMLElement,
  initialCode: string,
  editable: boolean,
  onSave: (code: string) => void,
) {
  let mode: "preview" | "code" | "split" = "preview";
  let draft = initialCode;

  const card = document.createElement("section");
  card.className = "diagram-card";
  card.dir = t("ltr", "rtl");

  const header = document.createElement("div");
  header.className = "diagram-header";
  const label = document.createElement("span");
  label.className = "diagram-label";
  label.textContent = t("Diagram · Mermaid", "نمودار · Mermaid");
  header.append(label);

  const tabs = document.createElement("div");
  tabs.className = "diagram-tabs";
  const modeButtons: Record<string, HTMLButtonElement> = {};
  if (editable) {
    for (const [key, en, fa] of [
      ["preview", "Preview", "پیش‌نمایش"],
      ["split", "Split", "دوتایی"],
      ["code", "Code", "کد"],
    ] as const) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = t(en, fa);
      btn.onclick = (event) => {
        event.stopPropagation();
        mode = key;
        syncView();
      };
      modeButtons[key] = btn;
      tabs.append(btn);
    }
    header.append(tabs);
  }

  const body = document.createElement("div");
  body.className = "diagram-body";

  const preview = document.createElement("div");
  preview.className = "diagram-preview";
  preview.dir = "ltr";

  const editorWrap = document.createElement("div");
  editorWrap.className = "diagram-editor";
  const textarea = document.createElement("textarea");
  textarea.dir = "ltr";
  textarea.spellcheck = false;
  textarea.rows = Math.max(4, initialCode.split("\n").length + 1);
  textarea.value = initialCode;
  textarea.setAttribute("aria-label", t("Mermaid diagram", "نمودار Mermaid"));
  editorWrap.append(textarea);

  let renderToken = 0;
  async function renderDiagram(source: string) {
    const token = ++renderToken;
    try {
      const { default: mermaid } = await import("mermaid");
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        htmlLabels: false,
        flowchart: { htmlLabels: false },
        theme:
          document.documentElement.dataset.theme === "dark"
            ? "dark"
            : "neutral",
      });
      const result = await mermaid.render(
        "m" + crypto.randomUUID().replaceAll("-", ""),
        source.trim() || "flowchart LR\n  A --> B",
      );
      if (token === renderToken) {
        preview.innerHTML = DOMPurify.sanitize(result.svg);
      }
    } catch (error) {
      if (token === renderToken) {
        preview.textContent = String(error);
      }
    }
  }

  let debounce: number;
  textarea.oninput = () => {
    draft = textarea.value;
    window.clearTimeout(debounce);
    debounce = window.setTimeout(() => {
      void renderDiagram(draft);
    }, 240);
  };
  const commitDiagram = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== initialCode.trim()) {
      onSave(trimmed);
    }
  };
  textarea.onkeydown = (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      draft = initialCode;
      textarea.value = initialCode;
      void renderDiagram(initialCode);
      mode = "preview";
      syncView();
    }
  };
  textarea.onblur = commitDiagram;

  function syncView() {
    body.className = "diagram-body mode-" + mode;
    preview.hidden = mode === "code";
    editorWrap.hidden = mode === "preview";
    for (const [key, btn] of Object.entries(modeButtons)) {
      btn.setAttribute("aria-pressed", String(key === mode));
    }
    if (mode !== "preview") {
      requestAnimationFrame(() => textarea.focus({ preventScroll: true }));
    }
  }

  body.append(preview, editorWrap);
  card.append(header, body);
  host.replaceChildren(card);
  let unregDiagram: (() => void) | null = null;
  if (editable) {
    unregDiagram = registerWidgetFlusher(card, commitDiagram);
  }
  syncView();
  void renderDiagram(initialCode);
  return () => {
    unregDiagram?.();
    unregDiagram = null;
  };
}

// Native in-place HTML block card with Preview / Split / Code modes (sanitized).
export function mountInPlaceHtml(
  host: HTMLElement,
  initialHtml: string,
  editable: boolean,
  onSave: (html: string) => void,
  autoEdit = false,
) {
  let mode: "preview" | "code" | "split" =
    editable && (autoEdit || !initialHtml.trim()) ? "split" : "preview";
  let draft = initialHtml;

  const card = document.createElement("section");
  card.className = "html-card";
  card.dir = t("ltr", "rtl");

  const header = document.createElement("div");
  header.className = "diagram-header";
  const label = document.createElement("span");
  label.className = "diagram-label";
  label.textContent = "HTML";
  header.append(label);

  const tabs = document.createElement("div");
  tabs.className = "diagram-tabs";
  const modeButtons: Record<string, HTMLButtonElement> = {};
  if (editable) {
    for (const [key, en, fa] of [
      ["preview", "Preview", "پیش‌نمایش"],
      ["split", "Split", "دوتایی"],
      ["code", "Code", "کد"],
    ] as const) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = t(en, fa);
      btn.onclick = (event) => {
        event.stopPropagation();
        mode = key;
        syncView();
      };
      modeButtons[key] = btn;
      tabs.append(btn);
    }
    header.append(tabs);
  }

  const body = document.createElement("div");
  body.className = "diagram-body";

  const preview = document.createElement("div");
  preview.className = "html-preview prose";
  preview.dir = "auto";

  const editorWrap = document.createElement("div");
  editorWrap.className = "diagram-editor";
  const textarea = document.createElement("textarea");
  textarea.dir = "ltr";
  textarea.spellcheck = false;
  textarea.rows = Math.max(3, initialHtml.split("\n").length + 1);
  textarea.value = initialHtml;
  textarea.placeholder = "<div>…</div>";
  textarea.setAttribute("aria-label", "HTML");
  editorWrap.append(textarea);

  function renderPreview(source: string) {
    const sanitized = clean(source);
    if (sanitized.trim()) {
      preview.innerHTML = sanitized;
    } else if (source.trim()) {
      preview.textContent = source.trim();
    } else {
      preview.textContent = t("Empty HTML block", "بلوک HTML خالی");
    }
  }

  textarea.oninput = () => {
    draft = textarea.value;
    renderPreview(draft);
  };
  const commitHtml = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== initialHtml.trim()) {
      onSave(draft);
    }
  };
  textarea.onkeydown = (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      draft = initialHtml;
      textarea.value = initialHtml;
      renderPreview(initialHtml);
      mode = "preview";
      syncView();
    }
  };
  textarea.onblur = commitHtml;

  function syncView() {
    body.className = "diagram-body mode-" + mode;
    preview.hidden = mode === "code";
    editorWrap.hidden = mode === "preview";
    for (const [key, btn] of Object.entries(modeButtons)) {
      btn.setAttribute("aria-pressed", String(key === mode));
    }
    if (mode !== "preview") {
      requestAnimationFrame(() => textarea.focus({ preventScroll: true }));
    }
  }

  body.append(preview, editorWrap);
  card.append(header, body);
  host.replaceChildren(card);
  let unregHtml: (() => void) | null = null;
  if (editable) {
    unregHtml = registerWidgetFlusher(card, commitHtml);
  }
  renderPreview(initialHtml);
  syncView();
  return () => {
    unregHtml?.();
    unregHtml = null;
  };
}

// Native in-place embed card for embedded notes and PDF files (no floating modal).
export function mountInPlaceEmbed(
  host: HTMLElement,
  initialTarget: string,
  origin: string,
  noteSource: string,
  editable: boolean,
  onSave: (target: string) => void,
  onRemove?: () => void,
  autoEdit = false,
) {
  let editing = editable && (autoEdit || !initialTarget.trim());

  const card = document.createElement("div");
  card.className = "embed-card";
  card.dir = t("ltr", "rtl");

  const header = document.createElement("div");
  header.className = "embed-header";

  const body = document.createElement("div");
  body.className = "embed-body";

  async function renderPreview(target: string) {
    body.replaceChildren();
    const cleaned = target.trim();
    if (!cleaned) {
      const placeholder = document.createElement("span");
      placeholder.className = "embed-empty";
      placeholder.textContent = t(
        "Choose a note or file to embed",
        "یادداشت یا فایل موردنظر را برای تعبیه انتخاب کنید",
      );
      body.append(placeholder);
      return;
    }
    const item = blocks("![[" + cleaned + "]]")[0];
    if (!item) {
      body.textContent = cleaned;
      return;
    }
    const rendered = await renderBlock(item, {
      source: noteSource,
      origin,
      live: false,
    });
    body.append(rendered);
  }

  let unregisterEmbedFlush: (() => void) | null = null;
  function renderHeader() {
    unregisterEmbedFlush?.();
    unregisterEmbedFlush = null;
    header.replaceChildren();
    if (editing && editable) {
      const wrap = document.createElement("div");
      wrap.className = "embed-picker";

      const input = document.createElement("input");
      input.className = "embed-target-input";
      input.dir = "ltr";
      input.value = initialTarget;
      input.placeholder = t("Note or file name…", "نام یادداشت یا فایل…");
      input.setAttribute("aria-label", t("Embed", "تعبیه"));

      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.className = "primary";
      applyBtn.textContent = t("Done", "تأیید");

      const suggestions = document.createElement("div");
      suggestions.className = "embed-suggestions";

      const commit = (explicit?: string) => {
        unregisterEmbedFlush?.();
        unregisterEmbedFlush = null;
        const next = (explicit ?? input.value).trim();
        editing = false;
        if (!next) {
          if (!initialTarget && onRemove) {
            onRemove();
            return;
          }
          renderHeader();
          return;
        }
        if (next !== initialTarget) {
          onSave(next);
        } else {
          renderHeader();
        }
      };

      const renderSuggestions = () => {
        const query = input.value.trim().toLowerCase();
        suggestions.replaceChildren();
        const matches = get()
          .snapshot.entries.filter(
            (entry) =>
              !entry.directory &&
              entry.name !== origin &&
              entry.name.toLowerCase().includes(query),
          )
          .slice(0, 6);
        for (const entry of matches) {
          const item = document.createElement("button");
          item.type = "button";
          item.className = "embed-suggestion";
          item.textContent = entry.name.replace(/\.md$/i, "");
          item.title = entry.name;
          item.onmousedown = (event) => event.preventDefault();
          item.onclick = (event) => {
            event.stopPropagation();
            commit(entry.name);
          };
          suggestions.append(item);
        }
        suggestions.hidden = !suggestions.children.length;
      };

      input.oninput = renderSuggestions;
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.isComposing) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          unregisterEmbedFlush?.();
          unregisterEmbedFlush = null;
          editing = false;
          if (!initialTarget && onRemove) {
            onRemove();
          } else {
            renderHeader();
          }
        } else if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      };
      applyBtn.onmousedown = (event) => event.preventDefault();
      applyBtn.onclick = (event) => {
        event.stopPropagation();
        commit();
      };

      const row = document.createElement("div");
      row.className = "embed-picker-row";
      row.append(input, applyBtn);
      wrap.append(row, suggestions);
      header.append(wrap);
      unregisterEmbedFlush = registerWidgetFlusher(wrap, () => {
        if (editing) {
          commit();
        }
      });
      renderSuggestions();
      requestAnimationFrame(() => {
        input.focus({ preventScroll: true });
        input.select();
      });
      return;
    }

    const label = document.createElement("span");
    label.className = "embed-target-label";
    label.dir = "auto";
    label.textContent =
      initialTarget.replace(/\.md$/i, "") || t("Embed", "تعبیه");
    header.append(label);

    const actions = document.createElement("div");
    actions.className = "embed-actions";
    if (initialTarget.trim()) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.textContent = t("Open", "باز کردن");
      openBtn.onclick = (event) => {
        event.stopPropagation();
        follow(initialTarget.trim(), origin).catch(notify);
      };
      actions.append(openBtn);
    }
    if (editable) {
      const changeBtn = document.createElement("button");
      changeBtn.type = "button";
      changeBtn.textContent = t("Change", "تغییر");
      changeBtn.onclick = (event) => {
        event.stopPropagation();
        editing = true;
        renderHeader();
      };
      actions.append(changeBtn);
      if (onRemove) {
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "danger";
        removeBtn.textContent = "×";
        removeBtn.title = t("Remove", "حذف");
        removeBtn.setAttribute("aria-label", removeBtn.title);
        removeBtn.onclick = (event) => {
          event.stopPropagation();
          onRemove();
        };
        actions.append(removeBtn);
      }
    }
    header.append(actions);
  }

  card.append(header, body);
  host.replaceChildren(card);
  renderHeader();
  void renderPreview(initialTarget);
  return () => {
    unregisterEmbedFlush?.();
    unregisterEmbedFlush = null;
  };
}

// Native in-place Markdown link reference definition row (`[id]: url "title"`).
export function renderInPlaceLinkDef(
  refId: string,
  initialUrl: string,
  initialTitle: string,
  editable: boolean,
  onSave: (nextSource: string, interactive?: boolean) => void,
  registerCleanup?: (fn: () => void) => void,
  onFinishInteractive?: () => void,
) {
  const row = document.createElement("section");
  row.className = "native-footnote native-ref-def";
  row.dataset.referenceDef = refId;
  row.dir = t("ltr", "rtl");

  const badge = document.createElement("span");
  badge.className = "fn-badge ref-def-badge";
  badge.dir = "ltr";
  badge.textContent = "[" + refId + "]";
  row.append(badge);

  if (!editable) {
    const link = document.createElement("span");
    link.className = "ref-def-readonly";
    link.dir = "ltr";
    link.textContent =
      initialUrl + (initialTitle ? ' "' + initialTitle + '"' : "");
    row.append(link);
    return row;
  }

  const input = document.createElement("input");
  input.className = "fn-inline-input ref-def-input";
  input.dir = "ltr";
  input.value = initialUrl;
  input.placeholder = t("URL or note", "نشانی یا یادداشت");
  input.setAttribute(
    "aria-label",
    t("Reference target", "مقصد ارجاع") + " " + refId,
  );

  let committedOnEnter = false;
  const commit = (interactive = false) => {
    const next = input.value.trim();
    if (!next || next === initialUrl) {
      input.value = initialUrl;
      if (interactive) {
        onFinishInteractive?.();
      }
      return;
    }
    const formatted =
      /\s/.test(next) && !/^<.*>$/.test(next) ? "<" + next + ">" : next;
    const suffix = initialTitle
      ? ' "' + initialTitle.replaceAll('"', '\\"') + '"'
      : "";
    onSave("[" + refId + "]: " + formatted + suffix, interactive);
  };

  input.onkeydown = (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      input.value = initialUrl;
      input.blur();
    } else if (event.key === "Enter") {
      event.preventDefault();
      committedOnEnter = true;
      commit(true);
    }
  };
  input.onblur = () => {
    if (committedOnEnter) {
      committedOnEnter = false;
      return;
    }
    commit(false);
  };
  const unreg = registerWidgetFlusher(row, () => commit(false));
  registerCleanup?.(unreg);

  row.append(input);
  return row;
}
