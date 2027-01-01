import { nativeField, blockMenu } from "./nativeDocument";
import type { EditorView } from "@codemirror/view";
import { get, t } from "../renderer/store";

// Move the real block under the pointer. The source order stays unchanged
// until release, so Escape and lost capture can cancel without an undo entry.
export function blockGrip(
  view: EditorView,
  index: number,
  commit: (to: number) => void,
) {
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  const handle = doc.createElement("button");
  handle.type = "button";
  handle.className = "grip";
  handle.title = t(
    "Drag to move · Alt + ↑ / ↓",
    "برای جابه‌جایی بکشید · Alt + ↑ / ↓",
  );
  const native = view.state.field(nativeField, false);
  let dragged = false;
  if (native) {
    handle.title = t(
      "Block menu · Drag to move",
      "منوی بلوک · برای جابه‌جایی بکشید",
    );
    handle.setAttribute("aria-haspopup", "menu");
    handle.setAttribute("aria-expanded", "false");
    handle.onclick = (event) => {
      event.stopPropagation();
      if (!event.detail || !dragged) {
        void blockMenu(view, handle, index);
      }
    };
  }
  handle.setAttribute("aria-label", handle.title);
  handle.onkeydown = (event) => {
    if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      commit(index + (event.key === "ArrowUp" ? -1 : 1));
    }
  };
  handle.onpointerdown = (event) => {
    if (event.button !== 0 || !event.isPrimary || view.composing) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragged = false;
    const id = event.pointerId;
    handle.setPointerCapture(id);
    const original = view.state.doc;
    const scroller = view.scrollDOM;
    const startScroll = scroller.scrollTop;
    const bounds = scroller.getBoundingClientRect();
    const startY = event.clientY;
    let pointerY = startY;
    let destination = index;
    let frame = 0;
    let moving = false;
    const controller = new AbortController();
    const signal = controller.signal;
    // Keep untransformed coordinates for hit testing, even while neighbors
    // are sliding away. Using their live rectangles causes oscillation.
    const measured = new Set<HTMLElement>();
    const rows = new Map<
      number,
      {
        top: number;
        bottom: number;
        first: HTMLElement;
        last: HTMLElement;
        lines: HTMLElement[];
      }
    >();
    function measure() {
      for (const element of view.contentDOM.querySelectorAll<HTMLElement>(
        ".block[data-block-index]:not([data-block-fixed]), .live-block-line:not(.visual-boundary)",
      )) {
        if (measured.has(element)) {
          continue;
        }
        measured.add(element);
        const rect = element.getBoundingClientRect();
        const scrollDelta = scroller.scrollTop - startScroll;
        const top = rect.top + scrollDelta;
        const bottom = rect.bottom + scrollDelta;
        const rowIndex = Number(element.dataset.blockIndex);
        const row = rows.get(rowIndex);
        // The active block occupies one CodeMirror element per source line.
        if (!row) {
          rows.set(rowIndex, {
            top,
            bottom,
            first: element,
            last: element,
            lines: [element],
          });
          continue;
        }
        row.lines.push(element);
        if (top < row.top) {
          row.top = top;
          row.first = element;
        }
        if (bottom > row.bottom) {
          row.bottom = bottom;
          row.last = element;
        }
      }
    }
    measure();
    const initial = rows.get(index);
    let dropTarget: HTMLElement | undefined;
    function finish(apply: boolean) {
      if (signal.aborted) {
        return;
      }
      controller.abort();
      win.cancelAnimationFrame(frame);
      if (handle.hasPointerCapture(id)) {
        handle.releasePointerCapture(id);
      }
      dropTarget?.classList.remove("block-drop-before", "block-drop-after");
      for (const element of measured) {
        element.style.removeProperty("translate");
        element.classList.remove("block-moving", "block-shift");
      }
      scroller.classList.remove("block-reorder");
      if (
        apply &&
        moving &&
        original === view.state.doc &&
        destination !== index &&
        handle.isConnected
      ) {
        commit(destination);
      }
    }
    function draw() {
      frame = 0;
      if (!initial || !handle.isConnected || view.state.doc !== original) {
        finish(false);
        return;
      }
      if (!moving && Math.abs(pointerY - startY) < 4) {
        return;
      }
      moving = true;
      scroller.classList.add("block-reorder");
      const delta = pointerY - startY + scroller.scrollTop - startScroll;
      const center = (initial.top + initial.bottom) / 2 + delta;
      destination = index;
      const next = rows.get(index + 1);
      const gap = next
        ? next.top - initial.top
        : initial.bottom -
          initial.top +
          parseFloat(win.getComputedStyle(scroller).lineHeight);
      for (const [rowIndex, row] of rows) {
        const midpoint = (row.top + row.bottom) / 2;
        let shift = 0;
        if (rowIndex === index) {
          shift = delta;
        } else if (rowIndex > index && center > midpoint) {
          destination = Math.max(destination, rowIndex);
          shift = -gap;
        } else if (rowIndex < index && center < midpoint) {
          destination = Math.min(destination, rowIndex);
          shift = gap;
        }
        for (const element of row.lines) {
          element.classList.add(
            rowIndex === index ? "block-moving" : "block-shift",
          );
          element.style.translate = "0 " + shift + "px";
        }
      }
      dropTarget?.classList.remove("block-drop-before", "block-drop-after");
      const target = rows.get(destination);
      if (destination > index) {
        dropTarget = target.last;
        dropTarget.classList.add("block-drop-after");
      } else if (destination < index) {
        dropTarget = target.first;
        dropTarget.classList.add("block-drop-before");
      }
      const edge = 32;
      const previous = scroller.scrollTop;
      if (pointerY < bounds.top + edge) {
        scroller.scrollTop -= 10;
      }
      if (pointerY > bounds.bottom - edge) {
        scroller.scrollTop += 10;
      }
      if (scroller.scrollTop !== previous) {
        measure();
        frame = win.requestAnimationFrame(draw);
      }
    }
    handle.addEventListener(
      "pointermove",
      (move) => {
        pointerY = move.clientY;
        if (!frame) {
          frame = win.requestAnimationFrame(draw);
        }
      },
      { signal },
    );
    handle.addEventListener(
      "pointerup",
      (up) => {
        pointerY = up.clientY;
        win.cancelAnimationFrame(frame);
        draw();
        dragged = moving;
        finish(true);
      },
      { signal },
    );
    handle.addEventListener("lostpointercapture", () => finish(false), {
      signal,
    });
    win.addEventListener("blur", () => finish(false), { signal });
    doc.addEventListener(
      "keydown",
      (key) => {
        if (key.key === "Escape") {
          key.preventDefault();
          key.stopPropagation();
          finish(false);
        }
      },
      { signal, capture: true },
    );
  };
  return handle;
}

export function settleBlock(view: EditorView, index: number) {
  const win = view.dom.ownerDocument.defaultView;
  if (
    get().preferences.animations === false ||
    win.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }
  win.requestAnimationFrame(() => {
    const targets = view.contentDOM.querySelectorAll<HTMLElement>(
      '[data-block-index="' + index + '"]',
    );
    for (const target of targets) {
      target.animate(
        [
          { backgroundColor: "var(--tint)" },
          { backgroundColor: "transparent" },
        ],
        { duration: 320, easing: "ease-out" },
      );
    }
  });
}
