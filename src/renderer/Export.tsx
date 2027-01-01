import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  Palette,
  Minus,
  Plus,
  SlidersHorizontal,
  X,
  ZoomIn,
} from "lucide-react";
import { localize } from "./i18n";
import {
  active,
  api,
  get,
  useShell,
  notify,
  settings,
  ask,
  panels,
  t,
} from "./store";
import { connectViewer } from "./pdfViewer";
import { chooseAction } from "./menu";
import "pdfjs-dist/web/pdf_viewer.css";
import { noteComments } from "./Study";
import { word } from "../core/word";
import {
  exportPages,
  prepareExport,
  type ExportMetadata,
} from "../core/export-document";
import {
  defaultExportOptions,
  exportOptions,
  exportThemes,
  paperSizes,
  type ExportOptions,
  type ExportTheme,
} from "../core/export-themes";
import "./export.css";

const formats = { pdf: "PDF", html: "HTML", docx: "Word" };
type Format = keyof typeof formats;
type Snapshot = {
  vault: string;
  name: string;
  text: string;
  options: ExportOptions;
  comments: string;
  metadata: ExportMetadata;
};
type Preview = {
  snapshot: Snapshot;
  prepared: Awaited<ReturnType<typeof prepareExport>>;
  html: string;
  bytes: Uint8Array;
};

function openComments(name: string, enabled: boolean) {
  const comments = name && enabled ? noteComments(name) : [];
  return JSON.stringify(
    comments.filter((comment) => !comment.done).map((comment) => comment.text),
  );
}

async function renderPreview(
  snapshot: Snapshot,
  signal?: AbortSignal,
): Promise<Preview> {
  const { name, text, options, comments, metadata } = snapshot;
  const prepared = await prepareExport(text, name, options, metadata);
  const { html, layout } = await exportPages(
    prepared,
    options,
    JSON.parse(comments),
    signal,
  );
  signal?.throwIfAborted();
  const bytes = await api.print(layout);
  return { snapshot, prepared, html, bytes };
}

function exportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const messages = {
    "Reduce page margins": "حاشیه‌های صفحه را کم کنید.",
    "A footnote or its reference does not fit on a page.":
      "پاورقی یا متن ارجاع در یک صفحه جا نمی‌شود. اندازهٔ کاغذ، حاشیه‌ها یا متن پاورقی را تغییر دهید.",
    "A document block does not fit on a page.":
      "یک بخش از سند در صفحه جا نمی‌شود. اندازهٔ کاغذ یا حاشیه‌ها را تغییر دهید.",
  };
  return t(message, messages[message] ?? message);
}

