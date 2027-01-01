import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createDesktopWorkspace } from "./desktop-helper.js";
import { exampleCircuit } from "../../src/core/circuit.js";

const workspace = await createDesktopWorkspace("spark-circuits-");
await workspace.writeNativeNote("Filter.md", "");
await workspace.writeNativeNote(
  "Imported.md",
  "$$\n" + exampleCircuit + "\n$$",
);
const { app, page, errors } = await workspace.launchApp({
  defaultTimeout: 12000,
});
try {
  const open = (name) => page.getByTitle(name, { exact: true }).first().click();
  await open("Filter.md");
  await page.locator(".spark-page:visible").click();
  await page.keyboard.type("/");
  await page.locator(".slash-menu input").fill("circuit");
  await page.getByRole("menuitem", { name: "CircuitikZ" }).click();
  const field = page.locator(".composer.math textarea");
  assert.equal(await field.inputValue(), exampleCircuit);
  await page.locator(".formula-preview img.circuit-preview").waitFor();
  await field.press("Enter");
  const diagram = page.locator(
    ".spark-page:visible .equation .circuit-preview",
  );
  await diagram.click();
  const edited = exampleCircuit.replace("100 nF", "220 nF");
  await field.fill(edited);
  await page.locator(".formula-preview img.circuit-preview").waitFor();
  await field.press("Enter");
  await workspace.waitForSavedNote("Filter.md", ({ text }) =>
    text.includes(edited),
  );
  await open("Imported.md");
  await page
    .locator('.editor:visible[data-note-path="Imported.md"] .circuit-preview')
    .waitFor();
  await open("Filter.md");
  await page
    .locator('.editor:visible[data-note-path="Filter.md"] .circuit-preview')
    .waitFor();
  await page.locator('.mode-switch button[aria-label="Read-only"]').click();
  await diagram.click();
  assert.equal(await field.count(), 0);
  const target = path.join(workspace.root, "circuit.pdf");
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, target);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const panel = page.locator(".export");
  await panel.locator(".preview canvas").first().waitFor();
  await panel
    .getByRole("button", { name: "Export files", exact: true })
    .click();
  await panel.getByRole("button", { name: "Save 1 file", exact: true }).click();
  await page.getByText("Saved · 1", { exact: true }).waitFor();
  const pdf = await getDocument({
    data: new Uint8Array(await fs.readFile(target)),
    isEvalSupported: false,
  }).promise;
  try {
    const sheet = await pdf.getPage(1);
    const ops = await sheet.getOperatorList();
    assert.ok(ops.fnArray.includes(OPS.constructPath));
    assert.ok(!ops.fnArray.includes(OPS.paintImageXObject));
    const text = (await sheet.getTextContent()).items
      .map((item) => item.str)
      .join("");
    assert.match(text, /220/);
    assert.match(text, /OUT/);
  } finally {
    await pdf.destroy();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Verified CircuitikZ insertion, preview, editing, persistence, import, read-only and vector PDF.",
  );
} catch (error) {
  console.error((await page.locator("body").innerText()).slice(-900));
  throw error;
} finally {
  await workspace.cleanup(app);
}
