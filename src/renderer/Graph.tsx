import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Maximize2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Waypoints,
  X,
} from "lucide-react";
import { mountGraph } from "./canvasGraph";
import {
  graphData,
  graphDefaults,
  type GraphNode,
  type GraphOptions,
} from "./graphModel";
import { graphLabel } from "./graphLabels";
import { chooseAction } from "./menu";
import {
  excluded,
  get,
  notify,
  openNote,
  panels,
  revealInFiles,
  settings,
  useShell,
} from "./store";
import "./graph.css";

const closeGraph = () => panels.close("Graph");

function readCollapsed(key: string): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(saved)) {
      return saved.filter((path) => typeof path === "string");
    }
  } catch {
    // Folding is still available when local storage cannot be read.
  }
  return [];
}

type ToggleKey =
  | "folders"
  | "links"
  | "tags"
  | "files"
  | "orphans"
  | "labels"
  | "arrows"
  | "local";
type SliderKey = "nodeSize" | "linkDistance" | "repel" | "textFade" | "depth";

export function GraphPanel() {
  const { snapshot, preferences, active, root } = useShell();
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const engine = useRef<ReturnType<typeof mountGraph>>(null);
  const [query, setQuery] = useState("");
  const [counts, setCounts] = useState({ notes: 0, folders: 0, edges: 0 });
  const [panel, setPanel] = useState(false);
  const collapseKey = "spark.graph.collapsed." + root;
  const [collapsed, setCollapsed] = useState(() => readCollapsed(collapseKey));
  const data = useMemo(
    () => graphData(snapshot, excluded),
    [snapshot, preferences.excludedFolders],
  );
  const saved = preferences.graph;
  const options: GraphOptions = {
    ...graphDefaults,
    ...saved,
    depth: saved?.depth || graphDefaults.depth,
    local: saved?.local ?? Boolean(saved?.depth),
    collapsed,
  };
  const current = useRef({ data, options });
  current.current = { data, options };
  const reducedMotion = useRef(
    window.matchMedia("(prefers-reduced-motion: reduce)"),
  );
  const darkTheme = useRef(window.matchMedia("(prefers-color-scheme: dark)"));

  useEffect(() => {
    try {
      localStorage.setItem(collapseKey, JSON.stringify(collapsed));
    } catch {
      // The current graph retains its folder state in memory.
    }
  }, [collapseKey, collapsed]);

  function setOption<K extends keyof GraphOptions>(
    key: K,
    value: GraphOptions[K],
  ) {
    return settings({
      graph: { ...get().preferences.graph, [key]: value },
    }).catch(notify);
  }

  function updateFolder(node: GraphNode) {
    const path = node.id.slice(4);
    setCollapsed((previous) => {
      if (previous.includes(path)) {
        return previous.filter((item) => item !== path);
      }
      return [...previous, path];
    });
  }

  function collapseAll() {
    const { data, options } = current.current;
    const paths = options.files ? data.notes.concat(data.files) : data.notes;
    setCollapsed([
      ...new Set(
        paths
          .filter((path) => path.includes("/"))
          .map((path) => path.split("/")[0]),
      ),
    ]);
  }

  async function open(path: string) {
    closeGraph();
    await openNote(path);
  }

  function activate(node: GraphNode, event: MouseEvent) {
    if (node.kind === "folder") {
      if ((event.ctrlKey || event.metaKey) && node.note) {
        open(node.note).catch(notify);
      } else {
        updateFolder(node);
      }
    } else if (node.kind === "tag") {
      setQuery(node.label.slice(1));
    } else if (node.id) {
      open(node.id).catch(notify);
    }
  }

  async function showMenu(node: GraphNode | null, event: MouseEvent) {
    const actions = new Map<string, () => void | Promise<void>>();
    function add(label: string, run: () => void | Promise<void>) {
      actions.set(label, run);
    }
    function reveal(path: string) {
      closeGraph();
      revealInFiles(path);
    }
    if (!node) {
      add("Fit to screen", () => engine.current?.fit());
      add("Collapse all folders", collapseAll);
      add("Expand all folders", () => setCollapsed([]));
    } else if (node.kind === "folder") {
      const path = node.id.slice(4);
      add(node.collapsed ? "Expand folder" : "Collapse folder", () =>
        updateFolder(node),
      );
      if (node.note) {
        add("Open folder note", () => open(node.note));
      }
      add("Reveal in file tree", () => reveal(path));
      add("Show only this folder", () => setQuery(path + "/"));
    } else if (node.kind === "note" || node.kind === "file") {
      add("Open", () => open(node.id));
      if (node.kind === "note") {
        add("Local graph of this note", async () => {
          await openNote(node.id);
          if (get().root === root && get().active === node.id) {
            await setOption("local", true);
            if (get().root === root && get().active === node.id) {
              panels.open("Graph");
            }
          }
        });
      }
      add("Reveal in file tree", () => reveal(node.id));
    }
    if (!actions.size) {
      return;
    }
    const choice = await chooseAction(
      { x: event.clientX, y: event.clientY },
      [...actions.keys()].map((value) => ({
        value,
        label: graphLabel(value),
        literal: true,
      })),
    );
    if (engine.current) {
      await actions.get(choice)?.();
    }
  }

  useEffect(() => {
    const graph = mountGraph(canvas.current, wrap.current, setCounts, {
      activate,
      menu: (node, event) => showMenu(node, event).catch(notify),
    });
    engine.current = graph;
    return () => {
      graph.destroy();
      engine.current = null;
    };
  }, [root]);

  // Restart the simulation only for structural and physics options.
  const structure = JSON.stringify([
    options.folders,
    options.links,
    options.tags,
    options.files,
    options.orphans,
    options.local,
    options.depth,
    options.nodeSize,
    options.linkDistance,
    options.repel,
    collapsed,
  ]);
  const center = options.local ? active : "";
  useEffect(() => {
    engine.current?.rebuild(data, current.current.options, center, root);
  }, [data, structure, center, root]);

  useEffect(() => {
    const motion = reducedMotion.current;
    const theme = darkTheme.current;
    const update = () =>
      engine.current?.update(
        current.current.options,
        active,
        query,
        motion.matches || preferences.animations === false,
      );
    update();
    motion.addEventListener("change", update);
    theme.addEventListener("change", update);
    return () => {
      motion.removeEventListener("change", update);
      theme.removeEventListener("change", update);
    };
  }, [active, query, preferences, collapsed, root]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        get().dialog ||
        (event.target as HTMLElement)?.closest?.(
          "input:not([type=checkbox]):not([type=range]), [role=menu]",
        )
      ) {
        return;
      }
      if (panel) {
        setPanel(false);
      } else {
        closeGraph();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);

  function toggle(key: ToggleKey, label: string, hint?: string) {
    return (
      <label className="graph-toggle" title={hint && graphLabel(hint)}>
        <input
          type="checkbox"
          checked={options[key]}
          onChange={(event) => setOption(key, event.currentTarget.checked)}
        />
        {graphLabel(label)}
      </label>
    );
  }

  function slider(
    key: SliderKey,
    label: string,
    min: number,
    max: number,
    step: number,
  ) {
    return (
      <label className="graph-slider">
        <span>
          {graphLabel(label)} <b>{options[key]}</b>
        </span>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={options[key]}
          onChange={(event) =>
            setOption(key, Number(event.currentTarget.value))
          }
        />
      </label>
    );
  }

  function reset() {
    setCollapsed([]);
    settings({ graph: {} }).catch(notify);
  }

  return (
    <div className="graph-view">
      <div className="graph-bar">
        <span className="graph-title">
          <Waypoints size={16} /> {graphLabel("Graph")}
          <small>
            {graphLabel(
              "{notes} notes · {folders} folders · {edges} connections",
            )
              .replace("{notes}", String(counts.notes))
              .replace("{folders}", String(counts.folders))
              .replace("{edges}", String(counts.edges))}
          </small>
        </span>
        <div className="spacer" />
        <label className="graph-search">
          <Search size={14} />
          <input
            aria-label={graphLabel("Filter…")}
            placeholder={graphLabel("Filter…")}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            dir="auto"
          />
        </label>
        {toggle("local", "Local", "Only what is near the open note")}
        {toggle("links", "Links", "[[links]] between notes (dashed)")}
        {toggle("labels", "Labels")}
        <button
          className="icon-btn"
          aria-pressed={panel}
          title={graphLabel("Graph options")}
          onClick={() => setPanel(!panel)}
        >
          <SlidersHorizontal size={15} />
        </button>
        <button
          className="icon-btn"
          title={graphLabel("Fit to screen")}
          onClick={() => engine.current?.fit()}
        >
          <Maximize2 size={15} />
        </button>
        <button
          className="icon-btn"
          title={graphLabel("Close graph (Esc)")}
          onClick={closeGraph}
        >
          <X size={16} />
        </button>
      </div>
      <div className="graph-canvas" ref={wrap}>
        <canvas ref={canvas} aria-label={graphLabel("Graph")} />
        {!counts.notes && !counts.folders && (
          <div className="graph-empty">
            {graphLabel(
              options.local
                ? "Open a note to see its local graph"
                : "No notes in this vault yet",
            )}
          </div>
        )}
        {panel && (
          <div className="graph-panel">
            <h4>{graphLabel("Show")}</h4>
            {toggle(
              "folders",
              "Folders",
              "Each folder is a node linked to what is inside it",
            )}
            {toggle("links", "Note links")}
            {toggle("tags", "Tags")}
            {toggle("files", "Attachments (images, PDFs)")}
            {toggle("orphans", "Notes without links")}
            {toggle("arrows", "Link arrows")}
            {toggle("labels", "Labels")}
            <h4>{graphLabel("Local graph")}</h4>
            {toggle("local", "Only around the open note")}
            {slider("depth", "Depth", 1, 5, 1)}
            <h4>{graphLabel("Color by")}</h4>
            <div className="segmented small">
              {(
                [
                  ["folder", "Folder"],
                  ["kind", "Type"],
                  ["none", "None"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={options.colorBy === value}
                  onClick={() => setOption("colorBy", value)}
                >
                  {graphLabel(label)}
                </button>
              ))}
            </div>
            <h4>{graphLabel("Folders")}</h4>
            <div className="row">
              <button className="small" onClick={collapseAll}>
                <ChevronsDownUp size={13} /> {graphLabel("Collapse all")}
              </button>
              <button className="small" onClick={() => setCollapsed([])}>
                <ChevronsUpDown size={13} /> {graphLabel("Expand all")}
              </button>
            </div>
            <h4>{graphLabel("Display")}</h4>
            {slider("nodeSize", "Node size", 0.5, 2.5, 0.1)}
            {slider("linkDistance", "Link distance", 0.4, 3, 0.1)}
            {slider("repel", "Repel force", 0.2, 4, 0.1)}
            {slider("textFade", "Note labels from zoom", 0.3, 3, 0.1)}
            <button className="small" onClick={reset}>
              <RotateCcw size={13} /> {graphLabel("Reset options")}
            </button>
          </div>
        )}
        <div className="graph-legend">
          {options.folders && (
            <span>
              <i className="dot folder" />{" "}
              {graphLabel("Folder — click to collapse")}
            </span>
          )}
          <span>
            <i className="dot" /> {graphLabel("Note")}
          </span>
          {options.links && (
            <span>
              <i className="line dashed" /> {graphLabel("Link")}
            </span>
          )}
          {options.tags && (
            <span>
              <i className="dot tag" /> {graphLabel("Tag")}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
