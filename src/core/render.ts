import { normalizeCalloutKind, calloutAccent } from "./callouts.js";
import { tokensFor } from "./syntax";
import { latinRuns } from "./bidi.js";
import { customFences } from "./extensions";
// Build inert DOM fragments. Only explicit controls in the host may write changes.
import DOMPurify from "dompurify";
import toHtml from "remark-rehype";
import raw from "rehype-raw";
import stringify from "rehype-stringify";
import {
  parser,
  blocks,
  attachmentPaths,
  direction,
  lookup,
  resolveLink,
  withDefinitions,
  markTasks,
  walk,
} from "./markdown.js";
import { fallbackDirection, api, get, follow, notify } from "../renderer/store";
import {
  isArticleTitleBlock,
  isTableOfContentsBlock,
} from "./articleBlocks.js";
import { isCircuit } from "./circuit.js";
import { circuitImage } from "./circuit-preview";
import { formula } from "./formula";
const renderer = parser()
  .use(toHtml, { allowDangerousHtml: true })
  .use(raw)
  .use(stringify);
export function clean(html: string) {
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: [
      "style",
      "iframe",
      "object",
      "form",
      "script",
      "foreignObject",
    ],
    FORBID_ATTR: ["srcset", "autofocus"],
  });
}
export function footnotes(source: string) {
  const definitions = new Map<string, string>();
  const numbers = new Map<string, number>();
  for (const match of source.matchAll(
    /^\[\^([^\]]+)\]:[ \t]*(.*(?:\n    .*)*)/gm,
  )) {
    definitions.set(match[1], match[2].replace(/\n    /g, "\n"));
  }
  for (const match of source.matchAll(/\[\^([^\]]+)\](?!:)/g)) {
    if (definitions.has(match[1]) && !numbers.has(match[1])) {
      numbers.set(match[1], numbers.size + 1);
    }
  }
  return { definitions, numbers };
}
// Share in-flight reads and keep a bounded set of decoded data URLs.
// A new index snapshot invalidates edited attachments and vault switches.
let assetSnapshot: object;
const images = new Map<string, Promise<string>>();
export function asset(name: string) {
  const current = get().snapshot;
  if (current !== assetSnapshot) {
    images.clear();
    assetSnapshot = current;
  }
  if (!images.has(name)) {
    if (images.size >= 16) {
      images.delete(images.keys().next().value);
    }
    const pending = readAsset(name);
    images.set(name, pending);
    pending.catch(() => {
      if (images.get(name) === pending) {
        images.delete(name);
      }
    });
  }
  return images.get(name);
}
async function readAsset(name: string) {
  return assetData(name, await api.asset(name));
}
function assetData(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const types = {
    svg: "image/svg+xml",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    pdf: "application/pdf",
  };
  const type =
    types[name.split(".").pop().toLowerCase()] ?? "application/octet-stream";
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes], { type }));
  });
}
export async function pdfPage(bytes: Uint8Array, page: number) {
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = (
    await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
  ).default;
  const documentPdf = await pdf.getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
  }).promise;
  try {
    const requested = Number.isInteger(page) ? page : 1;
    const sheet = await documentPdf.getPage(
      Math.max(1, Math.min(requested, documentPdf.numPages)),
    );
    const viewport = sheet.getViewport({ scale: 1.5 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await sheet.render({ canvasContext: canvas.getContext("2d"), viewport })
      .promise;
    const image = new Image();
    image.src = canvas.toDataURL();
    image.alt = "Page " + sheet.pageNumber;
    image.dataset.page = String(sheet.pageNumber);
    image.dataset.pages = String(documentPdf.numPages);
    await image.decode();
    return image;
  } finally {
    await documentPdf.destroy();
  }
}
async function embed(
  element: HTMLElement,
  target: string,
  origin: string,
  seen: string[],
  exporting = false,
) {
  const { snapshot, root } = get();
  const choices = resolveLink(
    lookup(
      snapshot.entries.map((entry) => entry.name),
      root,
    ),
    origin,
    target,
  );
  if (choices.length > 1 || /^https?:/i.test(target)) {
    element.textContent = target;
    return;
  }
  // A local attachment can be available before the watcher's snapshot.
  const paths = choices.length ? [] : attachmentPaths(root, origin, target);
  const fallback = paths.length ? await api.asset(paths) : null;
  const name = choices[0] ?? fallback?.name;
  if (!name) {
    element.textContent = target;
    return;
  }
  if (seen.includes(name) || seen.length > 6) {
    element.textContent = "↻ " + name;
    return;
  }
  if (/\.md$/i.test(name)) {
    const note = get().notes.get(name) ?? (await api.note(name));
    if (exporting) {
      element.dataset.noteName = name;
      if (note.modifiedAt != null) {
        element.dataset.modifiedAt = String(note.modifiedAt);
      }
    }
    element.className = "embedded";
    element.replaceChildren(
      await renderDocument(note.text, name, [...seen, name], exporting),
    );
  } else if (/\.pdf$/i.test(name)) {
    const page = Number(target.match(/#page=(\d+)/)?.[1] ?? 1);
    const preview = await pdfPage(
      fallback?.bytes ?? (await api.asset(name)),
      page,
    );
    preview.dataset.pdfTarget = target;
    element.replaceChildren(preview);
  } else if (/\.(png|jpe?g|gif|webp|svg)$/i.test(name)) {
    const image = new Image();
    image.src = await (fallback
      ? assetData(name, fallback.bytes)
      : asset(name));
    image.alt = element.dataset.caption ?? name;
    try {
      await image.decode();
    } catch {
      element.textContent = image.alt || name;
      return;
    }
    if (element.dataset.width) {
      image.width = Number(element.dataset.width);
    }
    element.replaceChildren(image);
    if (element.dataset.caption) {
      const caption = document.createElement("small");
      caption.textContent = element.dataset.caption;
      element.append(caption);
    }
  } else {
    const link = document.createElement("a");
    link.href = name;
    link.textContent = name;
    element.replaceChildren(link);
  }
}
async function codeBlock(
  code: HTMLElement,
  source: string,
  editable: boolean,
  exporting = false,
) {
  const language = code.className.replace("language-", "");
  const parent = code.parentElement;
  if (language === "spark-object") {
    if (exporting) {
      try {
        const parsed = JSON.parse(source);
        if (isArticleTitleBlock(parsed) || isTableOfContentsBlock(parsed)) {
          const placeholder = document.createElement("div");
          placeholder.className = "spark-object-placeholder";
          placeholder.dataset.sparkBlock = parsed.type;
          placeholder.dataset.sparkObject = JSON.stringify(parsed);
          parent.replaceWith(placeholder);
          return;
        }
      } catch {
        // Fall through to standard object rendering for malformed payloads.
      }
    }
    const { objectBlock } = await import("../editor/objectBlock");
    parent.replaceWith(await objectBlock(source, editable));
    return;
  }
  if (customFences.has(language)) {
    const rule = customFences.get(language);
    const heading = document.createElement("strong");
    heading.textContent = rule.title + "\n";
    heading.style.color = rule.color;
    parent.prepend(heading);
    return;
  }
  if (language === "mermaid") {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "neutral",
    });
    const result = await mermaid.render(
      "m" + crypto.randomUUID().replaceAll("-", ""),
      source,
    );
    parent.innerHTML = DOMPurify.sanitize(result.svg);
    return;
  }
  if (language === "spark-db" || language === "spark-query") {
    const { database } = await import("../editor/database");
    parent.replaceWith(database(language, source, editable));
    return;
  }
  if (!language) {
    return;
  }
  const aliases = ["x86", "x86-64", "arm", "aarch64", "riscv", "mips", "asm"];
  if (aliases.includes(language.toLowerCase())) {
    const tokens = source.split(
      /(;. *$|;[^\n]*|#[^\n]*|\b(?:[rxwv]\d+|[re]?[abcd]x|sp|lr|pc|[ast]\d+)\b|\b0x[\da-f]+\b|^\s*[a-z.]+\b)/gim,
    );
    code.replaceChildren();
    tokens.forEach((value, i) => {
      const span = document.createElement("span");
      if (i % 2) {
        span.style.color = /^[;#]/.test(value) ? "#81a483" : "#c48af2";
      }
      span.textContent = value;
      code.append(span);
    });
    return;
  }
  // Unknown custom tags are valid Markdown. Leave their code readable
  // even when this build has no grammar for the chosen identifier.
  const tokens = await tokensFor(source, language).catch(() => []);
  if (!tokens.length) {
    return;
  }
  const dark =
    getComputedStyle(document.documentElement).colorScheme === "dark";
  let cursor = 0;
  code.replaceChildren();
  for (const token of tokens) {
    const span = document.createElement("span");
    span.style.color = dark ? token.dark : token.light;
    span.dataset.light = token.light;
    span.dataset.dark = token.dark;
    span.textContent = token.content;
    code.append(source.slice(cursor, token.offset), span);
    cursor = token.offset + token.content.length;
  }
  code.append(source.slice(cursor));
}
// A loose Markdown list becomes <li> followed by a formatting newline and
// a paragraph. Keep source blank lines separate from HTML indentation.
function listLayout(tree: any) {
  walk(tree, (node) => {
    if (node.type !== "list" && node.type !== "listItem") {
      return;
    }
    node.children.forEach((child, index) => {
      const properties = {};
      if (node.type === "list" && child.checked == null) {
        properties["data-bullet"] = node.ordered
          ? String(node.start + index) + "."
          : "•";
      }
      if (index > 0) {
        const previous = node.children[index - 1];
        const gap = child.position.start.line - previous.position.end.line - 1;
        if (gap > 0) {
          properties["data-list-gap"] = gap;
        }
      }
      child.data = {
        ...child.data,
        hProperties: { ...child.data?.hProperties, ...properties },
      };
    });
  });
}

export type Context = {
  source: string;
  origin: string;
  seen?: string[];
  toggle?: (index: number) => void;
  editFoot?: (id: string, anchor: HTMLElement) => void;
  live?: boolean;
  exporting?: boolean;
};
export async function renderBlock(block: any, context: Context) {
  const container = document.createElement("section");
  container.className = "prose";
  const { source, origin, seen = [origin] } = context;
  let body = block.body;
  container.dir = block.attrs.dir ?? direction(body, fallbackDirection());
  container.style.textAlign = block.attrs.align ?? "start";
  const indentLevel = Number(block.attrs.indent);
  if (Number.isInteger(indentLevel) && indentLevel > 0) {
    container.style.marginInlineStart = Math.min(8, indentLevel) * 1.75 + "em";
  }
  if (block.object) {
    if (
      context.exporting &&
      (isArticleTitleBlock(block.object) ||
        isTableOfContentsBlock(block.object))
    ) {
      container.dataset.sparkBlock = block.object.type;
      container.dataset.sparkObject = JSON.stringify(block.object);
      return container;
    }
    const { objectBlock } = await import("../editor/objectBlock");
    container.append(await objectBlock(block.object, Boolean(context.live)));
    return container;
  }
  const callout = /^[ \t]{0,3}>[ \t]*\[!([\w-]+)\][+-]?[ \t]*([^\r\n]*)/i.exec(
    body,
  );
  if (callout) {
    const kind = normalizeCalloutKind(callout[1]);
    const heading = document.createElement("strong");
    const title = callout[2].trim() || callout[1].toUpperCase();
    body = body.slice(callout[0].length).replace(/^[ \t]{0,3}>[ \t]?/gm, "");
    container.dir =
      block.attrs.dir ?? direction(body, direction(title, fallbackDirection()));
    container.classList.add("callout");
    if (["warning", "danger", "success", "tip"].includes(kind)) {
      container.classList.add(kind);
    }
    container.dataset.callout = kind;
    container.style.setProperty("--callout-accent", calloutAccent(kind));
    heading.className = "callout-heading";
    heading.dir = direction(title, container.dir);
    heading.textContent = title;
    container.append(heading);
  }
  const { numbers, definitions } = footnotes(source);
  const definition = /^\[\^([^\]]+)\]:/.exec(body);
  if (definition) {
    container.dataset.definition = definition[1];
    body = body.replace(definition[0], "[^" + definition[1] + "] ");
  }
  const article = document.createElement("div");
  // Keep the incomplete marker available until the first item has content.
  if (/^\s*(?:[-*+]|\d+[.)])(?: \[[xX ]\])?\s*$/.test(body)) {
    article.textContent = body.includes("[") ? "☐" : "•";
    container.append(article);
    return container;
  }
  const tree = renderer.parse(withDefinitions(body, source));
  const taskOffsets = markTasks(tree, body, block.body);
  if (block.type === "list" || callout) {
    listLayout(tree);
  }
  const template = document.createElement("template");
  template.innerHTML = clean(renderer.stringify(renderer.runSync(tree)));
  // Keep image URLs inert until they have been resolved against the vault.
  // Inserting an img with its original src can start a request even before
  // the rendered block is mounted in the editor.
  const imageSources = new Map<HTMLImageElement, string>();
  for (const image of template.content.querySelectorAll("img")) {
    imageSources.set(image, image.getAttribute("src") ?? "");
    image.removeAttribute("src");
  }
  article.append(template.content);
  for (const element of article.querySelectorAll<HTMLElement>(
    "[data-list-gap]",
  )) {
    const gap = Number(element.dataset.listGap);
    if (Number.isSafeInteger(gap) && gap > 0) {
      element.style.setProperty("--list-gap", gap + "lh");
    }
  }
  for (const row of article.querySelectorAll<HTMLElement>("li,th,td")) {
    row.dir = block.attrs.dir ?? direction(row.textContent, container.dir);
  }
  for (const table of article.querySelectorAll("table")) {
    table.dir = block.attrs.dir ?? direction(table.textContent, container.dir);
  }
  container.append(article);
  const jobs: Promise<any>[] = [];
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const texts: Node[] = [];
  while (walker.nextNode()) {
    texts.push(walker.currentNode);
  }
  for (const node of texts) {
    if (node.parentElement.closest("code,pre,a")) {
      continue;
    }
    const value = node.textContent;
    const parts = document.createDocumentFragment();
    let start = 0;
    for (const match of value.matchAll(
      /(!?)\[\[([^|\]]+)(?:\|([^\]]*))?\]\]|\[\^([^\]]+)\]/g,
    )) {
      parts.append(value.slice(start, match.index));
      const [, embedded, target, label, id] = match;
      if (id) {
        const ref = document.createElement("sup");
        ref.textContent = String(numbers.get(id) ?? id);
        ref.dataset.preview = definitions.get(id) ?? id;
        ref.tabIndex = 0;
        ref.setAttribute("role", "button");
        ref.setAttribute("aria-label", ref.dataset.preview);
        ref.onkeydown = (event) => {
          if (event.key === "Enter") {
            ref.click();
          }
        };
        ref.dataset.foot = id;
        ref.onclick = () => {
          if (context.editFoot) {
            context.editFoot(id, ref);
          } else {
            const scope =
              container.closest(".cm-content") ?? container.parentElement;
            const selector = definition
              ? "sup[data-foot]"
              : "section[data-definition]";
            const related = Array.from(
              scope?.querySelectorAll<HTMLElement>(selector) ?? [],
            ).find(
              (element) =>
                (element.dataset.foot ?? element.dataset.definition) === id,
            );
            related?.scrollIntoView({ block: "center" });
          }
        };
        parts.append(ref);
      } else if (embedded) {
        const holder = document.createElement("span");
        const [caption, width] = (label ?? "").split("|");
        holder.dataset.caption = caption;
        holder.dataset.width = width ?? "";
        parts.append(holder);
        jobs.push(embed(holder, target, origin, seen, context.exporting));
      } else {
        const link = document.createElement("a");
        if (!/^[a-z][a-z0-9+.-]*:/i.test(target) || /^https?:/i.test(target)) {
          link.setAttribute("href", target);
        }
        link.textContent = label || target;
        parts.append(link);
      }
      start = match.index + match[0].length;
    }
    if (start) {
      parts.append(value.slice(start));
      node.parentNode.replaceChild(parts, node);
    }
  }
  for (const [image, target] of imageSources) {
    const holder = document.createElement("span");
    holder.dataset.caption = image.alt;
    image.replaceWith(holder);
    jobs.push(embed(holder, target, origin, seen, context.exporting));
  }
  for (const code of article.querySelectorAll<HTMLElement>("code")) {
    if (code.classList.contains("language-math")) {
      const display = code.classList.contains("math-display");
      const holder = display ? code.parentElement : code;
      const math = document.createElement("span");
      math.className = display ? "equation" : "inline-math";
      math.dataset.tex = code.textContent;
      if (display && isCircuit(code.textContent)) {
        math.className = "circuit-diagram";
        math.dir = "ltr";
        const image = await circuitImage(code.textContent);
        math.append(image);
      } else {
        math.innerHTML = clean(formula(code.textContent, display));
      }
      holder.replaceWith(math);
    } else if (code.parentElement.tagName === "PRE") {
      jobs.push(
        codeBlock(
          code,
          code.textContent,
          !!context.live &&
            block.type === "code" &&
            /^(?:\x60{3,}|~{3,})[ \t]*spark-(db|query|object)\b/.test(body),
          Boolean(context.exporting),
        ),
      );
    }
  }
  article
    .querySelectorAll<HTMLInputElement>("input[type=checkbox]")
    .forEach((input) => {
      const row = input.closest<HTMLElement>(
        "li.task-list-item[data-task-offset]",
      );
      // The shared checkbox gutter already accounts for the GFM separator.
      if (row && input.nextSibling instanceof Text) {
        input.nextSibling.data = input.nextSibling.data.replace(/^ /, "");
      }
      const offset = Number(row?.dataset.taskOffset);
      input.disabled =
        !context.toggle ||
        !taskOffsets.has(offset) ||
        row.querySelector("input") !== input;
      if (!input.disabled) {
        input.onchange = () => context.toggle(offset);
      }
    });
  await Promise.all(jobs.map((job) => job.catch((error) => notify(error))));
  for (const link of article.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    link.dataset.destination = link.getAttribute("href");
    if (link.onclick) {
      continue;
    }
    link.onclick = (event) => {
      event.preventDefault();
      if (!context.live || event.ctrlKey || event.metaKey) {
        event.stopPropagation();
      }
      if (event.shiftKey || !window.getSelection()?.isCollapsed) {
        return;
      }
      if (!context.live || event.ctrlKey || event.metaKey) {
        follow(link.getAttribute("href"), origin);
      }
    };
  }
  isolateTechnicalText(article);
  if (
    block.type === "code" &&
    context.live &&
    article.querySelector("pre code")
  ) {
    const controls = document.createElement("div");
    controls.className = "code-tools";
    const copy = document.createElement("button");
    copy.textContent = "Copy";
    copy.onclick = () =>
      navigator.clipboard.writeText(
        article.querySelector("pre code").textContent,
      );
    const wrap = document.createElement("button");
    wrap.textContent = "Wrap";
    wrap.onclick = () => article.querySelector("pre").classList.toggle("wrap");
    const numbers = document.createElement("button");
    numbers.textContent = "Lines";
    numbers.onclick = () =>
      article.querySelector("pre").classList.toggle("numbered");
    controls.append(copy, wrap, numbers);
    article.prepend(controls);
  }
  return container;
}
export async function renderDocument(
  source: string,
  origin: string,
  seen = [origin],
  exporting = false,
) {
  const fragment = document.createDocumentFragment();
  const items = blocks(source);
  if (exporting) {
    items.sort(
      (a, b) =>
        Number(a.type === "footnoteDefinition") -
        Number(b.type === "footnoteDefinition"),
    );
  }
  for (const item of items) {
    fragment.append(
      await renderBlock(item, { source, origin, seen, exporting }),
    );
  }
  return fragment;
}

// Keep the browser and the editable CodeMirror lines in agreement about
// the punctuation at the end of Latin words inside Persian paragraphs.
function isolateTechnicalText(article: HTMLElement) {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    const parent = text.parentElement;
    if (
      !parent.closest(
        "pre,code,svg,math,bdi,.embedded,.inline-math,.equation",
      ) &&
      parent.closest("[dir]")?.getAttribute("dir") === "rtl"
    ) {
      nodes.push(text);
    }
  }
  for (const node of nodes) {
    for (const run of latinRuns(node.data).reverse()) {
      const isolated = node.splitText(run.from);
      isolated.splitText(run.to - run.from);
      const span = document.createElement("bdi");
      span.dir = "ltr";
      isolated.replaceWith(span);
      span.append(isolated);
    }
  }
}
