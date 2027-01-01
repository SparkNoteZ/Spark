import { migrate, importNote, exportNote, exportVault } from "./native";
import { chooseAction } from "./menu";
import { localize } from "../renderer/i18n";
import { VaultHub } from "./VaultHub";
import { ImportReport } from "./ImportReport";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  DockviewDefaultTab,
  DockviewReact,
  type DockviewApi,
} from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import "./style.css";
import {
  FolderOpen,
  Hash,
  CalendarPlus,
  Search,
  Bookmark,
  Network,
  Settings2,
  MessageSquare,
  GraduationCap,
  Sparkles,
  ListTree,
  Link2,
  Command,
  FilePlus2,
  PanelsTopLeft,
  X,
} from "lucide-react";
import {
  api,
  get,
  useShell,
  initialize,
  editorText,
  refresh,
  ask,
  panels,
  openNote,
  switchVault,
  leaveVault,
  create,
  t,
  notify,
  flushAll,
  finishWidgetEdit,
  releaseClosedNote,
  type Shell,
} from "./store";
import {
  SearchPanel,
  TagsPanel,
  BookmarksPanel,
  LinksPanel,
  AssetPanel,
} from "./Panels";
import { Files } from "./FilesPanel";
import { fileDragType } from "./bookmarkLayout";
import { Settings } from "./Settings";
import { Comments, Flashcards } from "./Study";
import { dailyNote } from "./daily";
import {
  Editor,
  ModeSwitch,
  SharedToolbar,
  bookmark,
  editors,
} from "../editor/Editor";
import mark from "../../resources/icon.svg";
import {
  ChevronDown,
  Plus,
  ArrowUpRight,
  PenLine,
  FileText,
  LayoutGrid,
} from "lucide-react";
import "./workspace.css";
import "./motion.css";

