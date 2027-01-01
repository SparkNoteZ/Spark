import { parseDocument } from "yaml";

// Anchor the closing delimiter to a line, including the first line after the opener.
export function frontmatter(text) {
  if (!/^---\r?\n/.test(text)) {
    return null;
  }
  return /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(text);
}
export function setField(text, key, value) {
  const header = frontmatter(text);
  const document = parseDocument(header?.[1]?.trim() ? header[1] : "{}");
  if (document.errors.length) {
    throw Error("Invalid YAML");
  }
  document.set(key, value);
  return (
    "---\n" +
    document.toString() +
    "---\n" +
    text.slice(header?.[0].length ?? 0)
  );
}
