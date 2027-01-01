import { formula } from "./formula";
import { equationLines } from "./equations.js";
import { clean } from "./render";
import { notify } from "../renderer/store";
// Measure a real SVG at the export font size, independent of preview zoom.
export function fitEquations(root: HTMLElement, options: any, size: number) {
  const dimensions = {
    A4: [210, 297],
    A3: [297, 420],
    Letter: [215.9, 279.4],
    Legal: [215.9, 355.6],
  }[options.paper];
  const width =
    ((dimensions[Number(options.landscape)] - options.left - options.right) *
      96) /
    25.4;
  if (
    width < 60 ||
    dimensions[Number(!options.landscape)] - options.top - options.bottom < 30
  ) {
    throw Error("Reduce page margins");
  }
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;visibility:hidden;left:-100000px;font-size:" + size + "px";
  document.body.append(probe);
  const cache = new Map<string, number>();
  function measure(tex: string) {
    if (!cache.has(tex)) {
      probe.innerHTML = clean(formula(tex));
      cache.set(
        tex,
        probe.querySelector("svg")?.getBoundingClientRect().width ?? 0,
      );
    }
    return cache.get(tex);
  }
  try {
    for (const equation of root.querySelectorAll<HTMLElement>(
      ".equation,.inline-math",
    )) {
      const tex = equation.dataset.tex;
      if (!tex || measure(tex) <= width) {
        continue;
      }
      const lines = equationLines(tex, width * 0.94, measure);
      equation.replaceChildren();
      for (const line of lines) {
        const part = document.createElement("span");
        part.style.display = "block";
        part.style.breakInside = "avoid";
        part.innerHTML = clean(formula(line));
        if (measure(line) > width * 1.5) {
          notify("A wide formula was scaled down. Consider landscape paper.");
        }
        equation.append(part);
      }
      if (lines.length > 1) {
        equation.style.breakInside = "auto";
      }
    }
  } finally {
    probe.remove();
  }
}
