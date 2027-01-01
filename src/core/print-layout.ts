import { listParts } from "./export-lists";
import { parseCircuit } from "./circuit.js";
import { mathml } from "./formula";
import { mathExpression } from "./print-math.js";

// Serialize only layout data. The main process owns all TeX commands and paths.
// MathJax SVG uses 1000 units per em and places the baseline at y = 0.
// Match the apparent height of Persian body text independently of browser ex units.
const inlineMathScale = 0.84;
export function inlineMathMetrics(
  viewBox: Pick<DOMRect, "width" | "height" | "y">,
) {
  const { width, height, y } = viewBox;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height + y))) {
    return;
  }
  const depth = Math.max(0, Math.min(height, height + y));
  return {
    widthEm: (width * inlineMathScale) / 1000,
    depthEm: (depth * inlineMathScale) / 1000,
    depthRatio: depth / height,
  };
}

const inlineSelector = ".inline-math > svg";

// Set dimensions before pagination so line wrapping follows the printed size.
export function preparePrintLayout(body: HTMLElement) {
  // Captions belong to their image. Keep pictures embedded in prose inline.
  for (const paragraph of body.querySelectorAll("p:has(img)")) {
    const copy = paragraph.cloneNode(true) as HTMLElement;
    copy
      .querySelectorAll("[data-caption] > small")
      .forEach((caption) => caption.remove());
    if (!copy.textContent.trim() && !copy.querySelector("svg, input, br")) {
      paragraph.classList.add("print-figure");
    }
  }
  for (const svg of body.querySelectorAll<SVGSVGElement>(inlineSelector)) {
    const metrics = inlineMathMetrics(svg.viewBox.baseVal);
    if (metrics) {
      svg.style.width = metrics.widthEm + "em";
      svg.style.verticalAlign = -metrics.depthEm + "em";
    }
  }
}

