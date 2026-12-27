// TSX · ui/RowActions.tsx · what can be done with a row, at its end · React
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { InterfaceIcon } from "../InterfaceIcon";
import { dropSecondClick } from "./dropSecondClick";
import { focusRow, innermostPlace, rowLeft } from "./rowFocus";

/**
 * The buttons at the end of a row. The first press may move the row, scroll to a form, close a menu or open a window:
 * what comes to be under the pointer, or to have the focus, is not what the person pressed.
 */
export function RowActions({ children, className = "record-actions" }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);

  // A row that leaves the list with the focus passes it on: the keyboard does not start over from the top of the page.
  useLayoutEffect(() => {
    const row = box.current?.closest("tr, li");
    return () => {
      if (!row?.contains(document.activeElement)) return;
      const left = rowLeft(row);
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        const next = left();
        if (next) focusRow(next);
        else innermostPlace()?.focus({ preventScroll: true });
      });
    };
  }, []);

  return (
    <div
      ref={box}
      className={className}
      onClick={(event) => {
        if (event.detail === 1) dropSecondClick();
      }}
      onKeyUp={(event) => {
        // The browser takes a button cut by the edge of the panel for one in sight.
        if (event.key === "Tab") (event.target as Element).scrollIntoView({ block: "nearest", inline: "nearest" });
      }}
    >
      {children}
    </div>
  );
}

type RowMenuItem = {
  label: string;
  /** What takes a while returns its promise: the button of the menu shows that it is working. */
  onSelect: () => void | Promise<void>;
  /** Erases something: it comes last, after a line. */
  danger?: boolean;
};

/** The types do not know yet that a menu can be told which button it opens by. */
type Menu = HTMLDivElement & { showPopover(options: { source: HTMLElement }): void };

/** Scrolled out of the window or of its panel, or under a bar, a button is not there for who is looking. */
function inSight(node: Element) {
  const { left, top, width, height } = node.getBoundingClientRect();
  return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

/**
 * The ⋯ of a row, the last of its actions. The browser keeps the menu by its button, in front of every panel and
 * window, closes it on Esc or on a click elsewhere, and gives the focus back.
 */
export function RowMenu({ name, items, disabled, busy = false }: {
  /** What tells this record from its neighbours: where two can have the same name, something else the row shows too. */
  name: string;
  items: ReadonlyArray<RowMenuItem>;
  disabled?: boolean;
  /** Another action of this row is being saved. The menu already knows about its own. */
  busy?: boolean;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<Menu>(null);
  const fromKeyboard = useRef(false);
  const focused = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const working = busy || choosing;
  const label = `Mais opções de ${name}`;
  const options = () => Array.from(menu.current?.querySelectorAll("button") ?? []);

  // A row that changes place is taken out and put back, and the browser closes its menu without a word: it opens again.
  // An option that gave its place to another one ("Desativar", "Reativar") took the focus with it: the menu keeps it.
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const last = focused.current;
    if (!menu.current.matches(":popover-open")) {
      button.current.focus({ preventScroll: true });
      menu.current.showPopover({ source: button.current });
    } else if (menu.current.contains(document.activeElement)) return;
    (last?.isConnected ? last : menu.current).focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!open || !button.current) return;
    // Lit as a whole. To ask every row for its menu with :has() would weigh on a long list.
    const row = button.current.closest("tr");
    row?.setAttribute("data-menu-open", "");
    // Scrolled out of sight, the menu would go on taking the keys.
    const watch = new IntersectionObserver(([{ isIntersecting }]) => {
      if (!isIntersecting) menu.current?.hidePopover();
    });
    watch.observe(button.current);
    return () => {
      row?.removeAttribute("data-menu-open");
      watch.disconnect();
    };
  }, [open]);

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Tab and the shortcuts of the app leave the menu and go on from its button.
    if (event.key === "Tab" || event.key === "F1" || (event.ctrlKey && event.key.length === 1)) return menu.current?.hidePopover();

    const list = options();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const goTo = new Map([["ArrowDown", at + 1], ["ArrowUp", Math.max(at, 0) - 1], ["Home", 0], ["End", -1]]).get(event.key);
    if (goTo === undefined) return;
    event.preventDefault();
    list.at(goTo % list.length)?.focus({ preventScroll: true });
  }

  function choose({ onSelect }: RowMenuItem, press: MouseEvent) {
    // The button has the focus again before anything opens: a window gives it back there when it closes.
    menu.current?.hidePopover();
    const answer = onSelect();
    // What the menu was covering is under the pointer now, and it may be the button of another record. With the keyboard,
    // more Enters would open this menu again and go on to undo what was chosen.
    dropSecondClick(press, answer);
    if (!answer) return;
    setChoosing(true);
    void answer.finally(() => setChoosing(false));
  }

  return (
    <div
      className="row-more write-action"
      onBlur={(event) => {
        // A window that opens by itself takes the focus: the menu does not stay painted over it.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) menu.current?.hidePopover();
      }}
    >
      <button
        ref={button}
        type="button"
        className="icon-button"
        aria-haspopup="menu"
        aria-label={label}
        // Not disabled while it works: that would take the focus from it.
        aria-busy={working || undefined}
        data-menu-open={open || undefined}
        title={label}
        disabled={disabled}
        popoverTarget={id}
        onClick={(event) => {
          fromKeyboard.current = event.detail === 0;
          if (working) return event.preventDefault();
          if (!fromKeyboard.current || inSight(event.currentTarget)) return;
          // Scrolled away from, the first Enter only brings the row back: nothing opens where it cannot be seen.
          event.currentTarget.scrollIntoView({ block: "center", inline: "nearest" });
          if (inSight(event.currentTarget)) event.preventDefault();
        }}
        onKeyDown={(event) => {
          // Out of sight, the arrow scrolls the page, as it does anywhere else.
          if (event.key !== "ArrowDown" || !inSight(event.currentTarget)) return;
          event.preventDefault();
          event.currentTarget.click();
        }}
      >
        <InterfaceIcon name="more" />
      </button>
      <div
        ref={menu}
        id={id}
        className="row-menu"
        popover="auto"
        role="menu"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onMenuKeyDown}
        onFocus={(event) => { focused.current = event.target; }}
        // Known before it closes, and after it opens: in between, a row drawn again would open it back.
        onBeforeToggle={(event) => {
          if (event.newState === "closed") return setOpen(false);
          // The browser gives the focus to this one as it opens, in time for the next key. Opened with the mouse, nothing
          // looks chosen beforehand; with the keyboard, the first option is.
          menu.current?.toggleAttribute("autofocus", !fromKeyboard.current);
          options()[0]?.toggleAttribute("autofocus", fromKeyboard.current);
        }}
        onToggle={(event) => { if (event.newState === "open") setOpen(true); }}
      >
        {items.map((item, index) => (
          <Fragment key={item.label}>
            {item.danger && index > 0 && <hr />}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={item.danger ? "danger" : undefined}
              onClick={(event) => choose(item, event)}
            >
              {item.label}
            </button>
          </Fragment>
        ))}
      </div>
    </div>
  );
}
