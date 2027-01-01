// Two independent devices see the same shared folders but have separate app state,
// including independent local core-plugin choices across profile switches and restarts.
import { _electron as electron } from "playwright";
import { encodeDocument } from "../../src/core/document.js";
import { digest } from "../../src/main/files.js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "spark-profiles-"));
const vault = path.join(temporary, "Documents");
const shared = path.join(temporary, "Preferences");
const sharedAlt = path.join(temporary, "PreferencesAlt");
await fs.mkdir(vault);
await fs.mkdir(shared);
await fs.mkdir(sharedAlt);
await fs.writeFile(
  path.join(vault, "Text.md.spark"),
  encodeDocument("# Shared note"),
);
await fs.writeFile(
  path.join(sharedAlt, "preferences.json"),
  JSON.stringify({ theme: "light", snapshots: true }),
);

async function device(name, dialogPaths = []) {
  const args = [
    "--user-data-dir=" + path.join(temporary, name),
    "--disable-gpu",
  ];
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
  await app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [paths.shift()],
      });
    },
    [...dialogPaths],
  );
  return { app, page };
}

async function closeApp(app) {
  await app
    .close()
    .catch(() =>
      app
        .evaluate(({ app: electronApp }) => electronApp.exit(0))
        .catch(() => {}),
    );
}

