import { Fragment, type Node } from "prosemirror-model";
import { closeHistory } from "prosemirror-history";
import { TextSelection } from "prosemirror-state";
import { TableMap, findTable, type TableView } from "prosemirror-tables";
import type { EditorView } from "prosemirror-view";
import { t } from "../../renderer/store";
import { beginReorder } from "./reorder";

// Only cut where no merged cell spans the boundary. All connected rows or
// columns share a grip, so a preview can never promise an invalid table.
export function tableGroups(map: TableMap, columns: boolean) {
  const count = columns ? map.width : map.height;
  const length = columns ? map.height : map.width;
  const stride = columns ? 1 : map.width;
  const groups: number[][] = [];
  for (let i = 0; i < count; i++) {
    let connected = false;
    for (let j = 0; i && j < length; j++) {
      const pos = columns ? j * map.width + i : i * map.width + j;
      if (map.map[pos] === map.map[pos - stride]) {
        connected = true;
        break;
      }
    }
    if (!connected) {
      groups.push([]);
    }
    groups.at(-1).push(i);
  }
  return groups;
}

export function reorderTable(
  table: Node,
  columns: boolean,
  from: number,
  to: number,
) {
  const map = TableMap.get(table);
  const groups = tableGroups(map, columns);
  if (!groups[from] || !groups[to] || from === to) {
    return table;
  }
  const [moved] = groups.splice(from, 1);
  groups.splice(to, 0, moved);
  const order = groups.flat();
  const rows: Node[] = [];
  const seen = new Set<number>();
  const { table_header, table_cell } = table.type.schema.nodes;
  const header = table.firstChild.content.content.every(
    (cell) => cell.type === table_header,
  );
  for (let r = 0; r < map.height; r++) {
    const sourceRow = columns ? r : order[r];
    const cells: Node[] = [];
    for (let c = 0; c < map.width; c++) {
      const pos = map.map[sourceRow * map.width + (columns ? order[c] : c)];
      if (seen.has(pos)) {
        continue;
      }
      seen.add(pos);
      let cell = table.nodeAt(pos);
      // Markdown's header belongs to the first slot, even after moving its data.
      if (!columns && header && (r === 0 || sourceRow === 0)) {
        const type = r === 0 ? table_header : table_cell;
        cell = type.createChecked(cell.attrs, cell.content, cell.marks);
      }
      cells.push(cell);
    }
    rows.push(table.child(sourceRow).copy(Fragment.fromArray(cells)));
  }
  return table.copy(Fragment.fromArray(rows));
}

function move(
  view: EditorView,
  table: TableView,
  columns: boolean,
  from: number,
  to: number,
) {
  const pos = view.posAtDOM(table.contentDOM, 0);
  const target = findTable(view.state.doc.resolve(pos));
  if (!target || target.node !== table.node) {
    return;
  }
  const next = reorderTable(target.node, columns, from, to);
  if (next === target.node) {
    return;
  }
  const tr = view.state.tr.replaceWith(
    target.pos,
    target.pos + target.node.nodeSize,
    next,
  );
  const groups = tableGroups(TableMap.get(next), columns);
  const track = groups[to][0];
  const offset = TableMap.get(next).positionAt(
    columns ? 0 : track,
    columns ? track : 0,
    next,
  );
  tr.setSelection(
    TextSelection.near(tr.doc.resolve(target.start + offset + 1)),
  );
  view.dispatch(closeHistory(tr));
  view.dispatch(closeHistory(view.state.tr));
  view.focus();
}

// A spanning cell appears at several map positions but has one DOM element.
function* tableCells(table: HTMLTableElement, map: TableMap) {
  const visited = new Set<number>();
  for (let row = 0; row < map.height; row++) {
    let child = 0;
    for (let col = 0; col < map.width; col++) {
      const offset = map.map[row * map.width + col];
      if (!visited.has(offset)) {
        visited.add(offset);
        yield { cell: table.rows[row].cells[child++], row, col };
      }
    }
  }
}

function measureTracks(
  table: HTMLTableElement,
  map: TableMap,
  groups: number[][],
  columns: boolean,
  buttons: HTMLButtonElement[],
) {
  const parts = groups.map(() => [] as HTMLElement[]);
  const owners = groups.flatMap((indices, owner) => indices.map(() => owner));
  for (const { cell, row, col } of tableCells(table, map)) {
    parts[owners[columns ? col : row]].push(cell);
  }
  return parts.map((cells, i) => {
    const rects = cells.map((cell) => cell.getBoundingClientRect());
    const left = Math.min(...rects.map((rect) => rect.left));
    const top = Math.min(...rects.map((rect) => rect.top));
    const right = Math.max(...rects.map((rect) => rect.right));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    return {
      bounds: new DOMRect(left, top, right - left, bottom - top),
      parts: [...cells, buttons[i]],
    };
  });
}

export class TableGrips {
  readonly layer = document.createElement("div");
  private observer = new ResizeObserver(() => this.layout());
  private frame = 0;
  private cellGrips = new Map<HTMLTableCellElement, HTMLButtonElement[]>();
  private hoveredCell: HTMLTableCellElement | null = null;

