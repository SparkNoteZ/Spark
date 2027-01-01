// Compare actual glyph locations before and after a Live editor click.
import { _electron as electron } from "playwright";
import { importDocument, readSource } from "../../src/core/document.js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
const root = await fs.mkdtemp(path.join(os.tmpdir(), "spark-layout-"));
const vault = path.join(root, "vault");
const profile = path.join(root, "profile");
await fs.mkdir(vault);
await fs.mkdir(profile);
const text =
  "**مسیر دسترسی حافظه و محل اعمال مجوز.** [معماری امتیازی](https://example.org) حالت‌های M/S/U و CSRها را معرفی می‌کند و " +
  "یادداشت کش مدخل خوبی برای MMU و TLB دارد. این دو را با دنبال‌کردن یک `load` در حالت کاربر به هم وصل کن. " +
  "ترجمهٔ آدرس، مجوز صفحه، کنترل دسترسی فیزیکی با PMP و رسیدگی به trap را در همان مثال توضیح بده. در متن فعلی، page fault عمدتاً با نبودن صفحه در RAM توضیح داده شده، درحالی‌که نقض مجوز صفحه هم می‌تواند آن را ایجاد کند. " +
  "[مشخصات معماری امتیازی RISC-V](https://example.org) و [[Note|یادداشت TEE]]";
const cases = {
  Numbered:
    "5. " +
    text +
    "\n\n6. **یک مدل تهدید کامل برای یک سامانه.** سخت‌افزار و نرم‌افزار\n\n7. **یک سوال پژوهشی** برای بررسی",
  Bullets: "- " + text + "\n- **مورد دوم** برای بررسی",
  Paragraph: text,
  Loose: "- " + text + "\n\n- **مورد دوم** برای بررسی",
  Mixed:
    "**متن فارسی** به همراه [C++](https://example.org) و \`x++\` و **RISC-V** در این مقاله. " +
    text,
  Tasks: "- [ ] " + text + "\n\n- [x] **مورد دوم** برای بررسی",
  Continuation:
    "1. " + text + "\n   این بخش ادامهٔ همان مورد است.\n2. **دومین** مورد",
  Indented: "  " + text,
  Lines: "این یک پاراگراف آزمایشی است.\n" + text,
};
for (const [name, source] of Object.entries(cases)) {
  await fs.writeFile(
    path.join(vault, name + ".md.spark"),
    importDocument(source + "\n\nپایان"),
  );
}
const selectionCases = {
  "Select English": "**Alpha** beta!\ncontinued",
  "Select Persian": "**این متن** فارسی است.\nادامهٔ متن",
};
for (const [name, source] of Object.entries(selectionCases)) {
  await fs.writeFile(
    path.join(vault, name + ".md.spark"),
    importDocument(source),
  );
}
await fs.writeFile(
  path.join(profile, "local.json"),
  JSON.stringify({ last: vault, vaults: {}, layouts: {}, plugins: {} }),
);
const args = ["--user-data-dir=" + profile, "--disable-gpu"];
if (!process.env.SPARK_BINARY) {
  args.push(".");
}
const app = await electron.launch({
  args,
  executablePath: process.env.SPARK_BINARY,
});
const page = await app.firstWindow();
page.setDefaultTimeout(5000);
function geometry(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const positions = [];
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement.closest("button")) {
      continue;
    }
    for (let i = 0; i < node.length; i++) {
      if (!node.data[i].trim() || node.data[i] === "\u200b") {
        continue;
      }
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const rect = range.getBoundingClientRect();
      positions.push([node.data[i], rect.x, rect.y]);
    }
  }
  return positions;
}
function markerGeometry(rows) {
  return rows.map((row) => {
    const parent = row.parentElement;
    const marker = getComputedStyle(row, "::marker");
    const box = row.getBoundingClientRect();
    const number = parent.start + Array.from(parent.children).indexOf(row);
    return [
      parent.tagName === "OL" ? number + "." : "•",
      box.right,
      box.y,
      marker.fontSize,
      marker.content,
    ];
  });
}
try {
  for (const [width, name] of [
    [820, "Select English"],
    [1540, "Select Persian"],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page
      .getByTitle(name + ".md", { exact: true })
      .first()
      .click();
    const editor = page.locator(".editor:visible").last();
    await editor.locator("strong").click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("Control+Shift+End");
    const bounds = await editor.evaluate((editor) => {
      const content = editor.querySelector(".spark-page");
      const box = content.getBoundingClientRect();
      const styles = getComputedStyle(content);
      const left = box.left + parseFloat(styles.paddingLeft);
      const right = box.right - parseFloat(styles.paddingRight);
      const selection = window.getSelection();
      const rects = Array.from(selection.getRangeAt(0).getClientRects()).filter(
        (rect) => rect.width > 0,
      );
      return {
        text: selection.toString(),
        inside:
          rects.length > 0 &&
          rects.every(
            (rect) => rect.left >= left - 1 && rect.right <= right + 1,
          ),
      };
    });

    assert.ok(
      bounds.text.includes(name === "Select English" ? "Alpha" : "این متن"),
    );
    assert.ok(bounds.inside, name + " selection stays inside text column");
    assert.equal(
      readSource(
        await fs.readFile(path.join(vault, name + ".md.spark"), "utf8"),
        true,
      ),
      selectionCases[name],
    );
  }
  console.log(
    "Verified multi-line Live selection stays inside the English and Persian text column.",
  );
  let worst = 0;
  for (const width of [1180, 820, 1540]) {
    await page.setViewportSize({ width, height: 1100 });
    for (const [name, source] of Object.entries(cases)) {
      await page
        .getByTitle(name + ".md", { exact: true })
        .first()
        .click();
      const content = page.locator(".editor:visible .spark-page").last();
      const target = content.locator("strong").first();
      await target.waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await page.waitForTimeout(250);
      const before = await content.evaluate(geometry);
      const markers = await content.locator("li").evaluateAll(markerGeometry);
      if (name === "Numbered" || name === "Loose" || name === "Bullets") {
        assert.deepEqual(
          markers.map((m) => m[0]),
          name === "Numbered" ? ["5.", "6.", "7."] : ["•", "•"],
        );
        assert.ok(
          Math.abs(before[0][2] - markers[0][2]) < 10,
          "Text must start alongside the marker",
        );
      }
      await target.click();
      await content.locator("[data-block-id]").first().waitFor();
      await page.waitForTimeout(180);
      const after = await content.evaluate(geometry);
      assert.deepEqual(
        await content.locator("li").evaluateAll(markerGeometry),
        markers,
      );
      assert.equal(
        after.map((v) => v[0]).join(""),
        before.map((v) => v[0]).join(""),
      );
      const distance = before.map(([, x, y], i) =>
        Math.hypot(x - after[i][1], y - after[i][2]),
      );
      const largest = Math.max(...distance);
      const i = distance.indexOf(largest);
      if (largest > 0) {
        console.log(width, name, largest, before[i], after[i]);
      }
      worst = Math.max(worst, largest);
      await page.keyboard.press("Escape");
      await target.waitFor();
      assert.equal(
        readSource(
          await fs.readFile(path.join(vault, name + ".md.spark"), "utf8"),
          true,
        ),
        source + "\n\nپایان",
      );
    }
  }
  console.log("Maximum glyph displacement in pixels", worst);
  assert.ok(worst < 1, "Unexpected movement: " + worst);
} finally {
  await app
    .close()
    .catch(() =>
      app
        .evaluate(({ app: electronApp }) => electronApp.exit(0))
        .catch(() => {}),
    );
  await fs.rm(root, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 150,
  });
}
