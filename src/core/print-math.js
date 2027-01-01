// Both processes check the same restricted MathML tree. Only fixed templates
// and literal math symbols can enter the PDF. Unsupported notation keeps its SVG preview.
const symbols =
  /^[A-Za-z0-9.,:;!?@()+*/=<>|[\] −±×÷⋅∓≠≈≤≥∞∂∇∈∉∑∏∫∮→←↔⇒⇔∧∨¬∪∩⊂⊆∅∀∃α-ωΑ-Ω-]*$/u;
const textSymbols = /^[A-Za-z0-9 .,;:+()/=!?-]+$/u;
const delimiters = new Map([
  ["(", "("],
  [")", ")"],
  ["[", "["],
  ["]", "]"],
  ["{", "\\{"],
  ["}", "\\}"],
  ["|", "|"],
  ["", "."],
]);

export function mathExpression(tree) {
  let remaining = 1200;
  function expression(node, depth = 0) {
    if (!node || depth > 32 || --remaining < 0) {
      return null;
    }
    const { tag, value, children } = node;
    if (node.unsupported) {
      return null;
    }
    if (typeof value === "string" && value.length <= 512) {
      if (tag === "mtext" && textSymbols.test(value)) {
        return "\\text{" + value + "}";
      }
      if (!["mi", "mn", "mo"].includes(tag) || !symbols.test(value)) {
        return null;
      }
      if (tag === "mi" && (node.upright || value.length > 1)) {
        return "\\symup{" + value + "}";
      }
      return value;
    }
    if (!Array.isArray(children) || children.length > 1200) {
      return null;
    }
    const child = (entry) => expression(entry, depth + 1);
    if (tag === "mtable") {
      if (!children.length || children.length > 64) {
        return null;
      }
      const rows = [];
      const columns = children[0]?.children?.length;
      if (!columns || columns > 10) {
        return null;
      }
      for (const row of children) {
        if (
          row?.tag !== "mtr" ||
          !Array.isArray(row.children) ||
          row.children.length !== columns
        ) {
          return null;
        }
        const cells = row.children.map((cell) =>
          cell?.tag === "mtd" ? child(cell) : null,
        );
        if (cells.includes(null)) {
          return null;
        }
        rows.push(cells.join(" & "));
      }
      const environment = node.aligned ? "aligned" : "matrix";
      return (
        "\\begin{" +
        environment +
        "}" +
        rows.join(" \\\\ ") +
        "\\end{" +
        environment +
        "}"
      );
    }
    if (tag === "mrow" && node.fenced && children.length >= 2) {
      const first = children[0],
        last = children.at(-1);
      const left = delimiters.get(first?.value),
        right = delimiters.get(last?.value);
      if (first?.tag !== "mo" || last?.tag !== "mo" || !left || !right) {
        return null;
      }
      const inner = children.slice(1, -1).map(child);
      if (inner.includes(null)) {
        return null;
      }
      return "\\left" + left + inner.join("") + "\\right" + right;
    }
    const parts = children.map(child);
    if (parts.includes(null)) {
      return null;
    }
    const [base, lower, upper] = parts;
    // Keep large operators as operators so display limits sit above and below.
    const scriptedBase = ["∑", "∏", "∫", "∮"].includes(base)
      ? base
      : "{" + base + "}";
    switch (tag) {
      case "math":
      case "mrow":
      case "mtd":
        return parts.join("");
      case "mfrac":
        return parts.length === 2
          ? "\\frac{" + base + "}{" + lower + "}"
          : null;
      case "msqrt":
        return "\\sqrt{" + parts.join("") + "}";
      case "mroot":
        return parts.length === 2
          ? "\\sqrt[{" + lower + "}]{" + base + "}"
          : null;
      case "msub":
      case "munder":
        return parts.length === 2 ? scriptedBase + "_{" + lower + "}" : null;
      case "msup":
      case "mover":
        return parts.length === 2 ? scriptedBase + "^{" + lower + "}" : null;
      case "msubsup":
      case "munderover":
        return parts.length === 3
          ? scriptedBase + "_{" + lower + "}^{" + upper + "}"
          : null;
      default:
        return null;
    }
  }
  return expression(tree);
}
