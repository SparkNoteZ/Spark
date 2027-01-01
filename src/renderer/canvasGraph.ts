import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
} from "d3-force";
import type { Simulation } from "d3-force";
import {
  buildGraph,
  type GraphData,
  type GraphEdge,
  type GraphNode,
  type GraphOptions,
  type Kind,
} from "./graphModel";

// Distinct, theme-friendly hues per top-level folder.
const HUES = [262, 200, 330, 150, 28, 180, 300, 95, 0, 225, 50, 125];
const KIND_HUE: Record<Kind, number> = {
  root: 262,
  folder: 35,
  note: 215,
  file: 150,
  tag: 320,
};

export function mountGraph(
  canvas: HTMLCanvasElement,
  wrap: HTMLDivElement,
  onCounts: (counts: { notes: number; folders: number; edges: number }) => void,
  handlers: {
    activate: (node: GraphNode, event: MouseEvent) => void;
    menu: (node: GraphNode | null, event: MouseEvent) => void;
  },
) {
  let options: GraphOptions;
  let active = "";
  let query = "";
  let dark = false;
  let reducedMotion = false;
  let fitted = false;
  let nodes: GraphNode[] = [];
  let edges: GraphEdge[] = [];
  let sim: Simulation<GraphNode, GraphEdge> | null = null;
  let view = { x: 0, y: 0, k: 1 };
  let hover: GraphNode | null = null;
  let neighbors = new Set<GraphNode>();
  let groupHue = new Map<string, number>();
  let frame = 0;

  const colors = () => {
    const cs = getComputedStyle(wrap);
    const v = (n: string) => cs.getPropertyValue(n).trim();
    return {
      fg: v("--fg"),
      muted: v("--fg-muted"),
      accent: v("--accent"),
      bg: v("--canvas"),
      border: v("--border-strong"),
      font: getComputedStyle(document.body).fontFamily,
    };
  };
  let pal = colors();
  let refreshPalette = true;

  const nodeColor = (n: GraphNode, alpha = 1) => {
    if (n.kind === "root") {
      return pal.accent;
    }
    let hue = 230;
    let saturation = dark ? 70 : 62;
    if (options.colorBy === "kind") {
      hue = KIND_HUE[n.kind];
    } else if (options.colorBy === "none") {
      saturation = n.kind === "folder" ? 30 : 12;
    } else {
      hue = groupHue.get(n.group) ?? 230;
    }
    const big = n.kind === "folder" || n.kind === "tag";
    let lightness = big ? 46 : 52;
    if (dark) {
      lightness = big ? 68 : 62;
    }
    return `hsla(${hue}, ${saturation}%, ${lightness}%, ${alpha})`;
  };

  function shape(ctx: CanvasRenderingContext2D, n: GraphNode) {
    const { x, y, r } = n as { x: number; y: number; r: number };
    ctx.beginPath();
    if (n.kind === "folder") {
      // Rounded square: a folder.
      const s = r * 1.7;
      ctx.roundRect(x - s / 2, y - s / 2, s, s, r * 0.45);
    } else if (n.kind === "tag") {
      ctx.moveTo(x, y - r * 1.2);
      ctx.lineTo(x + r * 1.2, y);
      ctx.lineTo(x, y + r * 1.2);
      ctx.lineTo(x - r * 1.2, y);
      ctx.closePath();
    } else if (n.kind === "file") {
      ctx.rect(x - r, y - r, r * 2, r * 2);
    } else {
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
  }

  function draw() {
    frame = 0;
    if (refreshPalette) {
      pal = colors();
      dark = getComputedStyle(document.documentElement).colorScheme === "dark";
      refreshPalette = false;
    }
    const o = options;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.translate(w / 2 + view.x, h / 2 + view.y);
    ctx.scale(view.k, view.k);

    const q = query.trim().toLowerCase();
    const match = (n: GraphNode) =>
      !q ||
      n.label.toLowerCase().includes(q) ||
      n.id.replace(/^dir:/, "").toLowerCase().startsWith(q);
    const focus = hover;
    const dim = (n: GraphNode) =>
      focus ? !(n === focus || neighbors.has(n)) : !match(n);

    for (const e of edges) {
      const s = e.source;
      const t = e.target;
      const lit = focus && (s === focus || t === focus);
      const faded = focus ? !lit : Boolean(q && !match(s) && !match(t));
      ctx.beginPath();
      ctx.moveTo(s.x!, s.y!);
      ctx.lineTo(t.x!, t.y!);
      ctx.lineWidth = (e.kind === "tree" ? 1.3 : 0.9) / Math.sqrt(view.k);
      if (e.kind === "link") {
        ctx.setLineDash([4 / view.k, 3 / view.k]);
      } else if (e.kind === "tag") {
        ctx.setLineDash([1.5 / view.k, 2.5 / view.k]);
      } else {
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = lit ? pal.accent : pal.border;
      ctx.globalAlpha = e.kind === "tree" ? 0.75 : 0.5;
      if (faded) {
        ctx.globalAlpha = 0.1;
      } else if (lit) {
        ctx.globalAlpha = 0.95;
      }
      ctx.stroke();
      if (o.arrows && e.kind === "link") {
        // Arrowhead at the target's edge.
        const a = Math.atan2(t.y! - s.y!, t.x! - s.x!);
        const ex = t.x! - Math.cos(a) * (t.r + 1.5);
        const ey = t.y! - Math.sin(a) * (t.r + 1.5);
        const len = 5 / Math.sqrt(view.k);
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(
          ex - len * Math.cos(a - 0.45),
          ey - len * Math.sin(a - 0.45),
        );
        ctx.lineTo(
          ex - len * Math.cos(a + 0.45),
          ey - len * Math.sin(a + 0.45),
        );
        ctx.closePath();
        ctx.fillStyle = lit ? pal.accent : pal.border;
        ctx.fill();
      }
    }
    ctx.setLineDash([]);

    for (const n of nodes) {
      ctx.globalAlpha = dim(n) ? 0.16 : 1;
      shape(ctx, n);
      ctx.fillStyle = nodeColor(n);
      ctx.fill();
      if (n.kind === "folder" || n.kind === "root") {
        ctx.lineWidth = 2 / view.k;
        ctx.strokeStyle = pal.bg;
        ctx.stroke();
      }
      if (n.kind === "folder" && n.collapsed) {
        // "+" on a collapsed folder.
        ctx.strokeStyle = pal.bg;
        ctx.lineWidth = 1.6 / Math.sqrt(view.k);
        const s = n.r * 0.45;
        ctx.beginPath();
        ctx.moveTo(n.x! - s, n.y!);
        ctx.lineTo(n.x! + s, n.y!);
        ctx.moveTo(n.x!, n.y! - s);
        ctx.lineTo(n.x!, n.y! + s);
        ctx.stroke();
      }
      if (
        (active && n.id === active) ||
        n === focus ||
        (n === drag?.node && drag.moved) ||
        (n.kind === "folder" && n.note && n.note === active)
      ) {
        ctx.beginPath();
        ctx.arc(
          n.x!,
          n.y!,
          n.r * (n.kind === "folder" ? 1.25 : 1) + 3.5 / view.k + 1,
          0,
          Math.PI * 2,
        );
        ctx.lineWidth = 2 / view.k;
        ctx.strokeStyle = pal.accent;
        ctx.stroke();
      }
    }

    if (o.labels) {
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (const n of nodes) {
        const near = focus && (n === focus || neighbors.has(n));
        const big =
          n.kind === "root" || n.kind === "folder" || n.kind === "tag";
        const show =
          big ||
          view.k > o.textFade ||
          near ||
          (q && match(n)) ||
          (active && n.id === active);
        if (!show || (focus && !near)) {
          continue;
        }
        let baseSize = big ? 12.5 : 11;
        if (n.kind === "root") {
          baseSize = 14;
        }
        const size = baseSize / Math.max(0.75, Math.min(view.k, 1.6));
        ctx.font = `${big ? 650 : 500} ${size}px ${pal.font}`;
        ctx.globalAlpha = dim(n) ? 0.25 : 1;
        ctx.lineWidth = 3 / view.k;
        ctx.strokeStyle = pal.bg;
        let label = n.label.length > 34 ? n.label.slice(0, 32) + "…" : n.label;
        if (n.kind === "folder" && n.collapsed) {
          label += ` (${n.count})`;
        }
        let labelOffset = n.r;
        if (n.kind === "folder") {
          labelOffset *= 0.85;
        } else if (n.kind === "tag") {
          labelOffset *= 1.2;
        }
        const dy = labelOffset + 3;
        ctx.strokeText(label, n.x!, n.y! + dy);
        ctx.fillStyle = n === focus || big ? pal.fg : pal.muted;
        ctx.fillText(label, n.x!, n.y! + dy);
      }
    }
    ctx.globalAlpha = 1;
  }
  const redraw = () => {
    if (!frame) {
      frame = requestAnimationFrame(draw);
    }
  };

  function rebuild(
    data: GraphData,
    nextOptions: GraphOptions,
    activeNote: string,
    vault: string,
  ) {
    onUp();
    options = nextOptions;
    active = activeNote;
    const o = options;
    const old = new Map(nodes.map((node) => [node.id, node]));
    const g = buildGraph(data, options, active, vault);
    const previousParents = new Map<GraphNode, GraphNode>();
    for (const edge of g.edges) {
      if (!previousParents.has(edge.target) && old.has(edge.source.id)) {
        previousParents.set(edge.target, old.get(edge.source.id));
      }
    }
    for (const n of g.nodes) {
      const o2 = old.get(n.id);
      if (o2) {
        Object.assign(n, { x: o2.x, y: o2.y, vx: o2.vx, vy: o2.vy });
      } else if (n.kind !== "root") {
        // New nodes (an expanded folder's children) start at their parent.
        const at = previousParents.get(n);
        if (at) {
          Object.assign(n, {
            x: (at.x ?? 0) + (Math.random() - 0.5) * 20,
            y: (at.y ?? 0) + (Math.random() - 0.5) * 20,
          });
        }
      }
    }
    nodes = g.nodes;
    edges = g.edges;
    // The hovered node was replaced (or is gone): highlight its successor.
    if (hover) {
      const hoveredId = hover.id;
      setHover(nodes.find((node) => node.id === hoveredId) ?? null);
    }
    const groups = [
      ...new Set(nodes.map((n) => n.group).filter(Boolean)),
    ].sort();
    groupHue = new Map(groups.map((g, i) => [g, HUES[i % HUES.length]]));
    onCounts({
      notes: nodes.filter((n) => n.kind === "note").length,
      folders: nodes.filter((n) => n.kind === "folder").length,
      edges: edges.length,
    });
    const rootNode = nodes.find((n) => n.kind === "root");
    if (rootNode && o.folders && !o.local) {
      rootNode.fx = 0;
      rootNode.fy = 0;
    }
    sim?.stop();
    const dist = o.linkDistance;
    sim = forceSimulation<GraphNode, GraphEdge>(nodes)
      .force(
        "link",
        forceLink<GraphNode, GraphEdge>(edges)
          .distance((edge) => {
            if (edge.kind === "link") {
              return dist * 90;
            }
            if (edge.kind === "tag") {
              return dist * 60;
            }
            return (
              dist *
              (edge.target.kind === "folder" || edge.source.kind === "root"
                ? 70
                : 34)
            );
          })
          .strength((edge) => {
            if (edge.kind === "tree") {
              return 0.9;
            }
            return o.folders ? 0.06 : 0.4;
          }),
      )
      .force(
        "charge",
        forceManyBody<GraphNode>()
          .strength(
            (n) =>
              o.repel * (n.kind === "note" || n.kind === "file" ? -60 : -240),
          )
          .distanceMax(600),
      )
      .force(
        "collide",
        forceCollide<GraphNode>(
          (n) => n.r * (n.kind === "folder" ? 1.25 : 1) + 3,
        ),
      )
      .force("x", forceX<GraphNode>(0).strength(0.03))
      .force("y", forceY<GraphNode>(0).strength(0.03))
      .alpha(old.size ? 0.5 : 1)
      .on("tick", redraw);
    if (!fitted && (data.notes.length || data.files.length)) {
      fitted = true;
      sim.tick(140);
      fit();
    }
    if (reducedMotion) {
      sim.stop().tick(140);
    }
    redraw();
  }

  function fit() {
    if (!nodes.length) {
      return;
    }
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (const node of nodes) {
      x0 = Math.min(x0, node.x ?? 0);
      x1 = Math.max(x1, node.x ?? 0);
      y0 = Math.min(y0, node.y ?? 0);
      y1 = Math.max(y1, node.y ?? 0);
    }
    const w = canvas.clientWidth - 80;
    const h = canvas.clientHeight - 80;
    const k = Math.max(
      0.15,
      Math.min(
        2.5,
        Math.min(w / Math.max(1, x1 - x0), h / Math.max(1, y1 - y0)),
      ),
    );
    view = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k };
    redraw();
  }

  const toGraph = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left - r.width / 2 - view.x) / view.k,
      y: (e.clientY - r.top - r.height / 2 - view.y) / view.k,
    };
  };
  const hit = (e: MouseEvent) => {
    const p = toGraph(e);
    let best: GraphNode | null = null;
    let bd = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(n.x! - p.x, n.y! - p.y);
      const reach =
        n.r * (n.kind === "folder" || n.kind === "tag" ? 1.2 : 1) + 4 / view.k;
      if (d < reach && d < bd) {
        best = n;
        bd = d;
      }
    }
    return best;
  };
  const setHover = (n: GraphNode | null) => {
    if (n === hover) {
      return;
    }
    hover = n;
    neighbors = new Set();
    if (n) {
      for (const e of edges) {
        if (e.source === n) {
          neighbors.add(e.target);
        } else if (e.target === n) {
          neighbors.add(e.source);
        }
      }
    }
    canvas.style.cursor = n ? "pointer" : "grab";
    redraw();
  };

  let drag: {
    node: GraphNode | null;
    sx: number;
    sy: number;
    vx: number;
    vy: number;
    dx: number;
    dy: number;
    moved: boolean;
    ev: MouseEvent;
  } | null = null;
  let motionFrame = 0;
  let lastMove: MouseEvent | undefined;
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) {
      return;
    }
    const node = hit(e),
      p = toGraph(e);
    drag = {
      node,
      sx: e.clientX,
      sy: e.clientY,
      vx: view.x,
      vy: view.y,
      dx: (node?.x ?? p.x) - p.x,
      dy: (node?.y ?? p.y) - p.y,
      moved: false,
      ev: e,
    };
    if (node && node.kind !== "root") {
      node.fx = node.x ?? p.x;
      node.fy = node.y ?? p.y;
    }
    canvas.style.cursor = "grabbing";
  };
  const moveGraph = (e: MouseEvent) => {
    if (!drag) {
      return;
    }
    if (
      !drag.moved &&
      Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) <= 3
    ) {
      return;
    }
    if (
      !drag.moved &&
      drag.node &&
      drag.node.kind !== "root" &&
      !reducedMotion
    ) {
      sim?.alphaTarget(0.25).restart();
    }
    drag.moved = true;
    if (drag.node && drag.node.kind !== "root") {
      const p = toGraph(e),
        node = drag.node;
      node.fx = p.x + drag.dx;
      node.fy = p.y + drag.dy;
      node.x = node.fx;
      node.y = node.fy;
    } else if (!drag.node) {
      view.x = drag.vx + e.clientX - drag.sx;
      view.y = drag.vy + e.clientY - drag.sy;
    }
    redraw();
  };
  const onMove = (e: MouseEvent) => {
    if (!drag) {
      return setHover(hit(e));
    }
    lastMove = e;
    if (!motionFrame) {
      motionFrame = requestAnimationFrame(() => {
        motionFrame = 0;
        if (lastMove) {
          moveGraph(lastMove);
        }
      });
    }
  };
  const onUp = (e?: MouseEvent) => {
    if (!drag) {
      return;
    }
    cancelAnimationFrame(motionFrame);
    motionFrame = 0;
    if (e && lastMove) {
      moveGraph(e);
    }
    const { node, moved, ev } = drag;
    drag = null;
    lastMove = undefined;
    if (node && node.kind !== "root") {
      if (!moved || ev.altKey) {
        node.fx = null;
        node.fy = null;
      }
      sim?.alphaTarget(0);
    }
    canvas.style.cursor = hover ? "pointer" : "grab";
    redraw();
    if (e && node && !moved) {
      handlers.activate(node, ev);
    }
  };
  const onBlur = () => onUp();
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left - r.width / 2;
    const my = e.clientY - r.top - r.height / 2;
    const k = Math.max(0.1, Math.min(6, view.k * Math.exp(-e.deltaY * 0.0015)));
    view.x = mx - ((mx - view.x) * k) / view.k;
    view.y = my - ((my - view.y) * k) / view.k;
    view.k = k;
    redraw();
  };

  const onLeave = () => {
    if (!drag) {
      setHover(null);
    }
  };
  const onContext = (event: MouseEvent) => {
    event.preventDefault();
    handlers.menu(hit(event), event);
  };
  const observer = new ResizeObserver(() => {
    if (options) {
      redraw();
    }
  });
  observer.observe(wrap);
  canvas.addEventListener("mousedown", onDown);
  canvas.addEventListener("mousemove", onMove);
  canvas.addEventListener("mouseleave", onLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("contextmenu", onContext);
  window.addEventListener("mouseup", onUp);
  window.addEventListener("blur", onBlur);
  return {
    rebuild,
    update(
      nextOptions: GraphOptions,
      activeNote: string,
      filter: string,
      freeze: boolean,
    ) {
      options = nextOptions;
      active = activeNote;
      query = filter;
      refreshPalette = true;
      if (freeze && !reducedMotion && sim) {
        sim.stop().alphaTarget(0).tick(140);
      }
      reducedMotion = freeze;
      redraw();
    },
    fit,
    destroy() {
      observer.disconnect();
      canvas.removeEventListener("mousedown", onDown);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mouseleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContext);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onBlur);
      sim?.stop();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(motionFrame);
    },
  };
}
