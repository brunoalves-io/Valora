// TSX · ui/feedback.tsx · notices, empty, loading and failure states · React
import type { ReactNode } from "react";
import { InterfaceIcon, type InterfaceIconName } from "../InterfaceIcon";
import { StatusIcon } from "../StatusIcon";
import { dropSecondClick } from "./dropSecondClick";
import { innermostPlace } from "./rowFocus";
import { describeError } from "./text";

type NoticeTone = "error" | "warning" | "success" | "info";

/** Inline message: icon + words + tint, never colour alone. Errors interrupt, the rest is polite. */
export function Notice({
  tone = "info",
  title,
  children,
  action,
  onClose,
}: {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** For the answer to something done further down: it stays in sight there, over the list, until it is closed. */
  onClose?: () => void;
}) {
  return (
    <div className={`notice notice--${tone}${onClose ? " notice--held" : ""}`} role={tone === "error" ? "alert" : "status"}>
      <StatusIcon kind={tone === "success" ? "check" : tone === "info" ? "info" : "attention"} />
      <div className="notice-copy">
        {title && <strong>{title}</strong>}
        {children && <div>{typeof children === "string" ? describeError(children) : children}</div>}
      </div>
      {(action || onClose) && (
        <div className="notice-action">
          {action}
          {onClose && (
            <button
              type="button"
              className="icon-button"
              aria-label="Fechar aviso"
              title="Fechar aviso"
              // With the mouse, the focus stays in the row it is in. With the keyboard, it goes on from the page.
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                // What comes to be under the pointer does not answer to a second click.
                dropSecondClick(event);
                if (document.activeElement === event.currentTarget) innermostPlace()?.focus({ preventScroll: true });
                onClose();
              }}
            >
              <InterfaceIcon name="close" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

type StatusTone = "healthy" | "warning" | "critical" | "neutral";

/** The answer to "is there a problem?": one solid symbol, the verdict, and where to act on it. */
export function StatusBanner({
  tone,
  icon,
  title,
  children,
  action,
}: {
  tone: StatusTone;
  /** For a state that asks for a decision without being a problem. */
  icon?: "info" | "check" | "attention";
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className={`executive-status-banner ${tone}`}>
      <span className="executive-status-icon" aria-hidden="true">
        <StatusIcon kind={icon ?? (tone === "healthy" ? "check" : tone === "neutral" ? "info" : "attention")} />
      </span>
      <div className="executive-status-copy">
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
      {action && <div className="executive-status-action">{action}</div>}
    </section>
  );
}

type SignalTone = "success" | "warning" | "danger" | "info";

/** Short findings, most serious first. The symbol changes with the tone, not only its colour. */
export function SignalList({
  items,
}: {
  items: Array<{ key: string; tone: SignalTone; tag?: string; title?: ReactNode; text?: ReactNode }>;
}) {
  return (
    <ul className="signal-list">
      {items.map((item) => (
        <li key={item.key} className={`signal signal--${item.tone}`}>
          <StatusIcon kind={item.tone === "success" ? "check" : item.tone === "info" ? "info" : "attention"} />
          <div>
            {item.title && (
              <strong>
                {item.title}
                {item.tag && <span className="signal-tag">{item.tag}</span>}
              </strong>
            )}
            {item.text && <p>{item.text}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** What this area is, why it has nothing yet and what to do next. */
export function EmptyState({
  icon = "inbox",
  title,
  children,
  action,
}: {
  icon?: InterfaceIconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon"><InterfaceIcon name={icon} /></span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  );
}

/** Data could not be read: say so instead of showing zeros or an empty list. */
export function LoadErrorState({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  const detail = describeError(message);

  return (
    <div className="empty-state empty-state--error" role="alert">
      <span className="empty-state-icon"><StatusIcon kind="attention" /></span>
      <strong>{title}</strong>
      <p>{!detail || detail.replace(/\.$/, "") === title ? "Verifique sua internet e tente de novo em instantes." : detail}</p>
      <div className="empty-state-action">
        <button type="button" className="ghost" onClick={onRetry}>
          <InterfaceIcon name="sync" /> Tentar novamente
        </button>
      </div>
    </div>
  );
}

/** Placeholder with the shape of what is coming; the label is read by screen readers. */
export function LoadingState({
  label,
  shape = "table",
  rows = 6,
}: {
  label: string;
  shape?: "table" | "cards" | "page" | "lines";
  rows?: number;
}) {
  return (
    <div className={`loading-state loading-state--${shape}`} role="status">
      <span className="visually-hidden">{label}</span>
      {shape === "page" && (
        <div className="loading-metrics" aria-hidden="true"><i /><i /><i /><i /></div>
      )}
      <div className="loading-rows" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => <i key={index} />)}
      </div>
    </div>
  );
}
