// TypeScript · ui/useModal.ts · focus, Escape, backdrop and scroll rules shared by every modal · React
import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { lens } from "../../lib/liquidGlass";
import { useDialogFocus } from "../useDialogFocus";

type ModalOptions = {
  open: boolean;
  /** While true nothing closes the dialog: the running operation has to finish first. */
  busy?: boolean;
  /** Pass false when an outside click could throw away something the person typed. */
  closeOnBackdrop?: boolean;
  onClose?: () => void;
};

let openModals = 0;
let restoreScroll: () => void = () => undefined;

/** The page behind stays still, and keeps its width when the scrollbar goes away. */
function lockScroll() {
  if (openModals === 0) {
    const body = document.body;
    const { overflow, paddingRight } = body.style;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = "hidden";
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
    restoreScroll = () => {
      body.style.overflow = overflow;
      body.style.paddingRight = paddingRight;
    };
  }
  openModals += 1;

  return () => {
    openModals -= 1;
    if (openModals === 0) restoreScroll();
  };
}

/** An open list answers the first Escape and the first outside click; the dialog waits for the next. */
const listIsOpen = () => CSS.supports("selector(:open)") && document.querySelector("select:open") !== null;

export function useModal({ open, busy = false, closeOnBackdrop = true, onClose }: ModalOptions) {
  const dialogRef = useDialogFocus(open);
  const current = useRef({ busy, closeOnBackdrop, onClose });
  current.current = { busy, closeOnBackdrop, onClose };

  useEffect(() => (open ? lockScroll() : undefined), [open]);
  useLayoutEffect(() => (open ? lens(dialogRef.current) : undefined), [open, dialogRef]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || listIsOpen()) return;
      // Only the dialog on top answers: a confirmation never closes the window behind it.
      const dialogs = document.querySelectorAll('[aria-modal="true"]');
      if (dialogs[dialogs.length - 1] !== dialogRef.current) return;
      if (current.current.busy || !current.current.onClose) return;
      event.preventDefault();
      current.current.onClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, dialogRef]);

  function onBackdropMouseDown(event: MouseEvent<HTMLElement>) {
    if (event.target !== event.currentTarget || listIsOpen()) return;
    // The second half of the double click that opened the dialog is not a wish to close it.
    if (event.detail > 1) return;
    if (current.current.busy || !current.current.closeOnBackdrop) return;
    current.current.onClose?.();
  }

  return { dialogRef, onBackdropMouseDown };
}
