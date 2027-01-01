// Continuous PDF viewer using validated bytes from the main process.
import { attachMagnifier } from "./pdfMagnifier";
import { api } from "./store";

type Events = {
  ready: (pages: number) => void;
  page: (number: number) => void;
  zoom: (scale: number) => void;
  rendered?: (element: HTMLElement) => void;
  matches?: (value: string) => void;
  error: (error: Error) => void;
};

export function connectViewer(
  source: string | Uint8Array,
  container: HTMLDivElement,
  events: Events,
  initialScale: number | string = "page-width",
) {
  let magnifier: ReturnType<typeof attachMagnifier>;
  let viewer;
  let bus;
  let task;
  let closed = false;
  let fit = typeof initialScale === "string" ? initialScale : "";
  const resize = new ResizeObserver(() => {
    if (fit && viewer?.pagesCount && container.clientWidth) {
      viewer.currentScaleValue = fit;
    }
  });
  async function load() {
    const pdf = await import("pdfjs-dist");
    pdf.GlobalWorkerOptions.workerSrc = (
      await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
    ).default;
    Object.assign(globalThis, { pdfjsLib: pdf });
    const ui = await import("pdfjs-dist/web/pdf_viewer.mjs");
    const bytes = typeof source === "string" ? await api.asset(source) : source;
    if (closed) {
      return;
    }
    bus = new ui.EventBus();
    const links = new ui.PDFLinkService({ eventBus: bus });
    // Route external PDF links through the same HTTP(S) policy as Markdown.
    links.addLinkAttributes = (anchor, url) => {
      if (!/^https?:\/\//i.test(url)) {
        return;
      }
      anchor.href = url;
      anchor.onclick = (event) => {
        event.preventDefault();
        api.external(url);
      };
    };
    const findController = new ui.PDFFindController({
      eventBus: bus,
      linkService: links,
    });
    viewer = new ui.PDFViewer({
      container,
      viewer: container.firstElementChild as HTMLDivElement,
      eventBus: bus,
      linkService: links,
      findController,
      annotationEditorMode: pdf.AnnotationEditorType.DISABLE,
    });
    links.setViewer(viewer);
    bus.on("pagesinit", () => {
      viewer.currentScaleValue = initialScale;
      events.ready(viewer.pagesCount);
      resize.observe(container);
    });
    bus.on("pagechanging", (event) => events.page(event.pageNumber));
    bus.on("scalechanging", (event) => events.zoom(event.scale));
    bus.on("pagerendered", (event) => {
      events.rendered?.(event.source.div);
      magnifier?.refresh();
    });
    function matches(event) {
      const count = event.matchesCount;
      if (count) {
        events.matches?.(count.current + " / " + count.total);
      }
    }
    bus.on("updatefindmatchescount", matches);
    bus.on("updatefindcontrolstate", matches);
    task = pdf.getDocument({
      data: new Uint8Array(bytes),
      isEvalSupported: false,
      cMapUrl: new URL("pdfjs/cmaps/", location.href).href,
      cMapPacked: true,
      standardFontDataUrl: new URL("pdfjs/standard_fonts/", location.href).href,
    });
    const documentPdf = await task.promise;
    if (!closed) {
      links.setDocument(documentPdf);
      viewer.setDocument(documentPdf);
    }
  }
  load().catch((error) => {
    if (!closed) {
      events.error(error);
    }
  });
  return {
    magnify(dismiss?: () => void) {
      magnifier?.close();
      magnifier = dismiss
        ? attachMagnifier(
            container,
            (index) => viewer?.getPageView(index),
            dismiss,
          )
        : undefined;
    },
    go(page: number) {
      if (viewer?.pagesCount && Number.isInteger(page)) {
        viewer.currentPageNumber = Math.max(
          1,
          Math.min(page, viewer.pagesCount),
        );
      }
    },
    scale(value: number | string) {
      if (!viewer?.pagesCount) {
        return;
      }
      if (typeof value === "string") {
        fit = value;
        viewer.currentScaleValue = value;
      } else {
        fit = "";
        viewer.currentScale = Math.min(
          5,
          Math.max(0.2, viewer.currentScale * value),
        );
      }
    },
    search(query: string, again = false, back = false) {
      bus?.dispatch("find", {
        source: null,
        type: again ? "again" : "",
        query,
        caseSensitive: false,
        entireWord: false,
        highlightAll: true,
        findPrevious: back,
        matchDiacritics: false,
      });
    },
    close() {
      closed = true;
      magnifier?.close();
      magnifier = undefined;
      resize.disconnect();
      viewer?.setDocument(null);
      task?.destroy();
    },
  };
}
