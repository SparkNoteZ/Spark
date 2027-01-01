const CALLOUT_ACCENTS = {
  note: "#4388cd",
  info: "#4388cd",
  abstract: "#4388cd",
  summary: "#4388cd",
  todo: "#4388cd",
  tip: "#2c9f6b",
  success: "#2c9f6b",
  important: "#7c5cd6",
  example: "#7c5cd6",
  warning: "#d08a24",
  caution: "#d08a24",
  question: "#d08a24",
  danger: "#d14b5a",
  bug: "#d14b5a",
  quote: "#6e7a8a",
};

export function normalizeCalloutKind(rawKind) {
  const kind = rawKind.toLowerCase();
  const aliases = {
    attention: "warning",
    error: "danger",
    failure: "danger",
    fail: "danger",
    hint: "tip",
    check: "success",
    done: "success",
    tldr: "abstract",
    help: "question",
    faq: "question",
    cite: "quote",
  };
  return Object.hasOwn(aliases, kind) ? aliases[kind] : kind;
}

export function calloutAccent(kind) {
  return Object.hasOwn(CALLOUT_ACCENTS, kind)
    ? CALLOUT_ACCENTS[kind]
    : CALLOUT_ACCENTS.note;
}
