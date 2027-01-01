import { localize } from "./i18n";
import { t } from "./store";

let dismiss: (() => void) | undefined;
export type ActionChoice = {
  value: string;
  label: string;
  literal?: boolean;
  separatorBefore?: boolean;
  section?: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  selected?: boolean;
  children?: ActionChoice[];
};

type MenuPoint = { x: number; y: number };
type MenuPanel = {
  element: HTMLDivElement;
  controls: HTMLButtonElement[];
  trigger?: HTMLButtonElement;
};

// One top-layer popover owns the whole tree. Each branch is positioned next
// to its triggering row so the parent stays available for navigation.
export function chooseAction(
  anchor: HTMLElement | MenuPoint,
  choices: (string | ActionChoice)[],
  literal = false,
) {
  dismiss?.();
  return new Promise<string | null>((resolve) => {
    const surface = document.createElement("div");
    surface.popover = "auto";
    surface.className = "action-popover";
    surface.dir = t("ltr", "rtl");
    const rtl = surface.dir === "rtl";
    const panels: MenuPanel[] = [];
    const trigger =
      anchor instanceof HTMLElement &&
      anchor.matches('[aria-haspopup="menu"][aria-expanded]')
        ? anchor
        : undefined;
    let selection: string | null = null;
    let hoverTimer: number;
    const cancelHover = () => window.clearTimeout(hoverTimer);
    const close = () => surface.hidePopover();
    dismiss = close;
    surface.addEventListener("beforetoggle", (event) => {
      if (event.newState === "closed") {
        trigger?.setAttribute("aria-expanded", "false");
        cancelHover();
        if (dismiss === close) {
          dismiss = undefined;
        }
        queueMicrotask(() => surface.remove());
        resolve(selection);
      }
    });

    function closeChildren(depth: number) {
      for (const panel of panels.splice(depth + 1)) {
        panel.trigger?.setAttribute("aria-expanded", "false");
        panel.element.remove();
      }
    }

    function openChildren(
      depth: number,
      trigger: HTMLButtonElement,
      item: ActionChoice,
      focus: boolean,
    ) {
      if (panels[depth + 1]?.trigger !== trigger) {
        closeChildren(depth);
        trigger.setAttribute("aria-expanded", "true");
        addPanel(item.children, depth + 1, trigger);
      }
      if (focus) {
        panels[depth + 1].controls.find((item) => !item.disabled)?.focus();
      }
    }

    function addPanel(
      entries: (string | ActionChoice)[],
      depth: number,
      trigger?: HTMLButtonElement,
    ) {
      const menu = document.createElement("div");
      menu.className = "action-list";
      menu.setAttribute("role", "menu");
      menu.onpointerenter = cancelHover;
      if (trigger) {
        menu.setAttribute(
          "aria-label",
          trigger.getAttribute("aria-label") || trigger.textContent,
        );
      }
      const controls: HTMLButtonElement[] = [];
      for (const entry of entries) {
        const item: ActionChoice =
          typeof entry === "string"
            ? { value: entry, label: entry, literal }
            : entry;
        if (item.separatorBefore) {
          const separator = document.createElement("div");
          separator.setAttribute("role", "separator");
          menu.append(separator);
        }
        if (item.section) {
          const heading = document.createElement("div");
          heading.className = "action-section";
          heading.textContent = item.section;
          menu.append(heading);
        }
        const control = document.createElement("button");
        control.type = "button";
        control.setAttribute("role", "menuitem");
        const text = item.literal ? item.label : localize(item.label);
        const label = document.createElement("span");
        label.textContent = text;
        if (item.literal) {
          label.dir = "auto";
        }
        control.append(label);
        if (item.hint) {
          const hint = document.createElement("span");
          hint.className = "action-hint";
          hint.dir = "auto";
          hint.textContent = item.hint;
          hint.setAttribute("aria-hidden", "true");
          control.append(hint);
        }
        control.setAttribute("aria-label", text);
        control.title = item.hint ? text + " — " + item.hint : text;
        if (item.danger) {
          control.classList.add("danger");
        }
        if (item.disabled) {
          control.disabled = true;
        }
        if (item.selected) {
          control.setAttribute("aria-current", "true");
        }
        if (item.children?.length) {
          control.setAttribute("aria-haspopup", "menu");
          control.setAttribute("aria-expanded", "false");
        }
        control.onclick = () => {
          if (item.disabled) {
            return;
          }
          cancelHover();
          if (item.children?.length) {
            openChildren(depth, control, item, true);
            return;
          }
          selection = item.value;
          close();
        };
        control.onpointerenter = (event) => {
          if (event.pointerType !== "mouse" || item.disabled) {
            return;
          }
          cancelHover();
          const activate = () => {
            if (item.children?.length) {
              openChildren(depth, control, item, false);
            } else {
              closeChildren(depth);
            }
          };
          const openBranch = panels[depth + 1];
          if (openBranch && openBranch.trigger !== control) {
            // Leave time to cross the parent on a diagonal into its submenu.
            hoverTimer = window.setTimeout(activate, 160);
          } else {
            activate();
          }
        };
        control.onkeydown = (event) => {
          const forward = rtl ? "ArrowLeft" : "ArrowRight";
          const back = rtl ? "ArrowRight" : "ArrowLeft";
          if (event.key === forward && item.children?.length) {
            event.preventDefault();
            cancelHover();
            openChildren(depth, control, item, true);
          } else if (
            trigger &&
            (event.key === back || event.key === "Escape")
          ) {
            event.preventDefault();
            cancelHover();
            closeChildren(depth - 1);
            trigger.focus();
          }
        };
        menu.append(control);
        controls.push(control);
      }
      menu.onkeydown = (event) => {
        const enabled = controls.filter((control) => !control.disabled);
        if (!enabled.length) {
          return;
        }
        if (event.key === "Home" || event.key === "End") {
          event.preventDefault();
          cancelHover();
          closeChildren(depth);
          (event.key === "Home" ? enabled[0] : enabled.at(-1))?.focus();
          return;
        }
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
          return;
        }
        event.preventDefault();
        cancelHover();
        const direction = event.key === "ArrowUp" ? -1 : 1;
        const index = enabled.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const next =
          enabled[(index + direction + enabled.length) % enabled.length];
        closeChildren(depth);
        next?.focus();
      };
      panels.push({ element: menu, controls, trigger });
      surface.append(menu);
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const margin = 8;
      let x: number;
      let y: number;
      if (trigger) {
        const parent = panels[depth - 1].element.getBoundingClientRect();
        const left = parent.left - width + 1;
        const right = parent.right - 1;
        const fitsLeft = left >= margin;
        const fitsRight = right + width <= innerWidth - margin;
        x = fitsLeft && (rtl || !fitsRight) ? left : right;
        y = trigger.getBoundingClientRect().top;
      } else if (anchor instanceof HTMLElement) {
        const rect = anchor.getBoundingClientRect();
        x = rtl ? rect.right - width : rect.left;
        y = rect.bottom + 5;
        if (
          y + height > innerHeight - margin &&
          rect.top - height - 5 >= margin
        ) {
          y = rect.top - height - 5;
        }
      } else {
        x = rtl ? anchor.x - width : anchor.x;
        y = anchor.y;
        if (y + height > innerHeight - margin && anchor.y - height >= margin) {
          y = anchor.y - height;
        }
      }
      menu.style.left =
        Math.max(margin, Math.min(x, innerWidth - width - margin)) + "px";
      menu.style.top =
        Math.max(margin, Math.min(y, innerHeight - height - margin)) + "px";
    }

    document.body.append(surface);
    surface.showPopover();
    trigger?.setAttribute("aria-expanded", "true");
    addPanel(choices, 0);
    const first =
      panels[0].controls.find(
        (control) =>
          !control.disabled && control.getAttribute("aria-current") === "true",
      ) ?? panels[0].controls.find((control) => !control.disabled);
    first?.focus({ preventScroll: true });
  });
}
