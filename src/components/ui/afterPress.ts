// TypeScript · ui/afterPress.ts · a change that waits for the button of the mouse to go up · React

let pressing = false;
/** Let go over another window, the button may never be told. Whoever is typing is not waiting for it. */
const ENDS = ["pointerup", "pointercancel", "keydown"];
for (const type of ["pointerdown", ...ENDS]) {
  window.addEventListener(type, () => { pressing = type === "pointerdown"; }, true);
}

/**
 * Runs it now or, when the mouse is pressing something, as soon as it lets go. Leaving a field by pressing a button can
 * change what is on the screen: moved away in the middle of the press, the button would not answer to it.
 */
export function afterPress(run: () => void) {
  if (!pressing) return run();
  const released = new AbortController();
  for (const type of ENDS) {
    window.addEventListener(type, () => { released.abort(); run(); }, { capture: true, signal: released.signal });
  }
}
