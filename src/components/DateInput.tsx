// TSX · DateInput.tsx · date field with our own calendar · React
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FocusEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { InterfaceIcon } from "./InterfaceIcon";
import { afterPress } from "./ui/afterPress";
import { dropSecondClick } from "./ui/dropSecondClick";

/**
 * A text field, and not the date field of the browser: there, 5/1/2027 typed without the zeros becomes the 5th of
 * December and 26 is the year 26, in silence. This one shows what is typed as it is typed, and turns it into the date
 * when the typing ends. As in the one of the browser, a click selects the day, the month or the year, the arrows go
 * from one to another or change it, and after two digits comes the next one.
 */
type DateInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "min" | "max" | "onChange"> & {
  /** Year-month-day, or "" for none. */
  value: string;
  onChange: (value: string) => void;
  /** Optional bounds (inclusive), also as year-month-day. */
  min?: string;
  max?: string;
  /** The date only chooses what is shown: nothing is saved with it, so there is no moment to refuse it. */
  filter?: boolean;
};

type Ymd = { year: number; month: number; day: number };

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const SHORT_MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
/** Clickable width (px) at the right edge of the field: the calendar icon (system.css §9). */
const TRIGGER_ZONE = 34;
/** What was typed out of these years is a slip: 202 for 2027, 2926 for 2026. */
const OLDEST = "1900-01-01";
const NEWEST = "2199-12-31";
const GAP = 8;
const EDGE = 8;

function makeDate(year: number, month: number, day: number) {
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month, day);
  return date;
}

function fromDate(date: Date): Ymd {
  return { year: date.getFullYear(), month: date.getMonth(), day: date.getDate() };
}

function parseIso(value: unknown): Ymd | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof value === "string" ? value : "");
  if (!match) return null;
  const parsed = { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) };
  const check = fromDate(makeDate(parsed.year, parsed.month, parsed.day));
  return check.year === parsed.year && check.month === parsed.month && check.day === parsed.day ? parsed : null;
}

