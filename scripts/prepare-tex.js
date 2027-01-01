// Run on each native packaging host with a dedicated, relocatable TeX Live.
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseCircuit, exampleCircuit } from "../src/core/circuit.js";
import { texBin, compilePdf } from "../src/main/latex.js";
const destination = path.resolve("vendor/texlive");
if (!(await fs.stat(destination).catch(() => false))) {
  const root = execFileSync("kpsewhich", ["-var-value=TEXMFROOT"], {
    encoding: "utf8",
  }).trim();
  if (!/tinytex/i.test(path.basename(root))) {
    throw Error(
      "Prepare a dedicated TinyTeX installation before packaging. See docs/DEVELOPMENT.md.",
    );
  }
  await fs.cp(root, destination, { recursive: true, verbatimSymlinks: true });
}
const bin = await texBin(destination);
const pdf = await compilePdf(
  {
    pages: [
      {
        tag: "section",
        children: [
          { tag: "p", rtl: true, children: ["آزمون Spark 123"] },
          { tag: "circuit", circuit: parseCircuit(exampleCircuit) },
          {
            tag: "formula",
            display: true,
            tree: {
              tag: "mfrac",
              children: [
                { tag: "mn", value: "1" },
                { tag: "mi", value: "x" },
              ],
            },
          },
          {
            tag: "table",
            children: [
              {
                tag: "tr",
                children: [
                  { tag: "td", children: ["عنوان"] },
                  { tag: "td", children: ["Value"] },
                ],
              },
            ],
          },
          {
            tag: "pre",
            children: [{ tag: "code", children: ["const x = 2; // فارسی"] }],
          },
        ],
      },
    ],
    width: 210,
    height: 297,
    left: 18,
    right: 18,
    top: 18,
    bottom: 18,
    size: 16,
    leading: 1.6,
  },
  "src/renderer/fonts",
  bin,
);
if (pdf.subarray(0, 4).toString() !== "%PDF") {
  throw Error("Invalid TeX output");
}
console.log(
  "Verified bundled XeLaTeX engine for",
  process.platform,
  process.arch,
);
