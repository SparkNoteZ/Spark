import type { PDFPageView } from "pdfjs-dist/web/pdf_viewer.mjs";

// Sample the visible canvas during motion. Once the pointer settles, let PDF.js
// redraw just the lens area from the page at native display resolution.
export function attachMagnifier(
  host: HTMLElement,
  pageView: (index: number) => PDFPageView,
  dismiss: () => void,
) {
  const glass = document.createElement("canvas");
  glass.className = "pdf-magnifier";
  glass.setAttribute("aria-hidden", "true");
  glass.hidden = true;
  document.body.append(glass);
  const context = glass.getContext("2d");
  let pointer: PointerEvent;
  let frame = 0;
  let timer: number;
  let task: import("pdfjs-dist").RenderTask;

  function cancel() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    task?.cancel();
    task = undefined;
  }
  function hide() {
    cancel();
    pointer = undefined;
    glass.hidden = true;
  }
  function paint() {
    const { clientX: x, clientY: y } = pointer;
    const page = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>(".page[data-page-number]");
    const canvas = page?.querySelector<HTMLCanvasElement>(
      ".canvasWrapper canvas",
    );
    if (!canvas?.width || !canvas.height || !host.contains(page)) {
      glass.hidden = true;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      glass.hidden = true;
      return;
    }
    glass.hidden = false;
    const diameter = glass.clientWidth;
    const pixels = Math.round(diameter * window.devicePixelRatio);
    if (glass.width !== pixels) {
      glass.width = glass.height = pixels;
    }
    const left = Math.max(0, Math.min(innerWidth - diameter, x - diameter / 2));
    const toolbarEdge = host.getBoundingClientRect().top + 3;
    const top = Math.max(
      0,
      Math.min(
        innerHeight - diameter,
        Math.max(y - diameter / 2, Math.min(toolbarEdge, y - diameter / 4)),
      ),
    );
    glass.style.left = left + "px";
    glass.style.top = top + "px";
    const scale = pixels / diameter;
    const dx = (x - left - 2 * (x - rect.left)) * scale;
    const dy = (y - top - 2 * (y - rect.top)) * scale;
    const width = rect.width * 2 * scale;
    const height = rect.height * 2 * scale;
    context.clearRect(0, 0, pixels, pixels);
    context.drawImage(canvas, dx, dy, width, height);
    timer = window.setTimeout(() => {
      const view = pageView(Number(page.dataset.pageNumber) - 1);
      if (!view?.pdfPage || view.div !== page || !canvas.isConnected) {
        return;
      }
      const detail = document.createElement("canvas");
      detail.width = detail.height = pixels;
      const viewport = view.viewport;
      const render = view.pdfPage.render({
        canvasContext: detail.getContext("2d"),
        viewport,
        transform: [
          width / viewport.width,
          0,
          0,
          height / viewport.height,
          dx,
          dy,
        ],
      });
      task = render;
      render.promise.then(
        () => {
          if (task === render) {
            task = undefined;
            context.drawImage(detail, 0, 0);
          }
        },
        () => {
          // Cancellation or a failed detail pass leaves the canvas preview intact.
          if (task === render) {
            task = undefined;
          }
        },
      );
    }, 110);
  }
  function refresh() {
    if (pointer) {
      cancel();
      frame = requestAnimationFrame(paint);
    }
  }
  function move(event: PointerEvent) {
    pointer = event;
    refresh();
  }
  function key(event: KeyboardEvent) {
    if (event.key === "Escape") {
      dismiss();
    }
  }
  const resize = new ResizeObserver(refresh);
  resize.observe(host);
  host.addEventListener("pointermove", move);
  host.addEventListener("pointerleave", hide);
  host.addEventListener("scroll", refresh);
  window.addEventListener("blur", hide);
  document.addEventListener("keydown", key);
  return {
    refresh,
    close() {
      hide();
      resize.disconnect();
      glass.remove();
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", hide);
      host.removeEventListener("scroll", refresh);
      window.removeEventListener("blur", hide);
      document.removeEventListener("keydown", key);
    },
  };
}
