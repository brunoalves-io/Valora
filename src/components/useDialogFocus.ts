// TypeScript · useDialogFocus.ts · React/Tauri · Windows · TypeScript 5
import { useEffect, useRef } from "react";
import { focusRow, innermostPlace, rowLeft } from "./ui/rowFocus";

/** Where the focus goes when the window that has it closes too: the one behind closed first, and left it there. */
let owed: HTMLElement | null = null;

/** Keeps keyboard focus inside the topmost dialog and restores its trigger. */
export function useDialogFocus(open: boolean) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const row = previous?.closest("tr, li");
    const left = row && rowLeft(row);
    const selector = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
    const visibleControls = () => Array.from(ref.current?.querySelectorAll<HTMLElement>(selector) ?? [])
      .filter(node => node.getClientRects().length > 0 && !node.closest('[inert]'));
    const isTopmost = () => {
      const dialogs = Array.from(document.querySelectorAll('[aria-modal="true"]'));
      return dialogs.at(-1) === ref.current;
    };
    const frame = requestAnimationFrame(() => {
      if (!ref.current || !isTopmost() || ref.current.contains(document.activeElement)) return;
      // The field people came for, when the dialog names one; otherwise the first control.
      const preferred = ref.current.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)");
      (preferred ?? visibleControls()[0] ?? ref.current).focus();
    });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !isTopmost()) return;
      const controls = visibleControls();
      const first = controls[0];
      const last = controls.at(-1);
      if (!first) { event.preventDefault(); ref.current?.focus(); return; }
      if (!ref.current?.contains(document.activeElement) ||
          (event.shiftKey && document.activeElement === first) ||
          (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", trap);
      // An option of a menu that closed meanwhile gives it to the menu's button. A deleted record takes that button away
      // too: the row beside it has it then, or, with no row left, the window or page they were in. A bill just paid only
      // loses its button, and its own row has it.
      const button = row?.isConnected && row.querySelector<HTMLElement>('[aria-haspopup="menu"]');
      // Over a question that is being saved nothing had it, and what the question owed is all there is to give back.
      const from = previous === document.body && owed ? owed : previous;
      const next = from?.checkVisibility() ? from : button || left?.() || innermostPlace();
      if (!next) return;
      // Not when something else has it by then, such as a search opened meanwhile: what is around does not count.
      owed = document.activeElement?.contains(next) ? null : next;
      if (owed) return;
      if (next.matches("tr, li")) focusRow(next);
      else next.focus({ preventScroll: next !== previous });
    };
  }, [open]);
  return ref;
}
