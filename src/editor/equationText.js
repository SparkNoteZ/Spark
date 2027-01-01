import { parser, walk } from "../core/markdown.js";

// A line break inside a leading double-dollar pair opens a display fence.
// Keep newlines available only in the display editor.
export function equationText(text, inline) {
  if (inline) {
    return text.replace(/[ \t]*(?:\r\n?|\n)[ \t]*/g, " ");
  }
  return text;
}

// Check the complete clipboard fragment. A first and last dollar may belong
// to different expressions, or the opening fence may have no closing line.
export function pastedEquation(text, inline) {
  const source = text.trim();
  let value = text;
  if (source.startsWith("$") && source.endsWith("$")) {
    const tree = parser.parse(source);
    if (tree.children.length === 1) {
      const block = tree.children[0];
      if (block.type === "paragraph" && block.children.length === 1) {
        const expression = block.children[0];
        if (
          expression.type === "inlineMath" &&
          expression.position.start.offset === 0 &&
          expression.position.end.offset === source.length
        ) {
          value = expression.value.trim();
        }
      } else if (
        block.type === "math" &&
        /^\$\$[ \t]*\r?\n[\s\S]*\r?\n[ \t]*\$\$$/.test(source)
      ) {
        value = block.value;
      }
    }
  }
  return equationText(value, inline);
}

// Selection offsets are source offsets. Keep whitespace and enclosing marks
// outside the expression, even when the selection includes hidden delimiters.
export function selectedEquation(source, from, to, hidden = []) {
  const ranges = hidden.filter((range) => range.from < to && range.to > from);
  for (const range of ranges) {
    if (range.from <= from) {
      from = range.to;
    }
  }
  for (const range of ranges.reverse()) {
    if (range.to >= to) {
      to = range.from;
    }
  }
  if (
    from >= to ||
    ranges.some((range) => range.from < to && range.to > from)
  ) {
    return null;
  }
  const selected = source.slice(from, to);
  const value = selected.trim();
  if (!value || selected.includes("\n")) {
    return null;
  }
  from += selected.indexOf(value);
  to = from + value.length;
  const left = source[from - 1] === "$" ? " " : "";
  const right = source[to] === "$" ? " " : "";
  // A currency sign earlier in the paragraph can capture the first dollar.
  // Accept a marker only when the parser recognizes the exact selected range.
  for (const marker of ["$", "$$"]) {
    const insert = left + marker + value + marker + right;
    const candidate = source.slice(0, from) + insert + source.slice(to);
    const start = from + left.length;
    const end = from + insert.length - right.length;
    let matched = false;
    walk(parser.parse(candidate), (node) => {
      if (
        node.type === "inlineMath" &&
        node.position.start.offset === start &&
        node.position.end.offset === end &&
        node.value === value
      ) {
        matched = true;
      }
    });
    if (matched) {
      return {
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
      };
    }
  }
  return null;
}
