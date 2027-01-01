import { it, expect } from "vitest";
import {
  parseCircuit,
  circuitSource,
  exampleCircuit,
} from "../../src/core/circuit.js";
import { latexDocument } from "../../src/main/latex.js";
import { importDocument, readSource } from "../../src/core/document.js";

it("keeps the original CircuitikZ display fence and compiles only parsed paths", () => {
  const text = "$$\n" + exampleCircuit + "\n$$";
  expect(readSource(importDocument(text), true)).toBe(text);
  const circuit = parseCircuit(exampleCircuit);
  expect(circuit.paths).toHaveLength(4);
  expect(circuitSource(circuit)).toContain("1 k\\ensuremath{\\Omega}");
  const layout = {
    width: 210,
    height: 297,
    top: 15,
    bottom: 15,
    left: 15,
    right: 15,
    size: 16,
    leading: 1.6,
    pages: [{ tag: "circuit", circuit }],
  };
  const { assets, source } = latexDocument(layout);
  expect(assets).toHaveLength(0);
  expect(source).toContain("\\usepackage{circuitikz}");
  expect(source).toContain("\\begin{circuitikz}[american]");
  expect(latexDocument({ ...layout, pages: ["Text"] }).source).not.toContain(
    "\\usepackage{circuitikz}",
  );
});
it("handles common label notation, Persian nodes, styles and closed paths", () => {
  const input = String.raw`\begin{circuitikz}[european]
 % an RC network
 \draw (-1,0) to[R=$R_1$] (2,0) to[C,l=$100\,\mathrm{nF}$] (2,-2) -- cycle;
 \draw (2,0) node[above]{خروجی};
 \end{circuitikz}`;
  const parsed = parseCircuit(input);
  expect(parsed.style).toBe("european");
  expect(parsed.paths[0].steps.at(-1).end).toEqual([-1, 0]);
  expect(circuitSource(parsed)).toContain("R\\textsubscript{1}");
  expect(circuitSource(parsed)).toContain("100 nF");
  expect(circuitSource(parsed)).toContain("\\rl{خروجی}");
});
it("rejects unsafe TeX, unknown components, invalid coordinates and excessive drawings", () => {
  for (const fragment of [
    "\\input{file}",
    "\\draw (1,0) to[unknown] (3,0);",
    "\\draw (0,0) to[R,l=\\input{foo}] (4,0);",
    "\\draw (0,0) -- (31,0);",
    "\\draw (0,0) -- (2,0);".repeat(49),
  ]) {
    expect(() =>
      parseCircuit("\\begin{circuitikz}" + fragment + "\\end{circuitikz}"),
    ).toThrow();
  }
  for (const change of [
    { component: "R]\\input{x}" },
    { key: "\\write" },
    { label: "^^5c" },
    { end: [Infinity, 1] },
    { kind: "node", position: "\\end" },
  ]) {
    const circuit = parseCircuit(exampleCircuit);
    Object.assign(circuit.paths[0].steps[0], change);
    expect(() => circuitSource(circuit)).toThrow();
  }
});
