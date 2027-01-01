import { api, get, t, notify, follow } from "../renderer/store";
import { button } from "./popover";
import type { EditorView } from "@codemirror/view";

// Keep the original file when replacing an embed. Name collisions get a new suffix.
export async function upload(file: File, origin = get().active) {
  const { attachments = "Attachments", attachmentMode } = get().preferences;
  const parent = origin.split("/").slice(0, -1).join("/");
  let directory = attachments;
  if (attachmentMode === "root") {
    directory = "";
  }
  if (attachmentMode === "note") {
    directory = parent;
  }
  if (attachmentMode === "subfolder") {
    directory = [parent, attachments].filter(Boolean).join("/");
  }
  let name = (directory ? directory + "/" : "") + file.name;
  if (get().snapshot.entries.some((entry) => entry.name === name)) {
    const extension = name.lastIndexOf(".");
    const split = extension > name.lastIndexOf("/") ? extension : name.length;
    name = name.slice(0, split) + "-" + Date.now() + name.slice(split);
  }
  await api.attach({ name, bytes: new Uint8Array(await file.arrayBuffer()) });
  return name;
}
export function pickImage(action: (file: File) => Promise<void>) {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "image/*";
  picker.onchange = () => {
    if (picker.files[0]) {
      action(picker.files[0]).catch(notify);
    }
  };
  picker.click();
}
function zoom(image: HTMLImageElement) {
  const doc = image.ownerDocument;
  const viewer = doc.createElement("dialog");
  viewer.className = "image-viewer";
  const enlarged = image.cloneNode() as HTMLImageElement;
  enlarged.removeAttribute("width");
  enlarged.removeAttribute("style");
  const close = button(t("Close", "بستن"), "×", () => viewer.close());
  viewer.append(enlarged, close);
  viewer.onclick = (event) => {
    if (event.target === enlarged) {
      enlarged.classList.toggle("actual");
    } else {
      viewer.close();
    }
  };
  viewer.onclose = () => viewer.remove();
  doc.body.append(viewer);
  viewer.showModal();
}
export function computeResizedWidth({
  originalWidth,
  availableWidth,
  dragDeltaX,
  alignment,
  direction,
}: {
  originalWidth: number;
  availableWidth: number;
  dragDeltaX: number;
  alignment?: string | null;
  direction?: string | null;
}) {
  let factor = 1;
  if (alignment === "center") {
    factor = 2;
  }
  if (alignment === "right" || (!alignment && direction === "rtl")) {
    factor = -1;
  }
  const limit =
    availableWidth >= 48
      ? availableWidth
      : Math.max(48, Math.round(originalWidth));
  return Math.round(
    Math.max(48, Math.min(limit, originalWidth + factor * dragDeltaX)),
  );
}

// Inline ProseMirror token wrappers render their section as display:inline,
// whose clientWidth is 0. Fall back to the innermost block/column/cell container.
function resizeContainerWidth(element: HTMLElement, fallback: HTMLElement) {
  if (element.clientWidth >= 48) {
    return element.clientWidth;
  }
  const container =
    element.closest<HTMLElement>(
      "td, th, .native-column, .native-panel, [data-block-id], .spark-page",
    ) ?? fallback;
  return (
    container.clientWidth || Math.round(container.getBoundingClientRect().width)
  );
}

