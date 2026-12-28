// TypeScript · ui/useModal.ts · focus, Escape, backdrop and scroll rules shared by every modal · React
import { useEffect, useRef, type MouseEvent } from "react";
import { useDialogFocus } from "../useDialogFocus";
import { dropSecondClick, NOTICED } from "./dropSecondClick";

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

/**
 * An Enter too many, or one held down, right after the one that opened a dialog or a form, neither saves nor closes it before it was seen. Another
 * key or a press with the mouse shows that it was. Returns how to stop waiting.
 */
export function dropSecondEnter() {
  const done = new AbortController();
  const untilDone = { capture: true, signal: done.signal };
  const until = performance.now() + NOTICED;
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || (performance.now() >= until && !event.repeat)) return done.abort();
    event.preventDefault();
    event.stopPropagation();
  }, untilDone);
  window.addEventListener("mousedown", () => done.abort(), untilDone);
  return () => done.abort();
}

/** An open list or menu answers the first Escape and the first outside click; the dialog waits for the next. */
const listIsOpen = () => document.querySelector(':is(select:open, [popover="auto"]:popover-open)') !== null;

export function useModal({ open, busy = false, closeOnBackdrop = true, onClose }: ModalOptions) {
  const dialogRef = useDialogFocus(open);
  const current = useRef({ busy, closeOnBackdrop, onClose });
  current.current = { busy, closeOnBackdrop, onClose };

  useEffect(() => {
    if (!open) return;
    // The second half of the double click that opened it falls on whatever is there now: it neither confirms nor closes.
    dropSecondClick();
    const answerToEnter = dropSecondEnter();
    const unlockScroll = lockScroll();
    return () => {
      // Nor does the one that closed it press what was behind.
      dropSecondClick();
      answerToEnter();
      unlockScroll();
    };
  }, [open]);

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
    if (event.target !== event.currentTarget) return;
    // The field being filled in keeps the focus.
    event.preventDefault();
    if (listIsOpen()) return;
    if (current.current.busy || !current.current.closeOnBackdrop) return;
    current.current.onClose?.();
  }

  return { dialogRef, onBackdropMouseDown };
}
