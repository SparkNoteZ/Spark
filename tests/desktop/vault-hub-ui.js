// Exercise VaultHub entry page, vault CRUD, direct-in-destination import, ImportReport (success/warnings/failure), and startup preference.
import { _electron as electron } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseDocument, project } from "../../src/core/document.js";
import { clickAndWaitForCheckboxState } from "./desktop-helper.js";

const temp = await fs.mkdtemp(path.join(os.tmpdir(), "spark-vault-hub-"));
const profile = path.join(temp, "profile");
const notebooksDir = path.join(temp, "notebooks");
const legacyVault = path.join(temp, "legacy-md");
const directDest = path.join(temp, "converted-spark");
const nonEmptyDest = path.join(temp, "non-empty");
await fs.mkdir(profile, { recursive: true });
await fs.mkdir(notebooksDir, { recursive: true });
await fs.mkdir(legacyVault, { recursive: true });
await fs.mkdir(directDest, { recursive: true });
await fs.mkdir(nonEmptyDest, { recursive: true });

await fs.writeFile(
  path.join(legacyVault, "Guide.md"),
  "# Guide\n\n[[MissingNote]]",
);
await fs.writeFile(path.join(legacyVault, "photo.png"), Buffer.from([1, 2, 3]));
await fs.writeFile(path.join(nonEmptyDest, "keep.txt"), "do not touch");

