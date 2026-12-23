// TSX · ui/statement.tsx · financial statement with comparison · React
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const percent = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** "—" when there is nothing to compare with. */
export function changeText(current: number, previous: number) {
  if (Math.abs(previous) < 0.009) return "—";
  const value = (current - previous) / Math.abs(previous);
  return `${value > 0 ? "+" : ""}${percent.format(value)}`;
}

export type StatementRow = {
  key: string;
  label: string;
  kind: "line" | "subtotal" | "total";
  value: number;
  previous?: number;
};

/**
 * Result statement. Colour marks only a negative result: a cost that went up or down is not
 * good or bad by itself, so the change stays neutral.
 */
export function Statement({
  label,
  columns,
  rows,
  rowClassName = "",
}: {
  label: string;
  /** Names of the value columns: the period, and optionally the previous one and the change. */
  columns: [string] | [string, string, string] | string[];
  rows: StatementRow[];
  rowClassName?: string;
}) {
  const comparing = columns.length > 1;

  return (
    <div className="statement" role="table" aria-label={label} data-columns={columns.length}>
      <div className={`statement-row ${rowClassName} head`} role="row">
        <span role="columnheader">Linha</span>
        {columns.map((column) => <span role="columnheader" key={column}>{column}</span>)}
      </div>
      {rows.map((row) => (
        <div className={`statement-row ${rowClassName} ${row.kind}`} role="row" key={row.key}>
          <span role="rowheader">{row.label}</span>
          <strong role="cell" className={row.value < 0 ? "is-negative" : undefined}>
            {money.format(row.value)}
          </strong>
          {comparing && <span role="cell">{money.format(row.previous ?? 0)}</span>}
          {comparing && <span role="cell">{changeText(row.value, row.previous ?? 0)}</span>}
        </div>
      ))}
    </div>
  );
}
