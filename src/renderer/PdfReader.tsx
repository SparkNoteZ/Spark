import React, { useEffect, useRef, useState } from "react";
import {
  MousePointer2,
  Hand,
  Highlighter,
  StickyNote,
  Square,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Search,
  PanelRight,
  Link2,
  Quote,
  Trash2,
  ImageIcon,
} from "lucide-react";
import "pdfjs-dist/web/pdf_viewer.css";
import "./pdf.css";
import { useShell, refresh, notify, openNote, t, excluded } from "./store";
import { highlightJump, jumpDuration } from "./jumpHighlight";
import { connectViewer } from "./pdfViewer";
import {
  annotationLink,
  copyRegion,
  drawAnnotations,
  paintBox,
  relativeRect,
  type Annotation,
  type Rect,
} from "./pdfAnnotations";
import { chooseAction } from "./menu";

const colors = ["#ffd400", "#ff6666", "#5fb236", "#2ea8e5", "#a28ae5"];
const tools = [
  ["select", MousePointer2, "Select", "انتخاب"],
  ["pan", Hand, "Pan", "حرکت"],
  ["highlight", Highlighter, "Highlight", "هایلایت"],
  ["note", StickyNote, "Add note", "افزودن یادداشت"],
  ["area", Square, "Select area", "انتخاب ناحیه"],
] as const;
type Tool = (typeof tools)[number][0];

