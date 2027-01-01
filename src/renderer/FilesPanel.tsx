import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  FilePlus2,
  Image as ImageIcon,
  FileType2,
  ChevronRight,
  FolderPlus,
  FileText,
  Folder,
  FolderOpen,
  MoreHorizontal,
  Search,
  File,
  ChevronsDownUp,
} from "lucide-react";
import { chooseAction } from "./menu";
import { localize } from "./i18n";
import {
  useShell,
  get,
  refresh,
  ask,
  api,
  create,
  t,
  openNote,
  panels,
  flushAll,
  settings,
  notify,
  type Entry,
} from "./store";
import { bookmark } from "../editor/Editor";
import { lookup, rewriteLinks, renamedIndex } from "../core/markdown.js";
import { fileDragType, type BookmarkLayout } from "./bookmarkLayout";

function closeFileNotes(name: string) {
  for (const path of get().notes.keys()) {
    if (path === name || path.startsWith(name + "/")) {
      panels.close("note:" + path);
      get().notes.delete(path);
    }
  }
  refresh();
}

async function changeFilePath(
  name: string,
  target: string,
  operation: "rename" | "move",
) {
  const originalRoot = get().root;
  const policy = get().preferences.updateLinks;
  let rewrite = "Leave unchanged";
  if (policy === "always") {
    rewrite = "Update links";
  } else if (policy !== "never") {
    rewrite = await ask(
      operation === "rename"
        ? t(
            "Update links affected by this rename?",
            "پیوندهای مرتبط با این تغییر نام به‌روز شوند؟",
          )
        : t(
            "Update links affected by this move?",
            "پیوندهای مرتبط با این جابه‌جایی به‌روز شوند؟",
          ),
      "",
      ["Update links", "Leave unchanged"],
    );
  }
  if (!rewrite) {
    return;
  }
  await flushAll();
  const { snapshot, root, switching } = get();
  if (root !== originalRoot || switching) {
    return;
  }
  const index = lookup(
    snapshot.entries.map((item) => item.name),
    root,
  );
  const affected = snapshot.edges.filter(
    (edge) =>
      edge.type !== "folder" &&
      (edge.to === name ||
        edge.to.startsWith(name + "/") ||
        edge.from === name ||
        edge.from.startsWith(name + "/")),
  );
  await api.file({ op: operation, name, target });
  closeFileNotes(name);
  const key = "marks-" + get().id;
  const marks: string[] = get().preferences[key] ?? [];
  const moved = marks.map((mark) => {
    if (
      mark === name ||
      mark.startsWith(name + "/") ||
      mark.startsWith(name + "#")
    ) {
      return target + mark.slice(name.length);
    }
    return mark;
  });
  if (moved.some((mark, index) => mark !== marks[index])) {
    const metadataKey = "bookmark-layout-" + get().id;
    const layout: BookmarkLayout = get().preferences[metadataKey];
    const patch: Record<string, unknown> = { [key]: [...new Set(moved)] };
    if (layout) {
      patch[metadataKey] = {
        ...layout,
        items: layout.items.map((item) => {
          const index = marks.indexOf(item.mark);
          return index < 0 ? item : { ...item, mark: moved[index] };
        }),
      };
    }
    await settings(patch).catch(notify);
  }
  if (rewrite === "Update links") {
    const after = renamedIndex(index, name, target);
    const paths = new Set(affected.map((edge) => edge.from));
    for (const origin of paths) {
      let location = origin;
      if (origin === name || origin.startsWith(name + "/")) {
        location = target + origin.slice(name.length);
      }
      if (!/\.md$/i.test(location)) {
        continue;
      }
      const note = await api.note(location);
      if (note.text === null) {
        continue;
      }
      const text = rewriteLinks(note.text, index, origin, name, target, after);
      if (text !== note.text) {
        const result = await api.save({
          ...note,
          text,
          preserveLineEndings: true,
        });
        if (result.conflict) {
          notify("Conflict in " + origin);
        }
      }
    }
  }
  if (/\.md$/i.test(name) && /\.md$/i.test(target)) {
    await openNote(target);
  }
  return target;
}

