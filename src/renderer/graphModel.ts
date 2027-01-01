import type { SimulationNodeDatum } from "d3-force";
import type { Shell } from "./store";

export type Kind = "root" | "folder" | "note" | "file" | "tag";

export interface GraphNode extends SimulationNodeDatum {
  /** Note / file path, "dir:<folder>", "tag:<tag>", or "" for the vault. */
  id: string;
  label: string;
  kind: Kind;
  /** Top-level folder (or tag root), for the color. */
  group: string;
  degree: number;
  r: number;
  /** Folders: notes and files below it (shown on collapsed folders). */
  count: number;
  collapsed?: boolean;
  /** Folders: the folder note (`Folder/Folder.md` or `Folder/index.md`). */
  note?: string;
}

export interface GraphEdge {
  source: GraphNode;
  target: GraphNode;
  kind: "tree" | "link" | "tag";
}

export interface GraphOptions {
  folders: boolean;
  links: boolean;
  tags: boolean;
  files: boolean;
  orphans: boolean;
  labels: boolean;
  arrows: boolean;
  local: boolean;
  depth: number;
  colorBy: "folder" | "kind" | "none";
  nodeSize: number;
  linkDistance: number;
  repel: number;
  textFade: number;
  collapsed: string[];
}

export const graphDefaults: GraphOptions = {
  folders: true,
  links: true,
  tags: false,
  files: false,
  orphans: true,
  labels: true,
  arrows: false,
  local: false,
  depth: 2,
  colorBy: "folder",
  nodeSize: 1,
  linkDistance: 1,
  repel: 1,
  textFade: 1.2,
  collapsed: [],
};

/** The note that stands for a folder: `A/A.md`, `A/index.md` or `A/README.md`. */
function folderNote(dir: string, notes: Set<string>): string | undefined {
  const name = basename(dir);
  return [name, "index", "README", "_index"]
    .map((stem) => `${dir}/${stem}.md`)
    .find((path) => notes.has(path));
}

export interface GraphData {
  notes: string[];
  files: string[];
  links: [string, string][];
  tags: Record<string, string[]>;
}

