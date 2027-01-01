import { Schema } from "prosemirror-model";
import { schema as basic } from "prosemirror-schema-basic";
import { addListNodes } from "prosemirror-schema-list";
import { tableNodes } from "prosemirror-tables";

const optional = { default: null };
const tables = tableNodes({
  tableGroup: "block",
  cellContent: "block+",
  cellAttributes: {
    align: {
      default: null,
      getFromDOM(dom) {
        const value = (
          dom.style.textAlign ||
          dom.getAttribute("align") ||
          ""
        ).toLowerCase();
        return ["left", "right", "center"].includes(value) ? value : null;
      },
      setDOMAttr(value, attributes) {
        if (["left", "right", "center"].includes(value)) {
          attributes.style = "text-align:" + value;
        }
      },
    },
  },
});
let nodes = addListNodes(basic.spec.nodes, "paragraph block*", "block").append(
  tables,
);
// A soft line ending must survive the browser's whitespace normalization.
nodes = nodes.update("hard_break", {
  ...nodes.get("hard_break"),
  attrs: { softEnding: optional },
});
nodes = nodes.update("image", {
  ...nodes.get("image"),
  attrs: { ...nodes.get("image").attrs, width: optional, align: optional },
});
nodes = nodes.update("list_item", {
  ...nodes.get("list_item"),
  attrs: { checked: optional },
});
nodes = nodes.update("code_block", {
  ...nodes.get("code_block"),
  attrs: { language: optional },
});
for (const type of ["object", "special", "token"]) {
  const inline = type === "token";
  nodes = nodes.addToEnd(type, {
    inline,
    group: inline ? "inline" : "block",
    atom: true,
    selectable: true,
    attrs: type === "object" ? { data: {} } : { source: {} },
    toDOM: (node) => [
      inline ? "span" : "section",
      {},
      node.attrs.source ?? node.attrs.data.type,
    ],
  });
}
nodes = nodes.append({
  columns: {
    group: "block",
    content: "column column",
    isolating: true,
    attrs: { split: { default: 50 } },
    toDOM: (node) => [
      "div",
      {
        class: "native-columns",
        style:
          "--left:" +
          Math.min(70, Math.max(30, Number(node.attrs.split))) +
          "%",
      },
      0,
    ],
  },
  column: {
    content: "block+",
    isolating: true,
    toDOM: () => ["section", { class: "native-column" }, 0],
  },
  panel: {
    group: "block",
    content: "block+",
    defining: true,
    attrs: {
      accent: { default: "#4388cd" },
      kind: optional,
      title: optional,
      fold: optional,
    },
    toDOM: (node) => {
      const accent = /^#[a-f0-9]{6}$/i.test(node.attrs.accent)
        ? node.attrs.accent
        : "#4388cd";
      return [
        "aside",
        {
          class:
            "native-panel" +
            (node.attrs.kind ? " callout-panel " + node.attrs.kind : ""),
          style:
            "border-inline-start-color:" + accent + ";--panel-accent:" + accent,
        },
        0,
      ];
    },
  },
  component: {
    group: "block",
    atom: true,
    attrs: { kind: {}, value: {} },
    toDOM: (node) => ["section", {}, node.attrs.kind],
  },
  inline_component: {
    inline: true,
    group: "inline",
    atom: true,
    attrs: { kind: {}, value: {} },
    toDOM: (node) => ["span", {}, node.attrs.kind],
  },
});
nodes.forEach((name, spec) => {
  if (spec.group === "block") {
    nodes = nodes.update(name, {
      ...spec,
      attrs: {
        ...spec.attrs,
        id: optional,
        direction: optional,
        alignment: optional,
        indent: optional,
      },
    });
  }
});
const marks = basic.spec.marks
  .update("link", {
    ...basic.spec.marks.get("link"),
    attrs: { href: {}, title: optional, wiki: { default: false } },
    toDOM: (mark) => [
      "a",
      { "data-destination": String(mark.attrs.href), role: "link" },
      0,
    ],
  })
  .append({
    strike: { parseDOM: [{ tag: "s" }, { tag: "del" }], toDOM: () => ["s", 0] },
    underline: { parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] },
    paint: {
      attrs: { color: {}, highlight: { default: false } },
      toDOM: (mark) => {
        const color = /^#[a-f0-9]{6}$/i.test(mark.attrs.color)
          ? mark.attrs.color
          : "inherit";
        return [
          "span",
          {
            style:
              (mark.attrs.highlight ? "background-color:" : "color:") + color,
          },
          0,
        ];
      },
    },
  });
export const schema = new Schema({ nodes, marks });