try {
  let identifier;
  for (const name of ["First", "Second"]) {
    const { app, page } = await device(name, [vault, shared]);
    try {
      await page.getByText("Open vault", { exact: true }).click();
      await page.getByTitle("Text.md", { exact: true }).first().click();
      await page.locator(".spark-page h1").first().waitFor();

      // Fresh installations start with Local history disabled.
      assert.equal(
        await page.getByTitle("History", { exact: true }).count(),
        0,
      );
      await assert.rejects(
        page.evaluate(() => window.spark.history({ name: "Text.md" })),
        /Local history is disabled/,
      );

      await page.getByTitle("Settings", { exact: true }).first().click();
      await page.getByRole("button", { name: "Sync & backup" }).click();
      await page.getByText("Choose profile folder", { exact: true }).click();
      await page.getByText(shared, { exact: true }).waitFor();

      if (name === "First") {
        const registry = JSON.parse(
          await fs.readFile(path.join(temporary, name, "local.json"), "utf8"),
        );
        assert.equal(registry.corePlugins["local-history"], false);
        identifier = registry.vaults[vault];
        await page.getByTitle("Text.md", { exact: true }).first().click();
        await page.getByTitle("Bookmark", { exact: true }).first().click();
        await page.getByTitle("Settings", { exact: true }).first().click();
        await page.getByRole("button", { name: "dark", exact: true }).click();
        await page.locator("html[data-theme=dark]").waitFor();

        // Toggle Local history ON on First account and verify shared preferences stay untouched.
        const sharedPrefsBefore = await fs.readFile(
          path.join(shared, "preferences.json"),
          "utf8",
        );
        await page.getByRole("button", { name: "Plugins" }).click();
        const historySwitch = page.getByRole("switch", {
          name: "Local history",
          exact: true,
        });
        assert.equal(await historySwitch.isChecked(), false);
        await historySwitch.click();
        assert.equal(await historySwitch.isChecked(), true);
        const sharedPrefsAfter = await fs.readFile(
          path.join(shared, "preferences.json"),
          "utf8",
        );
        assert.equal(sharedPrefsAfter, sharedPrefsBefore);
        assert.equal(sharedPrefsAfter.includes("corePlugins"), false);

        // History button becomes visible immediately without restarting.
        await page.getByTitle("Text.md", { exact: true }).first().click();
        await page.getByTitle("History", { exact: true }).first().waitFor();
      } else {
        await page.locator("html[data-theme=dark]").waitFor();
        // Second account keeps Local history OFF despite sharing the profile with First.
        await page.getByRole("button", { name: "Plugins" }).click();
        const historySwitch = page.getByRole("switch", {
          name: "Local history",
          exact: true,
        });
        assert.equal(await historySwitch.isChecked(), false);

        await page.getByRole("button", { name: "Sync & backup" }).click();
        await page.getByText("Link shared ID", { exact: true }).click();
        await page.locator(".modal input").fill(identifier);
        await page.locator(".modal button.primary").click();
        await page.getByTitle("Bookmarks", { exact: true }).first().click();
        await page
          .locator(".panel:visible button")
          .getByText("Text.md", { exact: true })
          .or(
            page
              .locator(".panel:visible button")
              .filter({ hasText: "Text.md" }),
          )
          .first()
          .waitFor();
        await page.getByTitle("Settings", { exact: true }).first().click();
        await page.getByRole("button", { name: "Languages" }).click();
        await page
          .getByLabel("Interface language", { exact: true })
          .selectOption("fa");
        await page.locator("main[dir=rtl]").waitFor();
      }
      await page.keyboard.press("Control+s");
      await page.waitForTimeout(500);
      const local = JSON.parse(
        await fs.readFile(path.join(temporary, name, "local.json"), "utf8"),
      );
      assert.ok(local.layouts[vault]);
      assert.equal(local.corePlugins["local-history"], name === "First");
      assert.deepEqual(await fs.readdir(vault), ["Text.md.spark"]);
    } finally {
      await closeApp(app);
    }
  }

  // Switch Second account to a different shared profile with legacy snapshots: true,
  // then back to shared, and restart both accounts to confirm local choices persist independently.
  {
    const { app, page } = await device("Second", [sharedAlt, shared]);
    try {
      await page.locator("main[dir=rtl]").waitFor();
      await page.getByTitle("تنظیمات", { exact: true }).first().click();
      await page.getByRole("button", { name: "همگام‌سازی و پشتیبان" }).click();
      await page.getByText("انتخاب پوشهٔ تنظیمات", { exact: true }).click();
      await page.getByText(sharedAlt, { exact: true }).waitFor();
      await page.locator("html[data-theme=light]").waitFor();

      await page.getByRole("button", { name: "Plugins" }).click();
      const historySwitch = page.getByRole("switch", {
        name: "Local history",
        exact: true,
      });
      assert.equal(await historySwitch.isChecked(), false);

      // Switch back to the original shared profile.
      await page.getByRole("button", { name: "Sync & backup" }).click();
      await page.getByText("Choose profile folder", { exact: true }).click();
      await page.getByText(shared, { exact: true }).waitFor();
      await page.locator("main[dir=rtl]").waitFor();
      await page.getByTitle("تنظیمات", { exact: true }).first().click();

      // Edit and save on Second account while Local history is OFF: no history folder is created.
      await page.getByTitle("Text.md", { exact: true }).first().click();
      assert.equal(
        await page.getByTitle("تاریخچه", { exact: true }).count(),
        0,
      );
      await page.locator(".spark-page h1").first().click();
      await page.keyboard.press("End");
      await page.keyboard.type(" edited");
      await page.keyboard.press("Control+s");
      await page.waitForTimeout(500);
      const secondHistoryRoot = path.join(temporary, "Second", "history");
      await assert.rejects(fs.lstat(secondHistoryRoot), { code: "ENOENT" });
    } finally {
      await closeApp(app);
    }
  }

  // Restart First account and verify Local history stayed ON and records revisions on save.
  {
    const { app, page } = await device("First");
    try {
      await page.locator("main[dir=rtl]").waitFor();
      await page.getByTitle("Text.md", { exact: true }).first().click();
      await page.getByTitle("تاریخچه", { exact: true }).first().waitFor();
      await page.locator(".spark-page h1").first().click();
      await page.keyboard.press("End");
      await page.keyboard.type(" tracked");
      await page.keyboard.press("Control+s");
      await page.waitForTimeout(500);

      const firstHistoryFolder = path.join(
        temporary,
        "First",
        "history",
        digest(await fs.realpath(vault)),
        digest("Text.md"),
      );
      const files = await fs.readdir(firstHistoryFolder);
      assert.ok(files.some((name) => name.endsWith(".md.spark")));
    } finally {
      await closeApp(app);
    }
  }

  const prefs = JSON.parse(
    await fs.readFile(path.join(shared, "preferences.json"), "utf8"),
  );
  assert.equal(prefs.language, "fa");
  assert.deepEqual(prefs["marks-" + identifier], ["Text.md"]);
  assert.equal(Object.hasOwn(prefs, "corePlugins"), false);
  assert.equal(Object.hasOwn(prefs, "snapshots"), false);
  assert.equal(JSON.stringify(prefs).includes(temporary), false);

  // Verify all three legacy upgrade cases end-to-end in Electron:
  // explicit snapshots: true, explicit snapshots: false, and absent snapshots key.
  for (const [account, legacyPrefs, expectedEnabled] of [
    ["UpgradeOn", { snapshots: true }, true],
    ["UpgradeOff", { snapshots: false }, false],
    ["UpgradeUnset", {}, true],
  ]) {
    const dir = path.join(temporary, account);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "local.json"),
      JSON.stringify({
        last: vault,
        vaults: { [vault]: "legacy-" + account },
        layouts: {},
        plugins: {},
      }),
    );
    await fs.writeFile(
      path.join(dir, "preferences.json"),
      JSON.stringify(legacyPrefs),
    );
    const { app, page } = await device(account);
    try {
      await page.getByTitle("Text.md", { exact: true }).first().click();
      await page.locator(".spark-page h1").first().waitFor();
      if (expectedEnabled) {
        await page.getByTitle("History", { exact: true }).first().waitFor();
      } else {
        assert.equal(
          await page.getByTitle("History", { exact: true }).count(),
          0,
        );
        await assert.rejects(
          page.evaluate(() => window.spark.history({ name: "Text.md" })),
          /Local history is disabled/,
        );
      }
      const migratedLocal = JSON.parse(
        await fs.readFile(path.join(dir, "local.json"), "utf8"),
      );
      assert.equal(migratedLocal.corePlugins["local-history"], expectedEnabled);
    } finally {
      await closeApp(app);
    }
  }

  // Verify offline shared profile during first upgraded launch defers migration
  // instead of enabling history or locking in a wrong choice, then migrates accurately once reconnected.
  {
    const account = "UpgradeOfflineShared";
    const dir = path.join(temporary, account);
    const offlineProfile = path.join(temporary, "OfflineSharedProfile");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "local.json"),
      JSON.stringify({
        last: vault,
        profile: offlineProfile,
        vaults: { [vault]: "legacy-offline" },
        layouts: {},
        plugins: {},
      }),
    );

    // Launch while offlineProfile does not exist yet: History stays OFF and migration is not finalized.
    {
      const { app, page } = await device(account);
      try {
        await page.getByTitle("Text.md", { exact: true }).first().click();
        await page.locator(".spark-page h1").first().waitFor();
        assert.equal(
          await page.getByTitle("History", { exact: true }).count(),
          0,
        );
        await assert.rejects(
          page.evaluate(() => window.spark.history({ name: "Text.md" })),
          /Local history is disabled/,
        );
        await assert.rejects(
          page.evaluate(() => window.spark.preferences({ theme: "light" })),
          /Preferences are unavailable/,
        );
        await assert.rejects(
          fs.stat(path.join(offlineProfile, "preferences.json")),
          { code: "ENOENT" },
        );
        await page.keyboard.press("Control+s");
        await page.waitForTimeout(300);
        const deferredLocal = JSON.parse(
          await fs.readFile(path.join(dir, "local.json"), "utf8"),
        );
        assert.equal(deferredLocal.corePlugins?.["local-history"], undefined);
      } finally {
        await closeApp(app);
      }
    }

    // A corrupt profile must not prevent startup or be overwritten by settings.
    await fs.mkdir(offlineProfile, { recursive: true });
    const corruptProfile = path.join(offlineProfile, "preferences.json");
    await fs.writeFile(corruptProfile, "{corrupt");
    {
      const { app, page } = await device(account);
      try {
        await page.getByTitle("Text.md", { exact: true }).first().click();
        await page.locator(".spark-page h1").first().waitFor();
        await assert.rejects(
          page.evaluate(() => window.spark.preferences({ theme: "light" })),
          /Preferences are unavailable/,
        );
        assert.equal(await fs.readFile(corruptProfile, "utf8"), "{corrupt");
        const local = JSON.parse(
          await fs.readFile(path.join(dir, "local.json"), "utf8"),
        );
        assert.equal(local.historyMigrationProfile, offlineProfile);
        assert.equal(local.corePlugins?.["local-history"], undefined);
      } finally {
        await closeApp(app);
      }
    }

    // Reconnect shared profile with snapshots: false and relaunch.
    await fs.writeFile(
      path.join(offlineProfile, "preferences.json"),
      JSON.stringify({ snapshots: false }),
    );
    {
      const { app, page } = await device(account);
      try {
        await page.getByTitle("Text.md", { exact: true }).first().click();
        await page.locator(".spark-page h1").first().waitFor();
        assert.equal(
          await page.getByTitle("History", { exact: true }).count(),
          0,
        );
        const finalizedLocal = JSON.parse(
          await fs.readFile(path.join(dir, "local.json"), "utf8"),
        );
        assert.equal(finalizedLocal.corePlugins["local-history"], false);
      } finally {
        await closeApp(app);
      }
    }
  }

  console.log(
    "Verified clean startup, independent profiles, shared bookmarks, RTL, local layouts, profile-independent core plugins and all upgrade paths",
  );
} finally {
  await fs.rm(temporary, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 150,
  });
}
