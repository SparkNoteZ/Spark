import type { ExportOptions } from "./export-themes";

export type ExportFootnote = { number: number; body: HTMLElement };
type BreakPoint = { path: number[]; offset: number; afterItem?: boolean };

// Keep references attached to the preceding word. Rows, title blocks and graphics are atomic.
function breakPoints(block: HTMLElement) {
  if (
    block.classList.contains("export-article-title") ||
    block.classList.contains("export-cover")
  ) {
    return [];
  }
  const points: BreakPoint[] = [];
  let pending: BreakPoint;
  function visit(node: Node, path: number[]) {
    if (node.nodeType === 3) {
      // Ignore formatting newlines between list items and around loose paragraphs.
      if (
        !node.textContent.trim() &&
        node.parentElement.matches("ul,ol,li") &&
        /\n/.test(node.textContent)
      ) {
        return;
      }
      for (const token of node.textContent.matchAll(/\s+|\S+/gu)) {
        if (/^\s/u.test(token[0])) {
          pending = { path, offset: token.index + token[0].length };
        } else if (pending) {
          points.push(pending);
          pending = undefined;
        }
      }
      return;
    }
    if (node.nodeType !== 1) {
      return;
    }
    const element = node as Element;
    if (element.matches(".export-toc-title, .callout-heading")) {
      // Keep the TOC heading attached to at least its first entry.
      return;
    }
    if (element.matches("li.export-toc-item")) {
      if (pending) {
        points.push(pending);
        pending = undefined;
      }
      if (path.length) {
        pending = {
          path: path.slice(0, -1),
          offset: path.at(-1) + 1,
          afterItem: true,
        };
      }
      return;
    }
    if (element.matches("sup[data-export-foot]")) {
      pending = undefined;
      return;
    }
    if (element.matches("tr, svg, img, math, mjx-container, br")) {
      if (pending) {
        points.push(pending);
      }
      const offset = path.at(-1);
      pending = { path: path.slice(0, -1), offset: offset + 1 };
      return;
    }
    element.childNodes.forEach((child, index) =>
      visit(child, [...path, index]),
    );
    if (element.matches("li, p") && path.length) {
      pending = {
        path: path.slice(0, -1),
        offset: path.at(-1) + 1,
        afterItem: element.matches("li"),
      };
    }
  }
  visit(block, []);
  return points;
}

function slice(block: HTMLElement, point: BreakPoint, prefix: boolean) {
  const copy = block.cloneNode(true) as HTMLElement;
  const boundary = point.path.reduce<Node>(
    (node, index) => node.childNodes[index],
    copy,
  );
  const range = copy.ownerDocument.createRange();
  range.selectNodeContents(copy);
  if (prefix) {
    range.setStart(boundary, point.offset);
  } else {
    range.setEnd(boundary, point.offset);
  }
  if (!prefix) {
    // Ancestor items already printed their marker on the preceding page.
    for (let node = boundary; node !== copy; node = node.parentNode) {
      if (node.nodeName === "LI") {
        (node as HTMLElement).dataset.continuation = "";
      }
    }
  }
  range.deleteContents();
  // A continuation starts at the original ordinal of its first list item.
  if (!prefix) {
    for (const list of copy.querySelectorAll("ol")) {
      const first = list.querySelector(":scope > li");
      const ordinal = Number(first?.getAttribute("data-ordinal") ?? NaN);
      if (Number.isInteger(ordinal)) {
        list.start = ordinal;
      }
    }
  }
  return copy;
}

