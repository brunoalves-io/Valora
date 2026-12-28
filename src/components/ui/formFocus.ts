// TypeScript · ui/formFocus.ts · where the focus goes as a form opens, closes or refuses what was typed · React
import { useLayoutEffect, useRef } from "react";
import { innermostPlace } from "./rowFocus";
import { dropSecondEnter } from "./useModal";

const FIELDS = 'input:not(:disabled, [type="hidden"]), select:not(:disabled), textarea:not(:disabled)';

/** The forms open under the title. From far down a long list, gliding past every row would only delay it. */
export const goToForm = () =>
  window.scrollTo({ top: 0, behavior: window.scrollY > 2 * window.innerHeight ? "auto" : "smooth" });

/** Fields that `refuseField` marked. One that React marks by itself, such as a date that does not exist, keeps its mark. */
const refusedHere = new WeakSet<Element>();

/** What was refused before no longer says anything about what the form has now. */
export function clearRefused(form: Element | null | undefined) {
  form?.querySelectorAll("[data-field][aria-invalid]").forEach((field) => {
    if (refusedHere.delete(field)) field.removeAttribute("aria-invalid");
  });
  form?.querySelectorAll("[data-refused]").forEach((field) => field.removeAttribute("data-refused"));
}

/**
 * The forms that open over a list, far from the button of the row: the focus goes to the first field and, when the form
 * closes, back to that button. `opened` says what is in the form, so that another row pressed meanwhile counts too.
 */
export function useFormFocus(opened: string | false | null) {
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);

  useLayoutEffect(() => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const lost = !active || active === document.body;

    if (opened) {
      const form = document.querySelector<HTMLElement>("main form.form-panel");
      clearRefused(form);
      wasOpen.current = true;
      // A form that waited for the server can come up behind a question asked meanwhile: that one keeps the focus.
      if (document.querySelector('[aria-modal="true"]')) {
        opener.current = null;
        return;
      }
      if (!form?.contains(active)) opener.current = lost ? null : active;
      // The page is already on its way to the top.
      form?.querySelector<HTMLElement>(FIELDS)?.focus({ preventScroll: true });
      return dropSecondEnter();
    }

    if (!wasOpen.current) return;
    wasOpen.current = false;
    const back = opener.current;
    opener.current = null;
    // Not when something else has it by then, such as the question that deleted the record.
    if (!lost && !active.closest(".page-header-actions")) return;
    if (back?.isConnected) back.focus({ preventScroll: true });
    if (document.activeElement === document.body) innermostPlace()?.focus({ preventScroll: true });
  }, [opened]);
}

/**
 * What the browser refuses as a form is sent, saying why, is marked until it changes. Its own `:user-invalid` is not used
 * for that: it also marks a field that was only left, with no reason in sight, and one that was emptied after saving.
 */
export function markRefusedFields() {
  document.addEventListener("invalid", ({ target }) => (target as Element).setAttribute("data-refused", ""), true);
  for (const type of ["input", "change", "submit"]) {
    document.addEventListener(type, ({ target }) => {
      if (target instanceof HTMLFormElement) clearRefused(target);
      else if (target instanceof Element) target.removeAttribute("data-refused");
    }, true);
  }
}

/** Takes the person to the field that was refused, marked until something changes in the form. The reason is in the notice. */
export function refuseField(form: HTMLElement, name: string) {
  clearRefused(form);
  const field = form.querySelector<HTMLElement>(`[data-field="${name}"]`);
  if (!field) return;
  if (!field.hasAttribute("aria-invalid")) {
    field.setAttribute("aria-invalid", "true");
    refusedHere.add(field);
  }
  const changed = new AbortController();
  for (const type of ["input", "change", "submit"]) {
    form.addEventListener(type, () => { changed.abort(); clearRefused(form); }, { capture: true, signal: changed.signal });
  }
  field.focus();
  // Again once the notice is there: it stays in sight, and could cover the field.
  requestAnimationFrame(() => field.scrollIntoView({ block: "nearest" }));
}
