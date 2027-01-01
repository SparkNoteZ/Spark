// Exercise the command palette with real Electron IPC and disposable files.
import { _electron as electron } from "playwright";
import { digest } from "../../src/main/files.js";
import { strict as assert } from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { objectSource } from "../../src/core/objectBlocks.js";
import { parseDocument, project } from "../../src/core/document.js";

const temp = await fs.mkdtemp(path.join(os.tmpdir(), "spark-native-ui-"));
const vault = path.join(temp, "legacy");
const converted = path.join(temp, "converted");
const profile = path.join(temp, "profile");
await fs.mkdir(vault);
await fs.mkdir(converted);
await fs.mkdir(profile);
const columns = objectSource({
  type: "columns",
  version: 1,
  split: 50,
  children: [
    { type: "paragraph", text: "اول" },
    { type: "paragraph", text: "Second" },
  ],
});
const table = "| A | B |\n|:-|--:|\n| **Ready** and [status](Other.md) |   b |";
const plugin = objectSource({
  type: "example/score",
  version: 1,
  values: { Total: "42" },
  extra: 45,
});
const text = table + "\n\n" + columns + "\n\n" + plugin + "\n\nEnd";
await fs.writeFile(path.join(vault, "Test.md"), text);
await fs.writeFile(path.join(vault, "Other.md"), "سلام");
await fs.writeFile(path.join(vault, "Typing.md"), "");
await fs.writeFile(
  path.join(profile, "local.json"),
  JSON.stringify({
    last: vault,
    vaults: { [vault]: "old" },
    layouts: {},
    plugins: {
      example: {
        enabled: true,
        manifest: { permissions: ["edit"] },
        code: 'spark.editor.registerObject({name:"score",fields:["Total"]});',
      },
    },
  }),
);
const snapshots = path.join(
  profile,
  "history",
  digest(vault),
  digest("Test.md"),
);
await fs.mkdir(snapshots, { recursive: true });
await fs.writeFile(path.join(snapshots, "1.md"), "Earlier version");
await fs.writeFile(
  path.join(profile, "preferences.json"),
  JSON.stringify({ "marks-old": ["Test.md#Part"] }),
);
const args = ["--user-data-dir=" + profile, "--disable-gpu"];
if (!process.env.SPARK_BINARY) {
  args.push(".");
}
const app = await electron.launch({
  args,
  executablePath: process.env.SPARK_BINARY,
});
try {
  const page = await app.firstWindow();
  page.on("pageerror", (error) => console.error(error));
  page.setDefaultTimeout(7000);
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
    dialog.showMessageBox = async () => ({ response: 1 });
  }, converted);
  await page.getByText("Convert vault to Spark", { exact: true }).waitFor();
  await assert.rejects(
    page.evaluate(() =>
      window.spark.file({ op: "create", name: "Forbidden.md" }),
    ),
    /Import this Markdown vault/,
  );
  await page.evaluate(() => {
    localStorage.setItem("spark-comments-old-Test.md", "[]");
    localStorage.setItem("draft:spark-comments-old-Test.md", "draft");
    localStorage.setItem("spark-reviews-old", '{"card":{"due":123}}');
    localStorage.setItem('spark-pdf:["old","sample.pdf"]:page', "8");
  });
  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog")
    .getByText("Convert vault to Spark", { exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Vault imported successfully" })
    .waitFor();
  await page
    .locator(".import-items")
    .getByText("Test.md", { exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Open Spark vault" }).click();
  let state;
  for (let retry = 0; retry < 60; retry++) {
    state = await page.evaluate(() => window.spark.init());
    if (state.native && state.root !== vault) {
      break;
    }
    await page.waitForTimeout(100);
  }
  if (!state.native) {
    console.log(
      state.root,
      state.vaults,
      await page.locator("body").innerText(),
      await fs.readdir(temp),
    );
  }
  assert.ok(state.native);
  assert.equal(state.root, await fs.realpath(converted));
  assert.notEqual(state.root, vault);
  assert.deepEqual(state.preferences["marks-" + state.id], ["Test.md#Part"]);
  assert.equal(
    await page.evaluate(() =>
      window.spark.history({ name: "Test.md", version: "1.md" }),
    ),
    "Earlier version",
  );
  const migrated = await page.evaluate(
    (id) => [
      localStorage.getItem("draft:spark-comments-" + id + "-Test.md"),
      localStorage.getItem("spark-reviews-" + id),
      localStorage.getItem('spark-pdf:["' + id + '","sample.pdf"]:page'),
    ],
    state.id,
  );
  assert.deepEqual(migrated, ["draft", '{"card":{"due":123}}', "8"]);
  assert.equal(
    await page.evaluate(
      (id) => localStorage.getItem("spark-comments-" + id + "-Test.md"),
      state.id,
    ),
    "[]",
  );
  await page.getByTitle("Test.md", { exact: true }).first().click();
  const link = page.locator(".spark-page td a").first();
  await link.dblclick();
  await page.keyboard.insertText("progress");
  await page.keyboard.press("Tab");
  await page.getByLabel("First column", { exact: true }).selectOption("60");
  const total = page.getByRole("textbox", { name: "Total", exact: true });
  await total.fill("43");
  await total.blur();
  let raw;
  for (let retry = 0; retry < 60; retry++) {
    raw = await fs.readFile(path.join(state.root, "Test.md.spark"), "utf8");
    if (
      raw.includes("progress") &&
      raw.includes('"split": 60') &&
      raw.includes('"Total": "43"')
    ) {
      break;
    }
    await page.waitForTimeout(100);
  }
  const versions = await page.evaluate(() =>
    window.spark.history({ name: "Test.md" }),
  );
  const savedVersion = versions.find((name) => name.endsWith(".md.spark"));
  assert.ok(savedVersion);
  const historic = await page.evaluate(
    (version) =>
      window.spark.history({ name: "Test.md", version, structured: true }),
    savedVersion,
  );
  assert.equal(historic.model.version, 3);
  assert.equal(project(historic.model), historic.text);
  const changed = parseDocument(raw);
  assert.equal(changed.version, 3);
  assert.equal(changed.blocks[0].node.type, "table");
  assert.match(
    project(changed),
    /\*\*Ready\*\* and \[progress\]\(<Other.md>\)/,
  );
  assert.equal(changed.blocks[1].data.split, 60);
  assert.equal(changed.blocks[2].data.values.Total, "43");
  assert.equal(await fs.readFile(path.join(vault, "Test.md"), "utf8"), text);
  await page.evaluate(() =>
    window.spark.plugin({ op: "toggle", id: "example" }),
  );
  await page.reload();
  await page.getByTitle("Test.md", { exact: true }).first().click();
  await page
    .locator(".spark-page td a")
    .getByText("progress")
    .or(page.locator(".spark-page td a").filter({ hasText: "progress" }))
    .first()
    .waitFor();
  assert.equal(
    await page.getByLabel("First column", { exact: true }).inputValue(),
    "60",
  );
  await page.getByText("Total: 43", { exact: true }).waitFor();
  await page.getByTitle("Typing.md", { exact: true }).first().click();
  const content = page.locator(
    '.editor[data-note-path="Typing.md"] .spark-page:visible',
  );
  await content.click();
  await page.keyboard.type("| |");
  await page.keyboard.press("Enter");
  await page.keyboard.type("|-");
  assert.equal(await content.locator("table").count(), 0);
  const paragraphs = content.locator(":scope > p");
  assert.deepEqual(await paragraphs.allTextContents(), ["| |", "|-"]);
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("دوم");
  const ids = await paragraphs.evaluateAll((nodes) =>
    nodes.map((node) => node.dataset.blockId),
  );
  assert.equal(new Set(ids).size, 3);
  const handles = content.locator(".block-handle");
  await handles.nth(2).click();
  await page.getByText("Duplicate block", { exact: true }).click();
  await paragraphs.nth(3).waitFor();
  const copyId = await paragraphs.nth(3).getAttribute("data-block-id");
  assert.notEqual(ids[2], copyId);
  await page.keyboard.press("Control+z");
  await paragraphs.nth(3).waitFor({ state: "detached" });
  await page.keyboard.press("Control+Shift+z");
  await paragraphs.nth(3).waitFor();
  assert.equal(await paragraphs.nth(3).getAttribute("data-block-id"), copyId);
  await handles.nth(3).click();
  await page.getByText("Delete block", { exact: true }).click();
  await paragraphs.nth(3).waitFor({ state: "detached" });
  await page
    .locator('.mode-switch button[aria-label="Read-only"]:visible')
    .first()
    .click();
  await content.locator(":scope > p").nth(2).waitFor();
  assert.equal(await content.getAttribute("contenteditable"), "false");
  await page
    .locator('.mode-switch button[aria-label="Live"]:visible')
    .first()
    .click();
  await handles.nth(2).waitFor();
  let stored;
  for (let retry = 0; retry < 60; retry++) {
    stored = parseDocument(
      await fs.readFile(path.join(state.root, "Typing.md.spark"), "utf8"),
    );
    if (stored.blocks.length === 3 && project(stored).endsWith("دوم")) {
      break;
    }
    await page.waitForTimeout(100);
  }
  assert.deepEqual(
    stored.blocks.map((record) => record.id),
    ids,
  );
  assert.equal(project(stored), "| |\n\n|-\n\nدوم");
  await paragraphs.last().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await page.getByRole("menuitem", { name: "Table", exact: true }).click();
  await content.locator("table").waitFor();
  await content.locator("td").first().click();
  await page.keyboard.press("Control+b");
  await page.keyboard.type("Bold");
  await content.locator("td strong").waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.insertText("سلول");
  await page.keyboard.press("Control+s");
  await page.reload();
  await page.getByTitle("Typing.md", { exact: true }).first().click();
  await content.locator("td strong").waitFor();
  assert.equal(await content.locator("td").nth(1).textContent(), "سلول");
  await content.locator(".block-handle").last().click();
  await page.getByText("Add paragraph below", { exact: true }).click();
  await page.keyboard.type("/");
  await page.getByRole("menuitem", { name: "Columns", exact: true }).click();
  const columnsView = content.locator(".native-column");
  await columnsView.first().locator("p").click();
  await page.keyboard.insertText("ستون اول");
  await columnsView.nth(1).locator("p").click();
  await page.keyboard.type("/");
  await page.getByRole("menuitem", { name: "Table", exact: true }).click();
  await columnsView.nth(1).locator("td").first().click();
  await page.keyboard.insertText("داخل جدول");
  await page.keyboard.press("Control+s");
  await page.getByRole("status").filter({ hasText: "Saved" }).first().waitFor();
  await page.reload();
  await page.getByTitle("Typing.md", { exact: true }).first().click();
  await columnsView.nth(1).locator("td").first().waitFor();
  assert.equal(
    await columnsView.nth(1).locator("td").first().textContent(),
    "داخل جدول",
  );
  assert.equal(await columnsView.first().textContent(), "ستون اول");

  // Verify toggling Local history off hides UI, blocks history access and stops recording
  // while keeping saves working, and re-enabling preserves prior revisions and resumes recording.
  const typingHistoryDir = path.join(
    profile,
    "history",
    digest(state.root),
    digest("Typing.md"),
  );
  const typingHistoryButton = page.locator(
    '.editor[data-note-path="Typing.md"] button[title="History"]',
  );
  await typingHistoryButton.waitFor();
  const typingHistoryBeforeOff = (
    await fs.readdir(typingHistoryDir).catch(() => [])
  ).sort();
  assert.ok(typingHistoryBeforeOff.length > 0);

  await page.getByTitle("Settings", { exact: true }).first().click();
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  const localHistorySwitch = page.getByRole("switch", {
    name: "Local history",
    exact: true,
  });
  assert.equal(await localHistorySwitch.isChecked(), true);
  await localHistorySwitch.click();
  assert.equal(await localHistorySwitch.isChecked(), false);
  await page.getByTitle("Settings", { exact: true }).first().click();

  await page.getByTitle("Typing.md", { exact: true }).first().click();
  assert.equal(await page.getByTitle("History", { exact: true }).count(), 0);
  await assert.rejects(
    page.evaluate(() => window.spark.history({ name: "Test.md" })),
    /Local history is disabled/,
  );

  await columnsView.first().locator("p").click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(" بدون تاریخچه");
  await page.keyboard.press("Control+s");
  for (let retry = 0; retry < 60; retry++) {
    const rawTyping = await fs.readFile(
      path.join(state.root, "Typing.md.spark"),
      "utf8",
    );
    if (rawTyping.includes("بدون تاریخچه")) {
      break;
    }
    await page.waitForTimeout(100);
  }
  assert.match(
    await fs.readFile(path.join(state.root, "Typing.md.spark"), "utf8"),
    /بدون تاریخچه/,
  );
  assert.deepEqual(
    (await fs.readdir(typingHistoryDir).catch(() => [])).sort(),
    typingHistoryBeforeOff,
  );
  const localAfterOff = JSON.parse(
    await fs.readFile(path.join(profile, "local.json"), "utf8"),
  );
  assert.equal(localAfterOff.corePlugins["local-history"], false);
  assert.ok(Object.hasOwn(localAfterOff.plugins, "example"));

  await page.getByTitle("Settings", { exact: true }).first().click();
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  await localHistorySwitch.click();
  assert.equal(await localHistorySwitch.isChecked(), true);
  await page.getByTitle("Settings", { exact: true }).first().click();

  await page.getByTitle("Typing.md", { exact: true }).first().click();
  await typingHistoryButton.waitFor();
  const restoredTestVersions = await page.evaluate(() =>
    window.spark.history({ name: "Test.md" }),
  );
  assert.ok(restoredTestVersions.includes("1.md"));
  assert.ok(restoredTestVersions.includes(savedVersion));

  await columnsView.first().locator("p").click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(" با تاریخچه");
  await page.keyboard.press("Control+s");
  for (let retry = 0; retry < 60; retry++) {
    const filesNow = await fs.readdir(typingHistoryDir).catch(() => []);
    if (filesNow.length > typingHistoryBeforeOff.length) {
      break;
    }
    await page.waitForTimeout(100);
  }
  assert.ok(
    (await fs.readdir(typingHistoryDir)).length > typingHistoryBeforeOff.length,
  );

  const markdown = path.join(temp, "Incoming.md");
  const exported = path.join(temp, "Saved.md");
  await fs.writeFile(markdown, "# Imported\n\n[[Test]]");
  await app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [paths.markdown],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: paths.exported,
      });
    },
    { markdown, exported },
  );
  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog")
    .getByText("Import Markdown", { exact: true })
    .click();
  await page
    .locator('.editor[data-note-path="Incoming.md"] .spark-page:visible')
    .waitFor();
  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog")
    .getByText("Export Markdown", { exact: true })
    .click();
  for (let retry = 0; retry < 60; retry++) {
    if (await fs.stat(exported).catch(() => null)) {
      break;
    }
    await page.waitForTimeout(100);
  }
  assert.equal(await fs.readFile(exported, "utf8"), "# Imported\n\n[[Test]]");
  await app.evaluate(({ dialog }, parent) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [parent],
    });
  }, temp);
  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog")
    .getByText("Export vault as Markdown", { exact: true })
    .click();
  await page.locator(".toast").filter({ hasText: "-Markdown-" }).waitFor();
  const backup = (await fs.readdir(temp)).find((name) =>
    name.includes("-Markdown-"),
  );
  assert.equal(
    await fs.readFile(path.join(temp, backup, "Incoming.md"), "utf8"),
    "# Imported\n\n[[Test]]",
  );
  assert.match(
    await fs.readFile(path.join(temp, backup, "Typing.md"), "utf8"),
    /\*\*Bold\*\*/,
  );
  console.log(
    "Verified native conversion, profile state, table typing and links, layout, plugin fallback, block actions, undo, redo, read-only switching, reload and Markdown import/export",
  );
} finally {
  await app
    .close()
    .catch(() =>
      app
        .evaluate(({ app: electronApp }) => electronApp.exit(0))
        .catch(() => {}),
    );
  await fs.rm(temp, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 150,
  });
}
