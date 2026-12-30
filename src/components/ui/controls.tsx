// TSX · ui/controls.tsx · segmented control, badge and meter · React
import type { ReactNode } from "react";
import { StatusIcon } from "../StatusIcon";

/** One choice among a few views or filters: the same look for tabs and filters everywhere. */
export function Segmented<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<{ value: Value; label: ReactNode; count?: number; disabled?: boolean }>;
  onChange: (value: Value) => void;
  className?: string;
}) {
  return (
    <div className={["segmented", className].filter(Boolean).join(" ")} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          aria-pressed={option.value === value}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {typeof option.count === "number" && option.count > 0 && (
            <span className="segmented-count">{option.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

/** Status in words. Neutral and success read as plain text; the others add a tint that repeats what the text says. */
export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`badge badge--${tone}`}>{children}</span>;
}

/** Where a bill stands, with the same words on every list that shows it. */
export function EntryStatus({
  entry,
  today,
}: {
  entry: { type: "income" | "expense"; status: "pending" | "paid" | "cancelled"; due_date: string; transfer_id?: string | null };
  /** Local date, YYYY-MM-DD: what was due before it and is still open is overdue. */
  today: string;
}) {
  if (entry.transfer_id) return <Badge tone="success">Transferido</Badge>;
  if (entry.status === "paid") return <Badge tone="success">{entry.type === "income" ? "Recebido" : "Pago"}</Badge>;
  if (entry.status === "cancelled") return <Badge>Cancelado</Badge>;
  if (entry.due_date < today) return <Badge tone="danger">Em atraso</Badge>;
  return <Badge>Pendente</Badge>;
}

/** Money in or out: an arrow and a word, so colour is never the only clue. */
export function Flow({ type, children }: { type: "income" | "expense"; children?: ReactNode }) {
  return (
    <span className={`flow flow--${type}`}>
      <StatusIcon kind={type === "income" ? "flow-in" : "flow-out"} />
      {children ?? (type === "income" ? "Receita" : "Despesa")}
    </span>
  );
}

/** What each part of the meters around it means. */
export function MeterKey({ items }: { items: [value: string, projected?: string, mark?: string] }) {
  const kinds = ["value", "projected", "mark"];
  return (
    <ul className="meter-key">
      {items.map((item, index) => item && <li key={item}><i className={`meter-key-${kinds[index]}`} />{item}</li>)}
    </ul>
  );
}

/**
 * Progress against a limit. `value` is the solid part, `projected` the lighter part that
 * continues it, `mark` a tick such as the alert threshold. All in percent of the track.
 */
export function Meter({
  label,
  value,
  projected,
  mark,
  tone = "success",
}: {
  label: string;
  value: number;
  projected?: number;
  mark?: number;
  tone?: "success" | "warning" | "danger" | "neutral";
}) {
  const clamp = (number: number) => Math.max(0, Math.min(100, Number.isFinite(number) ? number : 0));

  return (
    <div
      className={`meter meter--${tone}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamp(value))}
    >
      {typeof projected === "number" && projected > value && (
        <i className="meter-projected" style={{ width: `${clamp(projected)}%` }} />
      )}
      <i className="meter-value" style={{ width: `${clamp(value)}%` }} />
      {typeof mark === "number" && mark > 0 && mark < 100 && (
        <i className="meter-mark" style={{ left: `${clamp(mark)}%` }} />
      )}
    </div>
  );
}
