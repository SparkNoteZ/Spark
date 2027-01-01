import assert from "node:assert/strict";
import { createDesktopWorkspace } from "./desktop-helper.js";

function hintContent(block) {
  return block.evaluate(
    (element) => getComputedStyle(element, "::before").content,
  );
}

const workspace = await createDesktopWorkspace("spark-empty-block-hint-");
let app;
try {
  await workspace.writeNativeNote("Hint.md", "First paragraph");
  const launched = await workspace.launchApp();
  app = launched.app;
  const { page } = launched;
  await page.getByTitle("Hint.md", { exact: true }).first().click();
  const editor = page.locator(".spark-page.ProseMirror");
  const start = editor.getByText("First paragraph", { exact: true });
  await start.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  const hint = editor.locator("p[data-empty-hint]");
  await hint.waitFor();
  assert.equal(
    await hint.getAttribute("data-empty-hint"),
    "Start typing or press / for blocks…",
  );
  assert.equal(await hint.textContent(), "");
  assert.equal(await hintContent(hint), "none");
  await hint.hover();
  assert.match(await hintContent(hint), /Start typing/);

  await page.keyboard.press("/");
  await page.getByPlaceholder("Search blocks…").waitFor();
  await page.keyboard.press("Escape");
  await hint.waitFor();
  await page.keyboard.type("Second paragraph");
  await hint.waitFor({ state: "detached" });
  await workspace.waitForSavedNote(
    "Hint.md",
    ({ text }) => text === "First paragraph\n\nSecond paragraph",
  );

  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const firstEmpty = hint.nth(0);
  const secondEmpty = hint.nth(1);
  await secondEmpty.waitFor();
  await firstEmpty.hover();
  assert.match(await hintContent(firstEmpty), /Start typing/);
  assert.equal(await hintContent(secondEmpty), "none");
  await secondEmpty.hover();
  assert.equal(await hintContent(firstEmpty), "none");
  assert.match(await hintContent(secondEmpty), /Start typing/);
  await start.hover();
  assert.equal(await hintContent(secondEmpty), "none");
  await page
    .locator('.mode-switch button[aria-label="Read-only"]:visible')
    .click();
  await hint.waitFor({ state: "detached" });
  console.log(
    "Verified hover-only empty paragraph hints, slash menu, typing and Read-only mode",
  );
} finally {
  await workspace.cleanup(app);
}
