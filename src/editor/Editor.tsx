import { Timeline } from "./Timeline";
import { useReadingTools } from "./readingTools";
import React, { useEffect, useRef } from "react";
import {
  BookOpen,
  LockKeyhole,
  FileText,
  Bookmark,
  History,
  Download,
} from "lucide-react";
import { localize } from "../renderer/i18n";
import {
  api,
  get,
  ask,
  useShell,
  editorText,
  refresh,
  flush,
  finishWidgetEdit,
  clearWidgetFlushers,
  panels,
  settings,
  notify,
  t,
  type Note,
  type Mode,
} from "../renderer/store";
import { reconcileDocument, project } from "../core/document.js";
import {
  LOCAL_HISTORY_PLUGIN_ID,
  isCorePluginEnabled,
} from "../core/corePlugins.js";
import { TextSelection } from "prosemirror-state";
import { editors, mount, jumpTo } from "./blocks/view";
import { composeBlock, isComposerOpenFor } from "./blocks/composer";
import { selectionAfterBlock } from "./blocks/blockNavigation";
import { BlockSession } from "../core/blockSession.js";
import "./blocks/page.css";
export { editors };
export { SharedToolbar } from "./blocks/Toolbar";
export function bookmark(name: string) {
  const { id, preferences } = get();
  const key = "marks-" + id;
  const marks: string[] = preferences[key] ?? [];
  return settings({
    [key]: marks.includes(name)
      ? marks.filter((item) => item !== name)
      : [...marks, name],
  });
}
function plainDocumentText(name: string, fallback: string) {
  const view = editors.get(name);
  if (view && !view.isDestroyed) {
    return view.state.doc.textBetween(0, view.state.doc.content.size, " ", " ");
  }
  return fallback;
}
function saveStatus(note: Note) {
  if (note.conflict) {
    return t("Conflict", "تداخل");
  }
  if (note.saveError) {
    return t("Save failed", "ذخیره ناموفق بود");
  }
  if (note.saving) {
    return t("Saving…", "در حال ذخیره…");
  }
  if (note.dirty) {
    return t("● Unsaved", "● ذخیره نشده");
  }
  return "✓ " + t("Saved", "ذخیره شد");
}
export function Editor({ name }: { name: string }) {
  const [timeline, showTimeline] = React.useState(false);
  const shell = useShell();
  const note = shell.notes.get(name);
  const parent = useRef<HTMLDivElement>(null);
  const reset = note?.generation;
  const spellcheck = !!shell.preferences.spellcheck;
  const mode = note?.mode;
  const jump = note?.jump;
  const localHistoryEnabled = isCorePluginEnabled(
    shell.corePlugins,
    LOCAL_HISTORY_PLUGIN_ID,
  );
  const tools = useReadingTools(parent, !!note?.nativeDocument);
  useEffect(() => {
    if (!note?.nativeDocument || !parent.current) {
      return;
    }
    const host = parent.current;
    const editor = mount(host, note);
    // Restore the classic floating LaTeX formula prompt when clicking inline or display equations.
    const onMathClick = (event: MouseEvent) => {
      if (
        event.button !== 0 ||
        event.shiftKey ||
        !editor.editable ||
        editor.isDestroyed ||
        !window.getSelection()?.isCollapsed
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const mathEl = target?.closest<HTMLElement>(".inline-math, .equation");
      if (
        !mathEl ||
        !editor.dom.contains(mathEl) ||
        mathEl.closest(
          ".embedded, .composer, .math-inline-editor, .math-block-editor",
        )
      ) {
        return;
      }
      const wrapper = mathEl.closest<HTMLElement>(
        ".spark-token, .spark-widget",
      );
      if (!wrapper) {
        return;
      }
      let foundPos = -1;
      let foundNode: any = null;
      try {
        const rawPos = editor.posAtDOM(wrapper, 0);
        for (const p of [rawPos, rawPos - 1]) {
          if (p >= 0 && p < editor.state.doc.content.size) {
            const candidate = editor.state.doc.nodeAt(p);
            if (candidate && editor.nodeDOM(p) === wrapper) {
              foundPos = p;
              foundNode = candidate;
              break;
            }
          }
        }
      } catch {
        // Fall back to document scan below.
      }
      if (foundPos < 0 || !foundNode) {
        editor.state.doc.descendants((node, pos) => {
          if (foundPos >= 0) {
            return false;
          }
          if (editor.nodeDOM(pos) === wrapper) {
            foundPos = pos;
            foundNode = node;
            return false;
          }
        });
      }
      if (foundPos < 0 || !foundNode) {
        return;
      }
      let kind: "inline" | "math" | null = null;
      let initial = "";
      let buildPatch: ((next: string) => Record<string, unknown>) | null = null;
      if (foundNode.attrs.kind === "Inline formula") {
        kind = "inline";
        initial = String(foundNode.attrs.value ?? "");
        buildPatch = (value) => ({ value });
      } else if (foundNode.attrs.kind === "Formula") {
        kind = "math";
        initial = String(foundNode.attrs.value ?? "");
        buildPatch = (value) => ({ value });
      } else if (
        foundNode.type.name === "token" &&
        typeof foundNode.attrs.source === "string"
      ) {
        const match = /^(\$\$?)([\s\S]+?)\1$/.exec(
          foundNode.attrs.source.trim(),
        );
        if (match) {
          const marker = match[1];
          kind = "inline";
          initial = match[2].trim();
          buildPatch = (value) => ({ source: marker + value + marker });
        }
      } else if (
        foundNode.type.name === "special" &&
        typeof foundNode.attrs.source === "string"
      ) {
        const match = /^(\$\$+)[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*\1$/.exec(
          foundNode.attrs.source.trim(),
        );
        if (match) {
          const marker = match[1];
          kind = "math";
          initial = match[2].trim();
          buildPatch = (value) => ({
            source: marker + "\n" + value + "\n" + marker,
          });
        }
      }
      if (!kind || !buildPatch) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (isComposerOpenFor(mathEl)) {
        return;
      }
      const targetPos = foundPos;
      const targetNode = foundNode;
      let applied = false;
      const applyPatch = (nextValue: string, fromFlush = false) => {
        if (
          applied ||
          editor.isDestroyed ||
          !editor.editable ||
          editor.state.doc.nodeAt(targetPos) !== targetNode
        ) {
          return;
        }
        applied = true;
        const tr = editor.state.tr;
        if (nextValue !== initial) {
          tr.setNodeMarkup(targetPos, undefined, {
            ...targetNode.attrs,
            ...buildPatch(nextValue),
          });
        }
        if (!fromFlush) {
          const afterPos = targetPos + targetNode.nodeSize;
          const nextSelection =
            kind === "math"
              ? selectionAfterBlock(tr.doc, afterPos)
              : TextSelection.near(tr.doc.resolve(afterPos), 1);
          tr.setSelection(nextSelection).scrollIntoView();
        }
        if (tr.docChanged || tr.selectionSet) {
          editor.dispatch(tr);
        }
      };
      void composeBlock(
        editor,
        kind,
        initial,
        mathEl,
        undefined,
        applyPatch,
      ).then((nextValue) => {
        if (nextValue === null) {
          return;
        }
        applyPatch(nextValue, false);
        if (!editor.isDestroyed && editor.dom.isConnected) {
          editor.focus();
        }
      });
    };
    const onMathDblClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const mathEl = target?.closest<HTMLElement>(".inline-math, .equation");
      if (
        mathEl &&
        editor.editable &&
        !editor.isDestroyed &&
        editor.dom.contains(mathEl) &&
        !mathEl.closest(".embedded, .composer")
      ) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };
    host.addEventListener("click", onMathClick, true);
    host.addEventListener("dblclick", onMathDblClick, true);
    host.scrollTop = note.scroll ?? 0;
    refresh();
    return () => {
      if (editor.editable && !editor.isDestroyed && !note.conflict) {
        finishWidgetEdit(host);
      }
      host.removeEventListener("click", onMathClick, true);
      host.removeEventListener("dblclick", onMathDblClick, true);
      note.scroll = host.scrollTop;
      editors.delete(name);
      editor.destroy();
      clearWidgetFlushers(host);
      refresh();
    };
  }, [note, reset, mode, spellcheck]);
  useEffect(() => {
    const view = editors.get(name);
    if (view && !view.isDestroyed) {
      view.setProps({});
    }
  }, [
    name,
    shell.active,
    shell.preferences.language,
    shell.preferences.fallbackDirection,
  ]);
  useEffect(() => {
    const view = editors.get(name);
    if (view && jump && note.jump === jump) {
      jumpTo(view, note);
    }
  }, [note, jump]);
  useEffect(() => {
    if (!localHistoryEnabled) {
      if (timeline) {
        showTimeline(false);
      }
      if (get().dialog?.title === "Restore revision?") {
        const pending = get().dialog;
        refresh({ dialog: undefined });
        pending.resolve(null);
      }
    }
  }, [localHistoryEnabled, timeline]);
  if (!note?.nativeDocument) {
    return (
      <div className="empty">
        {t(
          "Import Markdown to edit this note",
          "برای ویرایش، یادداشت را وارد کنید",
        )}
      </div>
    );
  }
  async function restore(value: string, saved: any) {
    showTimeline(false);
    if (!isCorePluginEnabled(get().corePlugins, LOCAL_HISTORY_PLUGIN_ID)) {
      return;
    }
    const restored = await ask("Restore revision?", value, undefined, "area");
    if (!isCorePluginEnabled(get().corePlugins, LOCAL_HISTORY_PLUGIN_ID)) {
      return;
    }
    const view = editors.get(name);
    if (restored !== null && view?.editable) {
      const model =
        saved && restored === value
          ? saved
          : reconcileDocument(restored, note.nativeDocument);
      const session = new BlockSession(model);
      view.dispatch(
        view.state.tr.replaceWith(
          0,
          view.state.doc.content.size,
          session.doc.content,
        ),
      );
    }
  }
  async function resolve(choice: string) {
    const conflict = note.conflict;
    if (choice === "Merge") {
      const text = await ask(
        "Merge both versions",
        note.text + "\n\n" + (conflict.text ?? ""),
        undefined,
        "area",
      );
      if (text === null) {
        return;
      }
      note.text = text;
    }
    if (choice === "Keep both") {
      const copy = await api.save({
        vault: note.vault,
        name: name.replace(/\.md$/i, "-local-" + Date.now() + ".md"),
        text: project(note.nativeDocument),
        nativeSnapshot: { ...note.nativeDocument, id: crypto.randomUUID() },
        revision: null,
      });
      if (copy.conflict) {
        throw Error("Copy already exists. Please retry.");
      }
    }
    if (choice === "Use disk" || choice === "Keep both") {
      note.text = editorText(conflict.text ?? "");
    }
    if (choice === "Merge") {
      note.nativeDocument = reconcileDocument(
        note.text,
        conflict.nativeDocument ?? note.nativeDocument,
      );
    } else if (choice === "Keep local") {
      note.nativeDocument = {
        ...note.nativeDocument,
        id: conflict.nativeDocument?.id ?? note.nativeDocument.id,
      };
      note.text = project(note.nativeDocument);
    } else {
      note.nativeDocument = conflict.nativeDocument ?? reconcileDocument("");
    }
    note.revision = conflict.revision;
    note.conflict = undefined;
    note.saveError = undefined;

    note.generation = (note.generation ?? 0) + 1;
    note.dirty = choice === "Merge" || choice === "Keep local";
    refresh();
    await flush(note);
  }
  const plainText = plainDocumentText(name, note.text);
  return (
    <div
      className="column editor"
      data-note-path={name}
      onFocus={() => {
        if (get().active !== name) {
          refresh({ active: name });
        }
      }}
    >
      <div className="row tools">
        <span className="grow truncate crumb" dir="auto">
          <FileText />
          <bdi className="truncate">{name.replace(/\.md$/i, "")}</bdi>
        </span>
        <button title={localize("Bookmark")} onClick={() => bookmark(name)}>
          <Bookmark
            fill={
              shell.preferences["marks-" + shell.id]?.includes(name)
                ? "currentColor"
                : "none"
            }
          />
        </button>
        {tools.percent !== 100 && (
          <button
            onClick={tools.resetZoom}
            title={t("Reset zoom", "بازنشانی بزرگ‌نمایی")}
          >
            {tools.percent}%
          </button>
        )}
        {localHistoryEnabled && (
          <button
            title={localize("History")}
            onClick={() => showTimeline(true)}
          >
            <History />
          </button>
        )}
        <button
          className="export-trigger"
          onClick={() => {
            refresh({ active: name });
            panels.open("Export");
          }}
        >
          <Download /> {t("Export", "خروجی")}
        </button>
      </div>
      {localHistoryEnabled && timeline && (
        <Timeline
          key={name}
          note={note}
          close={() => showTimeline(false)}
          restore={restore}
        />
      )}
      {note.saveError && !note.conflict && (
        <div className="conflict" role="alert">
          {t("Save failed", "ذخیره ناموفق بود")} · {note.saveError}
          <button onClick={() => flush(note)}>
            {t("Retry", "تلاش دوباره")}
          </button>
        </div>
      )}
      {note.conflict && (
        <div className="conflict">
          {t("File changed on disk", "فایل روی دیسک تغییر کرده است")}
          {["Keep local", "Use disk", "Merge", "Keep both"].map((choice) => (
            <button key={choice} onClick={() => resolve(choice)}>
              {localize(choice)}
            </button>
          ))}
        </div>
      )}
      <div
        className="surface native-surface grow"
        style={{ tabSize: Number(shell.preferences.tabSize ?? 4) }}
        ref={parent}
      />
      {shell.preferences.statusBar !== false && (
        <div className="row status">
          <span role="status">{saveStatus(note)}</span>
          <span className="grow" />
          <span className="status-metrics">
            <span>
              {plainText.match(/\S+/g)?.length ?? 0} {t("words", "واژه")}
            </span>
            <span>·</span>
            <span>
              {plainText.length} {t("characters", "نویسه")}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}

// Each split owns a switch for its own active tab.
export function ModeSwitch({ activePanel }) {
  const shell = useShell();
  const name = activePanel?.id.slice(5);
  const note = shell.notes.get(name);
  if (!note) {
    return null;
  }
  function changeMode(mode: Mode) {
    const view = editors.get(name);
    if (!view) {
      return;
    }
    if (note.mode === "Live" && mode !== "Live" && !view.isDestroyed) {
      finishWidgetEdit(view.dom.parentElement ?? view.dom);
    }
    note.mode = mode;
    refresh();
  }
  const modes: [Mode, typeof BookOpen, string][] = [
    ["Live", BookOpen, t("Edit", "ویرایش")],
    ["Read-only", LockKeyhole, t("Read", "مطالعه")],
  ];
  return (
    <div
      className="mode-switch"
      role="group"
      aria-label={t("Editing mode", "حالت ویرایش")}
    >
      {modes.map(([mode, Icon, shortLabel]) => (
        <button
          key={mode}
          title={localize(mode)}
          aria-label={localize(mode)}
          aria-pressed={note.mode === mode}
          onClick={() => changeMode(mode)}
        >
          <Icon />
          <span>{shortLabel}</span>
        </button>
      ))}
    </div>
  );
}
