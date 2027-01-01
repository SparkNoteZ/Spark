import { StateField } from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";
import { blocks } from "../core/markdown.js";

type Items = ReturnType<typeof blocks>;

export const marqueeSelection = StateField.define<boolean>({
  create: () => false,
  update(active, transaction) {
    if (transaction.isUserEvent("select.marquee")) {
      return true;
    }
    return active && !transaction.selection && !transaction.docChanged;
  },
});

function firstMatchingBlock(
  items: Items,
  matches: (item: Items[number]) => boolean,
) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (matches(items[middle])) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

const marquee = ViewPlugin.define((view) => {
  const { contentDOM, scrollDOM } = view;
  const doc = scrollDOM.ownerDocument;
  const win = doc.defaultView;
  let cancel: () => void;

  function start(event: PointerEvent) {
    const target = event.target as HTMLElement;
    const area = scrollDOM.getBoundingClientRect();
    if (
      view.state.readOnly ||
      view.composing ||
      event.button !== 0 ||
      !event.isPrimary ||
      event.pointerType !== "mouse" ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.clientX >= area.left + scrollDOM.clientWidth ||
      event.clientY >= area.top + scrollDOM.clientHeight ||
      target.closest(
        "[data-block-index],button,input,textarea,select,.cm-gutters",
      ) ||
      (target !== scrollDOM && !contentDOM.contains(target))
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    cancel?.();
    const original = view.state.doc;
    const items = blocks(original.toString());
    const pointerId = event.pointerId;
    const originX = event.clientX - area.left + scrollDOM.scrollLeft;
    const originY = event.clientY - area.top + scrollDOM.scrollTop;
    const layer = doc.createElement("div");
    layer.className = "block-marquee";
    layer.setAttribute("aria-hidden", "true");
    const controller = new AbortController();
    const { signal } = controller;
    let x = event.clientX;
    let y = event.clientY;
    let frame = 0;
    let dragging = false;
    let first = 0;
    let last = -1;
    scrollDOM.setPointerCapture(pointerId);

    function close() {
      controller.abort();
      win.cancelAnimationFrame(frame);
      if (scrollDOM.hasPointerCapture(pointerId)) {
        scrollDOM.releasePointerCapture(pointerId);
      }
      layer.remove();
      contentDOM
        .querySelectorAll(".block-preview")
        .forEach((row) => row.classList.remove("block-preview"));
      cancel = undefined;
    }
    cancel = close;

    function schedule() {
      if (!frame) {
        frame = win.requestAnimationFrame(() => draw(true));
      }
    }

    function draw(autoScroll: boolean) {
      frame = 0;
      if (!view.dom.isConnected || view.state.doc !== original) {
        close();
        return;
      }
      if (!dragging) {
        if (Math.hypot(x - event.clientX, y - event.clientY) < 4) {
          return;
        }
        dragging = true;
        doc.body.append(layer);
      }
      const area = scrollDOM.getBoundingClientRect();
      const rightEdge = area.left + scrollDOM.clientWidth;
      const bottomEdge = area.top + scrollDOM.clientHeight;
      const anchorX = area.left + originX - scrollDOM.scrollLeft;
      const anchorY = area.top + originY - scrollDOM.scrollTop;
      const pointerX = Math.max(area.left, Math.min(x, rightEdge));
      const pointerY = Math.max(area.top, Math.min(y, bottomEdge));
      const left = Math.min(anchorX, pointerX);
      const right = Math.max(anchorX, pointerX);
      const top = Math.min(anchorY, pointerY);
      const bottom = Math.max(anchorY, pointerY);
      const clipLeft = Math.max(left, area.left);
      const clipTop = Math.max(top, area.top);
      const content = contentDOM.getBoundingClientRect();
      const style = win.getComputedStyle(contentDOM);
      const columnLeft =
        content.left + parseFloat(style.paddingLeft) * view.scaleX;
      const columnRight =
        content.right - parseFloat(style.paddingRight) * view.scaleX;
      const documentTop = view.documentTop;
      // Search CodeMirror's document geometry so blocks scrolled out of the
      // viewport stay in the selection even when their DOM is recycled.
      if (right >= columnLeft && left <= columnRight) {
        const from = (top - documentTop) / view.scaleY;
        const to = (bottom - documentTop) / view.scaleY;
        first = firstMatchingBlock(
          items,
          (item) => view.lineBlockAt(item.to).bottom > from,
        );
        last =
          firstMatchingBlock(
            items,
            (item) => view.lineBlockAt(item.from).top >= to,
          ) - 1;
      } else {
        first = 0;
        last = -1;
      }
      layer.style.left = clipLeft + "px";
      layer.style.top = clipTop + "px";
      layer.style.width =
        Math.max(1, Math.min(right, rightEdge) - clipLeft) + "px";
      layer.style.height =
        Math.max(1, Math.min(bottom, bottomEdge) - clipTop) + "px";
      for (const row of contentDOM.querySelectorAll<HTMLElement>(
        "[data-block-index]",
      )) {
        const index = Number(row.dataset.blockIndex);
        row.classList.toggle("block-preview", index >= first && index <= last);
      }
      if (autoScroll) {
        const previous = scrollDOM.scrollTop;
        if (y < area.top + 24) {
          scrollDOM.scrollTop -= 12;
        } else if (y > bottomEdge - 24) {
          scrollDOM.scrollTop += 12;
        }
        if (scrollDOM.scrollTop !== previous) {
          schedule();
        }
      }
    }

    scrollDOM.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerId === pointerId) {
          x = event.clientX;
          y = event.clientY;
          schedule();
        }
      },
      { signal },
    );
    scrollDOM.addEventListener(
      "pointerup",
      (event) => {
        if (event.pointerId !== pointerId) {
          return;
        }
        x = event.clientX;
        y = event.clientY;
        win.cancelAnimationFrame(frame);
        draw(false);
        close();
        if (view.state.doc !== original) {
          return;
        }
        view.focus();
        if (dragging && first <= last) {
          const start = original.lineAt(items[first].from).from;
          const end = items[last].to;
          view.dispatch({
            selection: { anchor: start, head: end },
            userEvent: "select.marquee",
          });
        } else {
          const position = view.posAtCoords({ x, y }, false) ?? original.length;
          view.dispatch({
            selection: { anchor: position },
            userEvent: "select.pointer",
          });
        }
      },
      { signal },
    );
    scrollDOM.addEventListener("lostpointercapture", close, { signal });
    scrollDOM.addEventListener("pointercancel", close, { signal });
    scrollDOM.addEventListener("scroll", schedule, { signal });
    win.addEventListener("blur", close, { signal });
    doc.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      },
      { capture: true, signal },
    );
  }
  scrollDOM.addEventListener("pointerdown", start, true);
  return {
    update(update) {
      if (update.docChanged) {
        cancel?.();
      }
    },
    destroy() {
      cancel?.();
      scrollDOM.removeEventListener("pointerdown", start, true);
    },
  };
});

export const blockSelection = [marqueeSelection, marquee];
