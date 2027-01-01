import { it, expect } from "vitest";
import { cardsIn, reviewTime } from "../../src/renderer/cards.js";

it("parses bidirectional, cloze and multiline review cards", () => {
  expect(
    cardsIn("#flashcards\n\nA:::B\n\nThe ==sky== is blue\n\nWhere?\n?\nHere"),
  ).toEqual([
    ["A", "B"],
    ["B", "A"],
    ["The […] is blue", "sky"],
    ["Where?", "Here"],
  ]);
});
it("respects learning steps, review limits and recall preferences", () => {
  const now = 100000;
  const entry = reviewTime(undefined, false, { learningSteps: "3 10" }, now);
  expect(entry.due).toBe(now + 180000);
  expect(reviewTime({ days: 10 }, true, { maxInterval: 5 }, now).days).toBe(5);
  expect(
    reviewTime({ days: 10 }, true, { retention: 95 }, now).days,
  ).toBeLessThan(reviewTime({ days: 10 }, true, { retention: 80 }, now).days);
});
