import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  FolderPlus,
  Folder,
  Bookmark,
  Search,
  CircleHelp,
  Replace,
  FileText,
  X,
} from "lucide-react";
import { chooseAction } from "./menu";
import {
  useShell,
  get,
  refresh,
  ask,
  api,
  t,
  openNote,
  follow,
  panels,
  exclusions,
  flushAll,
  excluded,
  settings,
  revealInFiles,
  notify,
  active,
} from "./store";
import { bookmark } from "../editor/Editor";
import { renameTagInSource, tagMatches } from "../core/vaultSearch.js";
import { ReplacePanel, savePreviewedChanges } from "./ReplacePanel";
import { asset } from "../core/render";
import { blocks } from "../core/markdown.js";
import {
  fileDragType,
  moveBookmarkGroup,
  type BookmarkLayout,
} from "./bookmarkLayout";

const emptySearch = { query: "", filter: "", regex: false };
function readSearch(mark: string) {
  if (mark.startsWith("search-v2:")) {
    try {
      const options = JSON.parse(mark.slice(10));
      if (
        typeof options?.query === "string" &&
        typeof options.filter === "string" &&
        typeof options.regex === "boolean"
      ) {
        return options;
      }
    } catch {
      return null;
    }
  }
  if (mark.startsWith("search:")) {
    return { ...emptySearch, query: mark.slice(7) };
  }
  return null;
}
function bookmarkLabel(mark: string) {
  const search = readSearch(mark);
  if (!search) {
    return mark;
  }
  return [
    t("Search", "جستجو"),
    search.query,
    search.regex && ".*",
    search.filter,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function SearchPanel() {
  const {
    snapshot,
    preferences,
    replaceInVault,
    search = emptySearch,
  } = useShell();
  const [help, setHelp] = useState(false);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const { query, filter, regex } = search;
  const [result, setResult] = useState<{
    hits: { name: string; line: string; offset: number; number: number }[];
    truncated: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  function change(patch: Partial<typeof emptySearch>) {
    refresh({ search: { ...search, ...patch } });
  }
  useEffect(() => {
    let valid = true;
    setResult(null);
    setError("");
    if (!query.trim() || replaceInVault) {
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const result = await api.search({
          query,
          regex,
          filter,
          exclusions: exclusions(),
        });
        if (valid) {
          setResult(result);
        }
      } catch (reason) {
        if (valid) {
          setError(String(reason));
        }
      }
    }, 200);
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [
    query,
    filter,
    regex,
    snapshot,
    preferences.excludedFolders,
    replaceInVault,
  ]);
  let status = t("Searching…", "در حال جست‌وجو…");
  if (result?.truncated) {
    status = t(
      "Showing the first 500 results",
      "۵۰۰ نتیجهٔ اول نمایش داده شده است",
    );
  } else if (result) {
    status = result.hits.length
      ? t("Results", "تعداد نتایج") + " · " + result.hits.length
      : t("No results", "نتیجه‌ای پیدا نشد");
  }
  const groups = Map.groupBy(result?.hits ?? [], (hit) => hit.name);
  return (
    <div className="panel search-pane">
      <div className="row search-controls">
        {!replaceInVault && (
          <div className="row search-query">
            <Search aria-hidden="true" />
            <input
              className="grow search-input"
              data-search-entry
              autoFocus
              dir="auto"
              aria-label={t("Find in vault", "جستجو در پوشه")}
              placeholder={t("Find in vault", "جستجو در پوشه")}
              value={query}
              onChange={(event) => change({ query: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  change({ query: "" });
                }
              }}
            />
            {query && (
              <button
                title={t("Clear", "پاک کردن")}
                onClick={() => change({ query: "" })}
              >
                <X />
              </button>
            )}
          </div>
        )}
        <div className="row search-actions">
          {!replaceInVault && (
            <button
              title={t("Search syntax", "راهنمای جست‌وجو")}
              aria-pressed={help}
              onClick={() => setHelp(!help)}
            >
              <CircleHelp />
            </button>
          )}
          <button
            title={t("Replace in vault", "جایگزینی در مخزن")}
            aria-pressed={!!replaceInVault}
            onClick={() => refresh({ replaceInVault: !replaceInVault })}
          >
            <Replace />
          </button>
        </div>
      </div>
      {help && !replaceInVault && (
        <div className="search-help">
          <p>
            {t(
              "All terms must match. Quote phrases and use a minus to exclude terms.",
              "همهٔ عبارت‌ها باید مطابق باشند. عبارت را داخل گیومه بگذارید و برای حذف از علامت منفی استفاده کنید.",
            )}
          </p>
          <code dir="ltr">
            "budget meeting" -draft
            <br />
            tag:work -path:Archive
            <br />
            file:report prop:status=done
            <br />
            type:todo /urgent/i
          </code>
        </div>
      )}
      {replaceInVault ? (
        <ReplacePanel initialQuery={query} />
      ) : (
        <>
          <div className="row search-filter-row">
            <input
              className="grow"
              placeholder={t("Path / .md", "مسیر / .md")}
              dir="auto"
              value={filter}
              onChange={(event) => change({ filter: event.target.value })}
            />
            <button
              aria-pressed={regex}
              title={t("Regular expression", "عبارت منظم")}
              onClick={() => change({ regex: !regex })}
            >
              .*
            </button>
            <button
              disabled={!query.trim() || !!error}
              title={t("Save search", "نشانک کردن جست‌وجو")}
              onClick={() =>
                bookmark(
                  "search-v2:" + JSON.stringify({ query, filter, regex }),
                ).catch(notify)
              }
            >
              <Bookmark />
            </button>
          </div>
          {error && (
            <p className="search-status" role="alert">
              {error}
            </p>
          )}
          {query.trim() && !error && (
            <p className="search-status" role="status">
              {status}
            </p>
          )}
          {[...groups].map(([name, hits]) => (
            <section key={name} className="search-group">
              <div className="row">
                <button
                  aria-expanded={!collapsed.has(name)}
                  title={t("Toggle matches", "باز یا بسته کردن نتایج")}
                  onClick={() =>
                    setCollapsed((previous) => {
                      const next = new Set(previous);
                      if (!next.delete(name)) {
                        next.add(name);
                      }
                      return next;
                    })
                  }
                >
                  <ChevronRight className="caret" />
                </button>
                <button
                  className="grow truncate"
                  title={name}
                  onClick={() => openNote(name).catch(notify)}
                >
                  <bdi>{name}</bdi>
                </button>
                {hits[0].number > 0 && <small>{hits.length}</small>}
              </div>
              {!collapsed.has(name) &&
                hits
                  .filter((hit) => hit.number > 0)
                  .map((hit) => (
                    <button
                      className="result"
                      key={hit.offset}
                      onClick={() => openNote(name, hit.offset).catch(notify)}
                    >
                      <small>{hit.number}</small>
                      <span dir="auto">{hit.line}</span>
                    </button>
                  ))}
            </section>
          ))}
        </>
      )}
    </div>
  );
}

type TagBranch = {
  path: string;
  count: number;
  children: Map<string, TagBranch>;
};

async function renameTag(tag: string) {
  const root = get().root;
  const replacement = (await ask(t("Rename tag", "تغییر نام برچسب"), tag))
    ?.trim()
    .replace(/^#/, "");
  if (!replacement || replacement === tag) {
    return;
  }
  if (!/^[\p{L}\p{N}_/-]+$/u.test(replacement) || !/\p{L}/u.test(replacement)) {
    notify(t("Enter a valid tag.", "برچسب معتبر وارد کنید."));
    return;
  }
  await flushAll();
  if (get().root !== root || get().switching) {
    return;
  }
  const changes = [];
  for (const entry of get().snapshot.entries) {
    if (excluded(entry.name) || !tagMatches(entry.tags ?? [], tag)) {
      continue;
    }
    const note = await api.note(entry.name);
    if (note.vault !== root || get().root !== root) {
      return;
    }
    if (note.text !== null) {
      const text = renameTagInSource(note.text, tag, replacement);
      if (text !== note.text) {
        changes.push({ ...note, text });
      }
    }
  }
  const confirm = t("Rename tag", "تغییر نام برچسب");
  if (!changes.length) {
    return;
  }
  const title = t("Rename tag in notes", "تغییر نام برچسب در یادداشت‌ها");
  if (
    (await ask(title + " (" + changes.length + ")", "", [
      confirm,
      t("Cancel", "انصراف"),
    ])) !== confirm
  ) {
    return;
  }
  const failed = await savePreviewedChanges(changes);
  if (failed.length) {
    notify(
      t("Could not update ", "به‌روزرسانی انجام نشد برای ") + failed.join(", "),
    );
  }
}

export function TagsPanel() {
  const { snapshot, preferences } = useShell();
  const tags = useMemo(() => {
    const branches = new Map<string, TagBranch>();
    for (const entry of snapshot.entries) {
      if (excluded(entry.name)) {
        continue;
      }
      const visited = new Set<string>();
      for (const tag of entry.tags ?? []) {
        let siblings = branches;
        let path = "";
        for (const part of tag.split("/").filter(Boolean)) {
          path = path ? path + "/" + part : part;
          if (!siblings.has(part)) {
            siblings.set(part, { path, count: 0, children: new Map() });
          }
          const branch = siblings.get(part);
          if (!visited.has(path)) {
            branch.count++;
            visited.add(path);
          }
          siblings = branch.children;
        }
      }
    }
    return branches;
  }, [snapshot, preferences.excludedFolders]);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  function tagRows(branches: Map<string, TagBranch>, depth: number) {
    return [...branches.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, branch]) => (
        <React.Fragment key={branch.path}>
          <div
            className="row tag-row"
            style={{ paddingInlineStart: depth * 14 }}
            onContextMenu={async (event) => {
              event.preventDefault();
              const rename = t("Rename tag", "تغییر نام برچسب");
              const mark = t("Bookmark", "نشانک");
              const choice = await chooseAction(
                { x: event.clientX, y: event.clientY },
                [rename, mark],
                true,
              );
              if (choice === rename) {
                renameTag(branch.path).catch(notify);
              } else if (choice === mark) {
                bookmark("search:tag:" + branch.path).catch(notify);
              }
            }}
          >
            <span className="tag-caret-slot">
              {branch.children.size > 0 && (
                <button
                  title={t("Toggle subtags", "باز یا بسته کردن زیربرچسب‌ها")}
                  aria-expanded={!collapsed.has(branch.path)}
                  onClick={() =>
                    setCollapsed((previous) => {
                      const next = new Set(previous);
                      if (!next.delete(branch.path)) {
                        next.add(branch.path);
                      }
                      return next;
                    })
                  }
                >
                  <ChevronRight className="caret" />
                </button>
              )}
            </span>
            <button
              className="grow truncate"
              title={"#" + branch.path}
              onClick={() => {
                refresh({
                  search: { ...emptySearch, query: "tag:" + branch.path },
                  replaceInVault: false,
                });
                panels.open("Search");
              }}
            >
              <bdi>#{label}</bdi>
            </button>
            <small>{branch.count}</small>
          </div>
          {!collapsed.has(branch.path) && tagRows(branch.children, depth + 1)}
        </React.Fragment>
      ));
  }
  return (
    <div className="panel">
      {tags.size ? (
        tagRows(tags, 0)
      ) : (
        <p className="panel-empty">{t("No tags", "برچسبی نیست")}</p>
      )}
    </div>
  );
}
const bookmarkDragType = "application/x-spark-bookmark";
const bookmarkGroupDragType = "application/x-spark-bookmark-group";

export function BookmarksPanel() {
  const { id, preferences, snapshot } = useShell();
  const key = "marks-" + id;
  const layoutKey = "bookmark-layout-" + id;
  const marks: string[] = preferences[key] ?? [];
  const layout: BookmarkLayout = preferences[layoutKey] ?? {
    groups: [],
    items: [],
  };
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [dropTarget, setDropTarget] = useState<string>(null);
  const metadata = new Map(layout.items.map((item) => [item.mark, item]));
  function save(next: BookmarkLayout, order = marks) {
    if (get().id === id) {
      settings({ [key]: order, [layoutKey]: next }).catch(notify);
    }
  }
  async function addGroup() {
    const label = (
      await ask(t("New bookmark group", "گروه تازهٔ نشانک"))
    )?.trim();
    if (label) {
      save({
        ...layout,
        groups: [...layout.groups, { id: crypto.randomUUID(), label }],
      });
    }
  }
  async function open(mark: string) {
    const search = readSearch(mark);
    if (search) {
      refresh({ search, replaceInVault: false });
      panels.open("Search");
      return;
    }
    const entry = snapshot.entries.find((candidate) => candidate.name === mark);
    if (entry?.directory) {
      revealInFiles(mark);
    } else if (entry) {
      await openNote(mark);
    } else {
      await follow(mark);
    }
  }
  function drop(event: React.DragEvent, group?: string, before?: string) {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    const draggedGroup = event.dataTransfer.getData(bookmarkGroupDragType);
    if (draggedGroup) {
      const groups = moveBookmarkGroup(layout.groups, draggedGroup, group);
      if (groups !== layout.groups) {
        save({ ...layout, groups });
      }
      return;
    }
    const existing = event.dataTransfer.getData(bookmarkDragType);
    const file = event.dataTransfer.getData(fileDragType);
    const mark = existing || file;
    if (
      !mark ||
      mark === before ||
      (existing
        ? !marks.includes(existing)
        : !snapshot.entries.some((entry) => entry.name === file))
    ) {
      return;
    }
    const items = layout.items.filter((item) => item.mark !== mark);
    items.push({ ...metadata.get(mark), mark, group });
    const order = marks.filter((item) => item !== mark);
    const index = before ? order.indexOf(before) : order.length;
    order.splice(index, 0, mark);
    save({ ...layout, items }, order);
  }
  function dragOver(event: React.DragEvent, target: string) {
    const types = event.dataTransfer.types;
    if (
      !types.includes(fileDragType) &&
      !types.includes(bookmarkDragType) &&
      !types.includes(bookmarkGroupDragType)
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = types.includes(fileDragType)
      ? "copy"
      : "move";
    setDropTarget(target);
  }
  function groupRows(group?: string) {
    return marks
      .filter((mark) => {
        const groupId = metadata.get(mark)?.group;
        if (!group && !layout.groups.some(({ id }) => id === groupId)) {
          return true;
        }
        return groupId === group;
      })
      .map((mark) => {
        const item = metadata.get(mark);
        const label = item?.label || bookmarkLabel(mark);
        return (
          <div
            className="row bookmark-row"
            key={mark}
            data-drag-over={dropTarget === mark}
            onDragOver={(event) => dragOver(event, mark)}
            onDrop={(event) => drop(event, group, mark)}
            onContextMenu={async (event) => {
              event.preventDefault();
              const rename = t("Rename", "تغییر نام");
              const remove = t("Remove bookmark", "حذف نشانک");
              const choice = await chooseAction(
                { x: event.clientX, y: event.clientY },
                [
                  { value: rename, label: rename, literal: true },
                  {
                    value: remove,
                    label: remove,
                    literal: true,
                    separatorBefore: true,
                    danger: true,
                  },
                ],
              );
              if (choice === rename) {
                const next = (await ask(rename, label))?.trim();
                if (next) {
                  save({
                    ...layout,
                    items: [
                      ...layout.items.filter((record) => record.mark !== mark),
                      { ...item, mark, label: next },
                    ],
                  });
                }
              } else if (choice === remove) {
                save(
                  {
                    ...layout,
                    items: layout.items.filter(
                      (record) => record.mark !== mark,
                    ),
                  },
                  marks.filter((value) => value !== mark),
                );
              }
            }}
          >
            <button
              className="grow truncate"
              title={mark}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData(bookmarkDragType, mark);
              }}
              onDragEnd={() => setDropTarget(null)}
              onClick={() => open(mark).catch(notify)}
            >
              <bdi>{label}</bdi>
            </button>
          </div>
        );
      });
  }
  function groupTree(parent?: string) {
    return layout.groups
      .filter((group) => {
        if (
          !parent &&
          !layout.groups.some((item) => item.id === group.parent)
        ) {
          return true;
        }
        return group.parent === parent;
      })
      .map((group) => (
        <section key={group.id}>
          <div
            className="row bookmark-row"
            data-drag-over={dropTarget === group.id}
            onDragOver={(event) => dragOver(event, group.id)}
            onDrop={(event) => drop(event, group.id)}
            onContextMenu={async (event) => {
              event.preventDefault();
              const rename = t("Rename", "تغییر نام");
              const remove = t("Remove group", "حذف گروه");
              const choice = await chooseAction(
                { x: event.clientX, y: event.clientY },
                [
                  { value: rename, label: rename, literal: true },
                  {
                    value: remove,
                    label: remove,
                    literal: true,
                    separatorBefore: true,
                    danger: true,
                  },
                ],
              );
              if (choice === rename) {
                const label = (await ask(rename, group.label))?.trim();
                if (label) {
                  save({
                    ...layout,
                    groups: layout.groups.map((item) =>
                      item === group ? { ...item, label } : item,
                    ),
                  });
                }
              } else if (choice === remove) {
                save({
                  groups: layout.groups
                    .filter((item) => item !== group)
                    .map((item) =>
                      item.parent === group.id
                        ? { ...item, parent: group.parent }
                        : item,
                    ),
                  items: layout.items.map((item) =>
                    item.group === group.id
                      ? { ...item, group: group.parent }
                      : item,
                  ),
                });
              }
            }}
          >
            <button
              className="grow truncate"
              aria-expanded={!collapsed.has(group.id)}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData(bookmarkGroupDragType, group.id);
              }}
              onDragEnd={() => setDropTarget(null)}
              onClick={() =>
                setCollapsed((previous) => {
                  const next = new Set(previous);
                  if (!next.delete(group.id)) {
                    next.add(group.id);
                  }
                  return next;
                })
              }
            >
              <ChevronRight className="caret" />
              <Folder />
              <bdi>{group.label}</bdi>
            </button>
          </div>
          {!collapsed.has(group.id) && (
            <div className="bookmark-children">
              {groupTree(group.id)}
              {groupRows(group.id)}
            </div>
          )}
        </section>
      ));
  }
  return (
    <div
      className="panel bookmark-pane"
      data-drag-over={dropTarget === ""}
      onDragOver={(event) => dragOver(event, "")}
      onDrop={(event) => drop(event)}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setDropTarget(null);
        }
      }}
    >
      <div className="row bookmark-toolbar">
        <small>
          {marks.length > 0
            ? marks.length + " " + t("items", "مورد")
            : t("Saved items", "موارد نشان‌شده")}
        </small>
        <button
          title={t("New bookmark group", "گروه تازهٔ نشانک")}
          onClick={addGroup}
        >
          <FolderPlus />
        </button>
      </div>
      {groupTree()}
      {groupRows()}
      {!marks.length && !layout.groups.length && (
        <p className="panel-empty">{t("No bookmarks", "نشانکی نیست")}</p>
      )}
    </div>
  );
}

