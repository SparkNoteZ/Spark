// Count script runs within words,
// ignoring markup destinations so long paths cannot reverse a short caption.
const rtlLetter =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
export function direction(text, fallback = "ltr") {
  const visible = text
    .replace(/!?\[\[([^|\]]+)\|([^|\]]*)(?:\|[^\]]*)?\]\]/g, "$2")
    .replace(
      /\x60[^\x60]*\x60|https?:\/\/\S+|\]\([^)]*\)|<[^>]*>|\$[^$]+\$/g,
      " ",
    );
  let first = "";
  let previous = "";
  let balance = 0;
  for (const char of visible) {
    if (/\s/u.test(char)) {
      previous = "";
      continue;
    }
    if (!/\p{L}/u.test(char)) {
      continue;
    }
    const script = rtlLetter.test(char) ? "rtl" : "ltr";
    if (!first) {
      first = script;
    }
    if (previous !== script) {
      balance += script === "rtl" ? 1 : -1;
      previous = script;
    }
  }
  if (!first) {
    return fallback;
  }
  return first === "rtl" || balance >= 0 ? "rtl" : "ltr";
}

// Include closing punctuation belonging to a technical token (C++, f(x),
// percentages), but leave sentence punctuation to the surrounding paragraph.
export function latinRuns(text) {
  const runs = [];
  for (const match of text.matchAll(
    /[A-Za-z0-9_][A-Za-z0-9_ .,:;'"!?+*/=<>@#$%&|~^\\(){}[\]-]*/g,
  )) {
    const value = match[0];
    let end = value.length;
    const pairs = { ")": "(", "]": "[", "}": "{" };
    while (end > 0) {
      const last = value[end - 1];
      if (/[A-Za-z0-9_]/.test(last)) {
        break;
      }
      if ("+#%".includes(last) && value[end - 2] !== " ") {
        break;
      }
      const opening = pairs[last];
      if (opening && value.slice(0, end).includes(opening)) {
        break;
      }
      end--;
    }
    if (end && !/[A-Za-z0-9_]/.test(value[end - 1])) {
      runs.push({ from: match.index, to: match.index + end });
    }
  }
  return runs;
}
