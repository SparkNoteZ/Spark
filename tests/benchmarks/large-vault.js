// A repeatable integration benchmark with the real watcher, parser and FTS worker.
import { importDocument } from "../../src/core/document.js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Worker } from "node:worker_threads";
import { once } from "node:events";
import assert from "node:assert/strict";
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "spark-benchmark-"));
const root = path.join(temporary, "vault");
await fs.mkdir(root);
for (let start = 0; start < 10000; start += 100) {
  const files = [];
  for (let index = start; index < start + 100; index++) {
    files.push(
      fs.writeFile(
        path.join(root, index + ".md.spark"),
        importDocument(
          "# Note " +
            index +
            "\n\n[[" +
            ((index + 1) % 10000) +
            "]]\n\nكتاب Spark " +
            index,
        ),
      ),
    );
  }
  await Promise.all(files);
}
console.time("Index 10,000 notes");
const worker = new Worker(new URL("../../src/main/indexer.js", import.meta.url), {
  workerData: {
    root,
    native: true,
    database: path.join(temporary, "search.db"),
  },
});
try {
  const [snapshot] = await once(worker, "message");
  console.timeEnd("Index 10,000 notes");
  assert.equal(snapshot.entries.length, 10000);
  assert.equal(snapshot.edges.length, 10000);
  assert.equal(
    snapshot.edges.filter((edge) => edge.to.startsWith("?")).length,
    0,
  );
  console.time("Search");
  worker.postMessage({ id: 1, options: { query: "کتاب Spark 9999" } });
  const [result] = await once(worker, "message");
  console.timeEnd("Search");
  assert.equal(result.hits[0].name, "9999.md");
} finally {
  await worker.terminate();
  await fs.rm(temporary, { recursive: true });
}
