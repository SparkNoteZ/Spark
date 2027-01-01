// Rectangles are page fractions, independent of resolution and zoom.
export type Rect = [number, number, number, number];
export type Annotation = {
  id: string;
  page: number;
  kind: "highlight" | "note" | "area";
  color: string;
  rects: Rect[];
  text: string;
  comment: string;
};

export function relativeRect(page: DOMRect, box: DOMRect): Rect {
  function clamp(value: number) {
    return Math.max(0, Math.min(1, value));
  }
  return [
    clamp((box.left - page.left) / page.width),
    clamp((box.top - page.top) / page.height),
    clamp((box.right - page.left) / page.width),
    clamp((box.bottom - page.top) / page.height),
  ];
}

export function paintBox(
  element: HTMLElement,
  [left, top, right, bottom]: Rect,
) {
  element.style.left = left * 100 + "%";
  element.style.top = top * 100 + "%";
  element.style.width = (right - left) * 100 + "%";
  element.style.height = (bottom - top) * 100 + "%";
}

export function annotationLink(name: string, mark: Annotation) {
  return "[[" + name + "#page=" + mark.page + "&annotation=" + mark.id + "]]";
}

export function drawAnnotations(
  page: HTMLElement,
  items: Annotation[],
  selected: string,
) {
  page.querySelector(".pdf-marks")?.remove();
  const layer = document.createElement("div");
  layer.className = "pdf-marks";
  const number = Number(page.dataset.pageNumber);
  for (const item of items) {
    if (item.page !== number) {
      continue;
    }
    for (const rect of item.rects) {
      const shape = document.createElement("span");
      shape.dataset.mark = item.id;
      shape.className = "pdf-mark " + item.kind;
      shape.classList.toggle("current", selected === item.id);
      shape.title = item.comment || item.text;
      shape.style.setProperty("--color", item.color);
      paintBox(shape, rect);
      layer.append(shape);
    }
  }
  page.append(layer);
}

export async function copyRegion(canvas: HTMLCanvasElement, rect: Rect) {
  const [left, top, right, bottom] = rect;
  const crop = document.createElement("canvas");
  crop.width = Math.round(canvas.width * (right - left));
  crop.height = Math.round(canvas.height * (bottom - top));
  crop
    .getContext("2d")
    .drawImage(canvas, -left * canvas.width, -top * canvas.height);
  const blob = await new Promise<Blob>((resolve) => crop.toBlob(resolve));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}
