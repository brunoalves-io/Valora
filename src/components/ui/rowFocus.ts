// TypeScript · ui/rowFocus.ts · where the focus goes when what had it leaves the list · React

/** Gives the focus to a row as a whole, until it goes on: one Enter too many does nothing there. */
export function focusRow(row: HTMLElement) {
  const left = new AbortController();
  row.tabIndex = -1;
  row.addEventListener("keydown", (event) => {
    // Nor one Space: the page would scroll.
    if (event.key === " " && event.target === row) event.preventDefault();
  }, { signal: left.signal });
  row.addEventListener("blur", () => queueMicrotask(() => {
    // It still has it when only the whole window lost it, or when the list put the row in another place.
    if (document.activeElement === row) return;
    row.removeAttribute("tabindex");
    left.abort();
  }), { signal: left.signal });
  row.focus({ preventScroll: true });
}

/** The row itself while it is in the list. After it leaves, the one that was beside it. */
export function rowLeft(row: Element) {
  const near = [row, row.nextElementSibling, row.previousElementSibling] as Array<HTMLElement | null>;
  return () => near.find((one) => one?.isConnected);
}

/** The window or the page that everything else is in, for when there is no row left. */
export function innermostPlace() {
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"], main')).at(-1);
}