export function buildGraph(
  data: GraphData,
  options: GraphOptions,
  active: string,
  vault: string,
) {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const collapsed = new Set(options.collapsed);
  const vaultName =
    basename(vault.replaceAll("\\", "/").replace(/\/$/, "")) || "Vault";
  const notes = data.notes;
  const noteSet = new Set(notes);
  const files = options.files ? data.files : [];

  const addNode = (id: string, label: string, kind: Kind, group: string) => {
    let n = nodes.get(id);
    if (!n) {
      n = { id, label, kind, group, degree: 0, r: 0, count: 0 };
      nodes.set(id, n);
    }
    return n;
  };
  const edge = (a: GraphNode, b: GraphNode, kind: GraphEdge["kind"]) => {
    if (a === b) {
      return;
    }
    const key = a.id < b.id ? `${a.id}\0${b.id}` : `${b.id}\0${a.id}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    edges.push({ source: a, target: b, kind });
  };
  const rootNode = addNode("", vaultName, "root", "");

  // What a path is drawn as: itself, or the nearest collapsed folder above it.
  const shownAs = new Map<string, GraphNode>();
  const folderNode = (dir: string): GraphNode => {
    if (!dir) {
      return rootNode;
    }
    const id = `dir:${dir}`;
    const existing = nodes.get(id);
    if (existing) {
      return existing;
    }
    const parent = folderNode(dirname(dir));
    // Inside a collapsed folder: the folder stands for everything in it.
    if (parent.kind === "folder" && parent.collapsed) {
      return parent;
    }
    const n = addNode(id, basename(dir), "folder", dir.split("/")[0]);
    n.collapsed = collapsed.has(dir);
    n.note = folderNote(dir, noteSet);
    edge(parent, n, "tree");
    return n;
  };
  const place = (p: string, kind: "note" | "file") => {
    const dir = dirname(p);
    const label =
      kind === "note" ? basename(p).replace(/\.md$/i, "") : basename(p);
    const group = dir ? p.split("/")[0] : "";
    if (options.folders) {
      const f = folderNode(dir);
      for (
        let x: GraphNode | undefined = f;
        x && x.kind === "folder";
        x = nodes.get(`dir:${dirname(x.id.slice(4))}`)
      ) {
        x.count++;
        if (!dirname(x.id.slice(4))) {
          break;
        }
      }
      if (f.kind === "folder" && f.collapsed) {
        shownAs.set(p, f);
        return;
      }
      const n = addNode(p, label, kind, group);
      shownAs.set(p, n);
      edge(f, n, "tree");
    } else {
      shownAs.set(p, addNode(p, label, kind, group));
    }
  };
  for (const p of notes) {
    place(p, "note");
  }
  for (const p of files) {
    place(p, "file");
  }

  if (options.links) {
    for (const [a, b] of data.links) {
      const s = shownAs.get(a);
      const t = shownAs.get(b);
      if (!s || !t) {
        continue;
      }
      // Attachments only when they are shown; links within a collapsed folder vanish.
      edge(s, t, "link");
    }
  }
  if (options.tags) {
    for (const [p, tags] of Object.entries(data.tags)) {
      const s = shownAs.get(p);
      if (!s) {
        continue;
      }
      for (const t of tags) {
        edge(
          s,
          addNode(
            `tag:${t.toLowerCase()}`,
            `#${t}`,
            "tag",
            `#${t.split("/")[0].toLowerCase()}`,
          ),
          "tag",
        );
      }
    }
  }

  let list = [...nodes.values()];
  let es = edges;
  // Local graph: what is within `depth` steps of the open note.
  if (options.local && active) {
    const start = shownAs.get(active);
    if (start) {
      const adj = new Map<GraphNode, GraphNode[]>();
      for (const e of es) {
        (adj.get(e.source) ?? adj.set(e.source, []).get(e.source)!).push(
          e.target,
        );
        (adj.get(e.target) ?? adj.set(e.target, []).get(e.target)!).push(
          e.source,
        );
      }
      const keep = new Set<GraphNode>([start]);
      let frontier = [start];
      for (let i = 0; i < options.depth; i++) {
        const next: GraphNode[] = [];
        for (const n of frontier) {
          for (const m of adj.get(n) ?? []) {
            if (!keep.has(m)) {
              keep.add(m);
              next.push(m);
            }
          }
        }
        frontier = next;
      }
      list = list.filter((n) => keep.has(n));
      es = es.filter((e) => keep.has(e.source) && keep.has(e.target));
    }
  }
  if (!options.orphans) {
    // Notes and files with no edge but their folder's.
    const linked = new Set<GraphNode>();
    for (const e of es) {
      if (e.kind !== "tree") {
        linked.add(e.source);
        linked.add(e.target);
      }
    }
    const drop = new Set(
      list.filter(
        (n) => (n.kind === "note" || n.kind === "file") && !linked.has(n),
      ),
    );
    list = list.filter((n) => !drop.has(n));
    es = es.filter((e) => !drop.has(e.source) && !drop.has(e.target));
  }
  // Degrees within what is shown.
  for (const e of es) {
    e.source.degree++;
    e.target.degree++;
  }
  for (const node of list) {
    node.r = radius(node) * options.nodeSize;
  }
  return { nodes: list, edges: es };
}

function radius(node: GraphNode) {
  switch (node.kind) {
    case "root":
      return 11;
    case "folder":
      return (
        6 +
        Math.min(7, Math.sqrt(node.collapsed ? node.count : node.degree) * 1.2)
      );
    case "tag":
      return 4 + Math.min(5, Math.sqrt(node.degree));
    case "file":
      return 2.8;
    case "note":
      return 3.2 + Math.min(4, Math.sqrt(node.degree) * 0.8);
  }
}

function basename(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

function dirname(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

export function graphData(
  snapshot: Shell["snapshot"],
  excluded: (path: string) => boolean,
): GraphData {
  const notes: string[] = [];
  const files: string[] = [];
  const tags: GraphData["tags"] = Object.create(null);
  for (const entry of snapshot.entries) {
    if (
      entry.directory ||
      excluded(entry.name) ||
      /(^|\/)\.[^/]+\//.test(entry.name)
    ) {
      continue;
    }
    if (/\.md$/i.test(entry.name)) {
      notes.push(entry.name);
      if (entry.tags?.length) {
        tags[entry.name] = entry.tags;
      }
    } else if (
      /\.(png|jpe?g|gif|svg|webp|bmp|avif|ico|pdf)$/i.test(entry.name)
    ) {
      files.push(entry.name);
    }
  }
  // Spark resolves links and embeds in the index. The graph only draws edges
  // with two visible vault targets.
  const links: GraphData["links"] = snapshot.edges
    .filter(({ type }) => type === "link" || type === "embed")
    .map(({ from, to }) => [from, to]);
  return { notes, files, tags, links };
}
