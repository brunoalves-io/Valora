import { MonthPicker } from "./MonthPicker";
import { useEffect, useMemo, useRef, useState } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import { ConfirmDialog } from "./ConfirmDialog";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import {
  Badge,
  changeText,
  LoadErrorState,
  LoadingState,
  Meter,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  PageNote,
  PanelHeader,
  percentFormat,
  plural,
  RankList,
  Statement,
  StatusBanner,
  TimeChart,
} from "./ui";

type DreSnapshot = {
  revenue?: number | string;
  taxes?: number | string;
  net_revenue?: number | string;
  costs?: number | string;
  gross_profit?: number | string;
  operating_expenses?: number | string;
  operating_result?: number | string;
  other_income?: number | string;
  other_expenses?: number | string;
  net_result?: number | string;
  gross_margin?: number | string;
  operating_margin?: number | string;
  net_margin?: number | string;
};

type BudgetSnapshot = {
  id: string;
  scope: "category" | "cost_center";
  name: string;
  amount: number | string;
  alert_percent: number;
  realized: number | string;
  pending_at_close: number | string;
  committed: number | string;
  remaining: number | string;
  usage_ratio: number | string;
  status: "healthy" | "warning" | "exceeded";
};

type GoalSnapshot = {
  id: string;
  kind: "revenue" | "expense" | "cash";
  amount: number | string;
  actual_value: number | string;
  achievement_ratio: number | string;
  achieved: boolean;
};

type BreakdownItem = {
  name: string;
  income: number | string;
  expense: number | string;
  result: number | string;
};

type CloseSnapshot = {
  company_id?: string;
  period_start: string;
  period_end: string;
  is_complete_period: boolean;
  income: number | string;
  expense: number | string;
  result: number | string;
  margin: number | string;
  ending_balance: number | string;
  overdue_receivable: number | string;
  overdue_payable: number | string;
  budget_amount: number | string;
  budget_committed: number | string;
  budget_variance: number | string;
  goals_total: number;
  goals_achieved: number;
  goals_rate: number | string;
  dre?: DreSnapshot;
  budgets?: BudgetSnapshot[];
  goals?: GoalSnapshot[];
  categories?: BreakdownItem[];
  cost_centers?: BreakdownItem[];
  top_expense_category?: {
    name?: string;
    amount?: number | string;
  } | null;
};

type MonthlyClosing = {
  id: string;
  company_id: string;
  period_start: string;
  period_end: string;
  income: number | string;
  expense: number | string;
  result: number | string;
  margin: number | string;
  ending_balance: number | string;
  overdue_receivable: number | string;
  overdue_payable: number | string;
  budget_amount: number | string;
  budget_committed: number | string;
  goals_total: number;
  goals_achieved: number;
  snapshot: CloseSnapshot;
  ai_summary: string | null;
  revision: number;
  closed_at: string;
};


const percent = percentFormat(1, 1);
/** The exported file keeps the plain hyphen, which spreadsheets read as a negative number. */
const csvPercent = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const goalLabels: Record<GoalSnapshot["kind"], string> = {
  revenue: "Meta de receita",
  expense: "Limite de despesas",
  cash: "Saldo mínimo",
};

