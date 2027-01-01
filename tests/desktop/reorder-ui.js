// Verify the live preview before pointer-up, then compare the persisted order.
import assert from "node:assert/strict";
import { createDesktopWorkspace } from "./desktop-helper.js";

const workspace = await createDesktopWorkspace("spark-reorder-", {
  preferences: { animations: true },
});
const name = "Reorder.md";
const source = [
  "First",
  "Second",
  "Third",
  "| Name | Score |\n| --- | --- |\n| Alex | 10 |\n| Sam | 20 |",
  "| نام | شهر |\n| --- | --- |\n| سارا | شیراز |\n| رضا | تهران |",
].join("\n\n");
await workspace.writeNativeNote(name, source);
const { app, page, errors } = await workspace.launchApp({
  viewport: { width: 1250, height: 950 },
});
try {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByTitle(name, { exact: true }).first().click();
  const editor = page.locator(".spark-page:visible");
  await editor.locator("table").last().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const handles = editor.locator(":scope > .block-handle");
  const blocks = editor.locator(":scope > [data-block-id]");
  const marker = page.locator(".reorder-destination:visible");
  async function preview(handle, destination, lifted, neighbor, axis) {
    await handle.scrollIntoViewIfNeeded();
    const start = await handle.boundingBox();
    const end = await destination.boundingBox();
    const a = await lifted.boundingBox();
    const b = await neighbor.boundingBox();
    await page.mouse.move(
      start.x + start.width / 2,
      start.y + start.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, {
      steps: 10,
    });
    await marker.waitFor();
    await workspace.waitForCondition(async () => {
      const first = await lifted.boundingBox();
      const second = await neighbor.boundingBox();
      return (first[axis] - a[axis]) * (second[axis] - b[axis]) < -10;
    }, "Source follows the pointer and the neighbor slides into its place");
  }
  await preview(
    handles.first(),
    handles.nth(2),
    blocks.first(),
    blocks.nth(1),
    "y",
  );
  assert.equal((await workspace.readNativeNote(name)).text, source);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await marker.waitFor({ state: "detached" });
  assert.equal(await blocks.first().textContent(), "First");
  const tables = editor.locator(".tableWrapper");
  for (const [i, expectedRow, expectedCol] of [
    [0, "| Sam | 20 |", "| 20 | Sam |"],
    [1, "| رضا | تهران |", "| تهران | رضا |"],
  ]) {
    const table = tables.nth(i);
    const rows = table.locator(".table-row-handle");
    const cols = table.locator(".table-col-handle");
    await rows.nth(2).waitFor();
    assert.equal(await cols.count(), 2);
    assert.equal(await table.getAttribute("dir"), i ? "rtl" : "ltr");
    const cells = table.locator("td");
    const grip = handles.nth(i + 3);
    const opacity = (locator) =>
      locator.evaluate((el) => getComputedStyle(el).opacity);
    await cells.first().hover();
    await workspace.waitForCondition(
      async () => (await opacity(grip)) === "0",
      "table block grip hides over cells",
    );
    assert.equal(await opacity(rows.nth(1)), "1");
    assert.equal(await opacity(cols.first()), "1");
    assert.equal(await opacity(rows.nth(2)), "0.32");
    assert.equal(await opacity(cols.last()), "0.32");
    await cells.nth(3).hover();
    assert.equal(await opacity(rows.nth(1)), "0.32");
    assert.equal(await opacity(cols.first()), "0.32");
    assert.equal(await opacity(rows.nth(2)), "1");
    assert.equal(await opacity(cols.last()), "1");
    await grip.hover();
    await workspace.waitForCondition(
      async () => (await opacity(grip)) === "1",
      "direct hover reveals the whole-table grip",
    );
    assert.equal(await opacity(rows.nth(2)), "0.32");
    assert.equal(await opacity(cols.last()), "0.32");
    await preview(rows.nth(1), rows.nth(2), cells.nth(0), cells.nth(2), "y");
    await page.mouse.up();
    const saved = await workspace.waitForSavedNote(
      name,
      ({ text }) => text.split("\n\n")[i + 3].split("\n")[2] === expectedRow,
    );
    await preview(cols.first(), cols.last(), cells.first(), cells.nth(1), "x");
    await page.mouse.up();
    await workspace.waitForSavedNote(
      name,
      ({ text }) => text.split("\n\n")[i + 3].split("\n")[2] === expectedCol,
    );
    await page.keyboard.press("Control+z");
    await workspace.waitForSavedNote(name, ({ text }) => text === saved.text);
    await page.keyboard.press("Control+Shift+z");
    await workspace.waitForSavedNote(name, ({ text }) =>
      text.includes(expectedCol),
    );
  }
  await page.locator('.mode-switch button[aria-label="Read-only"]').click();
  await editor.locator("table").first().waitFor();
  assert.equal(
    await editor.locator(".table-grips button, .block-handle").count(),
    0,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Verified live block preview, Escape, LTR/RTL row and column moves, persistence and history.",
  );
} finally {
  await workspace.cleanup(app);
}
