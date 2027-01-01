import { diffLines } from "diff";

export function historyTime(file) {
  const stem = file.replace(/\.md(?:\.spark)?$/i, "");
  const numeric = /^(\d{12,15})(?:-|$)/.exec(stem);
  if (numeric) {
    return Number(numeric[1]);
  }
  if (!/^\d{4}-\d\d-\d\dT/.test(stem)) {
    return null;
  }
  const value = Date.parse(
    stem
      .replace(/T(\d\d)-(\d\d)-(\d\d)(?:-(\d+))?/, "T$1:$2:$3.$4")
      .replace(/\.(Z?)$/, "$1"),
  );
  return Number.isFinite(value) ? value : null;
}
export function changes(before, after) {
  const parts = diffLines(before, after, {
    timeout: 150,
    ignoreNewlineAtEof: true,
  });
  if (!parts) {
    return null;
  }
  let added = 0,
    removed = 0;
  for (const part of parts) {
    if (part.added) {
      added += part.count;
    }
    if (part.removed) {
      removed += part.count;
    }
  }
  return { added, removed, parts };
}
