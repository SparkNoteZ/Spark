import { api, get, t } from "../renderer/store";
import { parseCircuit } from "./circuit.js";

// Render through the same sandboxed TeX pipeline as export. The editor uses a
// cropped bitmap; the PDF writer always receives the original path structure.
async function draw(circuit: ReturnType<typeof parseCircuit>) {
  const bytes = await api.print({
    pages: [{ tag: "circuit", circuit }],
    width: 210,
    height: 297,
    left: 12,
    right: 12,
    top: 12,
    bottom: 12,
    size: 16,
    leading: 1.5,
    ink: "#171924",
    background: "#ffffff",
  });
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = (
    await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
  ).default;
  const documentPdf = await pdf.getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
  }).promise;
  try {
    const page = await documentPdf.getPage(1);
    const scale = 2;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    await page.render({ canvasContext: context, viewport }).promise;
    const { width, height } = canvas;
    const { data } = context.getImageData(0, 0, width, height);
    let left = width,
      right = 0,
      top = height,
      bottom = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4] < 240) {
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
    }
    if (right <= left || bottom <= top) {
      throw Error("Empty circuit");
    }
    const crop = document.createElement("canvas");
    const padding = 12;
    crop.width = right - left + 2 * padding;
    crop.height = bottom - top + 2 * padding;
    crop.getContext("2d").drawImage(canvas, padding - left, padding - top);
    return {
      src: crop.toDataURL(),
      width: Math.ceil((crop.width * 96) / (72 * scale)),
    };
  } finally {
    await documentPdf.destroy();
  }
}

const cache = new Map<string, ReturnType<typeof draw>>();
let vault: string;
let pending = Promise.resolve();
export async function circuitImage(source: string) {
  const circuit = parseCircuit(source);
  if (vault !== get().id) {
    cache.clear();
    vault = get().id;
  }
  const key = JSON.stringify(circuit);
  let result = cache.get(key);
  if (!result) {
    // Opening a note with several circuits must not launch parallel TeX processes.
    result = pending.then(() => draw(circuit));
    pending = result.then(
      () => {},
      () => {
        if (cache.get(key) === result) {
          cache.delete(key);
        }
      },
    );
    if (cache.size >= 12) {
      cache.delete(cache.keys().next().value);
    }
    cache.set(key, result);
  }
  const { src, width } = await result;
  const image = new Image();
  image.src = src;
  image.width = width;
  image.alt = "CircuitikZ";
  image.className = "circuit-preview";
  return image;
}

const timers = new WeakMap<HTMLElement, number>();
export function cancelCircuitPreview(host: HTMLElement) {
  clearTimeout(timers.get(host));
  timers.delete(host);
}

export function previewCircuit(
  host: HTMLElement,
  source: string,
  editing: boolean,
) {
  cancelCircuitPreview(host);
  host.textContent = t("Drawing circuit…", "در حال رسم مدار…");
  const timer = window.setTimeout(
    async () => {
      if (!host.isConnected) {
        return;
      }
      try {
        const image = await circuitImage(source);
        if (timers.get(host) === timer) {
          host.replaceChildren(image);
        }
      } catch (error) {
        if (timers.get(host) === timer) {
          host.textContent = "CircuitikZ · " + String(error);
        }
      }
    },
    editing ? 350 : 0,
  );
  timers.set(host, timer);
}
