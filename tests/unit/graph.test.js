import { expect, it } from "vitest";
import {
  buildGraph,
  graphData,
  graphDefaults,
} from "../../src/renderer/graphModel";

const snapshot = {
  entries: [
    { name: "Notes", directory: true },
    { name: "Notes/A.md", tags: ["Study/Math"] },
    { name: "Notes/Sub/B.md", tags: ["study/math"] },
    { name: "Notes/index.md" },
    { name: "Notes/README.md" },
    { name: "Notes/a.png" },
    { name: "Home.md" },
    { name: "Isolated.md" },
    { name: "Private/Hidden.md" },
    { name: ".trash/Deleted.md" },
    { name: "Notes/unsupported.zip" },
  ],
  edges: [
    { from: "Notes", to: "Notes/A.md", type: "folder" },
    { from: "Home.md", to: "Notes/A.md", type: "link" },
    { from: "Home.md", to: "Notes/Sub/B.md", type: "link" },
    { from: "Notes/A.md", to: "Notes/Sub/B.md", type: "link" },
    { from: "Notes/A.md", to: "Notes/a.png", type: "embed" },
    { from: "Notes/A.md", to: "Private/Hidden.md", type: "link" },
    { from: "Notes/A.md", to: "https://example.com", type: "link" },
  ],
};
const data = graphData(snapshot, (path) => path.startsWith("Private/"));
function graph(options = {}, active = "") {
  return buildGraph(
    data,
    { ...graphDefaults, ...options },
    active,
    "/vault/Notebook",
  );
}
function linkPairs(result) {
  return result.edges
    .filter(({ kind }) => kind === "link")
    .map(({ source, target }) => [source.id, target.id]);
}

it("excludes the contents of hidden folders at any depth", () => {
  const visible = ["Notes/Visible.md", "Notes/.draft.md", "Notes.v2/Keep.md"];
  const hidden = [".archive/Hidden.md", "Notes/.cache/Layer/Hidden.md"];
  const attachment = "Notes/.media/Hidden.png";
  const model = graphData(
    {
      entries: [...visible, ...hidden, attachment].map((name) => ({ name })),
      edges: [
        { from: visible[0], to: hidden[0], type: "link" },
        { from: visible[0], to: attachment, type: "embed" },
        { from: visible[0], to: visible[1], type: "link" },
      ],
    },
    () => false,
  );

  expect(model.notes).toEqual(visible);
  expect(model.files).toEqual([]);
  const result = buildGraph(
    model,
    { ...graphDefaults, files: true },
    "",
    "/vault",
  );
  expect(linkPairs(result)).toEqual([[visible[0], visible[1]]]);
});

it("uses the vault and folders as the graph backbone", () => {
  const { nodes, edges } = graph();
  expect(nodes.find((node) => node.kind === "root").label).toBe("Notebook");
  expect(
    edges
      .filter(({ source }) => source.kind === "root")
      .map(({ target }) => target.id),
  ).toEqual(["dir:Notes", "Home.md", "Isolated.md"]);
  expect(nodes.find(({ id }) => id === "Notes/Sub/B.md").group).toBe("Notes");
  expect(nodes.find(({ id }) => id === "dir:Notes").note).toBe(
    "Notes/index.md",
  );
});

it("folds nested files and notes into the closest visible folder", () => {
  const result = graph({
    collapsed: ["Notes", "Notes/Sub"],
    tags: true,
    files: true,
  });
  expect(result.nodes.map(({ id }) => id)).toEqual([
    "",
    "dir:Notes",
    "Home.md",
    "Isolated.md",
    "tag:study/math",
  ]);
  expect(result.nodes.find(({ id }) => id === "dir:Notes")).toMatchObject({
    count: 5,
    collapsed: true,
  });
  expect(linkPairs(result)).toEqual([["Home.md", "dir:Notes"]]);
  expect(result.edges.filter(({ kind }) => kind === "tag")).toHaveLength(1);
});

it("keeps only the open note's neighborhood at the selected depth", () => {
  const local = graph({ local: true, depth: 1, tags: true }, "Notes/A.md");
  expect(local.nodes.map(({ id }) => id)).toEqual([
    "dir:Notes",
    "Notes/A.md",
    "Notes/Sub/B.md",
    "Home.md",
    "tag:study/math",
  ]);
  expect(
    graph({ local: true, depth: 2 }, "Notes/A.md").nodes.some(
      ({ id }) => id === "Notes/index.md",
    ),
  ).toBe(true);
  expect(
    graph(
      { local: true, depth: 1, collapsed: ["Notes"] },
      "Notes/A.md",
    ).nodes.map(({ id }) => id),
  ).toEqual(["", "dir:Notes", "Home.md"]);
});

it("uses only resolved links to visible vault notes and supported attachments", () => {
  expect(linkPairs(graph())).toHaveLength(3);
  const withFiles = graph({ files: true });
  expect(
    withFiles.nodes.filter(({ kind }) => kind === "file").map(({ id }) => id),
  ).toEqual(["Notes/a.png"]);
  expect(linkPairs(withFiles)).toContainEqual(["Notes/A.md", "Notes/a.png"]);
  expect(
    withFiles.nodes.some(({ id }) =>
      /Private|Hidden|Deleted|example\.com/.test(id),
    ),
  ).toBe(false);
});

it("does not count folder membership as a reference for orphan filtering", () => {
  expect(
    graph({ orphans: false })
      .nodes.filter(({ kind }) => kind === "note")
      .map(({ id }) => id),
  ).toEqual(["Notes/A.md", "Notes/Sub/B.md", "Home.md"]);
});
