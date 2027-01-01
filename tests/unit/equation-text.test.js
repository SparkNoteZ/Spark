import { it, expect } from "vitest";
import { blocks } from "../../src/core/markdown.js";
import {
  equationText,
  pastedEquation,
  selectedEquation,
} from "../../src/editor/equationText.js";

it("keeps the next paragraph outside a multiline inline paste", () => {
  const value = equationText("a +\r\n  b", true);
  expect(value).toBe("a + b");
  const items = blocks("$$" + value + "$$\n\nNext paragraph");
  expect(items.map((item) => item.type)).toEqual(["paragraph", "paragraph"]);
  expect(items[1].body).toBe("Next paragraph");
  expect(equationText("a\nb", false)).toBe("a\nb");
});

it("unwraps only one complete clipboard expression", () => {
  for (const text of [
    "$x$ + $y$",
    "$$x$$ + $$y$$",
    "$x$ then",
    "$$x$",
    "$$a\nb$$",
    "$$x",
    "\\$5",
  ]) {
    expect(pastedEquation(text, false)).toBe(text);
  }
  expect(pastedEquation("$x$", true)).toBe("x");
  expect(pastedEquation("$$x^2$$", true)).toBe("x^2");
  expect(pastedEquation("$$\na\nb\n$$", false)).toBe("a\nb");
  expect(pastedEquation("$$\na\nb\n$$", true)).toBe("a b");
});

it("wraps only the expression, leaving spacing and formatting intact", () => {
  const source = "قبل **x^2** بعد";
  const edit = selectedEquation(source, 4, 11, [
    { from: 4, to: 6 },
    { from: 9, to: 11 },
  ]);
  expect(edit.changes).toEqual({ from: 6, to: 9, insert: "$x^2$" });
  expect(edit.selection.anchor).toBe(11);
  expect(selectedEquation("a\nb", 0, 3)).toBeNull();
  expect(selectedEquation("  ", 0, 2)).toBeNull();
  expect(selectedEquation("$x$", 0, 3, [{ from: 0, to: 3 }])).toBeNull();
});

it("keeps a price and spaces separate from selected TeX", () => {
  const text = "Price $5 and x^2 next";
  const edit = selectedEquation(text, 12, 17);
  expect(edit.changes).toEqual({ from: 13, to: 16, insert: "$$x^2$$" });
  expect(selectedEquation("قبل متن بعد", 3, 8).changes.insert).toBe("$متن$");
});