function numberValue(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function localIso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function previousMonthValue() {
  const date = new Date();
  date.setDate(1);
  date.setMonth(date.getMonth() - 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function currentMonthValue() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function periodStart(month: string) {
  return `${month}-01`;
}

function monthLabel(value: string) {
  const key = value.slice(0, 7);
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1, 12)
    .toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    .replace(/^./, (char) => char.toUpperCase());
}

/** "2026-11-01" → "nov/26" */
function shortMonth(value: string) {
  const [year, month] = value.slice(0, 7).split("-").map(Number);
  const name = new Date(year, month - 1, 1, 12).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
  return `${name}/${String(year).slice(-2)}`;
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function variation(current: number, previous: number) {
  if (Math.abs(previous) < 0.009) return null;
  return (current - previous) / Math.abs(previous);
}

function buildDreRows(dre: DreSnapshot) {
  return [
    ["(+) Receita bruta", numberValue(dre.revenue), "line"],
    ["(−) Impostos e deduções", numberValue(dre.taxes), "line"],
    ["Receita líquida", numberValue(dre.net_revenue), "subtotal"],
    ["(−) Custos diretos", numberValue(dre.costs), "line"],
    ["Lucro bruto", numberValue(dre.gross_profit), "subtotal"],
    ["(−) Despesas operacionais", numberValue(dre.operating_expenses), "line"],
    ["Resultado operacional", numberValue(dre.operating_result), "subtotal"],
    ["(+) Outras receitas", numberValue(dre.other_income), "line"],
    ["(−) Outras despesas", numberValue(dre.other_expenses), "line"],
    ["Resultado líquido", numberValue(dre.net_result), "total"],
  ] as Array<[string, number, "line" | "subtotal" | "total"]>;
}

function csvCell(value: string | number) {
  const text = String(value ?? "");
  return '"' + text.replace(/"/g, '""') + '"';
}

export function MonthlyClosingPage() {
  const { activeCompany, activeRole } = useCompany();
  const [month, setMonth] = useState(previousMonthValue());
  const [preview, setPreview] = useState<CloseSnapshot | null>(null);
  const [closings, setClosings] = useState<MonthlyClosing[]>([]);
  const [loading, setLoading] = useState(true);
  const [closing, setClosing] = useState(false);
  const [generatingAI, setGeneratingAI] = useState(false);
  const [error, setError] = useState("");
  const [pendingClose, setPendingClose] = useState(false);

  const canManage = activeRole !== "viewer";
  const selectedStart = periodStart(month);

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);

  /** `quiet` keeps what is on the screen, messages included, while it is read again. */
  async function load({ quiet = false } = {}) {
    if (!supabase || !activeCompany) return;

    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }

    const [previewResult, closingResult] = await Promise.all([
      supabase.rpc("get_monthly_close_preview", {
        p_company_id: activeCompany.id,
        p_period_start: selectedStart,
      }),
      supabase
        .from("monthly_financial_closings")
        .select(
          "id, company_id, period_start, period_end, income, expense, result, margin, ending_balance, overdue_receivable, overdue_payable, budget_amount, budget_committed, goals_total, goals_achieved, snapshot, ai_summary, revision, closed_at",
        )
        .eq("company_id", activeCompany.id)
        .order("period_start", { ascending: false })
        .limit(24),
    ]);
    if (read !== latestRead.current) return;

    if (previewResult.error || closingResult.error) {
      setError(
        previewResult.error?.message ||
          closingResult.error?.message ||
          "Não foi possível montar o fechamento mensal.",
      );
      loaded.current = false;
    } else {
      loaded.current = true;
      setPreview((previewResult.data ?? null) as CloseSnapshot | null);
      setClosings((closingResult.data ?? []) as MonthlyClosing[]);
    }

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id, month]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  const selectedClosing = useMemo(
    () => closings.find((item) => item.period_start === selectedStart) ?? null,
    [closings, selectedStart],
  );

  const displayed = selectedClosing?.snapshot ?? preview;

  const previousClosing = useMemo(
    () =>
      closings
        .filter((item) => item.period_start < selectedStart)
        .sort((a, b) => b.period_start.localeCompare(a.period_start))[0] ?? null,
    [closings, selectedStart],
  );

  const history = useMemo(
    () =>
      closings
        .slice()
        .sort((a, b) => a.period_start.localeCompare(b.period_start))
        .slice(-12),
    [closings],
  );

  const dreRows = useMemo(() => {
    const dre = displayed?.dre ?? {};
    return buildDreRows(dre);
  }, [displayed]);

  const previousDreRows = useMemo(
    () => (previousClosing?.snapshot.dre ? buildDreRows(previousClosing.snapshot.dre) : null),
    [previousClosing],
  );

  const topBudgets = useMemo(
    () =>
      (displayed?.budgets ?? [])
        .slice()
        .sort(
          (a, b) =>
            numberValue(b.usage_ratio) - numberValue(a.usage_ratio),
        )
        .slice(0, 5),
    [displayed],
  );

  const topCategories = useMemo(
    () =>
      (displayed?.categories ?? [])
        .filter((item) => numberValue(item.expense) > 0)
        .slice()
        .sort(
          (a, b) => numberValue(b.expense) - numberValue(a.expense),
        )
        .slice(0, 5),
    [displayed],
  );

  async function closeMonth() {
    if (!supabase || !activeCompany || !canManage || closing) return;

    setClosing(true);
    setError("");

    const { error: closeError } = await supabase.rpc(
      "close_monthly_financial_period",
      {
        p_company_id: activeCompany.id,
        p_period_start: selectedStart,
      },
    );

    if (closeError) {
      setError(
        closeError.message.includes("Only completed months")
          ? "O mês atual ainda está em andamento. Ele pode ser acompanhado como prévia, mas só pode ser fechado depois de terminar."
          : closeError.message,
      );
    } else {
      setPendingClose(false);
      await load();
    }

    setClosing(false);
  }

  async function generateAISummary() {
    if (
      !supabase ||
      !activeCompany ||
      !selectedClosing ||
      generatingAI ||
      !canManage
    ) {
      return;
    }

    setGeneratingAI(true);
    setError("");

    const previousSnapshot = previousClosing?.snapshot ?? null;
    const { data, error: invokeError } = await supabase.functions.invoke(
      "valora-ai",
      {
        body: {
          companyId: activeCompany.id,
          mode: "monthly_close_summary",
          today: localIso(new Date()),
          monthlyClose: {
            company_name: activeCompany.name,
            closing: selectedClosing.snapshot,
            previous_closing: previousSnapshot,
          },
        },
      },
    );

    if (invokeError || !data?.answer) {
      setError(
        invokeError?.message ||
          data?.error ||
          "A Valora IA não conseguiu gerar o resumo deste fechamento.",
      );
      setGeneratingAI(false);
      return;
    }

    const summary = String(data.answer).trim();
    const { error: saveError } = await supabase
      .from("monthly_financial_closings")
      .update({
        ai_summary: summary,
        updated_at: new Date().toISOString(),
      })
      .eq("id", selectedClosing.id)
      .eq("company_id", activeCompany.id);

    if (saveError) {
      setError(saveError.message);
    } else {
      setClosings((current) =>
        current.map((item) =>
          item.id === selectedClosing.id
            ? { ...item, ai_summary: summary }
            : item,
        ),
      );
    }

    setGeneratingAI(false);
  }

  function exportCsv() {
    if (!displayed) return;

    const rows: Array<Array<string | number>> = [
      ["Fechamento mensal Valora", monthLabel(displayed.period_start)],
      [],
      ["Indicador", "Valor"],
      ["Receitas realizadas", numberValue(displayed.income).toFixed(2).replace(".", ",")],
      ["Despesas realizadas", numberValue(displayed.expense).toFixed(2).replace(".", ",")],
      ["Resultado", numberValue(displayed.result).toFixed(2).replace(".", ",")],
      ["Margem", csvPercent.format(numberValue(displayed.margin))],
      ["Saldo final", numberValue(displayed.ending_balance).toFixed(2).replace(".", ",")],
      ["A receber em atraso no fim do mês", numberValue(displayed.overdue_receivable).toFixed(2).replace(".", ",")],
      ["A pagar em atraso no fim do mês", numberValue(displayed.overdue_payable).toFixed(2).replace(".", ",")],
      ["Orçamento total", numberValue(displayed.budget_amount).toFixed(2).replace(".", ",")],
      ["Orçamento comprometido", numberValue(displayed.budget_committed).toFixed(2).replace(".", ",")],
      ["Metas atingidas", `${displayed.goals_achieved}/${displayed.goals_total}`],
      [],
      ["DRE", "Valor"],
      ...dreRows.map(([label, value]) => [
        label,
        value.toFixed(2).replace(".", ","),
      ]),
      [],
      ["Orçamentos", "Orçado", "Comprometido", "Disponível", "Consumo"],
      ...(displayed.budgets ?? []).map((item) => [
        item.name,
        numberValue(item.amount).toFixed(2).replace(".", ","),
        numberValue(item.committed).toFixed(2).replace(".", ","),
        numberValue(item.remaining).toFixed(2).replace(".", ","),
        csvPercent.format(numberValue(item.usage_ratio)),
      ]),
      [],
      ["Metas", "Objetivo", "Realizado", "Atingida"],
      ...(displayed.goals ?? []).map((item) => [
        goalLabels[item.kind],
        numberValue(item.amount).toFixed(2).replace(".", ","),
        numberValue(item.actual_value).toFixed(2).replace(".", ","),
        item.achieved ? "Sim" : "Não",
      ]),
    ];

    if (selectedClosing?.ai_summary) {
      rows.push([], ["Resumo Valora IA", selectedClosing.ai_summary]);
    }

    const csv = rows
      .map((row) => row.map((cell) => csvCell(cell)).join(";"))
      .join("\r\n");

    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `valora-fechamento-${month}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  const isCurrentMonth = month === currentMonthValue();
  // After a failed load the figures in memory belong to another month: never show them under this one.
  const outdated = Boolean(error) && displayed?.period_start !== selectedStart;
  const ready = !loading && Boolean(displayed) && !outdated;

  const header = (
    <PageHeader
      title="Fechamento mensal"
      description="O resultado de cada mês registrado como relatório, para comparar a evolução da empresa."
      actions={
        <>
          <MonthPicker
            label="Competência"
            value={month}
            max={currentMonthValue()}
            onChange={(value) => setMonth(value)}
          />
          {ready && (
            <button className="ghost" type="button" onClick={exportCsv}>
              <InterfaceIcon name="download" /> Exportar CSV
            </button>
          )}
          {ready && canManage && !isCurrentMonth && (
            <button
              className={selectedClosing ? "ghost write-action" : "primary"}
              type="button"
              onClick={() => setPendingClose(true)}
            >
              {selectedClosing ? "Atualizar fechamento" : "Fechar mês"}
            </button>
          )}
        </>
      }
    />
  );

  if (loading) {
    return (
      <>
        {header}
        <LoadingState label="Preparando o fechamento mensal" shape="page" rows={8} />
      </>
    );
  }

  if (!displayed || outdated) {
    return (
      <>
        {header}
        <section className="panel">
          <LoadErrorState
            title={`Não foi possível montar ${monthLabel(selectedStart).toLowerCase()}`}
            message={error || "Não há prévia para este período."}
            onRetry={() => void load()}
          />
        </section>
      </>
    );
  }

  const status = selectedClosing
    ? "closed"
    : displayed.is_complete_period
      ? "ready"
      : "preview";

  const result = numberValue(displayed.result);
  const endingBalance = numberValue(displayed.ending_balance);
  const overduePayable = numberValue(displayed.overdue_payable);
  const goals = displayed.goals ?? [];
  const previousName = previousClosing ? shortMonth(previousClosing.period_start) : "";
  const compared = (current: number, previous: number | string) =>
    previousClosing && variation(current, numberValue(previous)) !== null
      ? `${changeText(current, numberValue(previous))} ante ${previousName}`
      : null;

  return (
    <>
      {header}

      {error && <Notice tone="error">{error}</Notice>}

      <StatusBanner
        tone={status === "closed" ? "healthy" : status === "ready" ? "warning" : "neutral"}
        icon={status === "ready" ? "info" : undefined}
        title={
          status === "closed"
            ? `${monthLabel(selectedStart)} fechado`
            : status === "ready"
              ? `${monthLabel(selectedStart)} pronto para fechar`
              : `${monthLabel(selectedStart)} em andamento`
        }
      >
        {selectedClosing
          ? `Registrado em ${formatDateTime(selectedClosing.closed_at)}, revisão ${selectedClosing.revision}.`
          : status === "ready"
            ? "Confira os números abaixo. Fechar o mês registra este resultado no histórico."
            : "Esta é uma prévia: os números mudam conforme novos lançamentos são registrados."}
      </StatusBanner>

      <MetricStrip label={`Resultado de ${monthLabel(selectedStart).toLowerCase()}`}>
        <Metric
          lead
          label="Resultado do mês"
          value={money.format(result)}
          note={compared(result, previousClosing?.result ?? 0) ?? "Receitas menos despesas pagas no mês"}
          tone={result < 0 ? "negative" : "neutral"}
        />
        <Metric
          label="Margem gerencial"
          value={percent.format(numberValue(displayed.margin))}
          note={
            previousClosing
              ? `${percent.format(numberValue(previousClosing.margin))} em ${previousName}`
              : "Resultado sobre a receita"
          }
          tone={numberValue(displayed.margin) < 0 ? "negative" : "neutral"}
        />
        <Metric
          label="Saldo no fim do mês"
          value={money.format(endingBalance)}
          note={compared(endingBalance, previousClosing?.ending_balance ?? 0) ?? "Contas ativas"}
          tone={endingBalance < 0 ? "negative" : "neutral"}
        />
        <Metric
          label="Receitas"
          value={money.format(numberValue(displayed.income))}
          note={compared(numberValue(displayed.income), previousClosing?.income ?? 0) ?? "Recebidas no mês"}
        />
        <Metric
          label="Despesas"
          value={money.format(numberValue(displayed.expense))}
          note={compared(numberValue(displayed.expense), previousClosing?.expense ?? 0) ?? "Pagas no mês"}
        />
      </MetricStrip>

      <div className="main-aside">
        <section className="panel panel--flush">
          <PanelHeader
            title="Demonstração do resultado"
            description="Como a receita do mês virou resultado líquido."
          />
          <Statement
            label={`Demonstração do resultado de ${monthLabel(selectedStart).toLowerCase()}`}
            rowClassName="monthly-dre-row"
            columns={previousDreRows ? [shortMonth(selectedStart), previousName, "Variação"] : [shortMonth(selectedStart)]}
            rows={dreRows.map(([label, value, kind], index) => ({
              key: label,
              label,
              kind,
              value,
              previous: previousDreRows?.[index][1],
            }))}
          />
        </section>

        <div className="stack">
          <section className="panel">
            <PanelHeader title="Maiores despesas" description="Categorias que mais pesaram no mês." />
            {topCategories.length === 0 ? (
              <p className="empty-inline">Nenhuma despesa paga nesta competência.</p>
            ) : (
              <RankList
                label="Maiores despesas do mês"
                tone="expense"
                items={topCategories.map((item) => ({
                  key: item.name,
                  label: item.name,
                  value: numberValue(item.expense),
                }))}
              />
            )}
          </section>

          <section className="panel">
            <PanelHeader title="Margens e pendências" description="Rentabilidade e vencidos sem baixa no fim do mês." />
            <dl className="sum-list sum-list--full">
              <div><dt>Margem bruta</dt><dd>{percent.format(numberValue(displayed.dre?.gross_margin))}</dd></div>
              <div><dt>Margem operacional</dt><dd>{percent.format(numberValue(displayed.dre?.operating_margin))}</dd></div>
              <div><dt>Margem líquida</dt><dd>{percent.format(numberValue(displayed.dre?.net_margin))}</dd></div>
              <div>
                <dt>A receber em atraso</dt>
                <dd>{money.format(numberValue(displayed.overdue_receivable))}</dd>
              </div>
              <div>
                <dt>A pagar em atraso</dt>
                <dd className={overduePayable > 0 ? "is-negative" : undefined}>{money.format(overduePayable)}</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>

      <div className="main-aside">
        <section className="panel">
          <PanelHeader
            title="Orçamentos"
            description="Os limites mais pressionados no fim do mês."
            aside={
              topBudgets.length > 0 &&
              `${money.format(numberValue(displayed.budget_committed))} de ${money.format(numberValue(displayed.budget_amount))} planejados`
            }
          />
          {topBudgets.length === 0 ? (
            <p className="empty-inline">Nenhum orçamento cadastrado para esta competência.</p>
          ) : (
            <ul className="usage-list usage-list--columns">
              {topBudgets.map((item) => {
                const ratio = numberValue(item.usage_ratio);
                const remaining = numberValue(item.remaining);
                return (
                  <li key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <Badge
                        tone={item.status === "exceeded" ? "danger" : item.status === "warning" ? "warning" : "success"}
                      >
                        {item.status === "exceeded" ? "Estourado" : item.status === "warning" ? "Atenção" : "No plano"}
                      </Badge>
                      <b>{percent.format(ratio)}</b>
                    </div>
                    <Meter
                      label={`${item.name}: ${percent.format(ratio)} do limite usado`}
                      value={ratio * 100}
                      tone={item.status === "exceeded" ? "danger" : item.status === "warning" ? "warning" : "success"}
                    />
                    <div>
                      <small>
                        {money.format(numberValue(item.committed))} de {money.format(numberValue(item.amount))}
                      </small>
                      <small>
                        {remaining >= 0
                          ? `${money.format(remaining)} disponíveis`
                          : `${money.format(Math.abs(remaining))} acima`}
                      </small>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel">
          <PanelHeader
            title="Metas"
            description="O que foi planejado e o que aconteceu."
            aside={goals.length > 0 && `${displayed.goals_achieved} de ${displayed.goals_total} atingidas`}
          />
          {goals.length === 0 ? (
            <p className="empty-inline">Nenhuma meta cadastrada para esta competência.</p>
          ) : (
            <ul className="fact-rows">
              {goals.map((goal) => (
                <li key={goal.id}>
                  <div>
                    <strong>{goalLabels[goal.kind]}</strong>
                    <small>
                      {money.format(numberValue(goal.actual_value))},{" "}
                      {goal.kind === "expense" ? "limite" : "objetivo"} {money.format(numberValue(goal.amount))}
                    </small>
                  </div>
                  <Badge tone={goal.achieved ? "success" : "danger"}>
                    {goal.achieved ? "Atingida" : "Não atingida"}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="main-aside">
        <section className={history.length === 0 ? "panel monthly-performance-panel is-empty" : "panel monthly-performance-panel"}>
          <PanelHeader
            title="Histórico"
            description="Meses fechados. Escolha um mês para abrir o relatório."
            aside={history.length > 0 && plural(history.length, "mês fechado", "meses fechados")}
          />
          {history.length === 0 ? (
            <div className="empty-inline monthly-close-empty">
              <strong>O histórico começa no primeiro fechamento.</strong>
              <p>Feche um mês concluído para iniciar a comparação.</p>
            </div>
          ) : (
            <TimeChart
              table={false}
              label="Receitas e despesas dos meses fechados"
              selected={selectedStart}
              onSelect={(key) => setMonth(key.slice(0, 7))}
              points={history.map((item) => ({
                key: item.period_start,
                label: shortMonth(item.period_start),
                title: monthLabel(item.period_start),
              }))}
              panes={[
                {
                  key: "flow",
                  series: [
                    { key: "income", label: "Receitas", tone: "income", kind: "bar", values: history.map((item) => numberValue(item.income)) },
                    { key: "expense", label: "Despesas", tone: "expense", kind: "bar", values: history.map((item) => numberValue(item.expense)) },
                  ],
                },
              ]}
              footer={[{ label: "Resultado", values: history.map((item) => numberValue(item.result)) }]}
            />
          )}
        </section>

        <section className="panel monthly-ai">
          <div className="monthly-ai-copy">
            <h2><InterfaceIcon name="sparkle" /> Resumo da Valora IA</h2>
            <p>Resultado, mudanças desde o fechamento anterior e prioridades para o próximo mês.</p>

            {selectedClosing?.ai_summary ? (
              <div className="monthly-ai-summary ai-brief-answer">{selectedClosing.ai_summary}</div>
            ) : (
              <p className="monthly-ai-empty">
                {selectedClosing
                  ? "O mês está fechado. Gere o resumo para guardá-lo junto com este relatório."
                  : "O resumo fica disponível depois que o mês é fechado."}
              </p>
            )}
          </div>

          <div className="monthly-ai-side">
            <div>
              <span>Resultado</span>
              <strong className={result < 0 ? "is-negative" : undefined}>{money.format(result)}</strong>
            </div>
            <div>
              <span>Maior despesa</span>
              <strong>{displayed.top_expense_category?.name ?? "Sem dados"}</strong>
              {displayed.top_expense_category && (
                <small>{money.format(numberValue(displayed.top_expense_category.amount))}</small>
              )}
            </div>

            {selectedClosing && canManage && (
              <div className="ai-brief-actions">
                <button
                  className="ghost write-action"
                  type="button"
                  disabled={generatingAI}
                  aria-busy={generatingAI || undefined}
                  onClick={() => void generateAISummary()}
                >
                  {generatingAI
                    ? "Analisando"
                    : selectedClosing.ai_summary
                      ? "Atualizar resumo"
                      : "Gerar resumo"}
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

      {history.length > 0 && (
        <section className="panel table-panel">
          <PanelHeader title="Comparação mensal" description="Os números registrados em cada fechamento." />
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Competência</th>
                  <th className="num">Receitas</th>
                  <th className="num">Despesas</th>
                  <th className="num">Resultado</th>
                  <th className="num">Margem</th>
                  <th className="num">Saldo final</th>
                  <th className="num">Metas</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {history.slice().reverse().map((item) => {
                  const current = item.period_start === selectedStart;
                  return (
                    <tr key={item.id} className={current ? "is-selected" : undefined}>
                      <td><strong>{monthLabel(item.period_start)}</strong></td>
                      <td className="num">{money.format(numberValue(item.income))}</td>
                      <td className="num">{money.format(numberValue(item.expense))}</td>
                      <td className="num">
                        <strong className={numberValue(item.result) < 0 ? "is-negative" : undefined}>
                          {money.format(numberValue(item.result))}
                        </strong>
                      </td>
                      <td className="num">{percent.format(numberValue(item.margin))}</td>
                      <td className="num">{money.format(numberValue(item.ending_balance))}</td>
                      <td className="num">
                        {item.goals_total > 0 ? `${item.goals_achieved} de ${item.goals_total}` : "—"}
                      </td>
                      <td>
                        <div className="record-actions">
                          {current ? (
                            <span className="record-current">Em exibição</span>
                          ) : (
                            <button
                              type="button"
                              className="table-action read-action"
                              onClick={() => {
                                setMonth(item.period_start.slice(0, 7));
                                window.scrollTo({ top: 0, behavior: "smooth" });
                              }}
                            >
                              Abrir
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <PageNote>
        Fechar o mês não bloqueia lançamentos. Depois de uma correção, use “Atualizar fechamento” para registrar uma nova revisão.
      </PageNote>

      <ConfirmDialog
        open={pendingClose}
        title={selectedClosing ? "Atualizar fechamento mensal?" : "Fechar este mês?"}
        description={
          selectedClosing
            ? `O fechamento de ${monthLabel(selectedStart)} será recalculado com os dados atuais.`
            : `O Valora registrará os números de ${monthLabel(selectedStart)} no histórico.`
        }
        showWarningIcon={false}
        warning={
          selectedClosing
            ? "O resumo da Valora IA será limpo para evitar manter uma análise baseada em números antigos."
            : "Nenhum lançamento será bloqueado ou alterado."
        }
        confirmLabel={selectedClosing ? "Atualizar fechamento" : "Fechar mês"}
        busyLabel={selectedClosing ? "Atualizando fechamento..." : "Fechando mês..."}
        tone="primary"
        busy={closing}
        onCancel={() => {
          if (!closing) setPendingClose(false);
        }}
        onConfirm={() => void closeMonth()}
      />
    </>
  );
}
