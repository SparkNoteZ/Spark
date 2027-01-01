// Assign ordinals before pagination so a split list keeps its original start.
export function prepareLists(root: HTMLElement) {
  for (const list of root.querySelectorAll<HTMLOListElement>(
    "ol:not(.export-toc-list)",
  )) {
    let next = list.start;
    for (const item of list.querySelectorAll<HTMLLIElement>(":scope > li")) {
      if (item.hasAttribute("value")) {
        next = item.value;
      }
      item.dataset.ordinal = String(next++);
    }
  }
}

// A tight Markdown item has inline children, a loose one wraps them in p.
// Keep nested lists separate so their markers never join the parent text.
export function listParts(item: HTMLElement) {
  const parts: (HTMLElement | Node[])[] = [];
  let line: Node[] = [];
  let checked: boolean;
  function flush() {
    if (line.some((node) => node.nodeType === 1 || node.textContent.trim())) {
      parts.push(line);
    }
    line = [];
  }
  function add(child: Node) {
    if (child.nodeType === 1) {
      const element = child as HTMLElement;
      if (element.matches('input[type="checkbox"]') && checked === undefined) {
        checked = (element as HTMLInputElement).checked;
        return;
      }
      if (element.matches("ul,ol,table,pre,blockquote")) {
        flush();
        parts.push(element);
        return;
      }
      if (element.matches("p")) {
        flush();
        element.childNodes.forEach(add);
        flush();
        return;
      }
    }
    line.push(child);
  }
  item.childNodes.forEach(add);
  flush();
  if (
    !parts.length ||
    (!Array.isArray(parts[0]) && !item.hasAttribute("data-continuation"))
  ) {
    parts.unshift([]);
  }
  let depth = 0;
  for (let parent = item.parentElement; parent; parent = parent.parentElement) {
    if (parent.matches("ol,ul")) {
      depth++;
    }
  }
  const ordinal = Number(item.dataset.ordinal);
  let marker = Number.isSafeInteger(ordinal) ? ordinal + "." : "•";
  if (checked !== undefined) {
    marker = checked ? "☑" : "☐";
  }
  if (item.hasAttribute("data-continuation")) {
    marker = "";
  }
  return { parts, marker, depth };
}