export function LinksPanel({ kind }: { kind: string }) {
  const { snapshot, active: name } = useShell();
  const note = active();
  if (!note) {
    return (
      <div className="empty">{t("Open a note", "یک یادداشت باز کنید")}</div>
    );
  }
  if (kind === "Outline") {
    const headings = blocks(note.text).filter(
      (item) => item.type === "heading",
    );
    return (
      <div className="panel outline-list">
        {headings.length ? (
          headings.map((item) => {
            const match = /^(#+)\s+(.*)$/.exec(item.body);
            const level = match ? match[1].length : 1;
            const title = match ? match[2] : item.body;
            return (
              <div
                key={item.from}
                className="row outline-row"
                style={{ paddingInlineStart: (level - 1) * 14 }}
              >
                <button
                  className="grow truncate"
                  title={title}
                  onClick={() => openNote(name, item.from, "outline")}
                >
                  <bdi>{title}</bdi>
                </button>
                <button
                  className="outline-mark"
                  title={t("Bookmark heading", "نشانک کردن سرفصل")}
                  onClick={() => bookmark(name + "#" + title)}
                >
                  <Bookmark />
                </button>
              </div>
            );
          })
        ) : (
          <p className="panel-empty">
            {t("No headings in this note", "این یادداشت سرفصلی ندارد")}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="panel links-panel">
      {(
        [
          ["Incoming", t("Incoming", "پیوندهای ورودی")],
          ["Outgoing", t("Outgoing", "پیوندهای خروجی")],
        ] as const
      ).map(([key, heading]) => {
        const edges = snapshot.edges.filter(
          (edge) =>
            edge.type !== "folder" &&
            (key === "Incoming" ? edge.to : edge.from) === name,
        );
        return (
          <section key={key} className="links-section">
            <h4>
              <span>{heading}</span>
              <small>{edges.length}</small>
            </h4>
            {edges.length ? (
              edges.map((edge, index) => {
                const path = key === "Incoming" ? edge.from : edge.to;
                return (
                  <button
                    className="links-item"
                    key={index}
                    title={path}
                    onClick={() => follow(path)}
                  >
                    <FileText aria-hidden="true" />
                    <span className="grow truncate">
                      <bdi>{path.replace(/\.md$/i, "")}</bdi>
                    </span>
                  </button>
                );
              })
            ) : (
              <p className="panel-empty">
                {key === "Incoming"
                  ? t("No incoming links", "پیوند ورودی وجود ندارد")
                  : t("No outgoing links", "پیوند خروجی وجود ندارد")}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
const PdfReader = React.lazy(() => import("./PdfReader"));

export function AssetPanel({ name }: { name: string }) {
  const [src, setSrc] = useState("");
  const pdf = /\.pdf$/i.test(name);
  const image = /\.(png|jpe?g|gif|webp|svg)$/i.test(name);
  useEffect(() => {
    let current = true;
    if (image) {
      asset(name)
        .then((url) => {
          if (current) {
            setSrc(url);
          }
        })
        .catch(notify);
    }
    return () => {
      current = false;
    };
  }, [name, image]);
  if (pdf) {
    return <PdfReader key={name} name={name} />;
  }
  return (
    <div className="panel">
      <button onClick={() => api.file({ op: "reveal", name })}>
        {t("Show in folder", "نمایش در پوشه")}
      </button>
      {!image && (
        <p>
          {t(
            "Preview unavailable for this file type.",
            "پیش‌نمایش این نوع فایل در دسترس نیست.",
          )}
        </p>
      )}
      {image && src && (
        <img alt={name} style={{ maxWidth: "100%" }} src={src} />
      )}
    </div>
  );
}
