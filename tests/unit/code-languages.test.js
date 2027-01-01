import { expect, it } from "vitest";
import {
  codeLabel,
  fenceLanguage,
  languageMatches,
} from "../../src/editor/codeLanguages.js";

it("matches grammar names, aliases and assembly architectures", () => {
  expect(languageMatches("PYT")[0]).toBe("python");
  expect(languageMatches("js")[0]).toBe("js");
  expect(codeLabel("js")).toBe("JavaScript");
  expect(codeLabel("c++")).toBe("C++");
  expect(codeLabel(null)).toBe("");
  expect(codeLabel(undefined)).toBe("");
  expect(codeLabel("")).toBe("");
  expect(languageMatches("arm")[0]).toBe("arm");
  expect(languageMatches("assembly")).toContain("x86-64");
  expect(languageMatches("")).toContain("");
});

it("limits changes to the first token of the opening fence", () => {
  const opening = "  ~~~~  c++ title=Example";
  const { start, id } = fenceLanguage(opening);
  expect(
    opening.slice(0, start) + "rust" + opening.slice(start + id.length),
  ).toBe("  ~~~~  rust title=Example");
  expect(fenceLanguage("\x60\x60\x60")).toEqual({ start: 3, id: "" });
  expect(fenceLanguage("ordinary text")).toBeNull();
});