export function wireImage(
  view: Pick<EditorView, "dom"> & { requestMeasure?: () => void },
  element: HTMLElement,
  item: any,
  live: boolean,
  change: (text: string) => void,
  changeImage?: (image: {
    src: string;
    alt: string;
    width: number;
    align: string;
  }) => void,
  changeAlign?: (align: string) => void,
) {
  const wiki = /^!\[\[([^|\]]+)(?:\|([^|\]]*))?(?:\|(\d+))?\]\]$/.exec(
    item.body,
  );
  const markdown = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(item.body);
  const image = element.querySelector("img");
  if (!image || (!wiki && !markdown)) {
    return;
  }
  let path = wiki?.[1] ?? markdown[2];
  const caption = wiki?.[2] ?? markdown?.[1] ?? "";
  const holder = image.parentElement;
  image.dataset.mediaTarget = path;
  holder.className = "media-frame";
  image.draggable = false;
  image.onclick = (event) => {
    event.stopPropagation();
    if (image.dataset.pdfTarget && (!live || event.ctrlKey || event.metaKey)) {
      if (!event.shiftKey && window.getSelection()?.isCollapsed) {
        follow(
          image.dataset.pdfTarget,
          view.dom.closest<HTMLElement>("[data-note-path]")?.dataset.notePath,
        );
      }
      return;
    }
    zoom(image);
  };
  if (!live) {
    return;
  }
  let width = Number(wiki?.[3]) || 0;
  function save(label = caption) {
    const safeLabel = label.replaceAll("|", "｜").replaceAll("]", "］");
    if (changeImage) {
      changeImage({
        src: path.replace(/^<|>$/g, ""),
        alt: safeLabel,
        width,
        align: item.attrs.align,
      });
      return;
    }
    if (markdown && !width) {
      change("![" + safeLabel + "](" + path + ")");
      return;
    }
    let suffix = "";
    if (safeLabel || width) {
      suffix = "|" + safeLabel;
    }
    if (width) {
      suffix += "|" + width;
    }
    change("![[" + path + suffix + "]]");
  }
  const controls = document.createElement("span");
  controls.className = "media-actions";
  const captionButton = button(
    t("Edit caption", "ویرایش زیرنویس"),
    "Aa",
    () => {
      if (holder.querySelector("input")) {
        return;
      }
      const field = document.createElement("input");
      field.placeholder = t("Add a caption…", "زیرنویس تصویر…");
      field.dir = "auto";
      field.value = caption;
      field.setAttribute("aria-label", t("Image caption", "زیرنویس تصویر"));
      const label = holder.querySelector("small");
      if (label) {
        label.hidden = true;
      }
      holder.append(field);
      field.focus();
      field.select();
      field.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          if (event.key === "Escape") {
            field.value = caption;
          }
          field.blur();
        }
      };
      field.onblur = () => {
        if (label) {
          label.hidden = false;
        }
        field.remove();
        if (field.value !== caption) {
          save(field.value);
        }
      };
    },
  );
  controls.append(captionButton);
  const aligns = {
    left: t("Align left", "چپ‌چین"),
    center: t("Center", "وسط‌چین"),
    right: t("Align right", "راست‌چین"),
  };
  for (const [side, label] of Object.entries(aligns)) {
    const control = button(label, "", () => {
      item.attrs.align = side;
      controls
        .querySelectorAll(".align-icon")
        .forEach((entry) => entry.classList.remove("current"));
      control.classList.add("current");
      if (changeAlign) {
        changeAlign(side);
      } else {
        save();
      }
    });
    control.className = "align-icon " + side;
    if (item.attrs.align === side) {
      control.classList.add("current");
    }
    controls.append(control);
  }
  controls.append(
    button(t("Replace image", "جایگزینی تصویر"), "↻", () =>
      pickImage(async (file) => {
        path = await upload(file);
        save();
      }),
    ),
  );
  controls.append(button(t("Zoom", "بزرگ‌نمایی"), "⤢", () => zoom(image)));
  holder.append(controls);
  const grip = button(t("Resize image", "تغییر اندازه"), "", () => {});
  grip.className = "resize-grip";
  grip.onpointerdown = (event) => {
    event.stopPropagation();
    event.preventDefault();
    const start = event.clientX;
    const original = image.getBoundingClientRect().width;
    const available = resizeContainerWidth(element, view.dom);
    const blockContainer = element.closest<HTMLElement>("[data-block-id]");
    const blockAlign = blockContainer?.style.textAlign;
    let alignment: string | null = null;
    if (["left", "center", "right"].includes(blockAlign)) {
      alignment = blockAlign;
    } else if (changeImage || !blockContainer) {
      alignment = item.attrs.align ?? null;
    }
    grip.setPointerCapture(event.pointerId);
    grip.onpointermove = (move) => {
      width = computeResizedWidth({
        originalWidth: original,
        availableWidth: available,
        dragDeltaX: move.clientX - start,
        alignment,
        direction: element.dir,
      });
      image.style.width = width + "px";
      view.requestMeasure?.();
    };
    grip.onpointerup = () => {
      grip.onpointermove = null;
      if (width) {
        save();
      }
    };
  };
  holder.append(grip);
}
