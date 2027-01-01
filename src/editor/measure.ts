import type { EditorView } from "@codemirror/view";
import type { Note } from "../renderer/store";

// CodeMirror virtualizes offscreen blocks. Keep a measured placeholder when
// the same source comes back into view while async content is being decoded.
type Measurement = { body: string; height: number };
const sizes = new WeakMap<Note, Map<number, Measurement>>();
const observers = new WeakMap<HTMLElement, ResizeObserver>();

export function estimatedBlockHeight(note: Note, index: number, body: string) {
  const saved = sizes.get(note)?.get(index);
  if (saved?.body === body) {
    return saved.height;
  }
  if (/^!\[/.test(body)) {
    return 220;
  }
  return -1;
}

export function observeBlock(
  view: EditorView,
  element: HTMLElement,
  note: Note,
  index: number,
  body: string,
) {
  let records = sizes.get(note);
  if (!records) {
    records = new Map();
    sizes.set(note, records);
  }
  // Request one editor measurement for images, math, embeds, changes of
  // font or width and expanding widgets. Only CodeMirror adjusts scrollTop.
  const observer = new ResizeObserver(([entry]) => {
    const height = entry.borderBoxSize[0].blockSize;
    if (height > 0 && element.isConnected && element.querySelector(".prose")) {
      records.set(index, { body, height });
      view.requestMeasure();
    }
  });
  observer.observe(element);
  observers.set(element, observer);
}
export function stopObserving(element: HTMLElement) {
  observers.get(element)?.disconnect();
  observers.delete(element);
}