async function manage(
  entry: Entry,
  anchor: HTMLElement | { x: number; y: number },
  onInlineRename?: (entry: Entry) => void,
  onInlineCreate?: (parent: string, directory: boolean) => void,
) {
  const { name, directory } = entry;
  const parent = name.slice(0, name.lastIndexOf("/") + 1);
  const basename = name.slice(parent.length);
  const choice = await chooseAction(anchor, [
    ...(directory
      ? [
          { value: "New note inside", label: "New note inside" },
          { value: "New folder inside", label: "New folder inside" },
        ]
      : []),
    { value: "Rename", label: "Rename", separatorBefore: directory },
    { value: "Move to folder", label: "Move to folder" },
    { value: "Copy", label: "Copy" },
    {
      value: "Copy relative path",
      label: "Copy relative path",
      separatorBefore: true,
    },
    ...(!directory ? [{ value: "Copy link", label: "Copy link" }] : []),
    { value: "Bookmark", label: "Bookmark", separatorBefore: true },
    { value: "Show in folder", label: "Show in folder" },
    {
      value: "Move to trash",
      label: "Move to trash",
      separatorBefore: true,
      danger: true,
    },
  ]);
  switch (choice) {
    case "Bookmark":
      await bookmark(name);
      break;
    case "New note inside":
      if (onInlineCreate) {
        onInlineCreate(name, false);
      } else {
        await create(name);
      }
      break;
    case "New folder inside":
      if (onInlineCreate) {
        onInlineCreate(name, true);
      } else {
        await create(name, true);
      }
      break;
    case "Copy relative path":
      await navigator.clipboard.writeText(name);
      break;
    case "Copy link": {
      const link = name.split("/").map(encodeURIComponent).join("/");
      await navigator.clipboard.writeText("[[/" + link + "]]");
      break;
    }
    case "Show in folder":
      await api.file({ op: "reveal", name });
      break;
    case "Move to trash":
      if (
        get().preferences.confirmDelete !== false &&
        (await ask("Move " + name + " to trash?", "", [
          "Move to trash",
          "Cancel",
        ])) !== "Move to trash"
      ) {
        return;
      }
      await flushAll();
      await api.file({ op: "trash", name });
      closeFileNotes(name);
      break;
    case "Copy": {
      const suffix = directory
        ? ""
        : (basename.match(/(?<=.)\.[^.]+$/)?.[0] ?? "");
      const stem = basename.slice(0, basename.length - suffix.length);
      const suggested = parent + stem + " copy" + suffix;
      const target = (await ask("Copy", suggested))?.trim();
      if (target && target !== name) {
        await flushAll();
        await api.file({ op: "copy", name, target });
      }
      break;
    }
    case "Rename": {
      if (onInlineRename) {
        onInlineRename(entry);
        return;
      }
      const suffix = directory
        ? ""
        : (basename.match(/(?<=.)\.[^.]+$/)?.[0] ?? "");
      const stem = basename.slice(0, basename.length - suffix.length);
      const input = (await ask("Rename", stem))?.trim();
      if (!input) {
        return;
      }
      if (/[\/\\\0]/.test(input) || input === "." || input === "..") {
        notify(
          t(
            "Enter a single file or folder name.",
            "فقط نام فایل یا پوشه را وارد کنید.",
          ),
        );
        return;
      }
      const target =
        parent +
        (input.toLowerCase().endsWith(suffix.toLowerCase())
          ? input
          : input + suffix);
      if (target !== name) {
        return changeFilePath(name, target, "rename");
      }
      break;
    }
    case "Move to folder": {
      const folderOptions = [
        "/",
        ...get()
          .snapshot.entries.filter(
            (item) =>
              item.directory &&
              item.name !== name &&
              !item.name.startsWith(name + "/"),
          )
          .map((item) => item.name)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      ];
      const input = (await ask("Move to folder", "", folderOptions))?.trim();
      if (!input) {
        return;
      }
      const folder = input === "/" ? "" : input.replace(/\/$/, "");
      if (
        folder &&
        !get().snapshot.entries.some(
          (item) => item.directory && item.name === folder,
        )
      ) {
        notify(
          t("Choose an existing folder.", "یک پوشهٔ موجود را انتخاب کنید."),
        );
        return;
      }
      const target = folder ? folder + "/" + basename : basename;
      if (target !== name) {
        return changeFilePath(name, target, "move");
      }
      break;
    }
  }
}

