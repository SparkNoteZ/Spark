// Display math stores the original source. Only structured paths cross IPC.
// Revalidate every field when emitting the fixed CircuitikZ template in main.
export const exampleCircuit = String.raw`\begin{circuitikz}[american]
  \draw (0,3) to[V,l_=5 V] (0,0);
  \draw (0,3) to[R,l=1 k\Omega] (4,3)
    to[C,l=100 nF] (4,0) -- (0,0);
  \draw (0,0) node[ground]{};
  \draw (4,3) to[short,*-o] (6,3) node[right]{OUT};
\end{circuitikz}`;

const components = new Set(
  "R C L V I D led zD battery battery1 lamp short open switch nos ncs fuse vR resistor capacitor inductor diode vsource isource sV sI".split(
    " ",
  ),
);
const markers = new Set(["*-*", "*-o", "o-*", "o-o", "*-", "-*", "o-", "-o"]);
const nodes = new Set([
  "ground",
  "vcc",
  "circ",
  "ocirc",
  "left",
  "right",
  "above",
  "below",
]);
const styles = new Set(["american", "european"]);
const labelKeys = new Set(["l", "l_", "l^", "v", "v_", "v^", "i", "i_", "i^"]);

export function isCircuit(source) {
  return /^\s*\\begin\s*\{circuitikz\}/.test(source);
}

function check(condition, message = "Invalid CircuitikZ path") {
  if (!condition) {
    throw Error(message);
  }
}

function label(value) {
  check(typeof value === "string" && value.length <= 60, "Invalid label");
  if (/^[\p{Script=Arabic}\u200c ،]+$/u.test(value)) {
    return "\\rl{" + value + "}";
  }
  check(
    /^[A-Za-z0-9 .+:/()Ωµμ_-]*$/u.test(value),
    "Use simple labels, e.g. R_1 or 10 kΩ",
  );
  return value
    .replaceAll("Ω", "\\ensuremath{\\Omega}")
    .replace(/[µμ]/g, "\\ensuremath{\\mu}")
    .replace(/_([a-zA-Z0-9]+)/g, "\\textsubscript{$1}")
    .replaceAll("_", "\\_");
}

function point(coords) {
  check(Array.isArray(coords) && coords.length === 2);
  return (
    "(" +
    coords
      .map((n) => {
        check(
          Number.isFinite(n) && Math.abs(n) <= 30,
          "Coordinates must be within ±30 cm",
        );
        return n.toFixed(3);
      })
      .join(",") +
    ")"
  );
}

export function circuitSource(circuit) {
  check(styles.has(circuit?.style) && Array.isArray(circuit.paths));
  check(
    circuit.paths.length > 0 && circuit.paths.length <= 48,
    "Use 1 to 48 draw paths",
  );
  let remaining = 120;
  const paths = circuit.paths.map((path) => {
    check(Array.isArray(path.steps) && path.steps.length > 0);
    let output = "\\draw " + point(path.start);
    for (const step of path.steps) {
      check(--remaining >= 0, "Too many circuit segments");
      if (step.kind === "node") {
        check(nodes.has(step.position), "Unsupported node");
        output += " node[" + step.position + "]{" + label(step.label) + "}";
        continue;
      }
      if (step.kind === "wire") {
        output += " -- ";
      } else {
        check(
          step.kind === "to" && components.has(step.component),
          "Unsupported component",
        );
        const options = [step.component];
        if (step.marker !== undefined) {
          check(markers.has(step.marker));
          options.push(step.marker);
        }
        if (step.label !== undefined) {
          check(labelKeys.has(step.key));
          options.push(step.key + "={" + label(step.label) + "}");
        }
        output += " to[" + options.join(",") + "] ";
      }
      output += point(step.end);
    }
    return output + ";";
  });
  return (
    "\\begin{circuitikz}[" +
    circuit.style +
    "]\n" +
    paths.join("\n") +
    "\n\\end{circuitikz}"
  );
}

function plainLabel(text) {
  return text
    .trim()
    .replace(/^\{(.*)\}$/, "$1")
    .replace(/^\$(.*)\$$/, "$1")
    .replace(/\\mathrm\{([a-zA-Z0-9]+)\}/g, "$1")
    .replaceAll("\\Omega", "Ω")
    .replaceAll("\\mu", "μ")
    .replaceAll("\\,", " ")
    .replace(/_\{([a-zA-Z0-9]+)\}/g, "_$1");
}

export function parseCircuit(source) {
  check(source.length <= 12000, "Circuit source too long");
  let rest = source.replace(/%[^\n]*/g, "").trim();
  function take(pattern, message) {
    const match = pattern.exec(rest);
    check(match, message + " near " + rest.slice(0, 30));
    rest = rest.slice(match[0].length).trimStart();
    return match;
  }
  function coordinate() {
    const [, x, y] = take(
      /^\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/,
      "Expected (x,y)",
    );
    return [Number(x), Number(y)];
  }
  const [, style = "american"] = take(
    /^\\begin\s*\{circuitikz\}\s*(?:\[(american|european)\])?/,
    "Expected CircuitikZ",
  );
  const paths = [];
  while (!rest.startsWith("\\end")) {
    take(/^\\draw\b/, "Expected \\draw");
    const start = coordinate();
    const steps = [];
    while (!rest.startsWith(";")) {
      if (rest.startsWith("node")) {
        const [, position, text] = take(
          /^node\s*\[([a-z]+)\]\s*\{([^{}]*)\}/,
          "Expected node[position]{label}",
        );
        steps.push({ kind: "node", position, label: plainLabel(text) });
        continue;
      }
      const step = { kind: "wire" };
      if (rest.startsWith("--")) {
        take(/^--/, "Expected wire");
      } else {
        const [, spec] = take(
          /^to\s*\[([^\]]+)\]/,
          "Expected to[component], -- or ;",
        );
        const [part, ...options] = spec
          .replaceAll("\\,", " ")
          .split(",")
          .map((item) => item.trim());
        const [component, caption] = part.split(/=(.*)/);
        step.kind = "to";
        step.component = component.trim();
        if (caption !== undefined) {
          options.unshift("l=" + caption);
        }
        for (const option of options) {
          if (markers.has(option)) {
            step.marker = option;
          } else {
            const [key, value] = option.split(/=(.*)/);
            check(
              labelKeys.has(key.trim()) &&
                value !== undefined &&
                step.label === undefined,
              "Expected one label per component",
            );
            step.key = key.trim();
            step.label = plainLabel(value);
          }
        }
      }
      if (rest.startsWith("cycle")) {
        take(/^cycle\b/, "Expected cycle");
        step.end = start;
      } else {
        step.end = coordinate();
      }
      steps.push(step);
    }
    take(/^;/, "Expected ;");
    paths.push({ start, steps });
  }
  take(/^\\end\s*\{circuitikz\}$/, "Expected \\end{circuitikz}");
  const circuit = { style, paths };
  circuitSource(circuit);
  return circuit;
}
