import { blocks, parser, walk } from "../core/markdown.js";

// Adjacent stars may belong to a different mark. Only unwrap a matching
// syntax node, including nested bold and italic with shared boundaries.
function matchingMark(source, from, to, marker) {
  const kind = marker === "*" ? "emphasis" : "strong";
  let found = false;
  walk(parser.parse(source), (node) => {
    if (node.type !== kind) {
      return;
    }
    const start = node.position.start.offset;
    const end = node.position.end.offset;
    if (start === from && end === to) {
      found = true;
    }
    if (
      source.slice(start + marker.length, from).match(/^\**$/) &&
      source.slice(to, end - marker.length).match(/^\**$/) &&
      start + marker.length <= from &&
      end - marker.length >= to &&
      source.slice(start, start + marker.length) === marker
    ) {
      found = true;
    }
  });
  return found;
}

// Return a minimal edit and preserve the inner selection for repeated toggles.
export function toggle(source, from, to, left, right = left) {
  const selected = source.slice(from, to);
  const stars = left === "*" || left === "**";
  if (
    source.slice(Math.max(0, from - left.length), from) === left &&
    source.slice(to, to + right.length) === right &&
    (!stars || matchingMark(source, from, to, left))
  ) {
    const start = from - left.length;
    return {
      changes: { from: start, to: to + right.length, insert: selected },
      selection: { anchor: start, head: start + selected.length },
    };
  }
  if (
    selected.startsWith(left) &&
    selected.endsWith(right) &&
    selected.length >= left.length + right.length &&
    (!stars || matchingMark(source, from, to, left))
  ) {
    const insert = selected.slice(left.length, -right.length);
    return {
      changes: { from, to, insert },
      selection: { anchor: from, head: from + insert.length },
    };
  }
  return {
    changes: { from, to, insert: left + selected + right },
    selection: { anchor: from + left.length, head: to + left.length },
  };
}
function lineStart(source, offset) {
  return source.lastIndexOf("\n", offset - 1) + 1;
}

// Reorder complete source lines. Keep existing separators when they still
// parse as block boundaries, and add a blank line where a soft break would
// otherwise join two blocks. Some Markdown blocks (such as adjacent lists
// of the same kind) cannot stay separate using whitespace alone.
export function move(source, items, index, destination) {
  if (
    index === destination ||
    !items[index] ||
    !items[destination] ||
    items[index].type === "yaml" ||
    items[destination].type === "yaml"
  ) {
    return;
  }
  const starts = items.map((item) => lineStart(source, item.from));
  const order = items.map((_, position) => position);
  const [moving] = order.splice(index, 1);
  order.splice(destination, 0, moving);
  const first = Math.min(index, destination);
  const last = Math.max(index, destination);
  const from = items[first - 1]?.to ?? starts[first];
  const to = starts[last + 1] ?? items[last].to;
  const repair = new Set();
  function assemble() {
    let insert = "";
    const offsets = new Map();
    for (let position = first; position <= last + 1; position++) {
      const previousEnd = items[position - 1]?.to ?? from;
      const separator = source.slice(previousEnd, starts[position] ?? to);
      insert += separator;
      if (repair.has(position)) {
        insert += separator.endsWith("\r\n") ? "\r\n" : "\n";
      }
      const original = order[position];
      if (original !== undefined) {
        offsets.set(
          position,
          from + insert.length + items[original].from - starts[original],
        );
      }
      if (position <= last) {
        insert += source.slice(starts[original], items[original].to);
      }
    }
    const output = source.slice(0, from) + insert + source.slice(to);
    const parsed = blocks(output);
    const matches =
      parsed.length === items.length &&
      parsed.every((item, position) => {
        const original = order[position];
        return (
          item.type === items[original].type &&
          output.slice(lineStart(output, item.from), item.to) ===
            source.slice(starts[original], items[original].to)
        );
      });
    return { insert, parsed, offsets, matches };
  }
  let result = assemble();
  if (!result.matches) {
    const recognized = new Set(result.parsed.map((item) => item.from));
    for (const [position, offset] of result.offsets) {
      const previous = items[position - 1];
      if (
        previous &&
        !recognized.has(offset) &&
        /^\r?\n$/.test(source.slice(previous.to, starts[position]))
      ) {
        repair.add(position);
      }
    }
    if (repair.size) {
      result = assemble();
    }
    if (!result.matches) {
      return null;
    }
  }
  const changeFrom = repair.has(first) ? from : starts[first];
  const changeTo = repair.has(last + 1) ? to : items[last].to;
  return {
    from: changeFrom,
    to: changeTo,
    insert: result.insert.slice(
      changeFrom - from,
      result.insert.length - (to - changeTo),
    ),
    blockStart: result.offsets.get(destination),
  };
}
