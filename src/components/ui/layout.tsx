// TSX · ui/layout.tsx · page header, panel header and metric strip · React
import type { ReactNode } from "react";
import { InterfaceIcon } from "../InterfaceIcon";
import { StatusIcon } from "../StatusIcon";
import { Glass } from "./Glass";

/**
 * One title per screen, one supporting sentence, actions aligned with the title.
 * Once the page scrolls it condenses into a bar of glass: short title, no sentence, actions in reach.
 */
export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Shown on a screen opened from another one. */
  back?: { label: string; onClick: () => void };
}) {
  return (
    <header className="page-header">
      <Glass />
      <div className="page-header-copy">
        {back && (
          <button
            type="button"
            className="page-back"
            onClick={back.onClick}
            aria-label={back.label}
            title={`Voltar para ${back.label}`}
          >
            <InterfaceIcon name="chevron-left" />
          </button>
        )}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && (
        <div className="page-header-actions">
          <Glass />
          {actions}
        </div>
      )}
    </header>
  );
}

export function PanelHeader({
  title,
  description,
  aside,
}: {
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="panel-header">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {aside && <div className="panel-header-aside">{aside}</div>}
    </header>
  );
}

/** A rule of the screen worth knowing, after the content and out of its way. */
export function PageNote({ children }: { children: ReactNode }) {
  return (
    <p className="page-note">
      <StatusIcon kind="info" />
      <span>{children}</span>
    </p>
  );
}

export type MetricTone = "neutral" | "positive" | "negative" | "warning";

/** Related figures share one surface, split by hairlines, so they read as one statement. */
export function MetricStrip({ label, children }: { label: string; children: ReactNode }) {
  return <section className="metrics" aria-label={label}>{children}</section>;
}

export function Metric({
  label,
  value,
  note,
  tone = "neutral",
  lead = false,
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  tone?: MetricTone;
  /** The one figure the screen is about. */
  lead?: boolean;
}) {
  return (
    <article className="metric" data-tone={tone} data-lead={lead || undefined}>
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      {note && <small className="metric-note">{note}</small>}
    </article>
  );
}
