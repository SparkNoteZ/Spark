// Portable projection for search, history and export. Native editing never
// decodes this string to determine the structure of a rich block.
import { objectSource } from "./objectBlocks.js";

function component({ kind, value }) {
  switch (kind) {
    case "Formula":
      return "$$\n" + value + "\n$$";
    case "Inline formula":
      return "$" + value + "$";
    case "Diagram":
      return "```mermaid\n" + value + "\n```";
    case "Database":
      return "```spark-db\n" + JSON.stringify(value) + "\n```";
    case "Vault query":
      return "```spark-query\n" + JSON.stringify(value) + "\n```";
    case "Embed":
      return "![[" + value + "]]";
    case "Callout":
      return "> [!note]\n> " + value.replaceAll("\n", "\n> ");
    case "HTML":
      return value;
    case "Footnote":
      return "[^" + value.id + "]";
    default:
      throw Error("Unsupported component");
  }
}

function inline(node) {
  if (node.type === "inline_component") {
    return component(node.attrs);
  }
  const { attrs = {} } = node;
  if (node.type === "hard_break") {
    if (["\n", "\r\n", "\r"].includes(attrs.softEnding)) {
      return attrs.softEnding;
    }
    return "  \n";
  }
  if (node.type === "token") {
    return attrs.source;
  }
  if (node.type === "image") {
    if (attrs.width) {
      return (
        "![[" + attrs.src + "|" + (attrs.alt ?? "") + "|" + attrs.width + "]]"
      );
    }
    return "![" + (attrs.alt ?? "") + "](<" + attrs.src + ">)";
  }
  let value = node.text ?? "";
  const marks = node.marks ?? [];
  if (!marks.some((mark) => mark.type === "code")) {
    value = value.replace(/[\\*`_[\]~<>$]/g, "\\$&");
  }
  for (const mark of [...marks].reverse()) {
    const { type, attrs = {} } = mark;
    if (type === "link") {
      value = attrs.wiki
        ? "[[" + attrs.href + "|" + value + "]]"
        : "[" + value + "](<" + attrs.href.replaceAll(">", "%3E") + ">)";
    } else if (type === "underline") {
      value = "<u>" + value + "</u>";
    } else if (type === "paint") {
      const style = attrs.highlight ? "background-color" : "color";
      value =
        '<span style="' + style + ":" + attrs.color + '">' + value + "</span>";
    } else {
      const symbol = { strong: "**", em: "*", strike: "~~", code: "`" }[type];
      if (symbol) {
        value = symbol + value + symbol;
      }
    }
  }
  return value;
}

function quoteLines(body) {
  // A multiline ^ also matches between CR and LF.
  return "> " + body.replace(/\r\n|\r|\n/g, "$&> ");
}

function bodyOf(node) {
  const { type, attrs = {}, content = [] } = node;
  switch (type) {
    case "image":
    case "token":
      return inline(node);
    case "paragraph":
      return content
        .map(inline)
        .join("")
        .replace(/^(#{1,6}|[-+]|\d+[.)])(?= )/gm, "\\$1");
    case "heading":
      return "#".repeat(attrs.level) + " " + content.map(inline).join("");
    case "horizontal_rule":
      return "---";
    case "code_block": {
      const code = content.map((part) => part.text).join("");
      const ticks = "`".repeat(
        Math.max(
          3,
          ...Array.from(code.matchAll(/`+/g), (match) => match[0].length + 1),
        ),
      );
      return ticks + (attrs.language ?? "") + "\n" + code + "\n" + ticks;
    }
    case "blockquote":
      return quoteLines(content.map(richText).join("\n\n"));
    case "bullet_list":
    case "ordered_list":
      return content
        .map((item, index) => {
          const prefix =
            type === "ordered_list" ? index + attrs.order + ". " : "- ";
          const task = item.attrs?.checked;
          let marker = "";
          if (typeof task === "boolean") {
            marker = task ? "[x] " : "[ ] ";
          }
          return (
            prefix +
            marker +
            item.content
              .map(richText)
              .join("\n\n")
              .replaceAll("\n", "\n" + " ".repeat(prefix.length))
          );
        })
        .join("\n");
    case "table": {
      const rows = content.map(
        (row) =>
          "| " +
          row.content
            .map((cell) =>
              (cell.content ?? [])
                .map(richText)
                .join("<br>")
                .replaceAll("\n", "<br>")
                .replaceAll("|", "\\|"),
            )
            .join(" | ") +
          " |",
      );
      rows.splice(
        1,
        0,
        "| " +
          content[0].content
            .map(
              (cell) =>
                ({ left: ":---", right: "---:", center: ":---:" })[
                  cell.attrs?.align
                ] ?? "---",
            )
            .join(" | ") +
          " |",
      );
      return rows.join("\n");
    }
    case "columns":
    case "column":
      return content.map(richText).join("\n\n");
    case "panel": {
      const body = content.map(richText).join("\n\n");
      if (attrs.kind) {
        const fold = attrs.fold === "+" || attrs.fold === "-" ? attrs.fold : "";
        const header =
          "> [!" +
          attrs.kind +
          "]" +
          fold +
          (attrs.title ? " " + attrs.title : "");
        const ending = body.includes("\r\n") ? "\r\n" : "\n";
        return body ? header + ending + quoteLines(body) : header;
      }
      return quoteLines(body);
    }
    case "component":
    case "inline_component":
      return component(attrs);
    case "object":
      return objectSource(attrs.data);
    case "special":
      return attrs.source;
    default:
      throw Error("Unsupported Spark node: " + type);
  }
}

export function richText(node) {
  const body = bodyOf(node);
  const options = [];
  if (node.attrs?.direction) {
    options.push("dir=" + node.attrs.direction);
  }
  if (node.attrs?.alignment) {
    options.push("align=" + node.attrs.alignment);
  }
  if (Number.isInteger(node.attrs?.indent) && node.attrs.indent > 0) {
    options.push("indent=" + node.attrs.indent);
  }
  if (options.length) {
    return "::: {" + options.join(" ") + "}\n" + body + "\n:::";
  }
  return body;
}
