// TSX · ui/charts.tsx · bars and lines over time, on one honest scale · React
import { Fragment, useState, type CSSProperties, type KeyboardEvent } from "react";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const axisMoney = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
});

export type ChartTone = "income" | "expense" | "balance" | "reference";

export type ChartSeries = {
  key: string;
  label: string;
  tone: ChartTone;
  kind: "bar" | "line";
  values: number[];
};

export type ChartPoint = {
  key: string;
  /** Short name under the axis. */
  label: string;
  /** Full name in the tooltip, in the table and for screen readers. */
  title: string;
};

/** The largest amounts of a group. The bar only repeats what the figure says. */
export function RankList({
  label,
  items,
  tone,
}: {
  label: string;
  items: Array<{ key: string; label: string; value: number; tone?: ChartTone }>;
  tone: ChartTone;
}) {
  const largest = Math.max(1, ...items.map((item) => Math.abs(item.value)));

  return (
    <ol className="rank-list" aria-label={label}>
      {items.map((item) => (
        <li key={item.key}>
          <span title={item.label}>{item.label}</span>
          <strong>{money.format(item.value)}</strong>
          <div aria-hidden="true">
            <i
              className={`chart-tone--${item.tone ?? tone}`}
              style={{ width: `${(Math.abs(item.value) / largest) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** One plot with its own scale. Panes stacked in the same chart share the time axis. */
export type ChartPane = { key: string; title?: string; size?: "md" | "sm"; series: ChartSeries[] };

/** Round steps (1, 2, 2.5 or 5 × 10ⁿ) that always include zero: no bar or line is exaggerated. */
function scaleFor(values: number[]) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  if (low === high) return { ticks: [0], at: () => 0 };

  const rough = (high - low) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = magnitude * ([1, 2, 2.5, 5].find((factor) => rough / magnitude <= factor) ?? 10);
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  const ticks = Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
  const start = first * step;
  const range = (last - first) * step;
  return { ticks, at: (value: number) => ((value - start) / range) * 100 };
}

/** Long series keep about seven names on the axis, always with the first and the last one. */
function namedIndexes(count: number) {
  const every = count <= 13 ? 1 : Math.ceil((count - 1) / 6);
  const last = count - 1;
  const named = new Set<number>([last]);
  for (let index = 0; index < last; index += every) {
    if (last - index >= every * 0.6) named.add(index);
  }
  return named;
}

function linePath(values: number[], at: (value: number) => number) {
  return values
    .map((value, index) => {
      const x = ((index + 0.5) / values.length) * 100;
      return `${index === 0 ? "M" : "L"}${x.toFixed(3)} ${(100 - at(value)).toFixed(3)}`;
    })
    .join("");
}

/**
 * Money over time. Hover or the arrow keys read every series at one date; the same numbers
 * are in the table under the chart, so nothing depends on the pointer or on colour.
 */
export function TimeChart({
  label,
  points,
  panes,
  footer = [],
  danger,
  selected,
  onSelect,
  table = true,
}: {
  label: string;
  points: ChartPoint[];
  panes: ChartPane[];
  /** Rows of figures under the axis, such as the result of each month. */
  footer?: Array<{ label: string; values: number[] }>;
  /** A date worth a warning on one of the lines, such as the first negative balance. */
  danger?: { series: string; index: number; label: string } | null;
  /** Key of the point the screen is showing, when points can be opened. */
  selected?: string;
  onSelect?: (key: string) => void;
  table?: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [spoken, setSpoken] = useState("");
  const [tableOpen, setTableOpen] = useState(false);

  const count = points.length;
  const current = active !== null && active < count ? active : null;
  const series = panes.flatMap((pane) => pane.series);
  const readings = [...series, ...footer];
  const named = namedIndexes(count);
  const center = (index: number) => ((index + 0.5) / count) * 100;
  const describe = (index: number) =>
    `${points[index].title}: ${readings
      .map((item) => `${item.label} ${money.format(item.values[index])}`)
      .join(", ")}`;

  function handleKeyDown(event: KeyboardEvent) {
    const from = current ?? count - 1;
    const next =
      event.key === "ArrowLeft" ? Math.max(0, from - 1)
      : event.key === "ArrowRight" ? Math.min(count - 1, from + 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? count - 1
      : null;

    if (next === null) return;
    event.preventDefault();
    setActive(next);
    setSpoken(describe(next));
  }

  const rows = panes.length + panes.filter((pane) => pane.title).length + 1 + footer.length;
  const hitProps = onSelect
    ? {}
    : {
        role: "group",
        tabIndex: 0,
        "aria-label": `${label}. Use as setas para percorrer os valores.`,
        onKeyDown: handleKeyDown,
        onFocus: () => setActive((index) => index ?? count - 1),
      };

  return (
    <div className="chart">
      {series.length > 1 && (
        <ul className="chart-legend">
          {series.map((item) => (
            <li key={item.key}>
              <i className={`chart-key chart-key--${item.kind} chart-tone--${item.tone}`} />
              {item.label}
            </li>
          ))}
        </ul>
      )}

      <div className="chart-body" style={{ gridTemplateRows: `repeat(${rows}, auto)` }}>
        <div className="chart-under" aria-hidden="true">
          {points.map((point, index) => (selected === point.key || current === index) && (
            <i
              key={point.key}
              className={selected === point.key ? "is-selected" : undefined}
              style={{ left: `${(index / count) * 100}%`, width: `${100 / count}%` }}
            />
          ))}
        </div>

        {panes.map((pane) => {
          const { ticks, at } = scaleFor(pane.series.flatMap((item) => item.values));
          const bars = pane.series.filter((item) => item.kind === "bar");
          const lines = pane.series.filter((item) => item.kind === "line");
          const zero = at(0);

          return (
            <Fragment key={pane.key}>
              {pane.title && <p className="chart-pane-title">{pane.title}</p>}

              <div className="chart-axis" aria-hidden="true">
                {ticks.slice().reverse().map((tick) => <span key={tick}>{axisMoney.format(tick)}</span>)}
              </div>

              <div className={`chart-plot chart-plot--${pane.size ?? "md"}`} aria-hidden="true">
                {ticks.map((tick) => (
                  <i
                    key={tick}
                    className={tick === 0 ? "chart-grid is-zero" : "chart-grid"}
                    style={{ bottom: `${at(tick)}%` }}
                  />
                ))}

                {bars.length > 0 && points.map((point, index) => (
                  <div
                    key={point.key}
                    className="chart-bars"
                    style={{ left: `${(index / count) * 100}%`, width: `${100 / count}%`, bottom: `${zero}%` }}
                  >
                    {bars.map((item) => (
                      <i
                        key={item.key}
                        className={`chart-bar chart-tone--${item.tone}`}
                        data-empty={item.values[index] <= 0 || undefined}
                        style={{ height: `${((at(item.values[index]) - zero) / (100 - zero || 1)) * 100}%` }}
                      />
                    ))}
                  </div>
                ))}

                {lines.map((item) => {
                  const path = linePath(item.values, at);
                  const end = item.values.length - 1;
                  return (
                    <Fragment key={item.key}>
                      <svg
                        className={`chart-line chart-tone--${item.tone}`}
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        focusable="false"
                      >
                        {item.tone !== "reference" && (
                          <path
                            className="chart-area"
                            d={`${path}L${center(end)} ${100 - zero}L${center(0)} ${100 - zero}Z`}
                          />
                        )}
                        <path className="chart-stroke" d={path} vectorEffect="non-scaling-stroke" />
                      </svg>
                      {[...new Set([end, current ?? end])].map((index) => (
                        <i
                          key={index}
                          className={`chart-dot chart-tone--${item.tone}`}
                          style={{ left: `${center(index)}%`, bottom: `${at(item.values[index])}%` }}
                        />
                      ))}
                      {danger?.series === item.key && (
                        <>
                          <i
                            className="chart-dot chart-dot--danger"
                            style={{ left: `${center(danger.index)}%`, bottom: `${at(item.values[danger.index])}%` }}
                          />
                          <span
                            className="chart-flag"
                            data-side={center(danger.index) > 70 ? "start" : "end"}
                            style={{ left: `${center(danger.index)}%`, bottom: `${at(item.values[danger.index])}%` }}
                          >
                            {danger.label}
                          </span>
                        </>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            </Fragment>
          );
        })}

        <div className="chart-names" aria-hidden="true">
          {points.map((point, index) => named.has(index) && (
            <span
              key={point.key}
              className={selected === point.key ? "is-selected" : undefined}
              data-edge={center(index) < 3 ? "start" : center(index) > 97 ? "end" : undefined}
              data-optional={count > 7 && index % 2 === 1 && index !== count - 1 ? true : undefined}
              style={{ left: `${center(index)}%` }}
            >
              {point.label}
            </span>
          ))}
        </div>

        {footer.map((row) => (
          <Fragment key={row.label}>
            <span className="chart-foot-label" aria-hidden="true">{row.label}</span>
            <div
              className="chart-foot"
              aria-hidden="true"
              style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
            >
              {row.values.map((value, index) => (
                <span key={points[index].key} className={value < 0 ? "is-negative" : undefined}>
                  {axisMoney.format(value)}
                </span>
              ))}
            </div>
          </Fragment>
        ))}

        <div
          className="chart-hit"
          {...hitProps}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
        >
          {points.map((point, index) =>
            onSelect ? (
              <button
                type="button"
                key={point.key}
                className="chart-band"
                aria-label={describe(index)}
                aria-pressed={selected === point.key}
                onPointerEnter={() => setActive(index)}
                onFocus={() => setActive(index)}
                onClick={() => onSelect(point.key)}
              />
            ) : (
              <span
                key={point.key}
                className="chart-band"
                onPointerEnter={() => setActive(index)}
              />
            ),
          )}

          {current !== null && (
            <div
              className="chart-tooltip"
              data-side={center(current) > 55 ? "start" : "end"}
              style={{ "--chart-x": `${center(current)}%`, "--chart-band": `${100 / count}%` } as CSSProperties}
              aria-hidden="true"
            >
              <strong>{points[current].title}</strong>
              <dl>
                {series.map((item) => (
                  <div key={item.key}>
                    <dt><i className={`chart-key chart-key--line chart-tone--${item.tone}`} />{item.label}</dt>
                    <dd>{money.format(item.values[current])}</dd>
                  </div>
                ))}
                {footer.map((item) => (
                  <div key={item.label} className="chart-tooltip-total">
                    <dt>{item.label}</dt>
                    <dd>{money.format(item.values[current])}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>

      <p className="visually-hidden" aria-live="polite">{spoken}</p>

      {table && (
        <details className="disclosure chart-data" onToggle={(event) => setTableOpen(event.currentTarget.open)}>
          <summary>Ver valores em tabela</summary>
          {tableOpen && (
            <div className="chart-table" tabIndex={0} role="region" aria-label={`Valores: ${label}`}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Período</th>
                    {readings.map((item) => <th scope="col" className="num" key={item.label}>{item.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {points.map((point, index) => (
                    <tr key={point.key}>
                      <th scope="row">{point.title}</th>
                      {readings.map((item) => (
                        <td className="num" key={item.label}>{money.format(item.values[index])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>
      )}
    </div>
  );
}
