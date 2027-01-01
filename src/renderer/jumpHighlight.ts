// One transient cue per viewer. A new jump replaces the previous cue,
// including a second click on the same destination.
export const jumpDuration = 900;
const timers = new WeakMap<Element, number>();

export function highlightJump(scope: Element, targets: Element[], elapsed = 0) {
  clearTimeout(timers.get(scope));
  const clear = () => {
    scope
      .querySelectorAll<HTMLElement>(".jump-destination")
      .forEach((element) => {
        element.classList.remove("jump-destination");
        element.style.removeProperty("--jump-duration");
        element.style.removeProperty("--jump-delay");
      });
  };
  const restart = targets.some((target) =>
    target.classList.contains("jump-destination"),
  );
  clear();
  for (const target of targets) {
    if (target instanceof HTMLElement) {
      target.style.setProperty("--jump-duration", jumpDuration + "ms");
      target.style.setProperty("--jump-delay", -elapsed + "ms");
    }
  }
  // Commit removal before restarting the same element's CSS animation.
  if (restart) {
    scope.getBoundingClientRect();
  }
  targets.forEach((target) => target.classList.add("jump-destination"));
  timers.set(scope, window.setTimeout(clear, jumpDuration - elapsed));
}