function parentPath(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

function showParents(expanded: Set<string>, path: string) {
  const next = new Set(expanded);
  for (let parent = parentPath(path); parent; parent = parentPath(parent)) {
    next.add(parent);
  }
  return next.size === expanded.size ? expanded : next;
}

export function Files() {
  const { root, snapshot, active, notes, preferences, fileReveal, fileCreate } =
    useShell();
  const storageKey = "spark.tree." + root;
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      return new Set(
        Array.isArray(saved)
          ? saved.filter((path) => typeof path === "string")
          : [],
      );
    } catch {
      return new Set();
    }
  });
  const [focusPath, setFocusPath] = useState("");
  const [selectedFolder, setSelectedFolder] = useState("");
  const [filter, setFilter] = useState("");
  const fileQuery = filter.trim().toLowerCase();
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{
    entry: Entry;
    value: string;
    suffix: string;
    parent: string;
  } | null>(null);
  const [creating, setCreating] = useState<{
    parent: string;
    directory: boolean;
    value: string;
  } | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameHandledRef = useRef(false);
  const createInputRef = useRef<HTMLInputElement>(null);
  const createHandledRef = useRef(false);
  const dragPath = useRef("");
  const treeElement = useRef<HTMLDivElement>(null);

  const existingFolders = useMemo(
    () =>
      new Set(
        snapshot.entries
          .filter((entry) => entry.directory)
          .map((entry) => entry.name),
      ),
    [snapshot.entries],
  );

  useEffect(() => {
    setSelectedFolder("");
    setCreating(null);
    setRenaming(null);
  }, [root]);

  useEffect(() => {
    if (selectedFolder && !existingFolders.has(selectedFolder)) {
      setSelectedFolder("");
    }
  }, [selectedFolder, existingFolders]);

  useEffect(() => {
    if (renaming && renameInputRef.current) {
      renameHandledRef.current = false;
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renaming?.entry.name]);

  useEffect(() => {
    if (creating && createInputRef.current) {
      createHandledRef.current = false;
      createInputRef.current.focus();
      createInputRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [creating?.parent, creating?.directory]);

  useEffect(() => {
    if (!fileCreate) {
      return;
    }
    const { parent, directory } = fileCreate;
    if (get().fileCreate === fileCreate) {
      refresh({ fileCreate: undefined });
    }
    startInlineCreate(parent, directory);
  }, [fileCreate]);

  function startInlineCreate(parent: string, directory: boolean) {
    const cleanParent = parent.trim().replace(/^\/+|\/+$/g, "");
    setRenaming(null);
    setFilter("");
    if (cleanParent && existingFolders.has(cleanParent)) {
      setExpanded((current) => {
        const next = showParents(new Set(current), cleanParent);
        if (next.has(cleanParent)) {
          return next;
        }
        const withParent = new Set(next);
        withParent.add(cleanParent);
        return withParent;
      });
    }
    createHandledRef.current = false;
    setCreating({ parent: cleanParent, directory, value: "" });
  }

  async function commitInlineCreate(commit: boolean) {
    if (createHandledRef.current || !creating) {
      return;
    }
    createHandledRef.current = true;
    const current = creating;
    setCreating(null);
    if (!commit) {
      return;
    }
    const input = current.value.trim();
    if (!input) {
      return;
    }
    if (/[\/\\\0]/.test(input) || input === "." || input === "..") {
      notify(
        t(
          "Enter a single file or folder name.",
          "فقط نام فایل یا پوشه را وارد کنید.",
        ),
      );
      return;
    }
    const finalName =
      !current.directory && !/\.md$/i.test(input) ? input + ".md" : input;
    const target = current.parent
      ? current.parent + "/" + finalName
      : finalName;
    if (snapshot.entries.some((entry) => entry.name === target)) {
      notify(
        t(
          "A file or folder with that name already exists.",
          "فایل یا پوشه‌ای با این نام از قبل وجود دارد.",
        ),
      );
      return;
    }
    try {
      await api.file({
        op: current.directory ? "mkdir" : "create",
        name: target,
      });
      if (current.directory) {
        setSelectedFolder(target);
        setExpanded((cur) => {
          const next = new Set(showParents(cur, target));
          next.add(target);
          return next;
        });
      } else {
        setSelectedFolder(current.parent);
        await openNote(target);
      }
    } catch (error) {
      notify(error);
    }
  }

  function startInlineRename(entry: Entry) {
    setCreating(null);
    const parent = entry.name.slice(0, entry.name.lastIndexOf("/") + 1);
    const basename = entry.name.slice(parent.length);
    const suffix = entry.directory
      ? ""
      : (basename.match(/(?<=.)\.[^.]+$/)?.[0] ?? "");
    const stem = basename.slice(0, basename.length - suffix.length);
    setRenaming({ entry, value: stem, suffix, parent });
  }

  async function commitInlineRename(commit: boolean) {
    if (renameHandledRef.current || !renaming) {
      return;
    }
    renameHandledRef.current = true;
    const current = renaming;
    setRenaming(null);
    if (!commit) {
      return;
    }
    const input = current.value.trim();
    if (!input) {
      return;
    }
    if (/[\/\\\0]/.test(input) || input === "." || input === "..") {
      notify(
        t(
          "Enter a single file or folder name.",
          "فقط نام فایل یا پوشه را وارد کنید.",
        ),
      );
      return;
    }
    const target =
      current.parent +
      (input.toLowerCase().endsWith(current.suffix.toLowerCase())
        ? input
        : input + current.suffix);
    if (target !== current.entry.name) {
      try {
        const moved = await changeFilePath(
          current.entry.name,
          target,
          "rename",
        );
        if (moved && current.entry.directory) {
          remapExpansion(current.entry.name, moved);
        }
      } catch (error) {
        notify(error);
      }
    }
  }
  const folders = useMemo(() => {
    const grouped = new Map<string, Entry[]>();
    for (const item of snapshot.entries) {
      const attachment = /\.(png|svg|jpe?g|gif|webp|avif|bmp|pdf)$/i.test(
        item.name,
      );
      if (
        !item.directory &&
        !/\.md$/i.test(item.name) &&
        !preferences.showAllFiles &&
        !(attachment && preferences.showAttachments !== false)
      ) {
        continue;
      }
      if (
        fileQuery &&
        (item.directory || !item.name.toLowerCase().includes(fileQuery))
      ) {
        continue;
      }
      const parent = fileQuery ? "" : parentPath(item.name);
      if (!grouped.has(parent)) {
        grouped.set(parent, []);
      }
      grouped.get(parent).push(item);
    }
    for (const children of grouped.values()) {
      children.sort(
        (a, b) =>
          Number(b.directory) - Number(a.directory) ||
          a.name.localeCompare(b.name, undefined, { numeric: true }),
      );
    }
    return grouped;
  }, [
    snapshot.entries,
    preferences.showAllFiles,
    preferences.showAttachments,
    fileQuery,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify([...expanded]));
    } catch {
      // The tree also works when local storage is unavailable.
    }
  }, [storageKey, expanded]);
  useEffect(() => {
    setExpanded((current) => showParents(current, active));
  }, [active]);
  useEffect(() => {
    if (fileReveal) {
      setFilter("");
      setExpanded((current) => showParents(current, fileReveal.path));
      setFocusPath(fileReveal.path);
    }
  }, [fileReveal]);
  useEffect(() => {
    if (!fileReveal) {
      return;
    }
    const row = rows().find((row) => row.dataset.path === fileReveal.path);
    if (row) {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
      if (get().fileReveal === fileReveal) {
        refresh({ fileReveal: undefined });
      }
    }
  }, [fileReveal, expanded, folders]);

  function rows() {
    return [
      ...(treeElement.current?.querySelectorAll<HTMLButtonElement>(
        "[data-path]",
      ) ?? []),
    ];
  }
  function toggle(path: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(path)) {
        next.add(path);
      }
      return next;
    });
  }
  async function showActions(
    entry: Entry,
    anchor: HTMLElement | { x: number; y: number },
  ) {
    try {
      const target = await manage(
        entry,
        anchor,
        startInlineRename,
        startInlineCreate,
      );
      if (target && entry.directory) {
        remapExpansion(entry.name, target);
      }
    } catch (error) {
      notify(error);
    }
  }
  function remapExpansion(from: string, to: string) {
    setSelectedFolder((current) => {
      if (current === from || current.startsWith(from + "/")) {
        return to + current.slice(from.length);
      }
      return current;
    });
    setExpanded((current) =>
      showParents(
        new Set(
          [...current].map((path) => {
            if (path === from || path.startsWith(from + "/")) {
              return to + path.slice(from.length);
            }
            return path;
          }),
        ),
        to,
      ),
    );
  }
  function dropHandlers(folder: string) {
    return {
      onDragOver(event: React.DragEvent) {
        const from = dragPath.current;
        if (!from) {
          return;
        }
        event.stopPropagation();
        if (
          fileQuery ||
          folder === from ||
          folder.startsWith(from + "/") ||
          parentPath(from) === folder
        ) {
          setDropFolder(null);
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropFolder(folder);
      },
      onDrop(event: React.DragEvent) {
        event.preventDefault();
        event.stopPropagation();
        const from = dragPath.current;
        setDropFolder(null);
        dragPath.current = "";
        if (
          fileQuery ||
          !from ||
          event.dataTransfer.getData(fileDragType) !== from ||
          folder === from ||
          folder.startsWith(from + "/") ||
          parentPath(from) === folder
        ) {
          return;
        }
        const target = [folder, from.split("/").pop()]
          .filter(Boolean)
          .join("/");
        changeFilePath(from, target, "move")
          .then((moved) => {
            if (moved && get().root === root) {
              remapExpansion(from, moved);
            }
          })
          .catch(notify);
      },
    };
  }
  function navigate(event: React.KeyboardEvent<HTMLDivElement>) {
    const row = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-path]",
    );
    if (!row || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const all = rows();
    const index = all.indexOf(row);
    const path = row.dataset.path;
    const open = row.getAttribute("aria-expanded");
    const forward = preferences.language === "fa" ? "ArrowLeft" : "ArrowRight";
    const backward = preferences.language === "fa" ? "ArrowRight" : "ArrowLeft";
    let next: HTMLButtonElement;
    switch (event.key) {
      case "ArrowDown":
        next = all[index + 1];
        break;
      case "ArrowUp":
        next = all[index - 1];
        break;
      case "Home":
        next = all[0];
        break;
      case "End":
        next = all.at(-1);
        break;
      case forward:
        if (open === "false") {
          toggle(path);
        } else if (
          open === "true" &&
          all[index + 1]?.dataset.path.startsWith(path + "/")
        ) {
          next = all[index + 1];
        }
        break;
      case backward:
        if (open === "true") {
          toggle(path);
        } else {
          next = all.find((item) => item.dataset.path === parentPath(path));
        }
        break;
      case "F2": {
        const entry = snapshot.entries.find((item) => item.name === path);
        if (entry) {
          startInlineRename(entry);
        }
        break;
      }
      case "ContextMenu":
      case "F10": {
        if (event.key === "F10" && !event.shiftKey) {
          return;
        }
        const entry = snapshot.entries.find((item) => item.name === path);
        if (entry) {
          showActions(entry, row);
        }
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    next?.focus();
  }
  function visiblePath(path: string) {
    return (
      folders.get(parentPath(path))?.some((item) => item.name === path) &&
      showParents(expanded, path) === expanded
    );
  }
  let tabStop = folders.get("")?.[0]?.name;
  if (visiblePath(focusPath)) {
    tabStop = focusPath;
  } else if (visiblePath(active)) {
    tabStop = active;
  }
  const createAtMissingParent = Boolean(
    creating && creating.parent && !existingFolders.has(creating.parent),
  );
  function renderCreateRow(depth: number, prefix?: string) {
    if (!creating) {
      return null;
    }
    const CreateIcon = creating.directory ? Folder : FileText;
    return (
      <div
        key="__spark_create_row__"
        className="row file file-create-row"
        style={{ paddingInlineStart: depth * 14 + 4 }}
      >
        <div className="file-rename-row grow">
          <span className="file-caret-slot" aria-hidden="true" />
          <CreateIcon />
          {prefix && (
            <span className="file-create-prefix" dir="auto">
              {prefix}
            </span>
          )}
          <input
            ref={createInputRef}
            className="file-create-input file-rename-input grow"
            dir="auto"
            aria-label={
              creating.directory ? localize("New folder") : localize("New note")
            }
            placeholder={
              creating.directory
                ? t("Folder name", "نام پوشه")
                : t("Note name", "نام یادداشت")
            }
            value={creating.value}
            onChange={(event) =>
              setCreating((cur) =>
                cur ? { ...cur, value: event.target.value } : null,
              )
            }
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") {
                event.preventDefault();
                void commitInlineCreate(true);
              } else if (event.key === "Escape") {
                event.preventDefault();
                void commitInlineCreate(false);
              }
            }}
            onBlur={() => {
              void commitInlineCreate(true);
            }}
          />
        </div>
      </div>
    );
  }
  function tree(parent: string, depth: number) {
    const showCreateHere = Boolean(
      creating &&
      !fileQuery &&
      (creating.parent === parent || (parent === "" && createAtMissingParent)),
    );
    const items = folders.get(parent)?.map((entry) => {
      const { name, directory } = entry;
      const open = expanded.has(name);
      let Icon = File;
      if (directory) {
        Icon = open ? FolderOpen : Folder;
      } else if (/\.md$/i.test(name)) {
        Icon = FileText;
      } else if (/\.(png|svg|jpe?g|gif|webp|avif|bmp)$/i.test(name)) {
        Icon = ImageIcon;
      } else if (/\.pdf$/i.test(name)) {
        Icon = FileType2;
      }
      const basename = name.split("/").pop();
      const dropTarget = directory ? name : parent;
      return (
        <React.Fragment key={name}>
          <div
            className={"row file " + (active === name ? "selected" : "")}
            data-drag-over={directory && dropFolder === name}
            data-target-folder={
              directory && selectedFolder === name ? "true" : undefined
            }
            style={{ paddingInlineStart: depth * 14 + 4 }}
            {...dropHandlers(dropTarget)}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              showActions(entry, { x: event.clientX, y: event.clientY });
            }}
          >
            {renaming?.entry.name === name ? (
              <div className="file-rename-row grow">
                <span className="file-caret-slot" aria-hidden="true">
                  {directory && <ChevronRight className="caret" />}
                </span>
                <Icon />
                <input
                  ref={renameInputRef}
                  className="file-rename-input grow"
                  dir="auto"
                  aria-label={localize("Rename")}
                  value={renaming.value}
                  onChange={(event) =>
                    setRenaming((cur) =>
                      cur ? { ...cur, value: event.target.value } : null,
                    )
                  }
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void commitInlineRename(true);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      void commitInlineRename(false);
                    }
                  }}
                  onBlur={() => {
                    void commitInlineRename(true);
                  }}
                />
              </div>
            ) : (
              <>
                <button
                  className="grow"
                  title={name}
                  role="treeitem"
                  data-path={name}
                  tabIndex={tabStop === name ? 0 : -1}
                  aria-level={depth + 1}
                  aria-selected={directory ? undefined : active === name}
                  aria-expanded={directory ? open : undefined}
                  data-open-note={notes.has(name)}
                  draggable
                  onDragStart={(event) => {
                    dragPath.current = name;
                    event.dataTransfer.effectAllowed = "copyMove";
                    event.dataTransfer.setData(fileDragType, name);
                  }}
                  onDragEnd={() => {
                    dragPath.current = "";
                    setDropFolder(null);
                  }}
                  onFocus={() => setFocusPath(name)}
                  onClick={() => {
                    if (directory) {
                      setSelectedFolder(name);
                      toggle(name);
                    } else {
                      setSelectedFolder(parentPath(name));
                      openNote(name).catch(notify);
                    }
                  }}
                >
                  <span className="file-caret-slot" aria-hidden="true">
                    {directory && <ChevronRight className="caret" />}
                  </span>
                  <Icon />
                  <span className="grow truncate">
                    <bdi>
                      {directory ? basename : basename.replace(/\.md$/i, "")}
                    </bdi>
                    {fileQuery && (
                      <small className="file-location">
                        <bdi>{parentPath(name) || "/"}</bdi>
                      </small>
                    )}
                  </span>
                  {directory && !!folders.get(name)?.length && (
                    <small>{folders.get(name).length}</small>
                  )}
                </button>
                <button
                  className="more"
                  tabIndex={-1}
                  title={localize("Actions")}
                  onClick={(event) => showActions(entry, event.currentTarget)}
                >
                  <MoreHorizontal />
                </button>
              </>
            )}
          </div>
          {directory && open && (
            <div className="folder-children" role="group">
              {tree(name, depth + 1)}
            </div>
          )}
        </React.Fragment>
      );
    });
    if (!showCreateHere) {
      return items;
    }
    const createRow = renderCreateRow(
      depth,
      parent === "" && createAtMissingParent
        ? creating.parent + "/"
        : undefined,
    );
    return (
      <>
        {createRow}
        {items}
      </>
    );
  }
  const defaultNewNoteFolder =
    selectedFolder ||
    String(preferences.newFolder || "")
      .trim()
      .replace(/^\/+|\/+$/g, "");
  return (
    <div className="panel explorer">
      <div className="row explorer-header">
        <strong className="grow truncate" title={root}>
          <bdi>{root.split("/").pop()}</bdi>
        </strong>
        <button
          title={localize("New note")}
          onClick={() => startInlineCreate(defaultNewNoteFolder, false)}
        >
          <FilePlus2 />
        </button>
        <button
          title={localize("New folder")}
          onClick={() => startInlineCreate(selectedFolder, true)}
        >
          <FolderPlus />
        </button>
        <button
          title={t("Collapse all", "جمع کردن همه")}
          onClick={() => {
            setExpanded(new Set());
            setSelectedFolder("");
          }}
        >
          <ChevronsDownUp />
        </button>
      </div>
      <label className="filter-files">
        <Search />
        <input
          placeholder={t("Filter files", "فیلتر فایل‌ها")}
          dir="auto"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </label>
      <div
        className="file-tree"
        role="tree"
        aria-label={t("File tree", "درخت فایل‌ها")}
        ref={treeElement}
        data-drag-over={dropFolder === ""}
        {...dropHandlers("")}
        onClick={(event) => {
          if (!(event.target as HTMLElement).closest(".row.file")) {
            setSelectedFolder("");
          }
        }}
        onKeyDown={navigate}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) {
            setDropFolder(null);
          }
        }}
        onContextMenu={async (event) => {
          event.preventDefault();
          const choice = await chooseAction(
            { x: event.clientX, y: event.clientY },
            [
              { value: "New note", label: "New note" },
              { value: "New folder", label: "New folder" },
              {
                value: "Expand all",
                label: "Expand all",
                separatorBefore: true,
              },
              { value: "Collapse all", label: "Collapse all" },
              {
                value: "Show in folder",
                label: "Show in folder",
                separatorBefore: true,
              },
            ],
          );
          if (choice === "New note") {
            startInlineCreate("", false);
          } else if (choice === "New folder") {
            startInlineCreate("", true);
          } else if (choice === "Expand all") {
            setExpanded(
              new Set(
                snapshot.entries
                  .filter((entry) => entry.directory)
                  .map((entry) => entry.name),
              ),
            );
          } else if (choice === "Collapse all") {
            setExpanded(new Set());
            setSelectedFolder("");
          } else if (choice === "Show in folder") {
            api.file({ op: "reveal", name: "" }).catch(notify);
          }
        }}
      >
        {tree("", 0)}
        {fileQuery && !folders.size && (
          <p>{t("No matching files", "فایلی پیدا نشد")}</p>
        )}
        {!fileQuery && !creating && !folders.get("")?.length && (
          <button
            className="primary"
            onClick={() => startInlineCreate("", false)}
          >
            + {t("Create a note", "ایجاد یادداشت")}
          </button>
        )}
      </div>
    </div>
  );
}
