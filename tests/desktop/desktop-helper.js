// Shared desktop test fixtures for isolated native Spark vaults and profiles.
import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  importDocument,
  parseDocument,
  project,
} from "../../src/core/document.js";

export async function clickAndWaitForCheckboxState(checkbox, checked) {
  await checkbox.click();
  const state = checkbox
    .page()
    .locator(checked ? ":checked" : ":not(:checked)");
  await checkbox.and(state).waitFor();
}

export function nativeDiskPath(vault, logicalPath) {
  if (/\.md$/i.test(logicalPath)) {
    return path.join(vault, logicalPath + ".spark");
  }
  return path.join(vault, logicalPath);
}

export async function dismissOpenUi(page) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const open = await page
      .locator(
        "dialog[open], .modal, .action-popover, .context-card, .dv-context-menu",
      )
      .count()
      .catch(() => 0);
    if (!open) {
      break;
    }
    await page.keyboard.press("Escape").catch(() => {});
  }
}

export async function findTextPoint(locator, substring, fraction = 0.5) {
  return locator.evaluate(
    (element, { value, ratio }) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const start = node.textContent.indexOf(value);
        if (start < 0) {
          continue;
        }
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + value.length);
        const rect = range.getBoundingClientRect();
        return {
          x: rect.left + rect.width * ratio,
          y: rect.top + rect.height / 2,
        };
      }
      throw new Error(`Text "${value}" not found inside target block`);
    },
    { value: substring, ratio: fraction },
  );
}

export function createScenarioRunner(suiteName) {
  const results = [];

  async function run(name, action, options = {}) {
    if (options.blockedBy) {
      results.push({
        name,
        status: "BLOCKED",
        message: "Blocked by: " + options.blockedBy,
      });
      console.log(`[BLOCKED] ${name}: ${options.blockedBy}`);
      return false;
    }
    try {
      await action();
      results.push({ name, status: "PASS", message: "" });
      console.log(`[PASS] ${name}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({ name, status: "FAIL", message, error });
      console.error(`[FAIL] ${name}: ${message}`);
      return false;
    } finally {
      if (options.afterEach) {
        await options.afterEach().catch(() => {});
      }
    }
  }

  function finish(pageErrors = []) {
    if (pageErrors.length > 0) {
      const message = "Uncaught page errors: " + pageErrors.join("; ");
      results.push({ name: "Uncaught page errors", status: "FAIL", message });
      console.error(`[FAIL] Uncaught page errors: ${message}`);
    }
    const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, NOT_RUN: 0 };
    for (const item of results) {
      counts[item.status] = (counts[item.status] ?? 0) + 1;
    }
    console.log(
      `SUMMARY ${suiteName}: PASS=${counts.PASS} FAIL=${counts.FAIL} BLOCKED=${counts.BLOCKED} NOT_RUN=${counts.NOT_RUN}`,
    );
    const failures = results.filter(
      (item) => item.status === "FAIL" || item.status === "BLOCKED",
    );
    if (failures.length > 0) {
      const lines = failures.map(
        (item) => `- [${item.status}] ${item.name}: ${item.message}`,
      );
      throw new Error(
        `${suiteName} reported ${failures.length} failure(s):\n${lines.join("\n")}`,
      );
    }
  }

  return { run, finish, results };
}

export async function createDesktopWorkspace(prefix, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const vault = path.join(root, options.vaultName ?? "vault");
  const profile = path.join(root, "profile");
  await fs.mkdir(vault, { recursive: true });
  await fs.mkdir(profile, { recursive: true });

  const localState = {
    last: vault,
    vaults: {},
    layouts: {},
    plugins: {},
    ...(options.local ?? {}),
  };
  await fs.writeFile(
    path.join(profile, "local.json"),
    JSON.stringify(localState),
  );

  if (options.preferences) {
    await fs.writeFile(
      path.join(profile, "preferences.json"),
      JSON.stringify(options.preferences),
    );
  }

  async function writeNativeNote(logicalPath, markdown) {
    const file = nativeDiskPath(vault, logicalPath);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const raw = importDocument(markdown);
    // Stage through a .spark-<uuid> sibling (ignored by the indexer) so
    // concurrent reads never observe a truncated 0-byte file mid-write.
    const temporary = file + ".spark-" + randomUUID();
    await fs.writeFile(temporary, raw);
    await fs.rename(temporary, file);
    return parseDocument(raw);
  }

  async function readNativeNote(logicalPath) {
    const file = nativeDiskPath(vault, logicalPath);
    const raw = await fs.readFile(file, "utf8");
    const document = parseDocument(raw);
    return { raw, document, text: project(document) };
  }

  async function waitForSavedNote(logicalPath, predicate, timeoutMs = 7000) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    let lastState = null;
    while (Date.now() < deadline) {
      try {
        lastState = await readNativeNote(logicalPath);
        if (predicate(lastState)) {
          return lastState;
        }
      } catch (error) {
        lastError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (lastState) {
      throw new Error(
        `Timed out waiting for ${logicalPath} to match predicate. Latest projected text:\n${lastState.text}`,
      );
    }
    throw lastError ?? new Error(`Timed out waiting for ${logicalPath}`);
  }

  async function waitForCondition(check, description, timeoutMs = 7000) {
    const deadline = Date.now() + timeoutMs;
    let lastValue;
    while (Date.now() < deadline) {
      lastValue = await check();
      if (lastValue) {
        return lastValue;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for ${description}`);
  }

  async function launchApp(launchOptions = {}) {
    const args = ["--user-data-dir=" + profile, "--disable-gpu"];
    if (!process.env.SPARK_BINARY) {
      args.push(".");
    }
    const app = await electron.launch({
      args,
      executablePath: process.env.SPARK_BINARY,
      timeout: launchOptions.launchTimeout ?? 20000,
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(launchOptions.defaultTimeout ?? 7000);
    const errors = [];
    page.on("pageerror", (error) => {
      console.error(error);
      errors.push(error.message);
    });
    if (launchOptions.viewport) {
      await page.setViewportSize(launchOptions.viewport);
    }
    return { app, page, errors };
  }

  async function cleanup(app) {
    if (app) {
      await app
        .close()
        .catch(() =>
          app
            .evaluate(({ app: electronApp }) => electronApp.exit(0))
            .catch(() => {}),
        );
    }
    await fs.rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 150,
    });
  }

  return {
    root,
    vault,
    profile,
    writeNativeNote,
    readNativeNote,
    waitForSavedNote,
    waitForCondition,
    launchApp,
    cleanup,
  };
}
