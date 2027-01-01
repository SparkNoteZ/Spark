// Notes remain ordinary Markdown. Review information is stored separately.
export function cardsIn(text) {
  const cards = [];
  for (const block of text.split(/\n\s*\n/)) {
    const multiline = block.match(/^([\s\S]+?)\n(\?\??)\n([\s\S]+)$/);
    if (multiline) {
      cards.push([multiline[1], multiline[3]]);
      if (multiline[2] === "??") {
        cards.push([multiline[3], multiline[1]]);
      }
      continue;
    }
    for (const line of block.split("\n")) {
      const cloze = [...line.matchAll(/==(.+?)==|\{\{c\d+::(.+?)\}\}/g)];
      if (cloze.length) {
        for (const target of cloze) {
          const front = line.replace(
            /==(.+?)==|\{\{c\d+::(.+?)\}\}/g,
            (_, a, b, index) => {
              if (index === target.index) {
                return "[…]";
              }
              return a ?? b;
            },
          );
          cards.push([front, target[1] ?? target[2]]);
        }
        continue;
      }
      const pair = line.match(/^([^:]+?)\s*(:::?)\s*(.+)$/);
      if (!pair) {
        continue;
      }
      cards.push([pair[1], pair[3]]);
      if (pair[2] === ":::") {
        cards.push([pair[3], pair[1]]);
      }
    }
  }
  return cards;
}

export function reviewTime(previous, remembered, prefs, now) {
  const reviewing = Boolean(previous?.days);
  const retry = reviewing || previous?.retry;
  const steps = retry
    ? (prefs.relearningSteps ?? "10")
    : (prefs.learningSteps ?? "1 10");
  const minutes = steps
    .split(/\s+/)
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0);
  let step = 0;
  if (remembered) {
    step = (previous?.step ?? 0) + 1;
  }
  const firstDay =
    previous?.firstDay ?? new Date(now).toLocaleDateString("sv-SE");
  if (!remembered || (!reviewing && step < minutes.length)) {
    const delay = minutes[step] ?? 1;
    return { firstDay, step, retry, days: 0, due: now + delay * 60000 };
  }
  // Estimate the interval from a decaying recall probability. A higher
  // requested retention shortens the time between successful reviews.
  const retention = (prefs.retention ?? 90) / 100;
  const interval =
    ((previous?.days || 0.5) * 2 * Math.log(retention)) / Math.log(0.9);
  const days = Math.max(
    1,
    Math.min(prefs.maxInterval ?? 365, Math.round(interval)),
  );
  return { firstDay, days, due: now + days * 86400000 };
}