export function paginate(
  destination: HTMLElement,
  blocks: HTMLElement[],
  notes: Map<string, ExportFootnote>,
  options: ExportOptions,
  title: string,
) {
  const document = destination.ownerDocument;
  function element(tag: string, className: string) {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  }
  let number = destination.childElementCount;
  function addPage() {
    number++;
    const sheet = element("section", "export-paper");
    sheet.dataset.page = String(number);
    const body = element("div", "export-body");
    const flow = element("div", "export-flow");
    const footnotes = element("aside", "export-notes");
    footnotes.hidden = true;
    body.append(flow, footnotes);
    const header = options.header || (options.theme === "Report" ? title : "");
    if (header) {
      const running = element("header", "export-running");
      running.dir = "auto";
      running.textContent = header;
      sheet.append(running);
    }
    sheet.append(body);
    if (options.footer || options.pages) {
      const footer = element("footer", "export-running");
      const label = document.createElement("span");
      label.dir = "auto";
      label.textContent = options.footer;
      footer.append(label);
      if (options.pages) {
        const counter = document.createElement("span");
        counter.textContent = String(number);
        footer.append(counter);
      }
      sheet.append(footer);
    }
    destination.append(sheet);
    return { number, body, flow, footnotes };
  }

  let page = addPage();
  function refreshNotes() {
    const existing = new Set<string>();
    const items = document.createDocumentFragment();
    for (const marker of page.flow.querySelectorAll<HTMLElement>(
      "sup[data-export-foot]",
    )) {
      const key = marker.dataset.exportFoot;
      const definition = notes.get(key);
      const id = `foot-${page.number}-${definition.number}`;
      const link = document.createElement("a");
      link.href = "#" + id;
      link.textContent = String(definition.number);
      marker.replaceChildren(link);
      if (existing.has(key)) {
        continue;
      }
      existing.add(key);
      const note = element("div", "export-note");
      note.id = id;
      note.dir = "auto";
      const label = document.createElement("span");
      label.textContent = String(definition.number) + ".";
      note.append(label, document.importNode(definition.body, true));
      items.append(note);
    }
    page.footnotes.replaceChildren(items);
    page.footnotes.hidden = !existing.size;
  }

  function fits() {
    const available = page.body.getBoundingClientRect().height;
    const content = page.flow.getBoundingClientRect().height;
    const footnotes = page.footnotes.getBoundingClientRect().height;
    return content + footnotes <= available;
  }

  function place(block: HTMLElement) {
    page.flow.append(block);
    refreshNotes();
    if (fits()) {
      return true;
    }
    block.remove();
    refreshNotes();
    return false;
  }

  function split(block: HTMLElement, wholeItemsOnly = false) {
    const points = breakPoints(block);
    let low = 0;
    let high = points.length - 1;
    let best = -1;
    while (low <= high) {
      const current = Math.floor((low + high) / 2);
      const prefix = slice(block, points[current], true);
      if (place(prefix)) {
        best = current;
        prefix.remove();
        refreshNotes();
        low = current + 1;
      } else {
        high = current - 1;
      }
    }
    // Keep an item intact when it can start on the next page. Split
    // inside it only when the item itself exceeds an entire page.
    const itemEnd = points
      .slice(0, best + 1)
      .findLastIndex((point) => point.afterItem);
    if (itemEnd >= 0) {
      best = itemEnd;
    } else if (wholeItemsOnly) {
      return block;
    }
    if (best < 0) {
      const error =
        page.footnotes.hidden && block.querySelector("[data-export-foot]")
          ? "A footnote or its reference does not fit on a page."
          : "A document block does not fit on a page.";
      throw new Error(error);
    }
    place(slice(block, points[best], true));
    return slice(block, points[best], false);
  }

  let pageBreak = false;
  for (let block of blocks) {
    if (pageBreak) {
      page = addPage();
    }
    if (!place(block)) {
      if (page.flow.childElementCount) {
        if (block.querySelector("li")) {
          block = split(block, true);
        }
        page = addPage();
      }
      while (!place(block)) {
        block = split(block);
        page = addPage();
      }
    }
    pageBreak = block.classList.contains("export-cover");
  }

  resolveTocPages(destination);
}

// Fill TOC page numbers only after every page (including multi-page TOCs) has settled.
function resolveTocPages(destination: HTMLElement) {
  const headingPages = new Map<string, number>();
  for (const sheet of destination.querySelectorAll<HTMLElement>(
    ".export-paper[data-page]",
  )) {
    const pageNumber = Number(sheet.dataset.page);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) {
      continue;
    }
    for (const heading of sheet.querySelectorAll<HTMLElement>(
      "[data-export-heading-id]",
    )) {
      const id = heading.dataset.exportHeadingId;
      if (id && !headingPages.has(id)) {
        headingPages.set(id, pageNumber);
      }
    }
  }
  for (const item of destination.querySelectorAll<HTMLElement>(
    ".export-toc-item[data-target-id]",
  )) {
    const targetId = item.dataset.targetId;
    const pageNumber = headingPages.get(targetId);
    const label = pageNumber ? String(pageNumber) : "";
    item.dataset.pageNumber = label;
    const pageCell = item.querySelector(".export-toc-page");
    if (pageCell) {
      pageCell.textContent = label;
    }
  }
}
