import {
  ARTICLE_TITLE_TYPE,
  TABLE_OF_CONTENTS_TYPE,
  extractDocumentOutline,
  isArticleTitleBlock,
  isTableOfContentsBlock,
  normalizeArticleTitle,
  resolveArticleTitle,
} from "../core/articleBlocks.js";
import { asset } from "../core/render";
import { objectFields } from "../core/extensions";
import { fallback } from "../core/objectBlocks.js";
import {
  fallbackDirection,
  get,
  registerWidgetFlusher,
  subscribe,
  t,
} from "../renderer/store";
import { pickImage, upload } from "./media";

export type ObjectBlockContext = {
  noteName?: string;
  getSource?: () => string;
  getModifiedAt?: () => number | null | undefined;
  onCleanup?: (fn: () => void) => void;
};

// Only the host constructs DOM controls. Plugin definitions supply field names.
export async function objectBlock(
  source: string | object,
  editable: boolean,
  context?: ObjectBlockContext,
) {
  const value =
    typeof source === "string" ? JSON.parse(source) : structuredClone(source);
  const container = document.createElement("section");
  container.className = "spark-object";
  const controls = document.createElement("div");
  controls.className = "object-controls";
  const body = document.createElement("div");
  container.append(body);
  if (editable) {
    container.prepend(controls);
  }
  function commit() {
    container.dispatchEvent(
      new CustomEvent("database", {
        bubbles: true,
        detail: JSON.stringify(value),
      }),
    );
  }
  function select(
    label: string,
    options: (string | { value: string; label: string })[],
    current: string,
    apply: (v: string) => void,
  ) {
    const field = document.createElement("select");
    field.setAttribute("aria-label", label);
    const values: string[] = [];
    for (const entry of options) {
      const option =
        typeof entry === "string" ? { value: entry, label: entry } : entry;
      values.push(option.value);
      field.add(new Option(option.label, option.value));
    }
    if (values.includes(current)) {
      field.value = current;
    }
    field.onchange = () => {
      apply(field.value);
      commit();
    };
    controls.append(field);
  }
  function textField(label: string, text: string, apply: (v: string) => void) {
    const node = document.createElement("div");
    node.dir = "auto";
    node.textContent = text;
    node.style.whiteSpace = "pre-wrap";
    if (editable) {
      node.contentEditable = "plaintext-only";
      node.setAttribute("role", "textbox");
      node.setAttribute("aria-label", label);
      node.onkeydown = (event) => event.stopPropagation();
      node.onblur = () => {
        if (node.innerText !== text) {
          apply(node.innerText);
          commit();
        }
      };
    }
    body.append(node);
  }
  if (value.version !== 1) {
    controls.remove();
    body.textContent = fallback(value);
    return container;
  }
  if (isArticleTitleBlock(value)) {
    const config = normalizeArticleTitle(value);
    let committedJson = JSON.stringify(config);
    container.classList.add("spark-article-title");
    container.dataset.sparkBlock = ARTICLE_TITLE_TYPE;
    container.dataset.sparkObject = committedJson;
    controls.classList.add("article-title-controls");
    body.className = "article-title-preview";

    const commitConfig = () => {
      const nextJson = JSON.stringify(config);
      if (nextJson === committedJson) {
        return;
      }
      committedJson = nextJson;
      container.dataset.sparkObject = nextJson;
      container.dispatchEvent(
        new CustomEvent("database", {
          bubbles: true,
          detail: nextJson,
        }),
      );
    };

    const resolveCurrent = () => {
      const shell = get();
      const noteName = context?.noteName ?? shell.active;
      const note = noteName ? shell.notes.get(noteName) : undefined;
      const noteSource = context?.getSource
        ? context.getSource()
        : (note?.text ?? "");
      const modifiedAt = context?.getModifiedAt
        ? context.getModifiedAt()
        : note?.modifiedAt;
      const outline = extractDocumentOutline(noteSource, fallbackDirection());
      return resolveArticleTitle(config, {
        heading: outline.firstH1,
        fileName: noteName,
        author: shell.preferences.author ?? "",
        modifiedAt,
        language: shell.preferences.language ?? "en",
      });
    };

    const renderPreview = () => {
      const resolved = resolveCurrent();
      body.replaceChildren();
      if (!resolved.lines.length) {
        const empty = document.createElement("p");
        empty.className = "article-title-empty";
        empty.textContent = t(
          "Article title (all fields hidden or empty)",
          "عنوان مقاله (همهٔ فیلدها پنهان یا خالی هستند)",
        );
        body.append(empty);
        return;
      }
      for (const line of resolved.lines) {
        const row = document.createElement("div");
        row.className =
          "article-title-line article-title-" +
          (line.role === "title" ? "main" : line.role);
        row.dir = line.rtl ? "rtl" : "ltr";
        row.textContent = line.text;
        body.append(row);
      }
    };

    if (editable) {
      const fieldSpecs = [
        {
          key: "title" as const,
          label: t("Title", "عنوان"),
          modeLabel: t("Title mode", "حالت عنوان"),
          manualLabel: t("Manual title", "عنوان دستی"),
          placeholder: t("Enter article title…", "عنوان مقاله را بنویسید…"),
        },
        {
          key: "author" as const,
          label: t("Author", "نویسنده"),
          modeLabel: t("Author mode", "حالت نویسنده"),
          manualLabel: t("Manual author", "نویسندهٔ دستی"),
          placeholder: t("Enter author name…", "نام نویسنده را بنویسید…"),
        },
        {
          key: "date" as const,
          label: t("Date", "تاریخ"),
          modeLabel: t("Date mode", "حالت تاریخ"),
          manualLabel: t("Manual date", "تاریخ دستی"),
          placeholder: t("Enter date text…", "تاریخ را بنویسید…"),
        },
      ];
      const modeOptions = [
        { value: "auto", label: t("Auto", "خودکار") },
        { value: "manual", label: t("Manual", "دستی") },
        { value: "hidden", label: t("Hidden", "پنهان") },
      ];
      for (const spec of fieldSpecs) {
        const row = document.createElement("div");
        row.className = "article-title-control-row";
        const label = document.createElement("span");
        label.className = "article-title-control-label";
        label.textContent = spec.label;

        const modeSelect = document.createElement("select");
        modeSelect.setAttribute("aria-label", spec.modeLabel);
        for (const option of modeOptions) {
          modeSelect.add(new Option(option.label, option.value));
        }
        modeSelect.value = config[spec.key].mode;
        modeSelect.onchange = () => {
          config[spec.key].mode = modeSelect.value;
          commitConfig();
        };
        row.append(label, modeSelect);

        if (config[spec.key].mode === "manual") {
          const input = document.createElement("input");
          input.type = "text";
          input.dir = "auto";
          input.className = "article-title-manual-input";
          input.setAttribute("aria-label", spec.manualLabel);
          input.placeholder = spec.placeholder;
          input.value = config[spec.key].value;
          input.onkeydown = (event) => {
            event.stopPropagation();
            if (event.key === "Enter") {
              event.preventDefault();
              input.blur();
            }
          };
          input.oninput = () => {
            config[spec.key].value = input.value;
            renderPreview();
          };
          input.onblur = () => {
            config[spec.key].value = input.value;
            commitConfig();
          };
          row.append(input);
        }
        controls.append(row);
      }
      const unregisterFlusher = registerWidgetFlusher(container, commitConfig);
      context?.onCleanup?.(unregisterFlusher);
    }

    renderPreview();
    if (context?.onCleanup) {
      context.onCleanup(subscribe(renderPreview));
    }
    return container;
  }

  if (isTableOfContentsBlock(value)) {
    controls.remove();
    container.classList.add("spark-toc");
    container.dataset.sparkBlock = TABLE_OF_CONTENTS_TYPE;
    container.dataset.sparkObject = JSON.stringify({
      type: TABLE_OF_CONTENTS_TYPE,
      version: 1,
    });
    body.className = "toc-block-body";

    const renderToc = () => {
      const shell = get();
      const noteName = context?.noteName ?? shell.active;
      const note = noteName ? shell.notes.get(noteName) : undefined;
      const noteSource = context?.getSource
        ? context.getSource()
        : (note?.text ?? "");
      const outline = extractDocumentOutline(noteSource, fallbackDirection());
      body.replaceChildren();

      const header = document.createElement("div");
      header.className = "toc-block-header";
      const heading = document.createElement("strong");
      heading.textContent = t("Table of contents", "فهرست مطالب");
      const badge = document.createElement("span");
      badge.className = "toc-block-badge";
      badge.textContent = t("Auto", "خودکار");
      header.append(heading, badge);
      body.append(header);

      if (!outline.headings.length) {
        const empty = document.createElement("p");
        empty.className = "toc-block-empty";
        empty.textContent = t(
          "Add headings (H1–H3) to populate the table of contents.",
          "برای ساخت فهرست مطالب، تیتر (H1 تا H3) اضافه کنید.",
        );
        body.append(empty);
        return;
      }

      const minLevel = Math.min(...outline.headings.map((item) => item.level));
      const list = document.createElement("ol");
      list.className = "toc-block-list";
      for (const item of outline.headings) {
        const entry = document.createElement("li");
        entry.className = "toc-block-item";
        entry.dataset.tocDepth = String(Math.max(0, item.level - minLevel));
        entry.dir = item.rtl ? "rtl" : "ltr";
        entry.textContent = item.text;
        list.append(entry);
      }
      body.append(list);
    };

    renderToc();
    if (context?.onCleanup) {
      context.onCleanup(subscribe(renderToc));
    }
    return container;
  }
  const widths = ["50%", "75%", "100%"];
  const alignments = ["start", "center", "end"];
  if (widths.includes(value.width)) {
    container.style.width = value.width;
  }
  if (alignments.includes(value.align)) {
    body.style.textAlign = value.align;
  }
  select(
    t("Width", "عرض"),
    widths,
    value.width ?? "100%",
    (v) => (value.width = v),
  );
  select(
    t("Alignment", "تراز"),
    [
      { value: "start", label: t("Start", "شروع") },
      { value: "center", label: t("Center", "وسط") },
      { value: "end", label: t("End", "پایان") },
    ],
    value.align ?? "start",
    (v) => (value.align = v),
  );
  if (value.type === "columns" && value.children?.length === 2) {
    body.className = "object-columns";
    const split = [30, 40, 50, 60, 70].includes(value.split) ? value.split : 50;
    body.style.setProperty("--split", split + "fr " + (100 - split) + "fr");
    select(
      t("First column", "ستون اول"),
      ["30", "40", "50", "60", "70"],
      String(split),
      (v) => (value.split = Number(v)),
    );
    for (const [index, child] of value.children.entries()) {
      if (editable && child.type === "paragraph" && !child.text) {
        const add = document.createElement("button");
        add.textContent =
          t("Gallery in column", "گالری در ستون") + " " + (index + 1);
        add.onclick = () => {
          value.children[index] = { type: "gallery", version: 1, images: [] };
          commit();
        };
        controls.append(add);
      }
      if (child.type !== "paragraph") {
        const nested = await objectBlock(JSON.stringify(child), editable);
        nested.addEventListener("database", (event: CustomEvent) => {
          event.stopPropagation();
          value.children[index] = JSON.parse(event.detail);
          commit();
        });
        body.append(nested);
        continue;
      }
      textField(
        t("Column", "ستون") + " " + (index + 1),
        child.text,
        (v) => (child.text = v),
      );
    }
  } else if (value.type === "panel") {
    const colors = [
      { value: "#4388cd", label: t("Blue", "آبی") },
      { value: "#34946d", label: t("Green", "سبز") },
      { value: "#c17a22", label: t("Amber", "کهربایی") },
      { value: "#9967c9", label: t("Purple", "بنفش") },
    ];
    const allowed = colors.map((entry) => entry.value);
    body.className = "object-panel";
    body.style.borderInlineStartColor = allowed.includes(value.color)
      ? value.color
      : colors[0].value;
    select(
      t("Accent", "رنگ"),
      colors,
      value.color ?? colors[0].value,
      (v) => (value.color = v),
    );
    textField(t("Callout", "کادر"), value.text, (v) => (value.text = v));
  } else if (value.type === "gallery" && Array.isArray(value.images)) {
    body.className = "object-gallery";
    const paths = get()
      .snapshot.entries.filter(
        (e) => !e.directory && /\.(png|jpe?g|gif|webp)$/i.test(e.name),
      )
      .map((e) => e.name);
    select(
      t("Add image", "افزودن تصویر"),
      [t("Add image", "افزودن تصویر"), ...paths],
      "",
      (v) => {
        if (paths.includes(v)) {
          value.images.push(v);
        }
      },
    );
    if (editable) {
      const uploadBtn = document.createElement("button");
      uploadBtn.type = "button";
      uploadBtn.textContent = t("Upload image", "آپلود تصویر");
      uploadBtn.onclick = () =>
        pickImage(async (file) => {
          const uploaded = await upload(file);
          value.images.push(uploaded);
          commit();
        });
      controls.append(uploadBtn);
    }
    for (const [index, name] of value.images.entries()) {
      const photo = document.createElement("figure");
      const image = new Image();
      image.alt = String(name);
      if (paths.includes(name)) {
        image.src = await asset(name);
      }
      photo.append(image);
      if (editable) {
        const actions = document.createElement("div");
        actions.className = "object-gallery-actions";
        const remove = document.createElement("button");
        remove.className = "danger";
        remove.textContent = t("Remove", "حذف");
        remove.onclick = () => {
          value.images.splice(index, 1);
          commit();
        };
        if (index > 0) {
          const earlier = document.createElement("button");
          earlier.textContent = t("Move earlier", "انتقال به قبل");
          earlier.onclick = () => {
            value.images.splice(index, 1);
            value.images.splice(index - 1, 0, name);
            commit();
          };
          actions.append(earlier);
        }
        actions.append(remove);
        photo.append(actions);
      }
      body.append(photo);
    }
  } else {
    const definition = objectFields.get(value.type);
    if (
      !definition ||
      !value.values ||
      typeof value.values !== "object" ||
      Array.isArray(value.values)
    ) {
      controls.remove();
      body.textContent = fallback(value);
      return container;
    }
    for (const action of definition.actions) {
      const button = document.createElement("button");
      button.textContent = action.label;
      button.onclick = () => {
        if (objectFields.get(value.type) !== definition) {
          return;
        }
        value.values[action.field] = action.value;
        commit();
      };
      controls.append(button);
    }
    for (const key of definition.fields) {
      const label = document.createElement("strong");
      label.textContent = key;
      body.append(label);
      textField(key, String(value.values[key] ?? ""), (v) => {
        if (objectFields.get(value.type) === definition) {
          value.values[key] = v;
        }
      });
    }
  }
  return container;
}
