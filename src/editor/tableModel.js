import { parser, walk } from "../core/markdown.js";

// Locate editable content by syntax-tree position. A label can also occur
// inside its own HTML attributes or link destination.
export function cellRange(markdown, label, offset = null) {
  if (!markdown) {
    return { from: 0, to: 0 };
  }
  const prefix = "| Header |\n| --- |\n| ";
  const tree = parser.parse(prefix + markdown + " |");
  const cell = tree.children[0]?.children?.[1]?.children?.[0];
  if (!cell) {
    return null;
  }
  let range = null;
  let visible = 0;
  walk(cell, (node) => {
    if (node.type !== "text" && node.type !== "inlineCode") {
      return;
    }
    const start = visible;
    visible += node.value.length;
    if (
      offset === null
        ? node.value !== label
        : offset < start || offset >= visible
    ) {
      return;
    }
    let from = node.position.start.offset - prefix.length;
    let to = node.position.end.offset - prefix.length;
    if (node.type === "inlineCode") {
      const ticks = markdown.slice(from, to).match(/^\x60+/)[0].length;
      from += ticks;
      to -= ticks;
    }
    range = { from, to, label: node.value };
  });
  return range;
}
// GFM separates columns with unescaped pipes. Preserve the Markdown inside each cell.
function cells(line) {
  const result = [];
  let text = "";
  let escaped = false;
  for (const char of line.trim()) {
    if (char === "|" && !escaped) {
      result.push(text.trim());
      text = "";
    } else {
      text += char;
    }
    escaped = char === "\\" && !escaped;
  }
  result.push(text.trim());
  if (line.trimStart().startsWith("|")) {
    result.shift();
  }
  if (line.trimEnd().endsWith("|") && result.at(-1) === "") {
    result.pop();
  }
  return result;
}
export function parseGrid(source) {
  const lines = source.trim().split(/\r?\n/).map(cells);
  const separators = lines.splice(1, 1)[0];
  const alignment = separators.map((token) => {
    if (token.startsWith(":") && token.endsWith(":")) {
      return "center";
    }
    if (token.endsWith(":")) {
      return "right";
    }
    if (token.startsWith(":")) {
      return "left";
    }
    return "";
  });
  for (const row of lines) {
    while (row.length < alignment.length) {
      row.push("");
    }
  }
  return { rows: lines, alignment };
}
export function serializeGrid({ rows, alignment }) {
  const separators = {
    left: ":---",
    center: ":---:",
    right: "---:",
    "": "---",
  };
  const lines = rows.map((row) =>
    row.map((cell) =>
      cell.replace(/(?<!\\)\|/g, "\\|").replace(/\r?\n/g, "<br>"),
    ),
  );
  lines.splice(
    1,
    0,
    alignment.map((value) => separators[value]),
  );
  return lines.map((row) => "| " + row.join(" | ") + " |").join("\n");
}
export function newGrid(height, width) {
  const rows = Array.from({ length: height }, () => Array(width).fill(""));
  rows[0] = rows[0].map((_, index) => String.fromCharCode(65 + index));
  return serializeGrid({ rows, alignment: Array(width).fill("") });
}
export function moveColumn(grid, from, to) {
  if (from === to || to < 0 || to >= grid.alignment.length) {
    return;
  }
  for (const row of [grid.alignment, ...grid.rows]) {
    const [value] = row.splice(from, 1);
    row.splice(to, 0, value);
  }
}
export function pasteCells(grid, row, column, clipboard) {
  const matrix = clipboard
    .replace(/\r?\n$/, "")
    .split(/\r?\n/)
    .map((line) => line.split("\t"));
  const width = column + Math.max(...matrix.map((values) => values.length));
  while (grid.alignment.length < width) {
    grid.alignment.push("");
    for (const values of grid.rows) {
      values.push("");
    }
  }
  for (const values of matrix) {
    if (!grid.rows[row]) {
      grid.rows.push(Array(grid.alignment.length).fill(""));
    }
    grid.rows[row].splice(column, values.length, ...values);
    row++;
  }
}

// Patch one cell without rebuilding neighboring delimiters or spacing.
export function editCellSource(source, row, column, original, value) {
  const cell =
    parser.parse(source).children[0]?.children?.[row]?.children?.[column];
  if (!cell?.children?.length) {
    return null;
  }
  const from = cell.children[0].position.start.offset;
  const to = cell.children.at(-1).position.end.offset;
  if (source.slice(from, to) !== original) {
    return null;
  }
  const escaped = value.replace(/(?<!\\)\|/g, "\\|");
  return source.slice(0, from) + escaped + source.slice(to);
}