async function graphic(element: Element) {
  const box = element.getBoundingClientRect();
  const image = new Image();
  let baselineDepth: number | undefined;
  if (element.localName === "svg") {
    const clone = element.cloneNode(true) as SVGElement;
    if (element.matches(inlineSelector)) {
      const metrics = inlineMathMetrics(
        (element as SVGSVGElement).viewBox.baseVal,
      );
      if (metrics) {
        baselineDepth = box.height * metrics.depthRatio;
        clone.style.removeProperty("width");
      }
    }
    clone.setAttribute("width", String(box.width * 3));
    clone.setAttribute("height", String(box.height * 3));
    image.src =
      "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(new XMLSerializer().serializeToString(clone));
  } else {
    image.src = element.getAttribute("src") ?? "";
  }
  await image.decode();
  const canvas = document.createElement("canvas");
  const scale = Math.min(3, 4096 / Math.max(1, box.width, box.height));
  canvas.width = Math.max(1, Math.round(box.width * scale));
  canvas.height = Math.max(1, Math.round(box.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return {
    tag: "image",
    width: box.width,
    baselineDepth,
    data: canvas.toDataURL("image/png").split(",")[1],
  };
}
// Parse the local MathJax representation, never note markup or executable TeX.
function mathTree(element: Element) {
  const tag = element.localName;
  // Preserve the existing visual rendering for decoration and nonstandard variants.
  const variant = element.getAttribute("mathvariant");
  if (
    (variant && variant !== "normal" && variant !== "italic") ||
    element.matches(
      "[mathcolor], [mathbackground], [linethickness], [accent=true], [accentunder=true]",
    )
  ) {
    return { unsupported: true };
  }
  if (["mi", "mn", "mo", "mtext"].includes(tag)) {
    return {
      tag,
      value: element.textContent.replaceAll("\u00a0", " "),
      upright: element.getAttribute("mathvariant") === "normal",
    };
  }
  return {
    tag,
    fenced: element.getAttribute("data-mjx-texclass") === "INNER",
    aligned: element.getAttribute("columnalign") === "right left",
    children: Array.from(element.children, mathTree),
  };
}

function nativeFormula(element: HTMLElement) {
  const input = element.dataset.tex;
  if (!input || input.length > 4096 || !element.querySelector(":scope > svg")) {
    return;
  }
  try {
    const root = new DOMParser().parseFromString(
      mathml(input),
      "application/xml",
    ).documentElement;
    const tree = mathTree(root);
    if (root.localName === "math" && mathExpression(tree)) {
      return {
        tag: "formula",
        tree,
        display: element.classList.contains("equation"),
      };
    }
  } catch {
    // Keep the already rendered graphic if MathJax cannot supply a usable tree.
  }
}

async function serialize(node: Node): Promise<unknown> {
  if (node.nodeType === 3) {
    return node.textContent;
  }
  if (node.nodeType !== 1) {
    return "";
  }
  const el = node as HTMLElement;
  if (el.hidden || el.matches("script,style,template,mjx-assistive-mml")) {
    return "";
  }
  if (el.matches("section.callout[data-callout]")) {
    const heading = el.querySelector<HTMLElement>(":scope > .callout-heading");
    const children = [];
    for (const child of el.childNodes) {
      if (child !== heading) {
        children.push(await serialize(child));
      }
    }
    return {
      tag: "callout",
      kind: el.dataset.callout,
      rtl: el.matches(":dir(rtl)"),
      title: heading?.textContent ?? "",
      titleRtl: heading?.matches(":dir(rtl)") ?? false,
      children,
    };
  }
  if (el.classList.contains("export-article-title")) {
    const lines = Array.from(
      el.querySelectorAll<HTMLElement>(".export-title-line"),
    )
      .map((line) => ({
        role: line.dataset.titleRole ?? "",
        text: line.textContent.trim(),
        rtl: line.matches(":dir(rtl)"),
      }))
      .filter((line) => line.role && line.text);
    return {
      tag: "article-title",
      cover: el.classList.contains("export-cover"),
      lines,
    };
  }
  if (el.classList.contains("export-toc-title")) {
    return {
      tag: "toc-title",
      rtl: el.matches(":dir(rtl)"),
      text: el.textContent.trim(),
    };
  }
  if (el.matches("li.export-toc-item")) {
    const depth = Number(el.dataset.tocDepth ?? 0);
    return {
      tag: "toc-item",
      target: el.dataset.targetId ?? "",
      depth: Number.isSafeInteger(depth) ? depth : 0,
      page: el.dataset.pageNumber ?? "",
      rtl: el.matches(":dir(rtl)"),
      text: el.querySelector(".export-toc-label")?.textContent.trim() ?? "",
    };
  }
  if (el.matches("li")) {
    const { parts, marker, depth } = listParts(el);
    const children = [];
    for (const part of parts) {
      children.push(
        Array.isArray(part)
          ? {
              tag: "list-line",
              depth,
              marker: children.length ? "" : marker,
              rtl: el.matches(":dir(rtl)"),
              children: await Promise.all(part.map(serialize)),
            }
          : await serialize(part),
      );
    }
    return { tag: "li", children };
  }
  if (el.matches(".circuit-diagram[data-tex]")) {
    return { tag: "circuit", circuit: parseCircuit(el.dataset.tex) };
  }
  if (el.matches(".inline-math, .equation")) {
    const formula = nativeFormula(el);
    if (formula) {
      return formula;
    }
  }
  if (el.matches("img,svg")) {
    return graphic(el);
  }
  if (el.matches("input")) {
    return el.hasAttribute("checked") ? "[x]" : "[ ]";
  }
  let tag = el.classList.contains("embedded") ? "div" : el.localName;
  if (el.classList.contains("export-notes")) {
    tag = "notes";
  } else if (el.matches(".equation, .print-figure")) {
    tag = "display";
  } else if (el.matches(".print-figure [data-caption] > small")) {
    tag = "caption";
  }
  const children = [];
  for (const child of el.childNodes) {
    children.push(await serialize(child));
  }
  return {
    tag,
    children,
    rtl: el.matches(":dir(rtl)"),
    color: el.dataset?.printColor,
    span: el.getAttribute("colspan"),
    ...(el.dataset?.exportHeadingId
      ? { dest: el.dataset.exportHeadingId }
      : {}),
  };
}
export async function printLayout(body: HTMLElement) {
  const pages = [];
  for (const sheet of body.querySelectorAll(".export-paper")) {
    pages.push(await serialize(sheet));
  }
  return pages;
}
