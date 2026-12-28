// TSX · MonthPicker.tsx · month selector (replaces the unstylable native month popup) · React
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import { dropSecondClick } from "./ui/dropSecondClick";

type MonthPickerProps = {
  /** Visible label shown above the field ("Período", "Competência"). */
  label: string;
  /** Selected month as "YYYY-MM", the same format as <input type="month">. */
  value: string;
  /** Receives the new month as "YYYY-MM". */
  onChange: (value: string) => void;
  /** Optional bounds as "YYYY-MM" (inclusive), like the native min/max attributes. */
  min?: string;
  max?: string;
  /** Extra wrapper class, used to keep each page's existing layout rules. */
  className?: string;
  disabled?: boolean;
};

const SHORT_MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const POPOVER_WIDTH = 288;
const POPOVER_HEIGHT = 330;

function parseMonth(value: string | undefined) {
  const match = /^(\d{4})-(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  return month >= 0 && month <= 11 ? { year, month } : null;
}

function toValue(year: number, month: number) {
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

function longMonth(month: number) {
  return new Date(2000, month, 1, 12).toLocaleDateString("pt-BR", { month: "long" });
}

function displayLabel(value: string) {
  const parsed = parseMonth(value);
  if (!parsed) return "Selecione";
  return new Date(parsed.year, parsed.month, 1, 12)
    .toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    .replace(/^./, (char) => char.toUpperCase());
}

/**
 * Month field with a popover: a year header and a 4×3 month grid.
 * Keyboard: arrows move between months (crossing years), PageUp/PageDown change
 * the year, Home/End jump within the year, Enter/Space select, Escape closes.
 */
export function MonthPicker({ label, value, onChange, min, max, className, disabled }: MonthPickerProps) {
  const now = new Date();
  const today = { year: now.getFullYear(), month: now.getMonth() };
  const selected = parseMonth(value);
  const minMonth = parseMonth(min);
  const maxMonth = parseMonth(max);

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(selected?.year ?? today.year);
  const [focusIndex, setFocusIndex] = useState(selected?.month ?? today.month);
  const [placement, setPlacement] = useState<{ align: "start" | "end"; side: "bottom" | "top" }>({ align: "end", side: "bottom" });
  const [focusRequest, setFocusRequest] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const focusServed = useRef(0);

  const baseId = useId();
  const labelId = `${baseId}-label`;
  const triggerId = `${baseId}-trigger`;
  const popoverId = `${baseId}-popover`;

  const isDisabled = (year: number, month: number) => {
    const key = year * 12 + month;
    if (minMonth && key < minMonth.year * 12 + minMonth.month) return true;
    if (maxMonth && key > maxMonth.year * 12 + maxMonth.month) return true;
    return false;
  };

  const firstEnabled = (year: number) => {
    for (let month = 0; month < 12; month += 1) if (!isDisabled(year, month)) return month;
    return 0;
  };

  const lastEnabled = (year: number) => {
    for (let month = 11; month >= 0; month -= 1) if (!isDisabled(year, month)) return month;
    return 11;
  };

  const openPicker = () => {
    // The second half of a double click would close it again.
    dropSecondClick();
    const year = selected?.year ?? today.year;
    const month = selected?.month ?? today.month;
    setViewYear(year);
    setFocusIndex(isDisabled(year, month) ? firstEnabled(year) : month);

    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const roomRight = window.innerWidth - rect.left;
      const roomBelow = window.innerHeight - rect.bottom;
      setPlacement({
        align: roomRight >= POPOVER_WIDTH + 12 ? "start" : "end",
        side: roomBelow >= POPOVER_HEIGHT || rect.top < POPOVER_HEIGHT ? "bottom" : "top",
      });
    }
    setOpen(true);
    setFocusRequest((count) => count + 1);
  };

  const closePicker = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  const choose = (year: number, month: number) => {
    if (isDisabled(year, month)) return;
    const next = toValue(year, month);
    // Nor does it press what the months were covering.
    dropSecondClick();
    closePicker(true);
    if (next !== value) onChange(next);
  };

  // Move focus to the roving month button after it renders. The arrows beside the year keep it while they can be pressed.
  useEffect(() => {
    if (!open) return;
    const asked = focusServed.current !== focusRequest;
    focusServed.current = focusRequest;
    if (!asked && document.activeElement?.matches(".month-picker-nav:not(:disabled)")) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-index="${focusIndex}"]`)?.focus();
  }, [open, focusRequest, focusIndex, viewYear]);

  // Close on pointer down outside the field.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) closePicker(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const moveFocus = (delta: number) => {
    let year = viewYear;
    let month = focusIndex + delta;
    while (month > 11) { month -= 12; year += 1; }
    while (month < 0) { month += 12; year -= 1; }
    if (isDisabled(year, month)) return;
    setViewYear(year);
    setFocusIndex(month);
    setFocusRequest((count) => count + 1);
  };

  const changeYear = (delta: number) => {
    const year = viewYear + delta;
    if (delta > 0 && maxMonth && year > maxMonth.year) return;
    if (delta < 0 && minMonth && year < minMonth.year) return;
    setViewYear(year);
    setFocusIndex((current) => (isDisabled(year, current) ? (delta > 0 ? lastEnabled(year) : firstEnabled(year)) : current));
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, () => void> = {
      ArrowRight: () => moveFocus(1),
      ArrowLeft: () => moveFocus(-1),
      ArrowDown: () => moveFocus(4),
      ArrowUp: () => moveFocus(-4),
      Home: () => { setFocusIndex(firstEnabled(viewYear)); setFocusRequest((count) => count + 1); },
      End: () => { setFocusIndex(lastEnabled(viewYear)); setFocusRequest((count) => count + 1); },
      PageUp: () => { changeYear(-1); setFocusRequest((count) => count + 1); },
      PageDown: () => { changeYear(1); setFocusRequest((count) => count + 1); },
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const onPopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePicker(true);
    }
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !open) {
      event.preventDefault();
      openPicker();
    }
  };

  const prevYearDisabled = Boolean(minMonth && viewYear <= minMonth.year);
  const nextYearDisabled = Boolean(maxMonth && viewYear >= maxMonth.year);
  const todayDisabled = isDisabled(today.year, today.month);

  return (
    <div
      ref={rootRef}
      className={["month-picker", className, open ? "is-open" : ""].filter(Boolean).join(" ")}
      onBlur={(event) => {
        if (open && rootRef.current && event.relatedTarget && !rootRef.current.contains(event.relatedTarget as Node)) {
          closePicker(false);
        }
      }}
    >
      <span className="month-picker-label" id={labelId}>{label}</span>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className="month-picker-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-labelledby={`${labelId} ${triggerId}`}
        disabled={disabled}
        onClick={() => (open ? closePicker(true) : openPicker())}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="month-picker-value">{displayLabel(value)}</span>
        <span className="month-picker-icon" aria-hidden="true">
          <InterfaceIcon name="calendar" />
        </span>
      </button>

      {open && (
        <div
          id={popoverId}
          className="month-picker-popover"
          role="dialog"
          aria-label={`Escolher ${label.toLowerCase()}`}
          data-align={placement.align}
          data-side={placement.side}
          onKeyDown={onPopoverKeyDown}
        >
          <div className="month-picker-header">
            <button
              type="button"
              className="month-picker-nav"
              aria-label="Ano anterior"
              onClick={() => changeYear(-1)}
              disabled={prevYearDisabled}
            >
              <InterfaceIcon name="chevron-left" />
            </button>
            <strong aria-live="polite">{viewYear}</strong>
            <button
              type="button"
              className="month-picker-nav"
              aria-label="Próximo ano"
              onClick={() => changeYear(1)}
              disabled={nextYearDisabled}
            >
              <InterfaceIcon name="chevron-right" />
            </button>
          </div>

          <div ref={gridRef} className="month-picker-grid" role="group" aria-label={`Meses de ${viewYear}`} onKeyDown={onGridKeyDown}>
            {SHORT_MONTHS.map((short, index) => {
              const isSelected = selected?.year === viewYear && selected.month === index;
              const isToday = today.year === viewYear && today.month === index;
              const disabled = isDisabled(viewYear, index);
              return (
                <button
                  key={short}
                  type="button"
                  data-index={index}
                  className={"month-picker-month" + (isToday ? " is-current" : "")}
                  aria-label={`${longMonth(index)} de ${viewYear}`}
                  aria-pressed={isSelected}
                  aria-current={isToday ? "date" : undefined}
                  tabIndex={index === focusIndex ? 0 : -1}
                  disabled={disabled}
                  onClick={() => choose(viewYear, index)}
                  onFocus={() => setFocusIndex(index)}
                >
                  {short}
                </button>
              );
            })}
          </div>

          <div className="month-picker-footer">
            <button
              type="button"
              className="month-picker-today"
              onClick={() => choose(today.year, today.month)}
              disabled={todayDisabled}
            >
              Este mês
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