import { PluginHost, commands, PluginPanel } from "./plugins";
const GraphPanel = React.lazy(() =>
  import("./Graph").then((module) => ({ default: module.GraphPanel })),
);
const ExportPanel = React.lazy(() => import("./Export"));
const tools = {
  Files: FolderOpen,
  Search,
  Tags: Hash,
  Bookmarks: Bookmark,
  Graph: Network,
  Outline: ListTree,
  Backlinks: Link2,
  Comments: MessageSquare,
  Flashcards: GraduationCap,
  Settings: Settings2,
};
const labels = {
  Files: "فایل‌ها",
  Search: "جستجو",
  Tags: "برچسب‌ها",
  Bookmarks: "نشان‌ها",
  Graph: "گراف",
  Outline: "سرفصل‌ها",
  Backlinks: "پیوندها",
  Comments: "دیدگاه‌ها",
  Flashcards: "کارت‌های مرور",
  Settings: "تنظیمات",
  Export: "خروجی",
  Start: "شروع",
};
const commandHints: Record<string, string> = {
  "Daily note": "Ctrl+Shift+D",
  "Quick capture": "Ctrl+Shift+C",
  Graph: "Ctrl+G",
  Search: "Ctrl+Shift+F",
};
function isConfirmDialog(dialog) {
  return (
    Array.isArray(dialog.options) &&
    dialog.options.length > 0 &&
    dialog.options.length <= 3 &&
    dialog.title !== "Commands" &&
    dialog.title !== "Local history" &&
    dialog.title !== "Choose destination" &&
    dialog.title !== "Move to folder"
  );
}
function isDangerOption(label: string) {
  return /^(Move to trash|Delete|Remove|حذف|انتقال به زباله‌دان)/i.test(label);
}
function isCancelOption(label: string) {
  return /^(Cancel|لغو|انصراف)$/i.test(label);
}
function Dialog({ dialog }) {
  const [value, setValue] = useState(dialog.value);
  const [activeIndex, setActiveIndex] = useState(0);
  const modal = React.useRef<HTMLDialogElement>(null);
  const confirmMode = isConfirmDialog(dialog);
  const filtered = React.useMemo(() => {
    if (!dialog.options) {
      return [];
    }
    const query = value.toLowerCase().trim();
    return dialog.options.filter((item) =>
      (item + " " + localize(item)).toLowerCase().includes(query),
    );
  }, [dialog.options, value]);
  React.useEffect(() => {
    setActiveIndex(0);
  }, [value, dialog]);
  React.useLayoutEffect(() => {
    const element = modal.current;
    element.showModal();
    if (confirmMode) {
      element.querySelector<HTMLElement>("button.primary, button")?.focus();
    } else {
      element.querySelector<HTMLElement>("input,textarea")?.focus();
    }
    return () => element.close();
  }, [dialog, confirmMode]);
  function finish(result: string) {
    refresh({ dialog: undefined });
    dialog.resolve(result);
  }
  const paletteMode =
    dialog.title === "Commands" && Array.isArray(dialog.options);
  const firstFileIndex = paletteMode
    ? filtered.findIndex(
        (item) => /\.[a-z0-9]+$/i.test(item) || item.includes("/"),
      )
    : -1;
  return (
    <dialog
      ref={modal}
      dir={t("ltr", "rtl")}
      aria-labelledby="modal-heading"
      onCancel={(event) => {
        event.preventDefault();
        finish(null);
      }}
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          finish(null);
        }
      }}
    >
      <form
        className={"modal" + (confirmMode ? " confirm-modal" : "")}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            finish(null);
          } else if (
            dialog.options &&
            !confirmMode &&
            filtered.length &&
            (event.key === "ArrowDown" || event.key === "ArrowUp")
          ) {
            event.preventDefault();
            const delta = event.key === "ArrowDown" ? 1 : -1;
            setActiveIndex(
              (current) =>
                (current + delta + filtered.length) % filtered.length,
            );
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          finish(
            dialog.options
              ? (filtered[activeIndex] ?? filtered[0] ?? null)
              : value,
          );
        }}
      >
        <h3 id="modal-heading">{localize(dialog.title)}</h3>
        {!confirmMode &&
          (dialog.kind === "text" ? (
            dialog.options ? (
              <div className="modal-search">
                <Search aria-hidden="true" />
                <input
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  placeholder={t("Search…", "جستجو…")}
                />
              </div>
            ) : (
              <input
                value={value}
                dir="auto"
                onChange={(event) => setValue(event.target.value)}
              />
            )
          ) : (
            <textarea
              rows={8}
              dir="auto"
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          ))}
        {confirmMode ? (
          <div className="row modal-actions">
            {dialog.options.map((item, i) => {
              const cancel = isCancelOption(item);
              const danger = isDangerOption(item);
              const primary = i === 0 && !cancel;
              return (
                <button
                  type="button"
                  key={item}
                  className={
                    primary
                      ? "primary" + (danger ? " danger" : "")
                      : cancel
                        ? "outline"
                        : "outline" + (danger ? " danger" : "")
                  }
                  onClick={() => finish(cancel ? null : item)}
                >
                  {localize(item)}
                </button>
              );
            })}
          </div>
        ) : (
          <>
            {dialog.options && (
              <div className="modal-options">
                {filtered.map((item, i) => {
                  const isFile =
                    paletteMode &&
                    (/\.[a-z0-9]+$/i.test(item) || item.includes("/"));
                  const showCommandsHeader = paletteMode && i === 0 && !isFile;
                  const showFilesHeader = paletteMode && i === firstFileIndex;
                  const hint = paletteMode ? commandHints[item] : undefined;
                  const text = localize(item);
                  return (
                    <React.Fragment key={item + ":" + i}>
                      {showCommandsHeader && (
                        <div className="modal-section-label">
                          {t("Commands", "فرمان‌ها")}
                        </div>
                      )}
                      {showFilesHeader && (
                        <div className="modal-section-label">
                          {t("Notes & files", "یادداشت‌ها و فایل‌ها")}
                        </div>
                      )}
                      <button
                        type="button"
                        aria-label={text}
                        data-active={i === activeIndex ? "true" : undefined}
                        className="modal-option"
                        onMouseMove={() => {
                          if (i !== activeIndex) {
                            setActiveIndex(i);
                          }
                        }}
                        onClick={() => finish(item)}
                      >
                        <span className="modal-option-main">
                          {paletteMode &&
                            (isFile ? (
                              <FileText aria-hidden="true" />
                            ) : (
                              <Command aria-hidden="true" />
                            ))}
                          <span
                            className="truncate"
                            dir={isFile ? "auto" : undefined}
                          >
                            {text}
                          </span>
                        </span>
                        {hint && <kbd aria-hidden="true">{hint}</kbd>}
                      </button>
                    </React.Fragment>
                  );
                })}
                {!filtered.length && (
                  <div className="modal-empty">
                    {t("No matching items", "موردی پیدا نشد")}
                  </div>
                )}
              </div>
            )}
            <div className="row modal-actions">
              <button
                type="button"
                className="outline"
                onClick={() => finish(null)}
              >
                {t("Cancel", "لغو")}
              </button>
              {!dialog.options && (
                <button className="primary">{t("Apply", "تأیید")}</button>
              )}
            </div>
          </>
        )}
      </form>
    </dialog>
  );
}
function Start() {
  const { root, vaults, snapshot, native } = useShell();
  if (root && !native) {
    return (
      <div className="welcome">
        <section>
          <img src={mark} alt="" width="58" />
          <h1>{root.split("/").pop()}</h1>
          <p>
            {t(
              "This Markdown vault is available for import. Create a separate Spark copy to start editing. The original folder stays unchanged.",
              "این پوشهٔ مارک‌داون را برای ویرایش به یک پوشهٔ جداگانهٔ اسپارک تبدیل کنید. پوشهٔ اصلی دست‌نخورده می‌ماند.",
            )}
          </p>
          <div className="row">
            <button className="primary" onClick={() => migrate().catch(notify)}>
              {t("Convert vault to Spark", "تبدیل پوشه به قالب اسپارک")}
            </button>
            <button className="outline" onClick={() => switchVault()}>
              {t("Open vault", "باز کردن پوشه")}
            </button>
            <button
              className="outline"
              onClick={() => leaveVault().catch(notify)}
            >
              {t("All vaults", "همهٔ دفترچه‌ها")}
            </button>
          </div>
        </section>
      </div>
    );
  }
  const notes = snapshot.entries
    .filter((entry) => entry.name.endsWith(".md"))
    .slice(0, 5);
  return (
    <div className="welcome">
      <section>
        <img src={mark} alt="" width="58" />
        <h1>
          {root
            ? root.split("/").pop()
            : t("Welcome to Spark", "به اسپارک خوش آمدید")}
        </h1>
        <p>
          {root
            ? t(
                "Open a note, or write something new.",
                "یادداشتی را باز کنید یا نوشتن را شروع کنید.",
              )
            : t(
                "Choose a Spark vault, an empty folder or a Markdown vault to import.",
                "پوشهٔ اسپارک، پوشهٔ خالی یا پوشهٔ مارک‌داون برای تبدیل را انتخاب کنید.",
              )}
        </p>
        <div className="welcome-actions">
          {root && (
            <button className="primary" onClick={() => create()}>
              <PenLine />
              {t("New note", "یادداشت جدید")}
            </button>
          )}
          <button
            className={root ? "outline" : "primary"}
            onClick={() => switchVault()}
          >
            <FolderOpen />
            {t("Open vault", "باز کردن پوشه")}
          </button>
          {root && (
            <button
              className="outline"
              onClick={() => importNote().catch(notify)}
            >
              {t("Import Markdown", "ورود مارک‌داون")}
            </button>
          )}
          {root && !native && (
            <button className="outline" onClick={() => migrate().catch(notify)}>
              {t("Convert vault to Spark", "تبدیل پوشه به قالب اسپارک")}
            </button>
          )}
        </div>
        {Boolean(root ? notes.length : vaults.length) && (
          <h4>
            {root
              ? t("In this vault", "در این پوشه")
              : t("Recent vaults", "پوشه‌های اخیر")}
          </h4>
        )}
        {root
          ? notes.map(({ name }) => (
              <button
                className="launch"
                key={name}
                onClick={() => openNote(name)}
              >
                <FileText />
                <span className="grow truncate" dir="auto">
                  {name.replace(/\.md$/i, "")}
                </span>
                <ArrowUpRight />
              </button>
            ))
          : vaults.map((path) => (
              <button
                className="launch"
                key={path}
                title={path}
                onClick={() => switchVault(path)}
              >
                <FolderOpen />
                <span className="grow truncate" dir="auto">
                  {path.split("/").pop() || path}
                </span>
                <ArrowUpRight />
              </button>
            ))}
      </section>
    </div>
  );
}
function CommentPanel() {
  const shell = useShell();
  return <Comments key={shell.id + shell.active} />;
}
function Panel({ api: { id } }) {
  if (id.startsWith("note:")) {
    return <Editor name={id.slice(5)} />;
  }
  if (id.startsWith("asset:")) {
    return <AssetPanel name={id.slice(6)} />;
  }
  if (id.startsWith("plugin:")) {
    return <PluginPanel id={id} />;
  }
  switch (id) {
    case "Files":
      return <Files />;
    case "Bookmarks":
      return <BookmarksPanel />;
    case "Tags":
      return <TagsPanel />;
    case "Search":
      return <SearchPanel />;
    case "Comments":
      return <CommentPanel />;
    case "Flashcards":
      return <Flashcards />;
    case "Settings":
      return <Settings />;
    case "Start":
      return <Start />;
    case "Graph":
      return <GraphPanel />;
    case "Export":
      return <ExportPanel />;
    default:
      return <LinksPanel kind={id} />;
  }
}
const components = { panel: Panel };
let dock: DockviewApi;
// The dock contains only documents. Tools have fixed homes outside its drag targets.
function locationFor(id: string) {
  if (["Files", "Search", "Tags", "Bookmarks"].includes(id)) {
    return "section";
  }
  if (["Outline", "Backlinks", "Export", "Comments"].includes(id)) {
    return "inspector";
  }
  return "surface";
}
function isToolVisible(id: string, shell: Shell) {
  const key = locationFor(id);
  return shell[key] === id && (key !== "inspector" || !shell.surface);
}
function toggleTool(id: string) {
  if (isToolVisible(id, get())) {
    panels.close(id);
  } else {
    panels.open(id);
  }
}
function ready({ api }: any) {
  dock = api;
  const saved = get().layout;
  const documents = get().notes;
  refresh({
    section: saved?.tools?.section ?? "Files",
    inspector: saved?.tools?.inspector,
    sidebarWidth: saved?.tools?.sidebarWidth,
    surface: undefined,
  });
  panels.open = (id) => {
    const key = locationFor(id);
    const patch = { [key]: id };
    if (key !== "surface" && (key !== "section" || get().surface !== "Graph")) {
      patch.surface = undefined;
    }
    refresh(patch);
  };
  panels.note = (name) => {
    refresh({ surface: undefined });
    const id = "note:" + name;
    const existing = dock.getPanel(id);
    if (existing) {
      existing.api.setActive();
      return;
    }
    dock.addPanel({
      id,
      title: name.split("/").pop(),
      component: "panel",
      renderer: "always",
    });
  };
  panels.close = (id) => {
    if (id.startsWith("note:")) {
      dock.getPanel(id)?.api.close();
      return;
    }
    const key = locationFor(id);
    if (get()[key] === id) {
      refresh({ [key]: undefined });
    }
  };
  panels.layout = () => ({
    documents: dock.toJSON(),
    tools: {
      sidebarWidth: get().sidebarWidth,
      section: get().section ?? "",
      inspector: get().inspector,
    },
  });
  dock.onDidRemovePanel((panel) => {
    if (panel.id.startsWith("note:")) {
      const name = panel.id.slice(5);
      const view = editors.get(name);
      const scope =
        view && !view.isDestroyed
          ? (view.dom.parentElement ?? view.dom)
          : undefined;
      if (scope) {
        finishWidgetEdit(scope);
      }
      const note = documents.get(name);
      if (note) {
        queueMicrotask(() =>
          releaseClosedNote(note, () => !!api.getPanel(panel.id), scope).catch(
            notify,
          ),
        );
      }
    }
  });
  dock.onDidActivePanelChange(({ panel }) => {
    if (panel?.id.startsWith("note:")) {
      refresh({ active: panel.id.slice(5) });
    } else if (!dock.panels.length) {
      refresh({ active: "" });
    }
  });
  const layout = saved?.documents ?? saved;
  if (layout) {
    try {
      // Recover legacy detached tabs into the grid without creating windows.
      dock.fromJSON({ ...layout, floatingGroups: [], popoutGroups: [] });
      for (const id of Object.keys(layout.panels ?? {})) {
        if (id.startsWith("note:") && !dock.getPanel(id)) {
          panels.note(id.slice(5));
        }
      }
      // Older versions also stored tool panels inside the dock.
      for (const panel of [...dock.panels]) {
        if (!panel.id.startsWith("note:")) {
          panel.api.close();
        }
      }
      for (const panel of dock.panels) {
        if (!panel.id.startsWith("note:")) {
          continue;
        }
        const name = panel.id.slice(5);
        window.spark
          .note(name)
          .then((result) => {
            if (
              documents !== get().notes ||
              documents.has(name) ||
              !api.getPanel(panel.id)
            ) {
              return;
            }
            if (result.text === null) {
              panel.api.close();
              return;
            }
            get().notes.set(name, {
              ...result,
              text: editorText(result.text),
              mode:
                get().preferences.editorMode === "Read-only"
                  ? "Read-only"
                  : "Live",
            });
            refresh({ active: get().active || name });
          })
          .catch(() => panel.api.close());
      }
      if (dock.panels.length) {
        return;
      }
    } catch (error) {
      notify(error);
      dock.clear();
    }
  }
}
// The divider follows the inner edge in both interface directions.
function SidebarDivider() {
  const drag = React.useRef<{ origin: number; width: number }>(null);
  function resize(width: number) {
    const limit = Math.min(640, window.innerWidth * 0.55);
    refresh({
      sidebarWidth: Math.round(Math.max(150, Math.min(width, limit))),
    });
  }
  const direction = get().preferences.language === "fa" ? -1 : 1;
  return (
    <div
      className="sidebar-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("Resize sidebar", "تغییر عرض پنل کناری")}
      tabIndex={0}
      onDoubleClick={() => refresh({ sidebarWidth: undefined })}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          origin: event.clientX,
          width: event.currentTarget.parentElement.clientWidth,
        };
      }}
      onPointerMove={(event) => {
        if (
          drag.current &&
          event.currentTarget.hasPointerCapture(event.pointerId)
        ) {
          resize(
            drag.current.width +
              direction * (event.clientX - drag.current.origin),
          );
        }
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const step = event.key === "ArrowLeft" ? -16 : 16;
          resize(
            event.currentTarget.parentElement.clientWidth + direction * step,
          );
        }
      }}
    />
  );
}
function FixedPanel({ id, kind }: { id: string; kind: string }) {
  const title = id.includes(":")
    ? id.slice(id.indexOf(":") + 1)
    : t(id, labels[id] ?? localize(id));
  return (
    <section
      className={
        "fixed-panel " + kind + (id === "Export" ? " export-inspector" : "")
      }
      aria-label={title}
      dir={t("ltr", "rtl")}
      style={{ width: kind === "sidebar" ? get().sidebarWidth : undefined }}
    >
      {kind === "sidebar" && <SidebarDivider />}
      {id !== "Graph" && id !== "Export" && (
        <div className="fixed-title row">
          <strong className="grow truncate">{title}</strong>
          <button title={t("Close", "بستن")} onClick={() => panels.close(id)}>
            <X />
          </button>
        </div>
      )}
      <div className="grow fixed-body">
        <React.Suspense fallback={<div className="empty">…</div>}>
          <Panel api={{ id }} />
        </React.Suspense>
      </div>
    </section>
  );
}
function splitCandidate() {
  const { active, surface } = get();
  const panel = dock?.activePanel;
  if (active && !surface && panel?.group.panels.length > 1) {
    return panel;
  }
}
function splitRight() {
  const panel = splitCandidate();
  panel?.api.moveTo({ group: panel.group, position: "right" });
}
async function palette() {
  const choice = await ask("Commands", "", [
    "New note",
    ...(get().native ? ["Import Markdown", "Export vault as Markdown"] : []),
    ...(get().root && !get().native ? ["Convert vault to Spark"] : []),
    ...(get().notes.has(get().active) ? ["Export Markdown"] : []),
    "Daily note",
    "Quick capture",
    "Manage vaults",
    "Open vault",
    ...(splitCandidate() ? ["Split right"] : []),
    ...Object.keys(tools),
    "Export",
    ...commands.keys(),
    ...get()
      .snapshot.entries.filter((entry) => !entry.directory)
      .map((entry) => entry.name),
  ]);
  if (!choice) {
    return;
  }
  if (choice === "Convert vault to Spark") {
    return migrate().catch(notify);
  }
  if (choice === "Import Markdown") {
    return importNote().catch(notify);
  }
  if (choice === "Export vault as Markdown") {
    return exportVault().catch(notify);
  }
  if (choice === "Export Markdown") {
    return exportNote().catch(notify);
  }
  if (choice === "Daily note" || choice === "Quick capture") {
    return dailyNote(choice === "Quick capture").catch(notify);
  }
  if (choice === "New note") {
    return create();
  }
  if (choice === "Manage vaults") {
    return leaveVault().catch(notify);
  }
  if (choice === "Open vault") {
    return switchVault();
  }
  if (choice === "Split right") {
    return splitRight();
  }
  if (commands.has(choice)) {
    return commands.get(choice)();
  }
  if (choice in tools || choice === "Export") {
    return panels.open(choice);
  }
  return openNote(choice);
}
function TabHeaderActions(props: { activePanel?: any; group?: any }) {
  useShell();
  const showSplit =
    !dock?.activeGroup || props.group?.id === dock.activeGroup.id;
  return (
    <div className="tab-header-actions">
      <ModeSwitch activePanel={props.activePanel} />
      {showSplit && (
        <button
          className="tab-split-btn"
          title={t("Split right", "تقسیم به راست")}
          disabled={!splitCandidate()}
          onClick={splitRight}
        >
          <PanelsTopLeft />
        </button>
      )}
    </div>
  );
}
function App() {
  const shell = useShell();
  const prefs = shell.preferences;
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme ?? "system";
    const html = document.documentElement;
    html.dataset.motion = prefs.animations === false ? "off" : "on";
    html.style.setProperty("--leading", String(prefs.lineHeight ?? 1.7));
    html.style.setProperty(
      "--measure",
      prefs.readableWidth === false ? "none" : "980px",
    );
    html.style.setProperty("--accent", prefs.accent || "");
    html.style.setProperty(
      "--tint",
      prefs.accent ? "color-mix(in srgb,var(--accent) 15%,var(--bg))" : "",
    );
    html.style.setProperty(
      "--action-fill",
      prefs.accent ? "color-mix(in srgb, var(--accent) 62%, #171721)" : "",
    );
    document.documentElement.lang = prefs.language ?? "en";
    if (shell.native && shell.root && dock) {
      for (const panel of dock.panels) {
        if (!panel.id.includes(":")) {
          panel.api.setTitle(t(panel.id, labels[panel.id] ?? panel.id));
        }
      }
    }
  }, [prefs]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || !get().root || get().dialog) {
        return;
      }
      if (!get().native) {
        if (event.code === "KeyK" && !get().switching) {
          event.preventDefault();
          ask("Commands", "", [
            "Convert vault to Spark",
            "Manage vaults",
            "Open vault",
          ])
            .then((choice) => {
              if (choice === "Convert vault to Spark") {
                return migrate();
              }
              if (choice === "Manage vaults") {
                return leaveVault();
              }
              if (choice === "Open vault") {
                return switchVault();
              }
            })
            .catch(notify);
        }
        return;
      }
      if (
        event.altKey &&
        !get().switching &&
        !event.isComposing &&
        !event.defaultPrevented &&
        !event.shiftKey &&
        (event.code === "KeyD" || event.key.toLowerCase() === "d")
      ) {
        event.preventDefault();
        dailyNote().catch(notify);
        return;
      }
      if (
        get().switching ||
        event.isComposing ||
        event.altKey ||
        event.defaultPrevented
      ) {
        return;
      }
      const key = /^[a-z]$/i.test(event.key)
        ? event.key.toUpperCase()
        : event.code.replace(/^Key/, "");
      if (event.shiftKey && key === "D") {
        dailyNote().catch(notify);
      } else if (
        event.shiftKey &&
        "Ctrl+Shift+" + key ===
          (get().preferences.captureShortcut ?? "Ctrl+Shift+C")
      ) {
        dailyNote(true).catch(notify);
      } else if (event.shiftKey && (key === "F" || key === "H")) {
        panels.open("Search");
        refresh({ replaceInVault: key === "H" });
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLInputElement>(".sidebar [data-search-entry]")
            ?.focus(),
        );
      } else if (!event.shiftKey && key === "G") {
        toggleTool("Graph");
      } else if (key === "S") {
        flushAll();
      } else if ("Ctrl+" + key === (get().preferences.shortcut ?? "Ctrl+K")) {
        palette();
      } else {
        return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  if (!shell.ready) {
    return null;
  }
  return (
    <main
      inert={!!shell.switching}
      dir={prefs.language === "fa" ? "rtl" : "ltr"}
    >
      <PluginHost />
      {shell.importReport ? (
        <ImportReport />
      ) : !shell.root ? (
        <VaultHub />
      ) : !shell.native ? (
        <Start />
      ) : (
        <>
          <header className="row appbar">
            <img className="app-mark" src={mark} alt="" />
            <b>Spark</b>
            <span className="appbar-divider" aria-hidden="true" />
            <button
              className="vault-hub-trigger"
              title={t("All vaults", "همهٔ دفترچه‌ها")}
              aria-label={t("All vaults", "همهٔ دفترچه‌ها")}
              onClick={() => leaveVault().catch(notify)}
            >
              <LayoutGrid />
            </button>
            <button
              className="vault-trigger"
              aria-haspopup="menu"
              aria-expanded={false}
              title={shell.root}
              onClick={async (event) => {
                const path = await chooseAction(event.currentTarget, [
                  { value: "__vault_hub__", label: "All vaults" },
                  { value: "Open folder…", label: "Open folder…" },
                  ...shell.vaults.map((vaultPath, index) => ({
                    value: vaultPath,
                    label: vaultPath.split("/").pop() || vaultPath,
                    hint: vaultPath,
                    literal: true,
                    separatorBefore: index === 0,
                    selected: vaultPath === shell.root,
                  })),
                ]);
                if (path === "__vault_hub__") {
                  leaveVault().catch(notify);
                } else if (path) {
                  switchVault(path === "Open folder…" ? undefined : path);
                }
              }}
            >
              <span dir="auto">{shell.root.split("/").pop()}</span>
              <ChevronDown />
            </button>
            <span className="grow" />
            <button className="command-box" onClick={palette}>
              <Search />{" "}
              <span className="grow">
                {t("Search notes and commands", "جستجوی یادداشت‌ها و فرمان‌ها")}
              </span>
              <kbd>{prefs.shortcut ?? "Ctrl+K"}</kbd>
            </button>
          </header>
          <div className="workspace">
            <aside aria-label={t("Workspace navigation", "ناوبری فضای کار")}>
              <button
                className="quick-add"
                onClick={() => create()}
                title={t("Write a note", "نوشتن یادداشت")}
              >
                <Plus />
              </button>
              {(() => {
                const railPrefs = prefs.railTools ?? {};
                const enabled = (key: string) => railPrefs[key] !== false;
                const renderTool = (name: keyof typeof tools) => {
                  const Icon = tools[name];
                  return (
                    <button
                      key={name}
                      className={isToolVisible(name, shell) ? "selected" : ""}
                      aria-pressed={isToolVisible(name, shell)}
                      aria-expanded={
                        locationFor(name) === "section"
                          ? shell.section === name
                          : undefined
                      }
                      title={t(name, labels[name])}
                      onDragOver={
                        name === "Bookmarks"
                          ? (event) => {
                              if (
                                event.dataTransfer.types.includes(fileDragType)
                              ) {
                                event.preventDefault();
                                event.dataTransfer.dropEffect = "copy";
                              }
                            }
                          : undefined
                      }
                      onDrop={
                        name === "Bookmarks"
                          ? (event) => {
                              const path =
                                event.dataTransfer.getData(fileDragType);
                              const { id, preferences, snapshot } = get();
                              if (
                                !snapshot.entries.some(
                                  (entry) => entry.name === path,
                                )
                              ) {
                                return;
                              }
                              event.preventDefault();
                              if (!preferences["marks-" + id]?.includes(path)) {
                                bookmark(path).catch(notify);
                              }
                              panels.open("Bookmarks");
                            }
                          : undefined
                      }
                      onClick={() => toggleTool(name)}
                    >
                      <Icon />
                    </button>
                  );
                };
                const sidebarTools = (
                  ["Files", "Search", "Tags", "Bookmarks"] as const
                ).filter(
                  (name) =>
                    name === "Files" || name === "Search" || enabled(name),
                );
                const viewTools: React.ReactNode[] = [];
                if (enabled("Graph")) {
                  viewTools.push(renderTool("Graph"));
                }
                if (enabled("Daily")) {
                  viewTools.push(
                    <button
                      key="Daily"
                      title={t("Today's note", "یادداشت امروز")}
                      onClick={() => dailyNote().catch(notify)}
                    >
                      <CalendarPlus />
                    </button>,
                  );
                }
                if (enabled("Flashcards")) {
                  viewTools.push(renderTool("Flashcards"));
                }
                const inspectorTools = (
                  ["Outline", "Backlinks", "Comments"] as const
                ).filter((name) => enabled(name));
                return (
                  <>
                    {sidebarTools.map(renderTool)}
                    {viewTools.length > 0 && (
                      <>
                        <span className="rail-divider" aria-hidden="true" />
                        {viewTools}
                      </>
                    )}
                    {inspectorTools.length > 0 && (
                      <>
                        <span className="rail-divider" aria-hidden="true" />
                        {inspectorTools.map(renderTool)}
                      </>
                    )}
                    <span className="rail-spacer" aria-hidden="true" />
                    {renderTool("Settings")}
                  </>
                );
              })()}
            </aside>
            {shell.section && (
              <FixedPanel
                key={shell.root + ":" + shell.section}
                id={shell.section}
                kind="sidebar"
              />
            )}
            <div className="grow document-area column" dir="ltr">
              <SharedToolbar />
              <div
                className="dock-host grow"
                style={{ visibility: shell.surface ? "hidden" : "visible" }}
                onMouseDownCapture={(event) => {
                  // Keep focus in the active editor/widget when middle-clicking a tab to close it.
                  if (
                    event.button === 1 &&
                    event.target instanceof Element &&
                    event.target.closest(".dv-tab")
                  ) {
                    event.preventDefault();
                  }
                }}
              >
                <React.Suspense
                  fallback={
                    <div className="empty">
                      {t("Loading…", "در حال بارگیری…")}
                    </div>
                  }
                >
                  <DockviewReact
                    dndStrategy="pointer"
                    disableFloatingGroups
                    getTabContextMenuItems={({ panel, group }) => [
                      {
                        label: t("Split right", "تقسیم به راست"),
                        disabled: group.panels.length < 2,
                        action: () =>
                          panel.api.moveTo({ group, position: "right" }),
                      },
                      {
                        label: t("Close", "بستن"),
                        action: () => panel.api.close(),
                      },
                      {
                        label: t("Close other tabs", "بستن سایر تب‌ها"),
                        action: () => {
                          for (const other of [...group.panels]) {
                            if (other.id !== panel.id) {
                              other.api.close();
                            }
                          }
                        },
                      },
                    ]}
                    key={shell.root}
                    className="dockview-theme-abyss"
                    components={components}
                    defaultTabComponent={DockviewDefaultTab}
                    watermarkComponent={Start}
                    rightHeaderActionsComponent={TabHeaderActions}
                    onReady={ready}
                  />
                </React.Suspense>
              </div>
              {shell.surface && (
                <FixedPanel
                  key={shell.surface === "Graph" ? shell.root : shell.surface}
                  id={shell.surface}
                  kind="surface"
                />
              )}
            </div>
            {shell.inspector && !shell.surface && (
              <FixedPanel
                key={shell.inspector}
                id={shell.inspector}
                kind="inspector"
              />
            )}
          </div>
        </>
      )}
      {shell.dialog && <Dialog key={shell.dialog.id} dialog={shell.dialog} />}
      {shell.message && (
        <div className="toast" onClick={() => refresh({ message: "" })}>
          {shell.message}
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")).render(<App />);
initialize().catch(notify);
