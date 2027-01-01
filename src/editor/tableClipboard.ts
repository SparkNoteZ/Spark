import { blocks } from "../core/markdown.js";
import { serializeGrid } from "./tableModel.js";

// Spreadsheet text quotes cells containing tabs, line breaks or double quotes.
export function spreadsheetRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let hasTab = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    const next = text[index + 1];
    if (quoted) {
      if (character === '"' && next === '"') {
        cell += '"';
        index++;
      } else if (character === '"' && (!next || /[\t\n]/.test(next))) {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && !cell) {
      quoted = true;
    } else if (character === "\t") {
      hasTab = true;
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (row.length || cell || !text.endsWith("\n")) {
    rows.push([...row, cell]);
  }
  return hasTab && !quoted && rows[0]?.length > 1 ? rows : null;
}

function readTable(table: HTMLTableElement) {
  const tableRows = Array.from(table.rows);
  const rows: string[][] = tableRows.map(() => []);
  const alignment: string[] = [];
  for (const [index, row] of tableRows.entries()) {
    let column = 0;
    for (const cell of row.cells) {
      while (rows[index][column] !== undefined) {
        column++;
      }
      // Markdown has no merged cells. Keep the text at the top left of each
      // span and reserve the covered slots so later cells keep their columns.
      const lastColumn = column + cell.colSpan;
      let end = index + 1;
      while (
        end < tableRows.length &&
        tableRows[end].parentElement === row.parentElement &&
        (!cell.rowSpan || end < index + cell.rowSpan)
      ) {
        end++;
      }
      for (let y = index; y < end; y++) {
        for (let x = column; x < lastColumn; x++) {
          rows[y][x] ??= "";
        }
      }
      cell
        .querySelectorAll("br")
        .forEach((lineBreak) => lineBreak.replaceWith("\n"));
      cell.querySelectorAll("p,div").forEach((line) => line.append("\n"));
      rows[index][column] = cell.textContent.trim();
      if (index === 0) {
        const align = cell.style.textAlign || cell.align;
        if (["left", "center", "right"].includes(align)) {
          for (let x = column; x < lastColumn; x++) {
            alignment[x] = align;
          }
        }
      }
      column = lastColumn;
    }
  }
  return rows.some((row) => row.length) ? literalGrid(rows, alignment) : null;
}

function htmlTables(html: string, document: Document) {
  if (!/<table[\s>]/i.test(html)) {
    return null;
  }
  // Inspect the inert fragment. Only cell text and table structure go into
  // Markdown, so copied elements, handlers and resource URLs stay inert.
  const template = document.createElement("template");
  template.innerHTML = html;
  const { content } = template;
  content
    .querySelectorAll("style,script,noscript,head,title")
    .forEach((node) => node.remove());
  const tables = Array.from(content.querySelectorAll("table"));
  if (
    !tables.length ||
    tables.some((table) => table.parentElement?.closest("table"))
  ) {
    return null;
  }
  tables.forEach((table) => table.remove());
  if (content.textContent.trim()) {
    return null;
  }
  const markdown = tables.map(readTable);
  return markdown.every(Boolean) ? markdown.join("\n\n") : null;
}

function literalGrid(rows: string[][], alignment: string[] = []) {
  const width = rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
  return serializeGrid({
    rows: rows.map((row) =>
      Array.from({ length: width }, (_, index) =>
        (row[index] ?? "")
          .trim()
          .replace(
            /[&<>`*_~$!\[\]\\|:]/g,
            (character) => "&#" + character.charCodeAt(0) + ";",
          ),
      ),
    ),
    alignment: Array.from(
      { length: width },
      (_, index) => alignment[index] ?? "",
    ),
  });
}

export function clipboardTable(html: string, text: string, document: Document) {
  const plain = text.replace(/\r\n?/g, "\n");
  if (plain.includes("|") && plain.includes("\n")) {
    const items = blocks(plain);
    if (items.length && items.every((item) => item.type === "table")) {
      return plain.trim();
    }
  }
  const rich = htmlTables(html, document);
  if (rich) {
    return rich;
  }
  if (!plain.includes("\t")) {
    return null;
  }
  const rows = spreadsheetRows(plain);
  return rows ? literalGrid(rows) : null;
}
