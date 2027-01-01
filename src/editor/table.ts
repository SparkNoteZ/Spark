import type { EditorView } from "@codemirror/view";
import { upload } from "./media";
import { anchored, button } from "./popover";
import {
  newGrid,
  cellRange,
  editCellSource,
  parseGrid,
  serializeGrid,
  moveColumn,
  pasteCells,
} from "./tableModel.js";
import { get, notify, t } from "../renderer/store";

const imageExtensions = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/svg+xml", "svg"],
]);

export function chooseGrid(
  view: EditorView,
  anchor?: HTMLElement,
): Promise<string | null> {
  return new Promise((resolve) => {
    const { panel, close, position } = anchored(
      view,
      anchor ?? view.state.selection.main.head,
      "grid-picker",
      () => resolve(null),
    );
    const title = document.createElement("strong");
    title.textContent = t("Insert table", "درج جدول");
    const grid = document.createElement("div");
    panel.append(title, grid);
    for (let row = 1; row <= 8; row++) {
      for (let column = 1; column <= 8; column++) {
        const label = row + " × " + column;
        const pick = button(label, "", () => {
          close();
          view.focus();
          resolve(newGrid(row, column));
        });
        function highlight() {
          title.textContent = label + " · " + t("Rows × columns", "سطر × ستون");
          Array.from(grid.children).forEach((cell, index) =>
            cell.classList.toggle(
              "chosen",
              index % 8 < column && Math.floor(index / 8) < row,
            ),
          );
        }
        pick.onpointerenter = highlight;
        pick.onfocus = highlight;
        grid.append(pick);
      }
    }
    position();
    grid.querySelector("button").focus();
  });
}
// Commit through the parent widget to keep structural operations undoable in one step.
export function wireTable(
  view: EditorView,
  table: HTMLTableElement,
  body: string,
  origin: string,
  change: (text: string) => void,
) {
  const grid = parseGrid(body);
  const { rows, alignment } = grid;
  const area = document.createElement("div");
  area.className = "grid-area";
  area.dir = table.dir;
  table.replaceWith(area);
  const scroller = document.createElement("div");
  scroller.className = "grid-scroll";
  scroller.append(table);
  area.append(scroller);
  let selectedRow = 0;
  let selectedColumn = 0;
  let input: HTMLInputElement;
  let moving = -1;
  // Shift-click defines a rectangular range without disturbing the editor selection.
  let selection: { top: number; bottom: number; left: number; right: number };
  function clearRange() {
    selection = undefined;
    area
      .querySelectorAll(".grid-selected")
      .forEach((cell) => cell.classList.remove("grid-selected"));
  }
  function selectRange(r: number, c: number) {
    clearRange();
    const top = Math.min(selectedRow, r);
    const bottom = Math.max(selectedRow, r);
    const left = Math.min(selectedColumn, c);
    const right = Math.max(selectedColumn, c);
    selection = { top, bottom, left, right };
    for (let i = top; i <= bottom; i++) {
      for (let j = left; j <= right; j++) {
        table.rows[i].cells[j].classList.add("grid-selected");
      }
    }
    area.tabIndex = -1;
    area.focus({ preventScroll: true });
  }
  // Header controls are children of the cell but never part of its value.
  function displayedValue(cell: HTMLTableCellElement) {
    const copy = cell.cloneNode(true) as HTMLTableCellElement;
    copy.querySelector(".grid-handle")?.remove();
    return copy.textContent;
  }
  area.oncopy = (event) => {
    if (!selection) {
      return;
    }
    const { top, bottom, left, right } = selection;
    const lines = Array.from(table.rows)
      .slice(top, bottom + 1)
      .map((row) =>
        Array.from(row.cells)
          .slice(left, right + 1)
          .map(displayedValue)
          .join("\t"),
      );
    event.preventDefault();
    event.stopPropagation();
    event.clipboardData.setData("text/plain", lines.join("\n"));
  };
  area.onkeydown = (event) => {
    if (!selection) {
      return;
    }
    if (event.key === "Escape") {
      clearRange();
      view.focus();
      return;
    }
    if (event.key !== "Delete" && event.key !== "Backspace") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const { top, bottom, left, right } = selection;
    for (let i = top; i <= bottom; i++) {
      rows[i].fill("", left, right + 1);
    }
    commit();
  };
  area.onpaste = (event) => {
    if (!selection) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    pasteCells(
      grid,
      selection.top,
      selection.left,
      event.clipboardData.getData("text/plain"),
    );
    commit();
  };
  // Capture images before the cell input or range handler treats the
  // clipboard's accompanying text as a spreadsheet.
  area.addEventListener(
    "paste",
    (event) => {
      const cell = (event.target as Element).closest<HTMLTableCellElement>(
        "td, th",
      );
      if (
        view.state.readOnly ||
        (!selection && cell?.closest("table") !== table) ||
        !event.clipboardData
      ) {
        return;
      }
      const image = Array.from(event.clipboardData.files).find((file) =>
        imageExtensions.has(file.type),
      );
      if (!image) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const row = selection?.top ?? cell.closest("tr").rowIndex;
      const column = selection?.left ?? cell.cellIndex;
      pasteImage(image, row, column).catch(notify);
    },
    true,
  );
  async function pasteImage(image: File, row: number, column: number) {
    // Clipboard files often share a name such as image.png, even when their
    // bytes differ and the vault index has yet to see a previous paste.
    const filename =
      "clipboard-" +
      crypto.randomUUID() +
      "." +
      imageExtensions.get(image.type);
    const vault = get().root;
    const name = await upload(
      new File([image], filename, { type: image.type }),
      origin,
    );
    if (!area.isConnected || view.state.readOnly || get().root !== vault) {
      return;
    }
    store();
    if (input) {
      input.onblur = null;
    }
    const path = name.split("/").map(encodeURIComponent).join("/");
    const embed = "![](</" + path + ">)";
    rows[row][column] = [rows[row][column], embed].filter(Boolean).join(" ");
    const focused = area.contains(area.ownerDocument.activeElement);
    commit();
    if (focused) {
      view.focus();
    }
  }
  // Match columns by their old index, since headers can be empty or identical.
  function reorderColumn(from: number, to: number) {
    if (from === to) {
      return;
    }
    const positions = Array.from(
      table.rows[0].cells,
      (cell) => cell.getBoundingClientRect().left,
    );
    const [moved] = positions.splice(from, 1);
    positions.splice(to, 0, moved);
    moveColumn(grid, from, to);
    commit(undefined, undefined, positions);
  }
  function commit(
    nextRow?: number,
    nextColumn?: number,
    positions?: number[],
    editedSource?: string,
  ) {
    const offset = view.posAtDOM(area);
    const scroll = scroller.scrollLeft;
    change(editedSource ?? serializeGrid(grid));

    requestAnimationFrame(() => {
      const block = Array.from(
        view.dom.querySelectorAll<HTMLElement>(".grid-area"),
      ).find((element) => view.posAtDOM(element) === offset);
      const updated = block?.querySelector<HTMLTableElement>("table");
      if (!updated) {
        return;
      }
      block.querySelector(".grid-scroll").scrollLeft = scroll;
      if (positions) {
        animateColumns(updated, positions);
      }
      if (nextRow !== undefined) {
        updated.rows[nextRow]?.cells[nextColumn]?.click();
      }
    });
  }
  let wrapCell = (value: string) => value;
  function store() {
    if (input) {
      rows[selectedRow][selectedColumn] = wrapCell(input.value);
    }
  }
  function addRow(index: number) {
    rows.splice(index, 0, Array(alignment.length).fill(""));
    commit(index, selectedColumn);
  }
  function addColumn(index: number) {
    alignment.splice(index, 0, "");
    for (const row of rows) {
      row.splice(index, 0, "");
    }
    commit(selectedRow, index);
  }
  function menu(cell: HTMLTableCellElement, r: number, c: number) {
    const { panel, position, close } = anchored(
      view,
      cell,
      "cell-menu",
      () => {},
    );
    function command(label: string, action: () => void, disabled = false) {
      const control = button(label, label, () => {
        close();
        action();
      });
      control.disabled = disabled;
      panel.append(control);
    }
    command(t("Insert row above", "درج سطر بالا"), () => addRow(r), r === 0);
    command(t("Insert row below", "درج سطر پایین"), () => addRow(r + 1));
    command(t("Insert column before", "درج ستون قبل"), () => addColumn(c));
    command(t("Insert column after", "درج ستون بعد"), () => addColumn(c + 1));
    const left = table.dir === "rtl" ? c + 1 : c - 1;
    const right = table.dir === "rtl" ? c - 1 : c + 1;
    command(
      t("Move column left", "انتقال ستون به چپ"),
      () => reorderColumn(c, left),
      left < 0 || left >= alignment.length,
    );
    command(
      t("Move column right", "انتقال ستون به راست"),
      () => reorderColumn(c, right),
      right < 0 || right >= alignment.length,
    );
    function moveRow(to: number) {
      const [row] = rows.splice(r, 1);
      rows.splice(to, 0, row);
      commit();
    }
    command(
      t("Move row up", "انتقال سطر به بالا"),
      () => moveRow(r - 1),
      r < 2,
    );
    command(
      t("Move row down", "انتقال سطر به پایین"),
      () => moveRow(r + 1),
      !r || r === rows.length - 1,
    );
    const align = document.createElement("div");
    align.className = "row";
    for (const side of ["left", "center", "right"]) {
      const labels = {
        left: t("Left", "چپ"),
        center: t("Center", "وسط"),
        right: t("Right", "راست"),
      };
      const option = button(labels[side], labels[side], () => {
        close();
        alignment[c] = side;
        commit();
      });
      option.classList.toggle("selected", alignment[c] === side);
      align.append(option);
    }
    panel.append(align);
    function sort(direction: number) {
      const header = rows.shift();
      rows.sort(
        (a, b) =>
          a[c].localeCompare(b[c], undefined, { numeric: true }) * direction,
      );
      rows.unshift(header);
      commit();
    }
    command(t("Sort ascending", "مرتب‌سازی صعودی"), () => sort(1));
    command(t("Sort descending", "مرتب‌سازی نزولی"), () => sort(-1));

    command(
      t("Delete row", "حذف سطر"),
      () => {
        rows.splice(r, 1);
        commit();
      },
      !r,
    );
    command(
      t("Delete column", "حذف ستون"),
      () => {
        alignment.splice(c, 1);
        for (const row of rows) {
          row.splice(c, 1);
        }
        commit();
      },
      alignment.length === 1,
    );
    command(t("Delete table", "حذف جدول"), () => change(""));
    position();
  }
  function edit(
    cell: HTMLTableCellElement,
    r: number,
    c: number,
    event?: MouseEvent,
  ) {
    if (cell.contains(input)) {
      return;
    }
    selectedRow = r;
    selectedColumn = c;
    const markdown = rows[r][c];
    let original = displayedValue(cell);
    let range = cellRange(markdown, original);
    if (!range && original.length) {
      let offset = 0;
      if (event) {
        const caret = document.caretPositionFromPoint(
          event.clientX,
          event.clientY,
        );
        if (caret && cell.contains(caret.offsetNode)) {
          const prefix = document.createRange();
          prefix.selectNodeContents(cell);
          prefix.setEnd(caret.offsetNode, caret.offset);
          offset = Math.min(prefix.toString().length, original.length - 1);
        }
      }
      range = cellRange(markdown, original, offset);
      if (range) {
        original = range.label;
      }
    }
    if (!range) {
      cell.focus({ preventScroll: true });
      return;
    }
    wrapCell = (value) =>
      markdown.slice(0, range.from) + value + markdown.slice(range.to);
    const contents = Array.from(cell.childNodes);
    const field = document.createElement("input");
    field.value = original;
    field.dir = "auto";
    field.setAttribute("aria-label", "Cell " + (r + 1) + ", " + (c + 1));
    input = field;
    cell.replaceChildren(field);
    field.focus();
    field.select();
    function finish() {
      field.onblur = null;
      cell.replaceChildren(...contents);
      if (input === field) {
        input = undefined;
      }
    }
    field.onblur = () => {
      finish();
      if (field.value !== original) {
        rows[r][c] = wrapCell(field.value);
        commit(
          undefined,
          undefined,
          undefined,
          editCellSource(body, r, c, markdown, rows[r][c]),
        );
      }
    };
    field.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        finish();
        view.focus();
        return;
      }
      if (!["Tab", "Enter"].includes(event.key)) {
        return;
      }
      event.preventDefault();
      store();
      finish();
      let nextRow = r;
      let nextColumn = c;
      const delta = event.shiftKey ? -1 : 1;
      if (event.key === "Enter") {
        nextRow += delta;
      } else {
        nextColumn += delta;
      }
      if (nextColumn < 0) {
        nextColumn = alignment.length - 1;
        nextRow--;
      }
      if (nextColumn >= alignment.length) {
        nextColumn = 0;
        nextRow++;
      }
      let source = editCellSource(body, r, c, markdown, rows[r][c]);
      if (nextRow === rows.length) {
        source = undefined;
        rows.push(Array(alignment.length).fill(""));
      }
      commit(Math.max(0, nextRow), nextColumn, undefined, source);
    };
    field.onpaste = (event) => {
      const text = event.clipboardData.getData("text/plain");
      if (!/[\t\n]/.test(text)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      finish();
      pasteCells(grid, r, c, text);
      commit();
    };
  }
  Array.from(table.rows).forEach((row, r) => {
    Array.from(row.cells).forEach((cell, c) => {
      cell.tabIndex = 0;
      cell.onmousedown = (event) => {
        if (event.shiftKey) {
          event.preventDefault();
          return;
        }
        if (!input || event.button !== 0 || cell.contains(input)) {
          return;
        }
        if (
          (event.target as HTMLElement).closest("button,input") ||
          event.ctrlKey ||
          event.metaKey
        ) {
          return;
        }
        // Prevent blur from replacing the target before the next cell takes focus.
        event.preventDefault();
        store();
        input.onblur = null;
        input = undefined;
        commit(r, c);
      };
      cell.onclick = (event) => {
        event.stopPropagation();
        if (event.shiftKey) {
          if (
            input &&
            wrapCell(input.value) !== rows[selectedRow][selectedColumn]
          ) {
            input.blur();
            return;
          }
          input?.blur();
          selectRange(r, c);
          return;
        }
        clearRange();
        if (
          (event.target as HTMLElement).closest("button,input") ||
          event.ctrlKey ||
          event.metaKey
        ) {
          return;
        }
        edit(cell, r, c, event);
      };
      cell.onkeydown = (event) => {
        if (event.key === "Enter" && event.target === cell) {
          edit(cell, r, c);
        }
      };
      cell.oncontextmenu = (event) => {
        event.preventDefault();
        event.stopPropagation();
        menu(cell, r, c);
      };
      if (r !== 0) {
        return;
      }
      const grip = button(t("Column options", "گزینه‌های ستون"), "⋮", () =>
        menu(cell, r, c),
      );
      grip.className = "grid-handle";
      grip.dir = table.dir;
      grip.draggable = true;
      grip.ondragstart = (event) => {
        moving = c;
        event.dataTransfer.setData("text/plain", String(c));
      };
      cell.ondragover = (event) => {
        if (moving >= 0) {
          event.preventDefault();
          cell.classList.toggle("grid-drop-target", moving !== c);
        }
      };
      cell.ondragleave = (event) => {
        if (!cell.contains(event.relatedTarget as Node)) {
          cell.classList.remove("grid-drop-target");
        }
      };
      cell.ondrop = (event) => {
        if (moving < 0) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        cell.classList.remove("grid-drop-target");
        reorderColumn(moving, c);
        moving = -1;
      };
      grip.ondragend = () => {
        table
          .querySelector(".grid-drop-target")
          ?.classList.remove("grid-drop-target");
        moving = -1;
      };
      cell.append(grip);
    });
  });
  const rowButton = button(t("Add row", "افزودن سطر"), "+", () =>
    addRow(rows.length),
  );
  const columnButton = button(t("Add column", "افزودن ستون"), "+", () =>
    addColumn(alignment.length),
  );
  rowButton.className = "grid-add-row";
  columnButton.className = "grid-add-column";
  area.append(rowButton, columnButton);
}

// CodeMirror replaces the table after each edit. Animate the replacement cells
// from their previous screen positions, with RTL and unequal widths already included.
function animateColumns(table: HTMLTableElement, previous: number[]) {
  if (
    get().preferences.animations === false ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }
  const offsets = Array.from(
    table.rows[0].cells,
    (cell, index) => previous[index] - cell.getBoundingClientRect().left,
  );
  for (const row of table.rows) {
    for (const cell of row.cells) {
      const offset = offsets[cell.cellIndex];
      if (offset) {
        cell.animate(
          [
            { transform: "translateX(" + offset + "px)" },
            { transform: "translateX(0)" },
          ],
          { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" },
        );
      }
    }
  }
}
