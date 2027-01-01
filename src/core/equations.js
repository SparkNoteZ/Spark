// Split only at top-level binary operators. Never cut a fraction or paired delimiter.
export function equationLines(tex, available, measure) {
  if (measure(tex) <= available || /\\(?:begin|left|right)|\\\\/.test(tex)) {
    return [tex];
  }
  let depth = 0;
  let start = 0;
  const pieces = [];
  for (let index = 0; index < tex.length; index++) {
    const character = tex[index];
    if (character === "\\") {
      index++;
      continue;
    }
    if ("{([".includes(character)) {
      depth++;
    }
    if ("})]".includes(character)) {
      depth--;
    }
    if (
      depth === 0 &&
      index > start &&
      "=+-".includes(character) &&
      !"_^eE".includes(tex[index - 1])
    ) {
      pieces.push(tex.slice(start, index));
      start = index;
    }
  }
  pieces.push(tex.slice(start));
  const lines = [];
  let current = "";
  for (const piece of pieces) {
    if (current && measure(current + piece) > available) {
      lines.push(current);
      current = "";
    }
    current += piece;
  }
  if (current) {
    lines.push(current);
  }
  return lines;
}