  constructor(
    private table: TableView,
    private resolve: () => EditorView | undefined,
  ) {
    this.layer.className = "table-grips";
    this.layer.contentEditable = "false";
    table.dom.append(this.layer);
    table.table.addEventListener("pointerover", this.onCellPointerOver);
    table.table.addEventListener("pointerleave", this.onTablePointerLeave);
    this.refresh();
  }

  refresh() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.observer.disconnect();
      if (!this.resolve()?.editable) {
        return;
      }
      this.observer.observe(this.table.table);
      for (const row of this.table.table.rows) {
        this.observer.observe(row);
      }
      for (const col of this.table.colgroup.children) {
        this.observer.observe(col);
      }
      this.layout();
    });
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.table.table.removeEventListener("pointerover", this.onCellPointerOver);
    this.table.table.removeEventListener(
      "pointerleave",
      this.onTablePointerLeave,
    );
  }

  private onCellPointerOver = (event: PointerEvent) => {
    const target = event.target;
    const cell = target instanceof Element ? target.closest("td, th") : null;
    this.setHoveredCell(cell instanceof HTMLTableCellElement ? cell : null);
  };

  private onTablePointerLeave = () => this.setHoveredCell(null);

  private setHoveredCell(cell: HTMLTableCellElement | null) {
    if (cell === this.hoveredCell) {
      return;
    }
    for (const button of this.cellGrips.get(this.hoveredCell) ?? []) {
      button.classList.remove("is-track-hovered");
    }
    this.hoveredCell = cell;
    for (const button of this.cellGrips.get(cell) ?? []) {
      button.classList.add("is-track-hovered");
    }
  }

  private layout() {
    // A scrollbar can appear while a translated cell is crossing the edge.
    // Replacing the captured button here would interrupt the pointer stream.
    if (this.layer.querySelector(".is-dragging")) {
      return;
    }
    const { node, table, dom } = this.table;
    const map = TableMap.get(node);
    if (map.problems || !this.resolve()?.editable || !dom.isConnected) {
      return;
    }
    const wrapper = dom.getBoundingClientRect();
    const rtl = getComputedStyle(dom).direction === "rtl";
    const buttons: HTMLButtonElement[] = [];
    const rowGrips: HTMLButtonElement[] = [];
    const columnGrips: HTMLButtonElement[] = [];
    for (const columns of [false, true]) {
      const groups = tableGroups(map, columns);
      const tracks = columns ? this.table.colgroup.children : table.rows;
      if (tracks.length !== (columns ? map.width : map.height)) {
        continue;
      }
      const axisButtons = groups.map((group, index) => {
        const first = tracks[group[0]].getBoundingClientRect();
        const last = tracks[group.at(-1)].getBoundingClientRect();
        const button = document.createElement("button");
        button.type = "button";
        button.className = columns ? "table-col-handle" : "table-row-handle";
        const label = columns
          ? t("Move column", "جابه‌جایی ستون")
          : t("Move row", "جابه‌جایی سطر");
        button.title = label + " " + (group[0] + 1);
        if (group.length > 1) {
          button.title += "–" + (group.at(-1) + 1);
        }
        button.setAttribute("aria-label", button.title);
        button.textContent = columns ? "⠶" : "⠿";
        button.disabled = groups.length < 2;
        if (columns) {
          const center =
            (Math.min(first.left, last.left) +
              Math.max(first.right, last.right)) /
            2;
          const inset = rtl ? wrapper.right - center : center - wrapper.left;
          button.style.insetInlineStart =
            inset + Math.abs(dom.scrollLeft) - 13 + "px";
        } else {
          button.style.top =
            (first.top + last.bottom) / 2 - wrapper.top - 13 + "px";
        }
        button.onpointerdown = (event) => {
          const view = this.resolve();
          if (!view?.editable) {
            return;
          }
          const items = measureTracks(table, map, groups, columns, axisButtons);
          beginReorder(
            event,
            view,
            items,
            index,
            columns,
            columns ? dom : dom.closest(".native-surface"),
            (to) => move(view, this.table, columns, index, to),
          );
        };
        button.onkeydown = (event) => {
          const view = this.resolve();
          if (!view?.editable || !event.altKey) {
            return;
          }
          const arrows = columns
            ? ["ArrowLeft", "ArrowRight"]
            : ["ArrowUp", "ArrowDown"];
          if (columns && rtl) {
            arrows.reverse();
          }
          if (!arrows.includes(event.key)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          move(
            view,
            this.table,
            columns,
            index,
            index + (event.key === arrows[0] ? -1 : 1),
          );
        };
        return button;
      });
      const trackGrips = columns ? columnGrips : rowGrips;
      groups.forEach((group, index) => {
        for (const track of group) {
          trackGrips[track] = axisButtons[index];
        }
      });
      buttons.push(...axisButtons);
    }
    this.cellGrips.clear();
    for (const { cell, row, col } of tableCells(table, map)) {
      const grips = [rowGrips[row], columnGrips[col]].filter(Boolean);
      this.cellGrips.set(cell, grips);
      if (cell === this.hoveredCell) {
        for (const button of grips) {
          button.classList.add("is-track-hovered");
        }
      }
    }
    this.layer.replaceChildren(...buttons);
  }
}
