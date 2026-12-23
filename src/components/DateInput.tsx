// TSX · DateInput.tsx · native date field with our own calendar · React
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { InterfaceIcon } from "./InterfaceIcon";
import { Glass } from "./ui/Glass";

/**
 * Same props as `<input type="date">`. The input itself is kept as is, so typing,
 * `required`, `min`/`max` validation and every page's `onChange` behave exactly as
 * before; only the calendar popup (which Chromium does not let CSS style) is ours.
 */
type DateInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

type Ymd = { year: number; month: number; day: number };

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const SHORT_MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
/** Clickable width (px) at the right edge of the field: the restyled calendar icon (system.css §9). */
const TRIGGER_ZONE = 34;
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

/**
 * Writes through the prototype setter and dispatches input/change, so React's
 * onChange runs exactly as when the date is picked in the native popup.
 */
function commitNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Date field whose calendar opens from its icon (or Alt+↓ / F4) as a popover
 * in the top layer, so cards and dialogs never clip it.
 * Calendar keys: arrows move by day/week, Home/End go to the week's start/end,
 * PageUp/PageDown change the month (with Shift, the year), Enter selects, Esc closes.
 */
export function DateInput({ className, onClick, onKeyDown, ...props }: DateInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"days" | "months">("days");
  const [cursor, setCursor] = useState<Ymd>(() => fromDate(new Date()));
  const [monthYear, setMonthYear] = useState(() => new Date().getFullYear());
  const [monthFocus, setMonthFocus] = useState(0);
  const [focusRequest, setFocusRequest] = useState(0);
  const [fieldName, setFieldName] = useState("");
  const [openedValue, setOpenedValue] = useState("");

  const minIso = parseIso(props.min) ? String(props.min) : "";
  const maxIso = parseIso(props.max) ? String(props.max) : "";
  const today = fromDate(new Date());
  const todayIso = toIso(today);
  const currentValue = typeof props.value === "string" ? props.value : openedValue;
  const selectedIso = parseIso(currentValue) ? currentValue : "";
  const cursorIso = toIso(cursor);

  const outOfRange = (iso: string) => Boolean((minIso && iso < minIso) || (maxIso && iso > maxIso));
  const monthOutOfRange = (year: number, month: number) =>
    Boolean(
      (maxIso && toIso({ year, month, day: 1 }) > maxIso) ||
        (minIso && toIso({ year, month, day: daysInMonth(year, month) }) < minIso),
    );

  const openPicker = () => {
    const input = inputRef.current;
    if (!input || input.disabled || input.readOnly) return;
    let start = parseIso(input.value);
    if (!start) {
      start = today;
      if (minIso && todayIso < minIso) start = parseIso(minIso) ?? today;
      if (maxIso && todayIso > maxIso) start = parseIso(maxIso) ?? today;
    }
    const ariaLabel = props["aria-label"];
    const labelText = input.labels?.[0]?.innerText.split("\n")[0]?.trim() ?? "";
    setFieldName(typeof ariaLabel === "string" && ariaLabel ? ariaLabel : labelText);
    setOpenedValue(input.value);
    setCursor(start);
    setMode("days");
    setOpen(true);
    setFocusRequest((count) => count + 1);
  };

  const closePicker = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) inputRef.current?.focus({ preventScroll: true });
  };

  const commit = (value: string) => {
    const input = inputRef.current;
    closePicker(true);
    if (input && input.value !== value) commitNativeValue(input, value);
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

  // Move focus to the roving day (or month) after it renders.
  useEffect(() => {
    if (!open) return;
    const selector = mode === "days" ? `[data-date="${cursorIso}"]` : `[data-month="${monthFocus}"]`;
    popoverRef.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [open, mode, focusRequest, cursorIso, monthFocus]);

  const handleClick = (event: MouseEvent<HTMLInputElement>) => {
    onClick?.(event);
    // Never let the native popup open; ours opens from the icon area only.
    event.preventDefault();
    const input = event.currentTarget;
    if (input.disabled || input.readOnly) return;
    const rect = input.getBoundingClientRect();
    const style = window.getComputedStyle(input);
    const edge =
      rect.right - (parseFloat(style.borderRightWidth) || 0) - (parseFloat(style.paddingRight) || 0) - TRIGGER_ZONE;
    if (event.clientX >= edge && event.clientX <= rect.right) {
      if (open) closePicker(true);
      else openPicker();
    } else if (open) {
      // Clicking the date text while the calendar is open means "type instead".
      closePicker(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if ((event.altKey && event.key === "ArrowDown") || event.key === "F4") {
      event.preventDefault();
      openPicker();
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
    setCursor({ year: monthYear, month, day: Math.min(cursor.day, daysInMonth(monthYear, month)) });
    setMode("days");
    setFocusRequest((count) => count + 1);
  };

  const toggleMode = () => {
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
      <Glass />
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
                  aria-pressed={iso === selectedIso}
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
          <button type="button" className="date-picker-clear" onClick={() => commit("")} disabled={!currentValue}>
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
        type="date"
        className={["date-input", className].filter(Boolean).join(" ")}
        data-picker-open={open ? "true" : undefined}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      />
      {open && createPortal(popover, document.body)}
    </>
  );
}