export default function PdfReader({ name }: { name: string }) {
  const { id, pdfJump, snapshot } = useShell();
  const storage = "spark-pdf:" + JSON.stringify([id, name]);
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof connectViewer>>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [scale, setScale] = useState(1);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState(colors[0]);
  const [panel, setPanel] = useState(true);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState("");
  const [error, setError] = useState("");
  const [items, setItems] = useState<Annotation[]>(() =>
    JSON.parse(localStorage.getItem(storage) ?? "[]"),
  );
  const [selected, setSelected] = useState("");
  // Only an explicit annotation jump may move the viewport. Repainting an
  // offscreen page while scrolling must not pull the reader back to a note.
  const pendingJump = useRef("");
  const highlighted = useRef({ id: "", started: 0 });
  const current = useRef({ items, selected });
  current.current = { items, selected };
  const backlinks = new Set(
    snapshot.edges
      .filter(
        (edge) =>
          edge.to === name && edge.type !== "folder" && !excluded(edge.from),
      )
      .map((edge) => edge.from),
  );
  function draw(element: HTMLElement) {
    drawAnnotations(element, current.current.items, current.current.selected);
    if (pendingJump.current) {
      const target = element.querySelector<HTMLElement>(".pdf-mark.current");
      if (target?.dataset.mark === pendingJump.current) {
        pendingJump.current = "";
        target.scrollIntoView({ block: "nearest" });
        highlighted.current = {
          id: target.dataset.mark,
          started: performance.now(),
        };
      }
    }
    // PDF.js can replace a page layer mid-cue. Continue for the remaining
    // time without scrolling again or restarting on a later repaint.
    const elapsed = performance.now() - highlighted.current.started;
    if (highlighted.current.id && elapsed < jumpDuration) {
      const targets = Array.from(
        element.querySelectorAll<HTMLElement>(".pdf-mark.current"),
      ).filter((shape) => shape.dataset.mark === highlighted.current.id);
      if (targets.length) {
        highlightJump(container.current, targets, elapsed);
      }
    }
  }
  function focusAnnotation(mark: Annotation) {
    pendingJump.current = mark.id;
    readerGo(mark.page);
    setSelected(mark.id);
    requestAnimationFrame(() => {
      const sheet = container.current?.querySelector<HTMLElement>(
        '.page[data-page-number="' + mark.page + '"]:has(canvas)',
      );
      if (sheet && pendingJump.current === mark.id) {
        draw(sheet);
      }
    });
  }
  useEffect(() => {
    const host = container.current;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        reader.scale(event.deltaY < 0 ? 1.1 : 1 / 1.1);
      }
    }
    host.addEventListener("wheel", wheel, { passive: false });
    const reader = connectViewer(name, container.current, {
      ready: setPages,
      page: setPage,
      zoom: setScale,
      rendered: draw,
      matches: setMatches,
      error: (error) => setError(error.message),
    });
    viewer.current = reader;
    return () => {
      host.removeEventListener("wheel", wheel);
      reader.close();
    };
  }, [name]);
  useEffect(() => {
    if (!pages) {
      return;
    }
    const jump = pdfJump?.name === name ? pdfJump : null;
    const mark = current.current.items.find(
      (item) => item.id === jump?.annotation,
    );
    if (mark) {
      focusAnnotation(mark);
    } else {
      readerGo(
        jump?.page ?? Number(localStorage.getItem(storage + ":page") || 1),
      );
    }
    if (jump) {
      refresh({ pdfJump: undefined });
    }
  }, [pages]);
  useEffect(() => {
    if (pages) {
      localStorage.setItem(storage + ":page", String(page));
    }
  }, [page, pages]);
  useEffect(() => {
    container.current
      .querySelectorAll<HTMLElement>(".page:has(canvas)")
      .forEach(draw);
  }, [items, selected]);
  useEffect(() => {
    if (selected) {
      document
        .querySelector(".pdf-card.current")
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [selected]);
  function readerGo(number: number) {
    viewer.current?.go(number);
  }
  function save(next: Annotation[]) {
    try {
      localStorage.setItem(storage, JSON.stringify(next));
      setItems(next);
    } catch (error) {
      notify(error);
    }
  }
  function patch(item: Annotation, fields: Partial<Annotation>) {
    save(
      items.map((entry) =>
        entry.id === item.id ? { ...entry, ...fields } : entry,
      ),
    );
  }
  function remove(key: string) {
    save(items.filter((entry) => entry.id !== key));
    setSelected("");
  }
  function add(
    kind: Annotation["kind"],
    number: number,
    rects: Rect[],
    text = "",
  ) {
    const item = {
      kind,
      id: crypto.randomUUID(),
      page: number,
      color,
      rects,
      text,
      comment: "",
    };
    save([...items, item]);
    setSelected(item.id);
    setPanel(true);
    setTool("select");
    if (kind === "note") {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLTextAreaElement>(".pdf-card.current textarea")
          ?.focus(),
      );
    }
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) {
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyF") {
        event.preventDefault();
        setFinding(true);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLInputElement>(".pdf-search input")
            ?.select(),
        );
        return;
      }
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target as Element).closest(
          "input,textarea,[contenteditable=true]",
        )
      ) {
        return;
      }
      if (event.key === "Escape") {
        setFinding(false);
        setSelected("");
        setTool("select");
        search("");
      }
      if (event.key === "Delete" && selected) {
        remove(selected);
      }
      const shortcuts: Record<string, Tool> = {
        KeyV: "select",
        KeyH: "highlight",
        KeyN: "note",
        KeyA: "area",
        KeyP: "pan",
      };
      if (shortcuts[event.code]) {
        setTool(shortcuts[event.code]);
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [selected, items]);

  // Limit a rectangle to its initial page, even if the pointer leaves it.
  function begin(event: React.PointerEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    const sheet = target.closest<HTMLElement>(".page");
    if (event.button !== 0 || !sheet) {
      return;
    }
    const mark = target.closest<HTMLElement>("[data-mark]");
    if (mark && tool === "select") {
      setSelected(mark.dataset.mark);
      setPanel(true);
      return;
    }
    if (tool === "select" || tool === "highlight") {
      return;
    }
    event.preventDefault();
    const host = container.current;
    const bounds = sheet.getBoundingClientRect();
    const number = Number(sheet.dataset.pageNumber);
    const x = event.clientX;
    const y = event.clientY;
    if (tool === "note") {
      add("note", number, [relativeRect(bounds, new DOMRect(x, y, 0, 0))]);
      return;
    }
    const left = host.scrollLeft;
    const top = host.scrollTop;
    const box = document.createElement("span");
    box.className = "pdf-drawing";
    if (tool === "area") {
      sheet.append(box);
    }
    const controller = new AbortController();
    const options = { signal: controller.signal };
    host.setPointerCapture(event.pointerId);
    function move(pointer: PointerEvent) {
      if (tool === "pan") {
        host.scrollTo(left + x - pointer.clientX, top + y - pointer.clientY);
        return;
      }
      const area = new DOMRect(x, y, pointer.clientX - x, pointer.clientY - y);
      const rect = relativeRect(bounds, area);
      paintBox(box, rect);
      return rect;
    }
    host.addEventListener("pointermove", move, options);
    host.addEventListener(
      "pointerup",
      (pointer) => {
        const rect = move(pointer);
        if (rect && rect[2] - rect[0] > 0.005 && rect[3] - rect[1] > 0.005) {
          add("area", number, [rect]);
        }
      },
      options,
    );
    host.addEventListener(
      "lostpointercapture",
      () => {
        controller.abort();
        box.remove();
      },
      options,
    );
  }
  async function selectText(event: React.MouseEvent) {
    if (event.button !== 0 || !["select", "highlight"].includes(tool)) {
      return;
    }
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    if (!text || !selection.rangeCount) {
      return;
    }
    const range = selection.getRangeAt(0);
    const sheet =
      range.startContainer.parentElement?.closest<HTMLElement>(".page");
    if (
      !sheet ||
      !sheet.contains(range.endContainer) ||
      !container.current.contains(sheet)
    ) {
      return;
    }
    const bounds = sheet.getBoundingClientRect();
    const rects = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 1 && rect.height > 1)
      .map((rect) => relativeRect(bounds, rect));
    if (!rects.length) {
      return;
    }
    if (tool === "select") {
      const choice = await chooseAction(
        { x: event.clientX, y: event.clientY },
        [t("Highlight", "هایلایت"), t("Copy", "کپی")],
      );
      if (!choice || !container.current) {
        return;
      }
      if (choice === t("Copy", "کپی")) {
        return navigator.clipboard.writeText(text);
      }
    }
    add("highlight", Number(sheet.dataset.pageNumber), rects, text);
    selection.removeAllRanges();
  }
  function copyImage(item: Annotation) {
    const canvas = container.current.querySelector<HTMLCanvasElement>(
      '.page[data-page-number="' + item.page + '"] canvas',
    );
    if (!canvas) {
      readerGo(item.page);
      notify(
        t(
          "Wait for this page to render and copy again.",
          "پس از نمایش صفحه دوباره کپی کنید.",
        ),
      );
      return;
    }
    copyRegion(canvas, item.rects[0]).catch(notify);
  }
  function search(text: string) {
    setQuery(text);
    viewer.current.search(text);
  }
  const kindLabels = {
    note: t("Note", "یادداشت"),
    area: t("Area", "ناحیه"),
    highlight: t("Highlight", "هایلایت"),
  };
  function palette(item?: Annotation) {
    return (
      <div className="pdf-colors">
        {colors.map((value) => (
          <button
            key={value}
            title={value}
            style={{ background: value }}
            aria-pressed={(item?.color ?? color) === value}
            onClick={() => {
              if (item) {
                patch(item, { color: value });
              } else {
                setColor(value);
              }
            }}
          />
        ))}
      </div>
    );
  }
  return (
    <div className="pdf-reader" dir="ltr">
      <div className="pdf-bar row">
        {tools.map(([key, Icon, label, fa]) => (
          <button
            key={key}
            title={t(label, fa)}
            aria-pressed={key === tool}
            onClick={() => setTool(key)}
          >
            <Icon />
          </button>
        ))}
        {palette()}
        <span className="grow" />
        <button
          title={t("Previous page", "صفحه قبل")}
          disabled={page <= 1}
          onClick={() => readerGo(page - 1)}
        >
          <ChevronLeft />
        </button>
        <input
          type="number"
          aria-label={t("Page", "صفحه")}
          key={page}
          min={1}
          max={pages}
          defaultValue={page}
          onBlur={(event) => readerGo(Number(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
        />
        <span className="pdf-page-count">/ {pages}</span>
        <button
          title={t("Next page", "صفحه بعد")}
          disabled={page >= pages}
          onClick={() => readerGo(page + 1)}
        >
          <ChevronRight />
        </button>
        <button
          title={t("Zoom out", "کوچک‌نمایی")}
          onClick={() => viewer.current.scale(1 / 1.15)}
        >
          <Minus />
        </button>
        <button
          title={t("Fit width", "عرض صفحه")}
          onClick={() => viewer.current.scale("page-width")}
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          title={t("Zoom in", "بزرگ‌نمایی")}
          onClick={() => viewer.current.scale(1.15)}
        >
          <Plus />
        </button>
        <button
          title={t("Find", "جستجو")}
          aria-pressed={finding}
          onClick={() => {
            setFinding(!finding);
            if (finding) {
              search("");
            }
          }}
        >
          <Search />
        </button>
        <button
          title={t("Annotations", "حاشیه‌نویسی‌ها")}
          aria-pressed={panel}
          onClick={() => setPanel(!panel)}
        >
          <PanelRight />
        </button>
      </div>
      {finding && (
        <div className="pdf-search row">
          <input
            autoFocus
            dir="auto"
            placeholder={t("Find in PDF", "جستجو در PDF")}
            value={query}
            onChange={(event) => search(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setFinding(false);
                search("");
                container.current?.focus();
              }
              if (event.key === "Enter") {
                viewer.current.search(query, true, event.shiftKey);
              }
            }}
          />
          {matches}
          <button
            title={t("Previous result", "نتیجه قبلی")}
            onClick={() => viewer.current.search(query, true, true)}
          >
            <ChevronLeft />
          </button>
          <button
            title={t("Next result", "نتیجه بعدی")}
            onClick={() => viewer.current.search(query, true)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      <div className="pdf-body">
        <div className="pdf-stage">
          <div
            tabIndex={-1}
            ref={container}
            className={"pdf-scroll " + tool}
            onPointerDown={begin}
            onMouseUp={selectText}
          >
            <div className="pdfViewer" />
          </div>
          {!pages && (
            <div className="empty">
              {error || t("Loading PDF…", "در حال بارگیری PDF…")}
            </div>
          )}
        </div>
        {panel && (
          <section className="pdf-notes" dir={t("ltr", "rtl")}>
            <strong>
              {t("Annotations", "حاشیه‌نویسی‌ها")} · {items.length}
            </strong>
            {!items.length && (
              <p>
                {t(
                  "Select text to highlight it, or use the note and area tools.",
                  "برای هایلایت، متن را انتخاب کنید یا از ابزار یادداشت و انتخاب ناحیه استفاده کنید.",
                )}
              </p>
            )}
            {items
              .toSorted((a, b) => a.page - b.page)
              .map((item) => (
                <article
                  key={item.id}
                  className={
                    "pdf-card " + (item.id === selected ? "current" : "")
                  }
                  style={{ borderInlineStartColor: item.color }}
                >
                  <button
                    className="pdf-jump"
                    onClick={() => {
                      focusAnnotation(item);
                    }}
                  >
                    {t("Page", "صفحه")} {item.page} · {kindLabels[item.kind]}
                  </button>
                  {item.text && <p dir="auto">{item.text}</p>}
                  <textarea
                    dir="auto"
                    aria-label={t("Comment", "توضیح")}
                    placeholder={t("Write a comment…", "توضیح بنویسید…")}
                    value={item.comment}
                    onChange={(event) =>
                      patch(item, { comment: event.target.value })
                    }
                  />
                  {palette(item)}
                  <div className="row">
                    <button
                      title={t("Copy link", "کپی پیوند")}
                      onClick={() =>
                        navigator.clipboard.writeText(
                          annotationLink(name, item),
                        )
                      }
                    >
                      <Link2 />
                    </button>
                    <button
                      title={t("Copy as quote", "کپی نقل قول")}
                      onClick={() =>
                        navigator.clipboard.writeText(
                          "> " +
                            (item.text || item.comment).replaceAll(
                              "\n",
                              "\n> ",
                            ) +
                            "\n> — " +
                            annotationLink(name, item),
                        )
                      }
                    >
                      <Quote />
                    </button>
                    {item.kind === "area" && (
                      <button
                        title={t("Copy as image", "کپی تصویر")}
                        onClick={() => copyImage(item)}
                      >
                        <ImageIcon />
                      </button>
                    )}
                    <button
                      title={t("Delete", "حذف")}
                      onClick={() => remove(item.id)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </article>
              ))}
            {backlinks.size > 0 && (
              <div className="pdf-backlinks">
                <strong>{t("Backlinks", "پیوندهای ورودی")}</strong>
                {[...backlinks].map((origin) => (
                  <button
                    key={origin}
                    className="truncate"
                    dir="auto"
                    title={origin}
                    onClick={() => openNote(origin)}
                  >
                    {origin.replace(/\.md$/i, "")}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