function ExportSettings({
  options,
  change,
  presets,
  load,
}: {
  options: ExportOptions;
  change: <Key extends keyof ExportOptions>(
    key: Key,
    value: ExportOptions[Key],
  ) => void;
  presets: Record<string, Partial<ExportOptions>>;
  load: (preset: Partial<ExportOptions>) => void;
}) {
  const pdfFaces = {
    pdfLatin: [
      ["roman", "Latin Modern Roman"],
      ["sans", "Latin Modern Sans"],
    ],
    pdfPersian: [
      ["nazanin", t("B Nazanin (local)", "ب نازنین (محلی)")],
      ["vazir", t("Vazirmatn", "وزیرمتن")],
    ],
    pdfHeading: [
      ["titr", t("B Titr (local)", "ب تیتر (محلی)")],
      ["body", t("Bold body", "متن ضخیم")],
    ],
    pdfTitle: [
      ["classic", t("Classic LaTeX", "لاتک کلاسیک")],
      ["body", t("Body font", "قلم متن")],
      ["bold", t("Bold", "ضخیم")],
    ],
  };
  const labels = {
    paper: ["Paper size", "اندازهٔ کاغذ"],
    landscape: ["Landscape", "افقی"],
    top: ["Top margin (mm)", "حاشیهٔ بالا (میلی‌متر)"],
    bottom: ["Bottom margin (mm)", "حاشیهٔ پایین (میلی‌متر)"],
    left: ["Left margin (mm)", "حاشیهٔ چپ (میلی‌متر)"],
    right: ["Right margin (mm)", "حاشیهٔ راست (میلی‌متر)"],
    pdfTitle: ["PDF article title", "عنوان مقالهٔ PDF"],
    pdfLatin: ["PDF English font", "قلم انگلیسی PDF"],
    pdfPersian: ["PDF Persian font", "قلم فارسی PDF"],
    pdfHeading: ["PDF Persian headings", "تیترهای فارسی PDF"],
    font: ["HTML / Word font", "قلم HTML و Word"],
    size: ["Font size (px)", "اندازهٔ قلم (پیکسل)"],
    height: ["Line height", "فاصلهٔ خطوط"],
    color: ["Text color", "رنگ متن"],
    background: ["Paper color", "رنگ کاغذ"],
    header: ["Header", "سربرگ"],
    footer: ["Footer", "پابرگ"],
    pages: ["Page numbers", "شمارهٔ صفحه"],
    title: ["Title page", "صفحهٔ عنوان"],
    contents: ["Table of contents", "فهرست مطالب"],
    code: ["HTML / Word code font", "قلم کد HTML و Word"],
  } as const;
  const fields = (Object.keys(labels) as (keyof typeof labels)[]).map((key) => {
    const value = options[key];
    let input;
    if (key === "paper") {
      input = (
        <select
          value={options.paper}
          onChange={(event) =>
            change("paper", event.target.value as ExportOptions["paper"])
          }
        >
          {Object.keys(paperSizes).map((paper) => (
            <option key={paper}>{paper}</option>
          ))}
        </select>
      );
    } else if (Object.hasOwn(pdfFaces, key)) {
      const field = key as keyof typeof pdfFaces;
      input = (
        <select
          value={options[field]}
          onChange={(event) => change(field, event.target.value)}
        >
          {pdfFaces[field].map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      );
    } else if (typeof value === "boolean") {
      input = (
        <input
          type="checkbox"
          checked={value}
          onChange={(event) => change(key, event.target.checked)}
        />
      );
    } else {
      const numeric = typeof value === "number";
      input = (
        <input
          type={numeric ? "number" : "text"}
          min={numeric ? 0 : undefined}
          step={key === "height" ? 0.05 : numeric ? 1 : undefined}
          value={value}
          onChange={(event) =>
            change(
              key,
              numeric
                ? Math.max(0, Number(event.target.value))
                : event.target.value,
            )
          }
        />
      );
    }
    return (
      <label key={key}>
        <span>{t(labels[key][0], labels[key][1])}</span>
        {input}
      </label>
    );
  });

  async function savePreset(event: React.MouseEvent<HTMLButtonElement>) {
    event.currentTarget.closest<HTMLElement>(":popover-open")?.hidePopover();
    const name = (await ask(localize("Preset name")))?.trim();
    if (name) {
      try {
        await settings({
          presets: { ...get().preferences.presets, [name]: options },
        });
      } catch (error) {
        notify(exportError(error));
      }
    }
  }
  return (
    <>
      <h2>{t("Page & typography", "صفحه و تایپوگرافی")}</h2>
      <div className="export-fields">{fields}</div>
      <div className="export-presets">
        {Object.keys(presets).length > 0 && (
          <select
            aria-label={t("Saved presets", "پیش‌تنظیم‌های ذخیره‌شده")}
            value=""
            onChange={(event) => load(presets[event.target.value])}
          >
            <option value="" disabled>
              {t("Load preset", "بارگذاری پیش‌تنظیم")}
            </option>
            {Object.keys(presets).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        <button type="button" onClick={savePreset}>
          {t("Save preset", "ذخیرهٔ پیش‌تنظیم")}
        </button>
      </div>
    </>
  );
}

export default function ExportPanel() {
  const shell = useShell();
  const note = active();
  const [options, setOptions] = useState(() =>
    defaultExportOptions(shell.preferences.pdfTheme, shell.preferences.paper),
  );
  const [selected, setSelected] = useState<Format[]>(["pdf"]);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const startingZoom = shell.preferences.previewZoom ?? "fit";
  const zoomMode = useRef(
    startingZoom === "fit" ? "page-width" : Number(startingZoom) / 100,
  );
  const [zoom, setZoom] = useState(
    startingZoom === "fit" ? 1 : Number(startingZoom) / 100,
  );
  const [magnify, setMagnify] = useState(false);
  const [fit, setFit] = useState(startingZoom === "fit");
  const [saving, setSaving] = useState(false);
  const savingExport = useRef(false);
  const [output, setOutput] = useState<Preview>();
  const [failure, setFailure] = useState<{
    snapshot: Snapshot;
    message: string;
  }>();
  const [viewFailure, setViewFailure] = useState<{
    output: Preview;
    message: string;
  }>();
  const previewTarget = useRef({ name: "", vault: "" });
  const preview = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof connectViewer>>(null);
  const position = useRef({ name: "", vault: "", page: 1 });
  const settingsId = useId();
  const downloadId = useId();
  const pageId = useId();
  const downloadMenu = useRef<HTMLDivElement>(null);
  const name = note?.name;
  const text = note?.text;
  const author = String(shell.preferences.author ?? "");
  const modifiedAt = note?.modifiedAt ?? null;
  const language = String(shell.preferences.language ?? "en");
  const includeComments =
    selected.includes("pdf") && shell.preferences.pdfComments;
  const comments = openComments(name, includeComments);
  const snapshot = useMemo<Snapshot>(
    () => ({
      name,
      text,
      options,
      comments,
      vault: shell.id,
      metadata: { author, modifiedAt, language },
    }),
    [
      name,
      text,
      options,
      comments,
      author,
      modifiedAt,
      language,
      shell.id,
      shell.snapshot,
    ],
  );
  const current = output?.snapshot === snapshot ? output : undefined;
  const visible =
    output?.snapshot.name === name && output?.snapshot.vault === shell.id
      ? output
      : undefined;
  const previewError =
    failure?.snapshot === snapshot
      ? failure.message
      : current && viewFailure?.output === current
        ? viewFailure.message
        : "";
  useEffect(() => {
    if (!name) {
      return;
    }
    const controller = new AbortController();
    // Only debounce edits to an open preview. Opening a note can start immediately.
    const updating =
      previewTarget.current.name === name &&
      previewTarget.current.vault === snapshot.vault;
    const timer = setTimeout(
      async () => {
        previewTarget.current = { name, vault: snapshot.vault };
        try {
          const next = await renderPreview(snapshot, controller.signal);
          if (!controller.signal.aborted) {
            setFailure(undefined);
            setOutput(next);
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            setFailure({ snapshot, message: exportError(error) });
          }
        }
      },
      updating ? (shell.preferences.previewDelay ?? 400) : 0,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [snapshot, name, shell.preferences.previewDelay]);

  useEffect(() => {
    const host = preview.current;
    if (!visible || !host) {
      setPage(1);
      setPageCount(0);
      return;
    }
    const { name, vault } = visible.snapshot;
    const previous = position.current;
    const resume =
      previous.name === name && previous.vault === vault ? previous.page : 1;
    setPage(resume);
    setPageCount(0);
    const reader = connectViewer(
      visible.bytes,
      host,
      {
        ready: (count) => {
          const target = Math.min(resume, count);
          position.current = { name, vault, page: target };
          setPage(target);
          setPageCount(count);
          reader.go(target);
        },
        page: (number) => {
          position.current = { name, vault, page: number };
          setPage(number);
        },
        zoom: (scale) => setZoom(scale),
        error: (error) =>
          setViewFailure({ output: visible, message: exportError(error) }),
      },
      zoomMode.current,
    );
    viewer.current = reader;
    return () => {
      reader.close();
      viewer.current = null;
    };
  }, [visible]);

  useEffect(() => {
    setMagnify(false);
  }, [name, shell.id]);

  useEffect(() => {
    viewer.current?.magnify(magnify ? () => setMagnify(false) : undefined);
  }, [magnify, visible]);

  function zoomBy(factor: number) {
    zoomMode.current = Math.min(5, Math.max(0.2, zoom * factor));
    viewer.current?.scale(factor);
    setFit(false);
  }

  function fitPageWidth() {
    zoomMode.current = "page-width";
    viewer.current?.scale("page-width");
    setFit(true);
  }

  function change<Key extends keyof ExportOptions>(
    key: Key,
    value: ExportOptions[Key],
  ) {
    setOptions((previous) => ({ ...previous, [key]: value }));
  }

  function selectTheme(theme: ExportTheme) {
    setOptions((previous) => {
      if (previous.theme === theme) {
        return previous;
      }
      const { top, right, bottom, left } = defaultExportOptions(
        theme,
        previous.paper,
      );
      return { ...previous, theme, top, right, bottom, left };
    });
  }

  function toggleFormat(format: Format) {
    setSelected((previous) =>
      previous.includes(format)
        ? previous.filter((value) => value !== format)
        : [...previous, format],
    );
  }

  async function download() {
    if (savingExport.current || !selected.length) {
      return;
    }
    const latest = active();
    if (!latest || get().id !== shell.id) {
      return;
    }
    const latestComments = openComments(
      latest.name,
      selected.includes("pdf") && get().preferences.pdfComments,
    );
    const latestMetadata: ExportMetadata = {
      author: String(get().preferences.author ?? ""),
      modifiedAt: latest.modifiedAt ?? null,
      language: String(get().preferences.language ?? "en"),
    };
    const captured =
      latest.name === name &&
      latest.text === text &&
      latestComments === comments &&
      latestMetadata.author === author &&
      latestMetadata.modifiedAt === modifiedAt &&
      latestMetadata.language === language
        ? snapshot
        : {
            ...snapshot,
            name: latest.name,
            text: latest.text,
            comments: latestComments,
            metadata: latestMetadata,
          };
    savingExport.current = true;
    setSaving(true);
    try {
      const needsPrint = selected.includes("pdf");
      const needsHtml = selected.includes("html");
      const reusable = current?.snapshot === captured ? current : undefined;
      const prepared =
        reusable?.prepared ??
        (await prepareExport(
          captured.text,
          captured.name,
          captured.options,
          captured.metadata,
        ));
      let rendered = reusable;
      if (!rendered && (needsPrint || needsHtml)) {
        const { html, layout } = await exportPages(
          prepared,
          captured.options,
          needsPrint ? JSON.parse(captured.comments) : [],
          undefined,
          needsPrint,
        );
        const bytes = needsPrint ? await api.print(layout) : undefined;
        rendered = { snapshot: captured, prepared, html, bytes };
      }
      const files = await Promise.all(
        selected.map(async (extension) => {
          let bytes: Uint8Array;
          if (extension === "docx") {
            bytes = await word(
              prepared.root,
              prepared.notes,
              captured.options,
              prepared.title,
            );
          } else if (extension === "html") {
            bytes = new TextEncoder().encode(rendered.html);
          } else {
            bytes = rendered.bytes;
          }
          return { extension, bytes };
        }),
      );
      if (get().id !== shell.id || get().switching) {
        throw Error(
          t(
            "The vault changed during export.",
            "مخزن هنگام خروجی گرفتن عوض شد.",
          ),
        );
      }
      const result = await api.export({ note: captured.name, files });
      if (result.canceled) {
        return;
      }
      if (downloadMenu.current?.matches(":popover-open")) {
        downloadMenu.current.hidePopover();
      }
      const errors = result.failed.map(({ filename, reason }) =>
        reason === "exists"
          ? filename + " — " + t("File already exists", "فایل از قبل وجود دارد")
          : filename + " — " + reason,
      );
      const saved = result.written.length
        ? t("Saved", "ذخیره شد") + " · " + result.written.length
        : t("No files saved", "فایلی ذخیره نشد");
      notify([saved, ...errors].join("\n"));
    } catch (error) {
      notify(exportError(error));
    } finally {
      savingExport.current = false;
      setSaving(false);
    }
  }

  const close = () => panels.close("Export");
  const busy = !previewError && (!current || !pageCount);
  const pageLabel = t(
    pageCount === 1 ? "1 page" : pageCount + " pages",
    pageCount + " صفحه",
  );
  const settingsTitle = t("Page & typography", "صفحه و تایپوگرافی");
  const previewTitle = t("Live preview", "پیش‌نمایش زنده");
  const downloadTitle = t("Export files", "خروجی گرفتن");
  const closeTitle = t("Close preview", "بستن پیش‌نمایش");
  const saveLabel =
    selected.length === 1
      ? t("Save 1 file", "ذخیرهٔ ۱ فایل")
      : t(
          "Save " + selected.length + " files",
          "ذخیرهٔ " + selected.length + " فایل",
        );
  return (
    <div className="export">
      <div className="export-preview-toolbar">
        <div className="export-preview-status" aria-live="polite">
          {note && previewError && (
            <span className="export-status-error">
              <CircleAlert size={14} />
              {t("Preview error", "خطای پیش‌نمایش")}
            </span>
          )}
          {note && busy && (
            <span>
              <LoaderCircle size={14} className="export-spinner" />
              <span className="export-render-label">
                {t("Rendering…", "در حال آماده‌سازی…")}
              </span>
            </span>
          )}
          {note && !busy && !previewError && (
            <button
              type="button"
              className="export-status-ready export-page-trigger"
              popoverTarget={pageId}
              title={t("Go to page", "رفتن به صفحه")}
            >
              <CircleCheck size={14} />
              {pageLabel}
            </button>
          )}
        </div>
        {note && (
          <div className="export-preview-actions">
            <div className="export-zoom" dir="ltr">
              <button
                type="button"
                aria-label={t("Zoom out", "کوچک‌نمایی")}
                title={t("Zoom out", "کوچک‌نمایی")}
                disabled={!pageCount || zoom <= 0.2}
                onClick={() => zoomBy(1 / 1.1)}
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                className="export-zoom-value"
                title={t("Fit width", "اندازهٔ عرض")}
                aria-label={t("Fit width", "اندازهٔ عرض")}
                disabled={!pageCount}
                onClick={fitPageWidth}
              >
                {fit ? t("Fit", "عرض") : Math.round(zoom * 100) + "%"}
              </button>
              <button
                type="button"
                aria-label={t("Zoom in", "بزرگ‌نمایی")}
                title={t("Zoom in", "بزرگ‌نمایی")}
                disabled={!pageCount || zoom >= 5}
                onClick={() => zoomBy(1.1)}
              >
                <Plus size={15} />
              </button>
              <button
                type="button"
                title={t("Magnifier", "ذره‌بین")}
                aria-label={t("Magnifier", "ذره‌بین")}
                aria-pressed={magnify}
                disabled={!pageCount && !magnify}
                onClick={() => setMagnify(!magnify)}
              >
                <ZoomIn size={15} />
              </button>
            </div>
            <button
              type="button"
              className="export-theme-trigger"
              aria-haspopup="menu"
              aria-expanded="false"
              aria-label={t("Document theme", "تم سند")}
              title={t("Document theme", "تم سند")}
              onClick={async (event) => {
                const choice = await chooseAction(
                  event.currentTarget,
                  Object.entries(exportThemes).map(([value, theme]) => ({
                    value,
                    label: t(value, theme.name),
                    literal: true,
                  })),
                );
                if (choice) {
                  selectTheme(choice as ExportTheme);
                }
              }}
            >
              <Palette className="compact-theme-icon" size={15} />
              <span>{t(options.theme, exportThemes[options.theme].name)}</span>
              <ChevronDown size={13} />
            </button>
            <button
              type="button"
              className="export-settings-trigger"
              popoverTarget={settingsId}
              title={settingsTitle}
              aria-label={settingsTitle}
            >
              <SlidersHorizontal size={16} />
            </button>
            <button
              type="button"
              className="export-download-trigger"
              popoverTarget={downloadId}
              title={downloadTitle}
              aria-label={downloadTitle}
            >
              <ArrowDownToLine size={16} />
              <span>{t("Export", "خروجی")}</span>
              <ChevronDown size={12} />
            </button>
          </div>
        )}
        <button
          type="button"
          className="export-close"
          title={closeTitle}
          aria-label={closeTitle}
          onClick={close}
        >
          <X size={16} />
        </button>
      </div>
      <div className="export-preview-stage">
        <div
          className="preview"
          ref={preview}
          tabIndex={0}
          dir="ltr"
          aria-label={previewTitle}
          aria-busy={Boolean(note && busy)}
        >
          <div className="pdfViewer" />
        </div>
        {previewError && (
          <p className="export-preview-message" role="alert">
            {previewError}
          </p>
        )}
        {note && !visible && !previewError && (
          <div className="export-preview-empty" aria-hidden="true">
            <LoaderCircle className="export-spinner" size={23} />
          </div>
        )}
        {!note && (
          <div className="export-preview-empty">
            {t("Open a note first", "ابتدا یک یادداشت باز کنید")}
          </div>
        )}
      </div>
      <div
        id={pageId}
        className="export-popover export-page-menu"
        popover="auto"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const field = event.currentTarget.elements.namedItem(
              "page",
            ) as HTMLInputElement;
            const target = Math.max(
              1,
              Math.min(field.valueAsNumber, pageCount),
            );
            field.value = String(target);
            viewer.current?.go(target);
            event.currentTarget
              .closest<HTMLElement>(":popover-open")
              ?.hidePopover();
          }}
        >
          <label>
            {t("Go to page", "رفتن به صفحه")}
            <input
              aria-label={t("Page", "صفحه")}
              name="page"
              type="number"
              min="1"
              key={page}
              defaultValue={page}
              required
            />
          </label>
          <button type="submit">{t("Go", "برو")}</button>
        </form>
      </div>
      <div
        id={settingsId}
        className="export-popover export-settings"
        popover="auto"
      >
        <ExportSettings
          options={options}
          presets={shell.preferences.presets ?? {}}
          load={(preset) => setOptions(exportOptions(preset))}
          change={change}
        />
      </div>
      <div
        id={downloadId}
        ref={downloadMenu}
        className="export-popover export-action"
        popover="auto"
      >
        <fieldset className="export-formats">
          <legend className="export-visually-hidden">
            {t("File formats", "فرمت فایل‌ها")}
          </legend>
          {(Object.entries(formats) as [Format, string][]).map(
            ([format, label]) => (
              <label key={format}>
                <input
                  type="checkbox"
                  checked={selected.includes(format)}
                  onChange={() => toggleFormat(format)}
                />
                <span>{label}</span>
              </label>
            ),
          )}
        </fieldset>
        {comments !== "[]" && (
          <small>
            {t(
              "PDF includes an open comments appendix.",
              "دیدگاه‌های باز در پیوست PDF می‌آیند.",
            )}
          </small>
        )}
        {selected.includes("docx") && (
          <small>
            {t("Word uses its own pagination.", "Word صفحه‌بندی خودش را دارد.")}
          </small>
        )}
        <button
          type="button"
          className="primary"
          disabled={!selected.length || saving}
          onClick={download}
        >
          {saving
            ? t("Preparing files…", "در حال آماده‌سازی فایل‌ها…")
            : saveLabel}
        </button>
      </div>
    </div>
  );
}
