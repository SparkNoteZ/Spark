import type { EditorView } from "prosemirror-view";

// Measure once before lifting the item. Translated neighbors must never become
// the hit-test coordinates for the next frame.
export type DragItem = {
  bounds: DOMRect;
  parts: HTMLElement[];
};

export function beginReorder(
  event: PointerEvent,
  view: EditorView,
  items: DragItem[],
  from: number,
  horizontal: boolean,
  scroller: HTMLElement,
  commit: (to: number) => void,
) {
  if (
    !event.isPrimary ||
    event.button !== 0 ||
    !view.editable ||
    view.composing ||
    !items[from] ||
    !scroller
  ) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const grip = event.currentTarget as HTMLButtonElement;
  const pointer = event.pointerId;
  grip.setPointerCapture(pointer);
  const original = view.state.doc;
  const controller = new AbortController();
  const { signal } = controller;
  const start = horizontal ? event.clientX : event.clientY;
  const scroll = () => (horizontal ? scroller.scrollLeft : scroller.scrollTop);
  const initialScroll = scroll();
  const surface = scroller.getBoundingClientRect();
  const page = view.dom.closest(".native-surface");
  const origin = items[from].bounds;
  const reverse = horizontal && getComputedStyle(scroller).direction === "rtl";
  // Animated translations can temporarily enlarge the scrollable area.
  const extent = horizontal
    ? scroller.scrollWidth - scroller.clientWidth
    : scroller.scrollHeight - scroller.clientHeight;
  const sign = reverse ? -1 : 1;
  const low = horizontal ? "left" : "top";
  const high = horizontal ? "right" : "bottom";
  const startEdge = reverse ? high : low;
  const endEdge = reverse ? low : high;
  const motion =
    document.documentElement.dataset.motion !== "off" &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const marker = document.createElement("div");
  marker.className = "reorder-destination";
  const animations = new Map<HTMLElement, Animation>();
  let coordinate = start;
  let to = from;
  let frame = 0;
  let moving = false;

  // Effects leave the ProseMirror DOM and undo history untouched during preview.
  function translate(item: DragItem, distance: number, lifted: boolean) {
    const translate = horizontal ? distance + "px 0" : "0 " + distance + "px";
    for (const part of item.parts) {
      const previous = animations.get(part);
      const before =
        !lifted && motion && previous
          ? getComputedStyle(part).translate
          : "none";
      previous?.cancel();
      const effect: Keyframe = { translate };
      if (lifted) {
        effect.zIndex = "24";
        if (part !== grip) {
          effect.backgroundColor = "var(--bg)";
          effect.boxShadow =
            "0 8px 20px #18173824, inset 0 0 0 2px var(--accent)";
        }
      }
      const duration = lifted || !motion ? 0 : 150;
      animations.set(
        part,
        part.animate([{ translate: before }, effect], {
          duration,
          fill: "forwards",
          easing: "ease-out",
        }),
      );
    }
  }

  function finish(apply: boolean) {
    if (signal.aborted) {
      return;
    }
    controller.abort();
    cancelAnimationFrame(frame);
    if (grip.hasPointerCapture(pointer)) {
      grip.releasePointerCapture(pointer);
    }
    for (const animation of animations.values()) {
      animation.cancel();
    }
    marker.remove();
    grip.classList.remove("is-dragging");
    page.classList.remove("block-reorder");
    if (!moving) {
      return;
    }
    // The click following a drag must not open the block menu.
    const suppress = (click: MouseEvent) => click.stopImmediatePropagation();
    grip.addEventListener("click", suppress, { capture: true, once: true });
    setTimeout(() => grip.removeEventListener("click", suppress, true), 0);
    if (
      apply &&
      to !== from &&
      grip.isConnected &&
      !view.isDestroyed &&
      view.editable &&
      view.state.doc === original
    ) {
      commit(to);
      if (motion && !horizontal && grip.matches(".block-handle")) {
        const blocks = view.dom.querySelectorAll<HTMLElement>(
          ":scope > [data-block-id]:not([data-block-fixed])",
        );
        blocks[to]?.animate(
          [
            { backgroundColor: "var(--tint)" },
            { backgroundColor: "transparent" },
          ],
          { duration: 320, easing: "ease-out" },
        );
      }
    }
  }

  function draw() {
    frame = 0;
    if (!grip.isConnected || view.isDestroyed || view.state.doc !== original) {
      finish(false);
      return;
    }
    if (!moving) {
      if (Math.abs(coordinate - start) < 4) {
        return;
      }
      moving = true;
      grip.classList.add("is-dragging");
      page.classList.add("block-reorder");
      document.body.append(marker);
    }
    const offset = scroll() - initialScroll;
    const delta = coordinate - start + offset;
    const point = coordinate + offset;
    // Use fixed midpoints so the insertion slot cannot oscillate while the
    // displaced items are still sliding. Allow for fractional CSS pixels.
    let next = from;
    for (let i = 0; i < items.length; i++) {
      const rect = items[i].bounds;
      const midpoint = (rect[low] + rect[high]) / 2;
      if (i < from && (point - midpoint) * sign <= 1) {
        next = Math.min(next, i);
      }
      if (i > from && (point - midpoint) * sign >= -1) {
        next = i;
      }
    }
    translate(items[from], delta, true);
    if (next !== to) {
      const after = items[from + 1]?.bounds;
      const before = items[from - 1]?.bounds;
      const gap = after
        ? after[startEdge] - origin[endEdge]
        : origin[startEdge] - before[endEdge];
      const size = origin[endEdge] - origin[startEdge] + gap;
      for (
        let i = Math.min(from, to, next);
        i <= Math.max(from, to, next);
        i++
      ) {
        if (i === from) {
          continue;
        }
        const crossed = i >= Math.min(from, next) && i <= Math.max(from, next);
        translate(items[i], crossed ? Math.sign(from - next) * size : 0, false);
      }
      to = next;
    }
    marker.hidden = to === from;
    const target = items[to].bounds;
    const edge = to > from ? target[endEdge] : target[startEdge];
    Object.assign(marker.style, {
      left: (horizontal ? edge - offset - 1 : target.left) + "px",
      top: (horizontal ? target.top : edge - offset - 1) + "px",
      width: horizontal ? "3px" : target.width + "px",
      height: horizontal ? target.height + "px" : "3px",
    });
    const earlier = coordinate < surface[low] + 30;
    const later = coordinate > surface[high] - 30;
    if (earlier || later) {
      const previous = scroll();
      const step = earlier ? -9 : 9;
      const position =
        sign * Math.max(0, Math.min(extent, sign * (previous + step)));
      if (horizontal) {
        scroller.scrollLeft = position;
      } else {
        scroller.scrollTop = position;
      }
      if (scroll() !== previous) {
        frame = requestAnimationFrame(draw);
      }
    }
  }

  document.addEventListener(
    "pointermove",
    (move) => {
      if (move.pointerId !== pointer) {
        return;
      }
      coordinate = horizontal ? move.clientX : move.clientY;
      if (!frame) {
        frame = requestAnimationFrame(draw);
      }
    },
    { signal },
  );
  document.addEventListener(
    "pointerup",
    (up) => {
      if (up.pointerId !== pointer) {
        return;
      }
      coordinate = horizontal ? up.clientX : up.clientY;
      cancelAnimationFrame(frame);
      draw();
      finish(true);
    },
    { signal },
  );
  const cancel = () => finish(false);
  document.addEventListener(
    "lostpointercapture",
    (lost) => {
      if (lost.pointerId === pointer) {
        cancel();
      }
    },
    { signal },
  );
  grip.addEventListener("pointercancel", cancel, { signal });
  window.addEventListener("blur", cancel, { signal });
  document.addEventListener(
    "keydown",
    (key) => {
      if (key.key === "Escape") {
        key.preventDefault();
        key.stopPropagation();
        cancel();
      }
    },
    { signal, capture: true },
  );
}
