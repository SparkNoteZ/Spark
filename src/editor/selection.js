// A selection may cross either end of a formatted run. Keep the unselected
// text wrapped, closing the left run and reopening the right one around input.
export function replaceVisible(source, from, to, insert, spans) {
  const closing = [];
  const opening = [];
  const insideOut = [...spans].sort((a, b) => a.to - a.from - (b.to - b.from));
  for (const span of insideOut) {
    if (from >= span.to || to <= span.from) {
      continue;
    }
    if (
      from <= span.start &&
      to >= span.end &&
      (from < span.start || to > span.end || !insert)
    ) {
      from = Math.min(from, span.from);
      to = Math.max(to, span.to);
    } else if (
      from <= span.start &&
      to > span.start &&
      to < span.end &&
      from < span.start
    ) {
      opening.unshift(source.slice(span.from, span.start));
      from = Math.min(from, span.from);
    } else if (from > span.start && from < span.end && to > span.end) {
      closing.push(source.slice(span.end, span.to));
      to = Math.max(to, span.to);
    }
  }
  const left = closing.join("");
  return {
    changes: { from, to, insert: left + insert + opening.join("") },
    selection: { anchor: from + left.length + insert.length },
  };
}