async function launch() {
  const args = ["--user-data-dir=" + profile, "--disable-gpu"];
  if (!process.env.SPARK_BINARY) {
    args.push(".");
  }
  const app = await electron.launch({
    args,
    executablePath: process.env.SPARK_BINARY,
    timeout: 20000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (error) => {
    console.error(error);
    errors.push(error.message);
  });
  return { app, page, errors };
}

let app;
try {
  const first = await launch();
  app = first.app;
  const page = first.page;

  // 1. Clean launch lands on VaultHub.
  await page.getByRole("heading", { name: "Welcome to Spark" }).waitFor();

  // 2. Create a new vault directly via the New vault dialog.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
  }, notebooksDir);

  await page.locator(".vault-hub-body").waitFor();
  for (const [width, height] of [
    [1440, 900],
    [800, 600],
  ]) {
    await app.evaluate(
      ({ BrowserWindow }, [w, h]) =>
        BrowserWindow.getAllWindows()[0].setSize(w, h),
      [width, height],
    );
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page
      .getByRole("button", { name: "New vault", exact: true })
      .waitFor();
    assert.ok(
      (await page.locator(".vault-hub-body").boundingBox()).width <= 640,
    );
    assert.ok(
      await page
        .locator(".vault-hub-scroll")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
  }
  await page.getByRole("button", { name: "New vault", exact: true }).click();
  await page.getByLabel("Vault name", { exact: true }).fill("Personal");
  await page
    .getByRole("button", { name: "Choose folder", exact: true })
    .click();
  await page.getByRole("button", { name: "Create vault", exact: true }).click();

  // Workspace opens inside notebooks/Personal.
  await page.locator(".vault-trigger").getByText("Personal").waitFor();
  const createdPath = await fs.realpath(path.join(notebooksDir, "Personal"));
  assert.equal(
    (await page.evaluate(() => window.spark.init())).root,
    createdPath,
  );

  // Create a note inline in Files and write content before leaving.
  await page
    .locator(".explorer-header")
    .getByTitle("New note", { exact: true })
    .click();
  await page.locator(".file-create-input").fill("Ideas");
  await page.locator(".file-create-input").press("Enter");
  const editor = page.locator(
    '.editor[data-note-path="Ideas.md"] .spark-page:visible',
  );
  await editor.waitFor();
  await editor.click();
  await page.keyboard.type("Saved before hub");

  // 3. Click "All vaults" button in app bar to flush edits and return to VaultHub.
  await page.getByRole("button", { name: "All vaults", exact: true }).click();
  await page.getByRole("heading", { name: "Your vaults" }).waitFor();
  const savedRaw = await fs.readFile(
    path.join(createdPath, "Ideas.md.spark"),
    "utf8",
  );
  assert.equal(project(parseDocument(savedRaw)), "Saved before hub");

  // Card shows Personal with Spark badge and 1 note.
  const personalCard = page.locator(".vault-card").filter({
    hasText: "Personal",
  });
  await personalCard.waitFor();
  const list = page.locator(".vault-hub-list");
  // Exercise overflow with a synthetic long list without creating extra vaults.
  assert.ok(
    await list.evaluate((container) => {
      const row = container.firstElementChild;
      const copies = Array.from({ length: 29 }, () => row.cloneNode(true));
      container.append(...copies);
      const scrolls = container.scrollHeight > container.clientHeight;
      copies.forEach((copy) => copy.remove());
      return scrolls;
    }),
  );
  await personalCard.getByText("1 note", { exact: true }).waitFor();

  // 4. Rename vault on disk from its action menu.
  await personalCard
    .getByRole("button", { name: "Vault actions", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page.locator(".modal input").fill("Studio");
  await page.locator(".modal button.primary").click();

  const studioCard = page.locator(".vault-card").filter({ hasText: "Studio" });
  await studioCard.waitFor();
  const studioPath = await fs.realpath(path.join(notebooksDir, "Studio"));
  assert.equal(await fs.lstat(createdPath).catch(() => null), null);
  assert.ok(await fs.stat(path.join(studioPath, "Ideas.md.spark")));

  // Reopening the renamed vault retains the note.
  await studioCard.locator(".vault-card-main").click();
  await page.getByTitle("Ideas.md", { exact: true }).first().click();
  await page
    .locator('.editor[data-note-path="Ideas.md"] .spark-page')
    .getByText("Saved before hub", { exact: true })
    .waitFor();
  await page.getByRole("button", { name: "All vaults", exact: true }).click();
  await page.getByRole("heading", { name: "Your vaults" }).waitFor();

  // 5. Direct-in-destination Markdown import from VaultHub shows ImportReport with warnings & succeeded items.
  await app.evaluate(
    ({ dialog }, queue) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [queue.shift()],
      });
      dialog.showMessageBox = async () => ({ response: 1 });
    },
    [legacyVault, directDest],
  );
  await page
    .getByRole("button", { name: "Import Markdown vault", exact: true })
    .click();

  await page
    .getByRole("heading", { name: "Vault imported with warnings" })
    .waitFor();
  await page
    .locator(".import-items")
    .getByText("Guide.md → MissingNote", { exact: true })
    .waitFor();
  await page.getByRole("tab", { name: /Converted notes/ }).click();
  await page
    .locator(".import-items")
    .getByText("Guide.md", { exact: true })
    .waitFor();
  await page.getByRole("tab", { name: /Copied files/ }).click();
  await page
    .locator(".import-items")
    .getByText("photo.png", { exact: true })
    .waitFor();

  // Files were created directly inside directDest (no *-Spark-* subfolder).
  const destEntries = (await fs.readdir(directDest)).sort();
  assert.deepEqual(destEntries, ["Guide.md.spark", "photo.png"]);

  // Clicking "Open Spark vault" opens directDest directly.
  await page.getByRole("button", { name: "Open Spark vault" }).click();
  await page.locator(".vault-trigger").getByText("converted-spark").waitFor();
  assert.equal(
    (await page.evaluate(() => window.spark.init())).root,
    await fs.realpath(directDest),
  );
  await page.getByRole("button", { name: "All vaults", exact: true }).click();
  await page.getByRole("heading", { name: "Your vaults" }).waitFor();

  // 6. Importing into a non-empty folder displays failure report and leaves existing files intact.
  await app.evaluate(
    ({ dialog }, queue) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [queue.shift()],
      });
    },
    [legacyVault, nonEmptyDest],
  );
  await page
    .getByRole("button", { name: "Import Markdown vault", exact: true })
    .click();
  await page.getByRole("heading", { name: "Vault import failed" }).waitFor();
  await page
    .locator(".import-items")
    .getByText("Choose an empty destination folder", { exact: true })
    .waitFor();
  assert.equal(
    await fs.readFile(path.join(nonEmptyDest, "keep.txt"), "utf8"),
    "do not touch",
  );
  await page
    .getByRole("button", { name: "Back to vaults", exact: true })
    .click();
  await page.getByRole("heading", { name: "Your vaults" }).waitFor();

  // 7. Remove from list keeps files on disk.
  const convertedCard = page
    .locator(".vault-card")
    .filter({ hasText: "converted-spark" });
  await convertedCard
    .getByRole("button", { name: "Vault actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Remove from list", exact: true })
    .click();
  await convertedCard.waitFor({ state: "detached" });
  assert.ok(await fs.stat(path.join(directDest, "Guide.md.spark")));

  // 8. Move to trash requires confirmation and removes the folder.
  await app.evaluate(({ shell }) => {
    const nodeFs = process.getBuiltinModule("node:fs/promises");
    shell.trashItem = async (target) => {
      await nodeFs.rm(target, { recursive: true, force: true });
    };
  });
  const disposableCard = page
    .locator(".vault-card")
    .filter({ hasText: "Studio" });
  await disposableCard
    .getByRole("button", { name: "Vault actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Move to trash", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Move to trash", exact: true })
    .click();
  await disposableCard.waitFor({ state: "detached" });
  assert.equal(await fs.lstat(studioPath).catch(() => null), null);

  // 9. Enable "Show vault manager on startup", open a vault, relaunch -> lands on VaultHub.
  await clickAndWaitForCheckboxState(
    page.getByRole("switch", { name: "Show vault manager on startup" }),
    true,
  );
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
  }, directDest);
  await page.getByRole("button", { name: "Open vault", exact: true }).click();
  await page.locator(".vault-trigger").getByText("converted-spark").waitFor();
  assert.deepEqual(first.errors, []);
  await app.close();
  app = undefined;

  const second = await launch();
  app = second.app;
  await second.page.getByRole("heading", { name: "Your vaults" }).waitFor();
  await second.page
    .locator(".vault-card")
    .filter({ hasText: "converted-spark" })
    .waitFor();
  assert.deepEqual(second.errors, []);

  console.log(
    "Verified VaultHub CRUD, direct-in-destination import, ImportReport success/warnings/failure, trash confirmation, and startup preference",
  );
} finally {
  if (app) {
    await app
      .close()
      .catch(() =>
        app
          .evaluate(({ app: electronApp }) => electronApp.exit(0))
          .catch(() => {}),
      );
  }
  await fs.rm(temp, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 150,
  });
}
