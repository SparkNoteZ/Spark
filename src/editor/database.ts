// A query stores its view definition only. YAML edits go through the revision-aware service.
import { api, get, openNote, notify, t } from "../renderer/store";
import { chooseAction } from "../renderer/menu";

const COLUMN_TYPES = [
  { value: "text", en: "Text", fa: "متن" },
  { value: "number", en: "Number", fa: "عدد" },
  { value: "date", en: "Date", fa: "تاریخ" },
  { value: "checkbox", en: "Checkbox", fa: "تیک" },
  { value: "link", en: "Link", fa: "پیوند" },
  { value: "select", en: "Select", fa: "انتخاب تکی" },
  { value: "multiple", en: "Multi-select", fa: "چندانتخابی" },
] as const;

export function database(language: string, source: string, editable = false) {
  const vault = get().root;
  const model = JSON.parse(source);
  const query = language === "spark-query";
  const root = document.createElement("div");
  root.className = "database";
  const bar = document.createElement("div");
  bar.className = "database-bar";

  const filter = document.createElement("input");
  filter.dir = "auto";
  filter.placeholder = t("Filter rows…", "فیلتر ردیف‌ها…");
  filter.onkeydown = (event) => event.stopPropagation();

  const table = document.createElement("table");
  const add = document.createElement("button");
  add.type = "button";
  add.textContent = t("+ Row", "+ ردیف");
  const column = document.createElement("button");
  column.type = "button";
  column.textContent = t("+ Column", "+ ستون");

  bar.append(filter);

  const update = () =>
    root.dispatchEvent(
      new CustomEvent("database", {
        bubbles: true,
        detail: JSON.stringify(model, null, 2),
      }),
    );

  if (query) {
    const scope = document.createElement("input");
    scope.className = "database-scope";
    scope.dir = "ltr";
    scope.value = model.path ?? "";
    scope.disabled = !editable;
    scope.placeholder = t("Folder scope (all)", "محدوده پوشه (همه)");
    scope.setAttribute("aria-label", t("Folder scope", "محدوده پوشه"));
    scope.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        scope.blur();
      }
    };
    scope.onblur = () => {
      const next = scope.value.trim();
      if (next !== (model.path ?? "")) {
        model.path = next;
        update();
      }
    };
    bar.append(scope);
  } else {
    bar.append(add);
  }
  bar.append(column);

  // Native in-place column creator row (replaces chained ask() popups).
  const columnForm = document.createElement("div");
  columnForm.className = "database-column-form";
  columnForm.hidden = true;

  const colNameInput = document.createElement("input");
  colNameInput.dir = "auto";
  colNameInput.placeholder = t("Column name…", "نام ستون…");
  colNameInput.setAttribute("aria-label", t("Column name", "نام ستون"));

  const colTypeSelect = document.createElement("select");
  colTypeSelect.setAttribute("aria-label", t("Column type", "نوع ستون"));
  for (const item of COLUMN_TYPES) {
    colTypeSelect.add(new Option(t(item.en, item.fa), item.value));
  }

  const colOptionsInput = document.createElement("input");
  colOptionsInput.dir = "auto";
  colOptionsInput.hidden = true;
  colOptionsInput.placeholder = t(
    "Options separated by commas",
    "گزینه‌ها با ویرگول جدا شوند",
  );
  colOptionsInput.setAttribute(
    "aria-label",
    t("Column options", "گزینه‌های ستون"),
  );

  const colAddBtn = document.createElement("button");
  colAddBtn.type = "button";
  colAddBtn.className = "primary";
  colAddBtn.textContent = t("Add", "افزودن");

  const colCancelBtn = document.createElement("button");
  colCancelBtn.type = "button";
  colCancelBtn.textContent = t("Cancel", "لغو");

  const syncOptionsVisibility = () => {
    colOptionsInput.hidden = !["select", "multiple"].includes(
      colTypeSelect.value,
    );
  };
  colTypeSelect.onchange = syncOptionsVisibility;

  const closeColumnForm = () => {
    columnForm.remove();
    colNameInput.value = "";
    colOptionsInput.value = "";
    colTypeSelect.value = "text";
    syncOptionsVisibility();
  };

  function available(name: string, renaming = false) {
    if (
      ["__proto__", "constructor", "prototype"].includes(name) ||
      (query && name === "Note") ||
      model.columns.some((field) => field.name === name) ||
      (renaming && model.rows?.some((row) => Object.hasOwn(row, name)))
    ) {
      notify(
        t(
          "Choose a unique, non-reserved column name",
          "نامی یکتا و غیررزروشده برای ستون انتخاب کنید",
        ),
      );
      return false;
    }
    return true;
  }

  const submitColumnForm = () => {
    const name = colNameInput.value.trim();
    if (!name || !available(name)) {
      colNameInput.focus();
      return;
    }
    const type = colTypeSelect.value;
    const options = ["select", "multiple"].includes(type)
      ? colOptionsInput.value
          .split(/[,،]/)
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
    model.columns.push({ name, type, options });
    closeColumnForm();
    update();
  };

  for (const el of [colNameInput, colOptionsInput, colTypeSelect]) {
    el.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        closeColumnForm();
      } else if (event.key === "Enter") {
        event.preventDefault();
        submitColumnForm();
      }
    };
  }
  colAddBtn.onclick = submitColumnForm;
  colCancelBtn.onclick = closeColumnForm;
  columnForm.append(
    colNameInput,
    colTypeSelect,
    colOptionsInput,
    colAddBtn,
    colCancelBtn,
  );

  root.append(bar, table);
  let sortKey = "";
  let reverse = false;

  function startInlineColumnRename(
    cell: HTMLTableCellElement,
    fieldIndex: number,
  ) {
    const field = model.columns[fieldIndex];
    if (!field) {
      return;
    }
    const oldName = field.name;
    const input = document.createElement("input");
    input.className = "db-col-rename";
    input.dir = "auto";
    input.value = oldName;
    input.setAttribute("aria-label", t("Rename column", "تغییر نام ستون"));
    cell.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (commit: boolean) => {
      if (done) {
        return;
      }
      done = true;
      const next = input.value.trim();
      if (commit && next && next !== oldName && available(next, true)) {
        field.name = next;
        for (const row of model.rows ?? []) {
          if (Object.prototype.hasOwnProperty.call(row, oldName)) {
            row[next] = row[oldName];
            delete row[oldName];
          }
        }
        if (sortKey === oldName) {
          sortKey = next;
        }
        update();
      } else {
        draw();
      }
    };
    input.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    };
    input.onblur = () => finish(true);
  }

  function draw() {
    const header = table.createTHead();
    table.replaceChildren(header);
    header.replaceChildren();
    const headings = header.insertRow();
    const revisions = new Map<string, string>();
    const columns = [...model.columns];
    let rows = [...(model.rows ?? [])];
    if (query) {
      columns.unshift({ name: "Note", type: "link" });
      rows = get()
        .snapshot.entries.filter(
          (entry) =>
            entry.name.endsWith(".md") &&
            (!model.path ||
              entry.name.startsWith(model.path.replace(/\/+$/, "") + "/")),
        )
        .map((entry) => {
          revisions.set(entry.name, entry.revision);
          return { ...entry.fields, Note: entry.name };
        });
    }
    for (const field of columns) {
      const cell = headings.insertCell();
      const wrap = document.createElement("div");
      wrap.className = "db-th-inner";

      const titleBtn = document.createElement("button");
      titleBtn.type = "button";
      titleBtn.className = "db-th-sort";
      const indicator = sortKey === field.name ? (reverse ? " ↓" : " ↑") : "";
      titleBtn.textContent =
        (query && field.name === "Note" ? t("Note", "یادداشت") : field.name) +
        indicator;
      cell.setAttribute("role", "columnheader");
      if (sortKey === field.name) {
        cell.setAttribute("aria-sort", reverse ? "descending" : "ascending");
      }
      titleBtn.onclick = () => {
        reverse = sortKey === field.name && !reverse;
        sortKey = field.name;
        draw();
      };
      wrap.append(titleBtn);

      const modelIndex = model.columns.indexOf(field);
      if (editable && modelIndex >= 0) {
        const menuBtn = document.createElement("button");
        menuBtn.type = "button";
        menuBtn.className = "db-th-menu";
        menuBtn.textContent = "⋯";
        menuBtn.title = t("Column options", "گزینه‌های ستون");
        menuBtn.setAttribute("aria-label", menuBtn.title);
        menuBtn.onclick = async (event) => {
          event.stopPropagation();
          const action = await chooseAction(menuBtn, [
            {
              value: "sort-asc",
              label: t("Sort ascending", "مرتب‌سازی صعودی"),
              literal: true,
            },
            {
              value: "sort-desc",
              label: t("Sort descending", "مرتب‌سازی نزولی"),
              literal: true,
            },
            {
              value: "rename",
              label: t("Rename column", "تغییر نام ستون"),
              literal: true,
              separatorBefore: true,
            },
            {
              value: "delete",
              label: t("Delete column", "حذف ستون"),
              literal: true,
              danger: true,
            },
          ]);
          if (action === "sort-asc") {
            sortKey = field.name;
            reverse = false;
            draw();
          } else if (action === "sort-desc") {
            sortKey = field.name;
            reverse = true;
            draw();
          } else if (action === "rename") {
            startInlineColumnRename(cell, modelIndex);
          } else if (action === "delete") {
            model.columns.splice(modelIndex, 1);
            update();
          }
        };
        wrap.append(menuBtn);
      }
      cell.append(wrap);
    }
    if (editable && !query) {
      const actionHead = headings.insertCell();
      actionHead.className = "db-row-action-col";
    }
    const body = table.createTBody();
    if (sortKey) {
      rows.sort(
        (a, b) =>
          String(a[sortKey] ?? "").localeCompare(
            String(b[sortKey] ?? ""),
            undefined,
            {
              numeric: true,
            },
          ) * (reverse ? -1 : 1),
      );
    }
    for (const row of rows) {
      if (
        filter.value &&
        !columns.some((field) =>
          String(row[field.name] ?? "")
            .toLowerCase()
            .includes(filter.value.toLowerCase()),
        )
      ) {
        continue;
      }
      const tr = body.insertRow();
      for (const field of columns) {
        const key = field.name;
        const cell = tr.insertCell();
        if (query && key === "Note") {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "db-note-link";
          button.textContent = row.Note;
          button.onclick = () => openNote(row.Note);
          cell.append(button);
          continue;
        }
        const input = document.createElement(
          ["select", "multiple"].includes(field.type) ? "select" : "input",
        );
        if (input instanceof HTMLSelectElement) {
          input.multiple = field.type === "multiple";
          if (!input.multiple) {
            input.add(new Option("—", ""));
          }
          for (const value of field.options ?? []) {
            input.add(
              new Option(
                value,
                value,
                false,
                [row[key]].flat().includes(value),
              ),
            );
          }
        } else {
          input.type = field.type === "link" ? "url" : field.type;
          input.checked = Boolean(row[key]);
          input.value = row[key] ?? "";
        }
        input.dir = "auto";
        input.setAttribute("aria-label", key);
        input.disabled = !editable;
        input.onkeydown = (event) => event.stopPropagation();
        input.onchange = async () => {
          if (!editable || !root.isConnected || get().root !== vault) {
            return;
          }
          let value: any = input.value;
          if (input instanceof HTMLInputElement && input.type === "checkbox") {
            value = input.checked;
          }
          if (field.type === "number") {
            value = value === "" ? null : Number(value);
          }
          if (input instanceof HTMLSelectElement && input.multiple) {
            value = Array.from(input.selectedOptions, (option) => option.value);
          }
          if (query) {
            if (get().notes.get(row.Note)?.dirty) {
              notify("Save pending edits first");
              draw();
              return;
            }
            const result = await api.fields({
              vault,
              name: row.Note,
              key,
              value,
              revision: revisions.get(row.Note),
            });
            if (result.conflict) {
              notify("File changed. Reload the table.");
              draw();
            } else {
              row[key] = value;
              revisions.set(row.Note, result.revision);
            }
          } else {
            row[key] = value;
            update();
          }
        };
        cell.append(input);
      }
      if (editable && !query) {
        const actionCell = tr.insertCell();
        actionCell.className = "db-row-action-col";
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "db-row-del";
        delBtn.textContent = "×";
        delBtn.title = t("Delete row", "حذف ردیف");
        delBtn.setAttribute("aria-label", delBtn.title);
        delBtn.onclick = () => {
          const idx = model.rows.indexOf(row);
          if (idx >= 0) {
            model.rows.splice(idx, 1);
            update();
          }
        };
        actionCell.append(delBtn);
      }
    }
    if (!body.rows.length) {
      const empty = body.insertRow().insertCell();
      empty.colSpan = Math.max(1, headings.cells.length);
      empty.className = "db-empty";
      empty.textContent = filter.value
        ? t("No matching rows", "ردیفی پیدا نشد")
        : t("No rows", "بدون ردیف");
    }
  }
  filter.oninput = draw;
  filter.setAttribute("aria-label", filter.placeholder);
  add.onclick = () => {
    model.rows.push({});
    update();
  };
  column.onclick = () => {
    if (!editable) {
      return;
    }
    if (columnForm.isConnected) {
      closeColumnForm();
    } else {
      columnForm.hidden = false;
      bar.after(columnForm);
      colNameInput.focus();
    }
  };
  add.disabled = column.disabled = !editable;
  draw();
  return root;
}
