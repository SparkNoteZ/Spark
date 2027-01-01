import { useEffect, useState, type RefObject } from "react";

// Keep zoom local to this editor. Anchor scrolling to the block under the pointer.
export function useReadingTools(
  parent: RefObject<HTMLDivElement>,
  ready: boolean,
) {
  const [percent, setPercent] = useState(100);
  useEffect(() => {
    const host = parent.current;
    if (!host || !ready) {
      return;
    }
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey || !event.deltaY) {
        return;
      }
      event.preventDefault();
      const page = host.querySelector<HTMLElement>(".spark-page");
      if (!page) {
        return;
      }
      const current = Number(host.style.getPropertyValue("--note-zoom")) || 1;
      const next = Math.max(
        50,
        Math.min(300, Math.round(current * 100) - Math.sign(event.deltaY) * 10),
      );
      const anchor =
        (event.target as Element).closest("[data-block-id]") ?? page;
      const before = anchor.getBoundingClientRect();
      const ratio = (event.clientY - before.top) / Math.max(1, before.height);
      host.style.setProperty("--note-zoom", String(next / 100));
      const after = anchor.getBoundingClientRect();
      host.scrollTop += after.top + ratio * after.height - event.clientY;
      setPercent(next);
    }
    host.addEventListener("wheel", wheel, { passive: false });
    return () => host.removeEventListener("wheel", wheel);
  }, [ready, parent]);
  return {
    percent,
    resetZoom() {
      parent.current?.style.removeProperty("--note-zoom");
      setPercent(100);
    },
  };
}
