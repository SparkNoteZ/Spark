// Use the renderer's bundled grammars without loading each language parser.
import { bundledLanguagesInfo } from "shiki/langs";

const assembly = ["asm", "x86", "x86-64", "arm", "aarch64", "riscv", "mips"];
const common = [
  "python",
  "javascript",
  "typescript",
  "cpp",
  "c",
  "rust",
  "shellscript",
  "sql",
];
const languages = [
  ...assembly.map((id) => ({ id, name: "Assembly · " + id, aliases: [] })),
  ...bundledLanguagesInfo.filter((language) => !assembly.includes(language.id)),
];
const labels = new Map();
for (const language of languages) {
  for (const key of [language.id, ...(language.aliases ?? [])]) {
    labels.set(key, language.name);
  }
}

export function codeLabel(id) {
  if (!id) {
    return "";
  }
  return labels.get(String(id).toLowerCase()) ?? String(id);
}

export function languageMatches(input) {
  const query = input.trim().toLowerCase();
  if (!query) {
    return ["", ...common, ...assembly];
  }
  const exact = [];
  const prefixes = [];
  const matches = [];
  for (const language of languages) {
    const terms = [
      language.id,
      ...(language.aliases ?? []),
      language.name.toLowerCase(),
    ];
    if (terms.includes(query)) {
      // Keep short aliases such as js, py and bash in the Markdown.
      exact.push(labels.has(query) ? query : language.id);
    } else if (terms.some((term) => term.startsWith(query))) {
      prefixes.push(language.id);
    } else if (terms.some((term) => term.includes(query))) {
      matches.push(language.id);
    }
  }
  const results = [...new Set([...exact, ...prefixes, ...matches])];
  if (!exact.length && /^[a-z0-9_+#.-]+$/.test(query)) {
    results.splice(Math.min(5, results.length), 0, query);
  }
  return results;
}

// Only replace the language token. Keep indentation, fence width and metadata.
export function fenceLanguage(line) {
  const match = line.match(/^( {0,3}(?:\x60{3,}|~{3,})[ \t]*)([^ \t]*)/);
  if (!match) {
    return null;
  }
  return { start: match[1].length, id: match[2] };
}