function toIso({ year, month, day }: Ymd) {
  return `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDays(value: Ymd, amount: number) {
  return fromDate(makeDate(value.year, value.month, value.day + amount));
}

function daysInMonth(year: number, month: number) {
  return makeDate(year, month + 1, 0).getDate();
}

function addMonths(value: Ymd, amount: number): Ymd {
  const first = fromDate(makeDate(value.year, value.month + amount, 1));
  return { ...first, day: Math.min(value.day, daysInMonth(first.year, first.month)) };
}

function monthTitle(year: number, month: number) {
  return makeDate(year, month, 1)
    .toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    .replace(/^./, (char) => char.toUpperCase());
}

function longMonth(month: number) {
  return makeDate(2000, month, 1).toLocaleDateString("pt-BR", { month: "long" });
}

function dayLabel(value: Ymd) {
  return makeDate(value.year, value.month, value.day).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** The date as it is shown: 05/01/2027. */
function written(iso: string) {
  return iso.split("-").reverse().join("/");
}

/** Puts in the marks that were not typed, 0501 is 05/01, and writes a date that was pasted as 2027-01-05 like the others. */
function withMarks(typed: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(typed)) return written(typed);
  return typed
    .replace(/[^\d/]+/g, "/")
    .replace(/^(\d{2})(?=\d)/, "$1/")
    .replace(/^(\d{1,2}\/(?:0\d|1[0-2]))(?=\d)/, "$1/");
}

/**
 * The date in what was typed, "" when that is nothing, and null when a part is missing or no calendar has it. A year of
 * two digits is of this century. The month and the year left out, in 5 or 5/1, are the ones of the date that was there `before`.
 */
function readDate(text: string, before: string) {
  if (!text) return "";
  const parts = /^(\d{1,2})(?:\/(\d{1,2})(?:\/(\d{4}|\d{2}))?)?\/?$/.exec(text);
  const [lastYear, lastMonth = ""] = before.split("-");
  const [, day, month = lastMonth, year = lastYear] = parts ?? [];
  if (!day || !month || !year) return null;

  const iso = `${year.length === 2 ? "20" : ""}${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return parseIso(iso) && iso >= OLDEST && iso <= NEWEST ? iso : null;
}

/** Whether the text has the three parts: only then a click or an arrow goes from one to another. */
function hasParts(text: string) {
  return /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(text);
}

/** The part where the selection starts: 0 is the day, 1 the month and 2 the year. */
function partAt({ value, selectionStart }: HTMLInputElement) {
  return value.slice(0, selectionStart ?? 0).split("/").length - 1;
}

function selectPart(input: HTMLInputElement, part: number) {
  const parts = input.value.split("/");
  const index = Math.min(Math.max(part, 0), parts.length - 1);
  const start = parts.slice(0, index).reduce((sum, { length }) => sum + length + 1, 0);
  input.setSelectionRange(start, start + parts[index].length);
}

/** Whether that place of the screen, from left to right, is after the text. The last digit has some room around it. */
function isAfterText(input: HTMLInputElement, x: number) {
  const ruler = document.createElement("canvas").getContext("2d");
  if (!ruler) return false;
  const { fontFamily, fontSize, fontWeight, paddingLeft } = getComputedStyle(input);
  ruler.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  return x > input.getBoundingClientRect().left + parseFloat(paddingLeft) + ruler.measureText(input.value).width + 4;
}

/**
 * What the mouse points at in a whole date is a part of it, even when it slides over one digit only: what is typed would
 * go into the middle of the date. Over more than one part, it is the whole date. After the text it is the day, as in the
 * field of the browser: there, a date is typed from its start.
 */
function selectPointed(input: HTMLInputElement, x: number) {
  const { value, selectionStart, selectionEnd } = input;
  if (!hasParts(value)) return;
  const selected = value.slice(selectionStart ?? 0, selectionEnd ?? 0);
  const digits = selected.split("/").filter(Boolean);
  if (digits.length > 1) input.select();
  else if (isAfterText(input, x)) selectPart(input, 0);
  else selectPart(input, partAt(input) + (digits.length && selected.startsWith("/") ? 1 : 0));
}

/** A whole date in what was copied from somewhere else, with or without other words around it. */
const COPIED_DATE = /(?<!\d)(?:\d{4}-\d{2}-\d{2}|\d{1,2}([/.-])\d{1,2}\1(?:\d{4}|\d{2})|\d{8})(?!\d)/;

/**
 * Date field whose calendar opens from its icon (or Alt+↓ / F4) as a popover
 * in the top layer, so cards and dialogs never clip it.
 * Calendar keys: arrows move by day/week, Home/End go to the week's start/end,
 * PageUp/PageDown change the month (with Shift, the year), Enter selects, Esc closes.
 */
export function DateInput({
  className,
  filter,
  min = OLDEST,
  max,
  onBlur,
  onChange,
  onClick,
  onFocus,
  onKeyDown,
  onMouseDown,
  value,
  ...props
}: DateInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const focusServed = useRef(0);
  /** Whether the person is in the field already, or on the way there with the mouse. */
  const within = useRef(false);

  /** What was typed and is not the date yet, or cannot be one. It is over a value: a new one from outside takes its place. */
  const [draft, setDraft] = useState<{ text: string; over: string; refused?: boolean } | null>(null);
  const typed = draft?.over === value ? draft : null;
  const text = typed ? typed.text : written(value);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"days" | "months">("days");
  const [cursor, setCursor] = useState<Ymd>(() => fromDate(new Date()));
  const [monthYear, setMonthYear] = useState(() => new Date().getFullYear());
  const [monthFocus, setMonthFocus] = useState(0);
  const [focusRequest, setFocusRequest] = useState(0);
  const [fieldName, setFieldName] = useState("");

  const minIso = parseIso(min) ? min : "";
  const maxIso = max && parseIso(max) ? max : "";
  const today = fromDate(new Date());
  const todayIso = toIso(today);
  const cursorIso = toIso(cursor);

  const problem =
    typed?.refused || (value && !parseIso(value))
      ? "Esta data está incompleta ou não existe. Digite dia, mês e ano, como 05/01/2027."
      : value && minIso && value < minIso
        ? `A data não pode ser antes de ${written(minIso)}.`
        : value && maxIso && value > maxIso
          ? `A data não pode ser depois de ${written(maxIso)}.`
          : "";
  useLayoutEffect(() => inputRef.current?.setCustomValidity(problem), [problem]);

  /** The calendar icon is drawn at the end of the field. */
  const onIcon = ({ clientX, currentTarget }: MouseEvent<HTMLInputElement>) => {
    const { right } = currentTarget.getBoundingClientRect();
    return clientX >= right - TRIGGER_ZONE && clientX <= right;
  };
  const outOfRange = (iso: string) => Boolean((minIso && iso < minIso) || (maxIso && iso > maxIso));
  const monthOutOfRange = (year: number, month: number) =>
    Boolean(
      (maxIso && toIso({ year, month, day: 1 }) > maxIso) ||
        (minIso && toIso({ year, month, day: daysInMonth(year, month) }) < minIso),
    );

  /**
   * Ends the typing and answers the date that the field is left with. What is not one stays there to be corrected, and
   * nothing is saved with it. In a filter, the date that was there comes back.
   */
  const finishTyping = () => {
    if (!typed) return value;
    let date = readDate(typed.text, value);
    if (filter && (date === null || (props.required && !date))) date = value;
    setDraft(date === null ? { text: typed.text, over: "", refused: true } : null);
    if ((date ?? "") !== value) onChange(date ?? "");
    return date ?? "";
  };
  const latestFinish = useRef(finishTyping);
  latestFinish.current = finishTyping;

  const openPicker = () => {
    const input = inputRef.current;
    if (!input || input.disabled || input.readOnly) return;
    let start = parseIso(finishTyping());
    if (!start) {
      start = today;
      if (minIso && todayIso < minIso) start = parseIso(minIso) ?? today;
      if (maxIso && todayIso > maxIso) start = parseIso(maxIso) ?? today;
    }
    const ariaLabel = props["aria-label"];
    const labelText = input.labels?.[0]?.innerText.split("\n")[0]?.trim() ?? "";
    setFieldName(typeof ariaLabel === "string" && ariaLabel ? ariaLabel : labelText);
    setCursor(start);
    setMode("days");
    setOpen(true);
    setFocusRequest((count) => count + 1);
  };

  const closePicker = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) inputRef.current?.focus({ preventScroll: true });
  };

  const commit = (date: string) => {
    // The calendar goes away with the click that chose in it, and uncovers other buttons.
    dropSecondClick();
    // Before the focus comes back to the field, that selects what is there.
    flushSync(() => {
      setDraft(null);
      if (date !== value) onChange(date);
    });
    // Nothing was typed: a form that had refused the date before learns here that it has another one.
    inputRef.current?.dispatchEvent(new Event("change", { bubbles: true }));
    closePicker(true);
  };

  const choose = (value: Ymd) => {
    const iso = toIso(value);
    if (!outOfRange(iso)) commit(iso);
  };

  // Keep the popover next to the field: below it, or above when there is no room.
  const place = () => {
    const input = inputRef.current;
    const popover = popoverRef.current;
    if (!input || !popover) return;
    const rect = input.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight || rect.width === 0) {
      setOpen(false);
      return;
    }
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    let top = rect.bottom + GAP;
    let side = "bottom";
    if (top + height > window.innerHeight - EDGE && rect.top - GAP - height >= EDGE) {
      top = rect.top - GAP - height;
      side = "top";
    }
    top = Math.max(EDGE, Math.min(top, window.innerHeight - EDGE - height));
    let left = rect.left;
    if (left + width > window.innerWidth - EDGE) left = rect.right - width;
    left = Math.max(EDGE, Math.min(left, window.innerWidth - EDGE - width));
    popover.style.top = `${Math.round(top)}px`;
    popover.style.left = `${Math.round(left)}px`;
    popover.dataset.side = side;
  };

  useLayoutEffect(() => {
    if (!open) return;
    const popover = popoverRef.current;
    try {
      if (popover && !popover.matches(":popover-open")) popover.showPopover();
    } catch {
      // Without the Popover API the element still shows as a fixed layer (see CSS).
    }
    place();
  }, [open, mode]);

  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || popoverRef.current?.contains(target) || inputRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  // Move focus to the roving day (or month) after it renders. The arrows beside the title keep it while they can be pressed.
  useEffect(() => {
    if (!open) return;
    const asked = focusServed.current !== focusRequest;
    focusServed.current = focusRequest;
    if (!asked && document.activeElement?.matches(".date-picker-nav:not(:disabled)")) return;
    const selector = mode === "days" ? `[data-date="${cursorIso}"]` : `[data-month="${monthFocus}"]`;
    popoverRef.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [open, mode, focusRequest, cursorIso, monthFocus, monthYear]);

  const handleClick = (event: MouseEvent<HTMLInputElement>) => {
    onClick?.(event);
    const input = event.currentTarget;
    if (input.disabled || input.readOnly) return;
    if (onIcon(event)) {
      // A double click on the icon opens it once.
      dropSecondClick();
      if (open) closePicker(true);
      else openPicker();
      return;
    }
    // Clicking the date text while the calendar is open means "type instead".
    if (open) closePicker(false);
    selectPointed(input, event.clientX);
  };

  const handleFocus = (event: FocusEvent<HTMLInputElement>) => {
    onFocus?.(event);
    // With the keyboard, what is typed takes the place of the whole date.
    if (!within.current) event.currentTarget.select();
    within.current = true;
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    onBlur?.(event);
    // Only the window was left: what was being typed goes on when the person comes back.
    if (document.activeElement === event.currentTarget) return;
    within.current = false;
    afterPress(() => latestFinish.current());
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const next = withMarks(input.value);
    // A whole date counts at once. Until there is one, or the typing ends, the date that was there goes on.
    const date = (hasParts(next) && readDate(next, "")) || value;
    setDraft({ text: next, over: date });
    if (date !== value) onChange(date);

    const { selectionStart: caret } = input;
    if (
      caret !== null &&
      next === input.value &&
      next[caret] === "/" &&
      /(^|\/)\d{2}$/.test(next.slice(0, caret))
    ) {
      selectPart(input, partAt(input) + 1);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    if (event.currentTarget.readOnly) return;
    const copied = event.clipboardData.getData("text").trim();
    // A day or a month goes where the cursor is, like when it is typed.
    if (/^\d{1,2}$/.test(copied)) return;
    // A date takes the place of the whole one, whatever is selected: there would only be room for its first digits.
    event.preventDefault();
    const date = readDate(withMarks(COPIED_DATE.exec(copied)?.[0] ?? ""), "");
    if (!date) return;
    setDraft(null);
    if (date !== value) onChange(date);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    const input = event.currentTarget;
    if (event.defaultPrevented || input.readOnly) return;
    if ((event.altKey && event.key === "ArrowDown") || event.key === "F4") {
      event.preventDefault();
      openPicker();
      return;
    }
    // Enter saves the form from here.
    if (event.key === "Enter") finishTyping();
    // In some keyboards the / is typed with AltGr, that arrives here as Ctrl and Alt.
    if ((event.ctrlKey || event.altKey || event.metaKey) && !event.getModifierState("AltGraph")) return;

    const { selectionStart, selectionEnd } = input;
    if (/^[/., -]$/.test(event.key)) {
      // The mark that ends a day or a month goes on to what comes after it. Where it is there already, it says nothing new.
      const caret = selectionStart ?? 0;
      const ends = selectionStart === selectionEnd && /\d/.test(text[caret - 1] ?? "");
      if (ends && text[caret] === "/") selectPart(input, partAt(input) + 1);
      if (!ends || text[caret] === "/" || text.split("/").length > 2) event.preventDefault();
      // No year is followed by a mark. With the day and the month as they were, a whole date is being typed over it.
      const [, rest, first] = /^(\d{2}\/\d{2}\/)(\d{1,2})$/.exec(text) ?? [];
      if (ends && first && /[/.-]/.test(event.key) && written(value).startsWith(rest)) setDraft({ text: `${first}/`, over: value });
    } else if (event.key.length === 1 && !/\d/.test(event.key)) {
      event.preventDefault();
    } else if (/^Arrow/.test(event.key) && !event.shiftKey && hasParts(text)) {
      event.preventDefault();
      const part = partAt(input);
      const step = event.key === "ArrowUp" || event.key === "ArrowRight" ? 1 : -1;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        selectPart(input, part + step);
        return;
      }
      const date = parseIso(readDate(text, ""));
      if (!date) return;
      flushSync(() => {
        setDraft(null);
        onChange(toIso(part === 0 ? addDays(date, step) : addMonths(date, part === 1 ? step : step * 12)));
      });
      selectPart(input, part);
    }
  };

  const onDaysKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const weekday = makeDate(cursor.year, cursor.month, cursor.day).getDay();
    const moves: Record<string, () => Ymd> = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      Home: () => addDays(cursor, -weekday),
      End: () => addDays(cursor, 6 - weekday),
      PageUp: () => addMonths(cursor, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(cursor, event.shiftKey ? 12 : 1),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    setCursor(move());
    setFocusRequest((count) => count + 1);
  };

  const moveMonthFocus = (delta: number) => {
    let year = monthYear;
    let month = monthFocus + delta;
    while (month > 11) { month -= 12; year += 1; }
    while (month < 0) { month += 12; year -= 1; }
    setMonthYear(year);
    setMonthFocus(month);
    setFocusRequest((count) => count + 1);
  };

  const onMonthsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, () => void> = {
      ArrowLeft: () => moveMonthFocus(-1),
      ArrowRight: () => moveMonthFocus(1),
      ArrowUp: () => moveMonthFocus(-3),
      ArrowDown: () => moveMonthFocus(3),
      Home: () => moveMonthFocus(-monthFocus),
      End: () => moveMonthFocus(11 - monthFocus),
      PageUp: () => moveMonthFocus(-12),
      PageDown: () => moveMonthFocus(12),
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const pickMonth = (month: number) => {
    if (monthOutOfRange(monthYear, month)) return;
    // The days take the place of the months: the second half of a double click would choose one.
    dropSecondClick();
    setCursor({ year: monthYear, month, day: Math.min(cursor.day, daysInMonth(monthYear, month)) });
    setMode("days");
    setFocusRequest((count) => count + 1);
  };

  const toggleMode = () => {
    // Nor does it take the months away again.
    dropSecondClick();
    if (mode === "days") {
      setMonthYear(cursor.year);
      setMonthFocus(cursor.month);
      setMode("months");
    } else {
      setMode("days");
    }
    setFocusRequest((count) => count + 1);
  };

  const onPopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys stay inside the calendar: dialogs and global shortcuts never see them.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      closePicker(true);
      return;
    }
    if (event.key === "Tab") {
      const items = Array.from(
        popoverRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
      ).filter((item) => item.tabIndex >= 0);
      if (items.length === 0) return;
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.shiftKey
        ? index <= 0 ? items.length - 1 : index - 1
        : index === items.length - 1 ? 0 : index + 1;
      event.preventDefault();
      items[next].focus();
    }
  };

  const title = mode === "days" ? monthTitle(cursor.year, cursor.month) : String(monthYear);
  const prevDisabled =
    mode === "days"
      ? monthOutOfRange(addMonths(cursor, -1).year, addMonths(cursor, -1).month)
      : Boolean(minIso && monthYear - 1 < Number(minIso.slice(0, 4)));
  const nextDisabled =
    mode === "days"
      ? monthOutOfRange(addMonths(cursor, 1).year, addMonths(cursor, 1).month)
      : Boolean(maxIso && monthYear + 1 > Number(maxIso.slice(0, 4)));

  const goPrev = () => {
    if (mode === "days") setCursor(addMonths(cursor, -1));
    else setMonthYear((year) => year - 1);
  };
  const goNext = () => {
    if (mode === "days") setCursor(addMonths(cursor, 1));
    else setMonthYear((year) => year + 1);
  };

  const firstOfMonth = makeDate(cursor.year, cursor.month, 1);
  const gridStart = addDays(fromDate(firstOfMonth), -firstOfMonth.getDay());

  const popover = (
    <div
      ref={popoverRef}
      popover="manual"
      className="date-picker"
      data-mode={mode}
      role="dialog"
      aria-label={fieldName ? `Calendário (${fieldName})` : "Calendário"}
      onKeyDown={onPopoverKeyDown}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => event.stopPropagation()}
      onBlur={(event) => {
        // Focus moving to the field itself is decided by its click handler (toggle vs. type).
        const next = event.relatedTarget as Node | null;
        if (next && next !== inputRef.current && !popoverRef.current?.contains(next)) closePicker(false);
      }}
    >
      <span className="visually-hidden" aria-live="polite">{title}</span>
      <div className="date-picker-header">
        <button
          type="button"
          className="date-picker-nav"
          aria-label={mode === "days" ? "Mês anterior" : "Ano anterior"}
          onClick={goPrev}
          disabled={prevDisabled}
        >
          <InterfaceIcon name="chevron-left" />
        </button>
        <button
          type="button"
          className="date-picker-title"
          aria-label={mode === "days" ? `${title}, escolher mês e ano` : `${title}, voltar aos dias`}
          onClick={toggleMode}
        >
          <span>{title}</span>
          <InterfaceIcon name="chevron-down" />
        </button>
        <button
          type="button"
          className="date-picker-nav"
          aria-label={mode === "days" ? "Próximo mês" : "Próximo ano"}
          onClick={goNext}
          disabled={nextDisabled}
        >
          <InterfaceIcon name="chevron-right" />
        </button>
      </div>

      {mode === "days" ? (
        <div className="date-picker-body">
          <div className="date-picker-weekdays" aria-hidden="true">
            {WEEKDAYS.map((weekday) => (
              <span key={weekday}>{weekday}</span>
            ))}
          </div>
          <div className="date-picker-days" role="group" aria-label={title} onKeyDown={onDaysKeyDown}>
            {Array.from({ length: 42 }, (_, index) => {
              const cell = addDays(gridStart, index);
              const iso = toIso(cell);
              const disabled = outOfRange(iso);
              const isToday = iso === todayIso;
              return (
                <button
                  key={index}
                  type="button"
                  data-date={iso}
                  className={[
                    "date-picker-day",
                    cell.month !== cursor.month ? "is-outside" : "",
                    isToday ? "is-today" : "",
                  ].filter(Boolean).join(" ")}
                  aria-label={dayLabel(cell)}
                  aria-pressed={iso === value}
                  aria-current={isToday ? "date" : undefined}
                  aria-disabled={disabled || undefined}
                  tabIndex={iso === cursorIso ? 0 : -1}
                  onClick={() => choose(cell)}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="date-picker-body">
          <div className="date-picker-months" role="group" aria-label={`Meses de ${monthYear}`} onKeyDown={onMonthsKeyDown}>
            {SHORT_MONTHS.map((short, index) => {
              const disabled = monthOutOfRange(monthYear, index);
              const isCurrent = today.year === monthYear && today.month === index;
              return (
                <button
                  key={short}
                  type="button"
                  data-month={index}
                  className={"date-picker-month" + (isCurrent ? " is-current" : "")}
                  aria-label={`${longMonth(index)} de ${monthYear}`}
                  aria-pressed={cursor.year === monthYear && cursor.month === index}
                  aria-current={isCurrent ? "date" : undefined}
                  aria-disabled={disabled || undefined}
                  tabIndex={index === monthFocus ? 0 : -1}
                  onClick={() => pickMonth(index)}
                >
                  {short}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="date-picker-footer">
        {!props.required && (
          <button type="button" className="date-picker-clear" onClick={() => commit("")} disabled={!text}>
            Limpar
          </button>
        )}
        <button type="button" className="date-picker-today" onClick={() => choose(today)} disabled={outOfRange(todayIso)}>
          Hoje
        </button>
      </div>
    </div>
  );

  return (
    <>
      <input
        {...props}
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="dd/mm/aaaa"
        maxLength={10}
        aria-invalid={problem ? true : undefined}
        title={problem || props.title}
        className={["date-input", className].filter(Boolean).join(" ")}
        data-picker-open={open ? "true" : undefined}
        value={text}
        onBlur={handleBlur}
        onChange={handleChange}
        onClick={handleClick}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
        onMouseDown={(event) => {
          onMouseDown?.(event);
          within.current = true;
          if (event.button !== 0) return;
          const { clientX, currentTarget: input } = event;
          // A click on what is selected would only put the cursor there after `onClick`.
          input.setSelectionRange(0, 0);
          // Let go outside of the field, the press is no click.
          afterPress(() => selectPointed(input, clientX));
        }}
        onMouseMove={(event) => event.currentTarget.toggleAttribute("data-on-icon", onIcon(event))}
        onPaste={handlePaste}
      />
      {open && createPortal(popover, document.body)}
    </>
  );
}
