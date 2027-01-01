import { expect, it } from "vitest";
import {
  compileVaultQuery,
  indexedTags,
  lineTypes,
  matchingColumn,
  renameTagInSource,
  tagMatches,
} from "../../src/core/vaultSearch.js";

it("indexes tags from prose and properties, ignores code, and matches subtag queries", () => {
  const source =
    "# Heading\n\n#Work/Q1 #123 #پروژه `#inline`\n\n~~~\n#block\n~~~";
  const tags = indexedTags(source, { tags: ["Ideas", "work/q1"] });
  expect(tags).toEqual(["ideas", "work/q1", "پروژه"]);
  expect(tagMatches(tags, "WORK")).toBe(true);
  expect(tagMatches(tags, "wor")).toBe(false);
});

it("combines path, file, property, terms, phrases and regular expressions", () => {
  const query = compileVaultQuery(
    'tag:work -path:Archive file:report prop:status=done "launch date" /FY\\d+/i type:todo',
  );
  const entry = {
    name: "Work/Report.md",
    tags: ["work/q1"],
    fields: { status: ["open", "Done"] },
  };
  expect(query.noteTests.every((test) => test(entry))).toBe(true);
  expect(
    query.noteTests.every((test) =>
      test({ ...entry, name: "Archive/Report.md" }),
    ),
  ).toBe(false);
  expect(matchingColumn(query.terms, "- [ ] FY26 launch date")).toBe(6);
  expect(matchingColumn(query.terms, "- [ ] FY26 launch")).toBe(-1);
  expect(query.types).toEqual([{ value: "todo", negate: false }]);
});

it("classifies Markdown lines and preserves unrelated bytes when renaming tags", () => {
  const original =
    '---\r\ntags: [work/q1, "#work", workshop] # work\r\n---\r\n# Heading\r\n\r\n- [ ] #work #workshop `#work`\r\n\r\n~~~\r\n#work\r\n~~~';
  expect(lineTypes(original).get(4)).toEqual(new Set(["heading"]));
  expect(lineTypes(original).get(6)).toEqual(new Set(["task", "todo"]));
  expect(renameTagInSource(original, "work", "project")).toBe(
    original
      .replace("work/q1", "project/q1")
      .replace('"#work"', '"#project"')
      .replace("[ ] #work ", "[ ] #project "),
  );
});

it("finds accent and compatibility variants at their original columns", () => {
  const { terms } = compileVaultQuery("cafe کتاب");
  expect(matchingColumn(terms, "ﬁ Ｃafé و كِتاب")).toBe(2);
});
