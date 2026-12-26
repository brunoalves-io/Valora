import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import {
  Badge,
  compactMoney,
  EmptyState,
  flowMoney,
  LoadErrorState,
  LoadingState,
  Meter,
  MeterKey,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  PanelHeader,
  percentFormat,
  plural,
  SignalList,
  StatusBanner,
  TimeChart,
} from "./ui";

type DashboardNavTarget = "planning" | "reports" | "alerts" | "ai" | "accounts" | "transactions";

type FinancialAccount = {
  id: string;
  name: string;
  kind: string;
  opening_balance: number | string;
  realized_net: number | string;
  estimated_balance: number | string;
};

type MonthlyTrendItem = {
  month: string;
  income: number | string;
  expense: number | string;
  result: number | string;
};

type UpcomingItem = {
  type: "income" | "expense";
  description: string;
  due_date: string;
  amount: number | string;
  partner: string | null;
};

type FinancialAlert = {
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  reference_date: string | null;
  amount: number | string | null;
};

type FinancialContext = {
  cash?: {
    opening_balance?: number | string;
    realized_net_all_time?: number | string;
    current_balance?: number | string;
  };
  current_month_realized?: {
    income?: number | string;
    expense?: number | string;
    result?: number | string;
  };
  pending?: {
    receivable?: number | string;
    payable?: number | string;
  };
  overdue?: {
    receivable_amount?: number | string;
    receivable_count?: number;
    payable_amount?: number | string;
    payable_count?: number;
  };
  next_30_days?: {
    receivable?: number | string;
    payable?: number | string;
    net?: number | string;
    projected_balance?: number | string;
  };
  alerts?: {
    active_count?: number;
    critical_count?: number;
    items?: FinancialAlert[];
  };
  monthly_realized_trend?: MonthlyTrendItem[];
  upcoming_30_days?: UpcomingItem[];
  accounts?: FinancialAccount[];
};

type PlanningBudget = {
  id: string;
  scope: "category" | "cost_center";
  name: string;
  amount: number | string;
  alert_percent: number;
  realized: number | string;
  pending: number | string;
  committed: number | string;
  remaining: number | string;
  usage_ratio: number | string;
};

type PlanningGoal = {
  id: string;
  kind: "revenue" | "expense" | "cash";
  amount: number | string;
  current_value: number | string;
  projected_value: number | string;
  current_ratio: number | string;
  projected_ratio: number | string;
  on_track: boolean;
};

type PlanningContext = {
  period_start?: string;
  budgets?: PlanningBudget[];
  goals?: PlanningGoal[];
};



const percent = percentFormat(0, 0);
const listFormat = new Intl.ListFormat("pt-BR");

const goalLabels: Record<PlanningGoal["kind"], string> = {
  revenue: "Meta de receita",
  expense: "Limite de despesas",
  cash: "Saldo mínimo",
};

function numberValue(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

/** Adding up amounts leaves a trace below one cent, enough to make a zero balance count as a negative one. */
const cents = (value: number) => Math.round(value * 100) / 100;

/** "26 de dez." → "26/12": the year only matters when it is not this one. */
function dueDate(value: string) {
  const date = new Date(value + "T12:00:00");
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    ...(sameYear ? {} : { year: "2-digit" }),
  });
}

function monthShort(value: string) {
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) return value;
  return new Date(year, month - 1, 1, 12)
    .toLocaleDateString("pt-BR", { month: "short" })
    .replace(".", "");
}

function monthTitle(value: string) {
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) return value;
  const name = new Date(year, month - 1, 1, 12)
    .toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    .replace(/^./, (letter) => letter.toUpperCase());
  return value.slice(0, 7) === localToday().slice(0, 7) ? `${name}, em andamento` : name;
}

export function Dashboard({
  unreadAlerts,
  onNavigate,
}: {
  /** The count in the menu, taken after the alerts are brought up to date: the list read here can still miss the newest. */
  unreadAlerts: number;
  onNavigate: (target: DashboardNavTarget) => void;
}) {
  const { activeCompany } = useCompany();
  const [financial, setFinancial] = useState<FinancialContext>({});
  const [planning, setPlanning] = useState<PlanningContext>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [aiInsight, setAiInsight] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);

  /** `quiet` keeps what is on the screen, messages included, while it is read again. */
  async function load({ quiet = false } = {}) {
    if (!supabase || !activeCompany) {
      setLoading(false);
      return;
    }

    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }

    const [financialResult, planningResult] = await Promise.all([
      supabase.rpc("get_ai_operational_context", {
        p_company_id: activeCompany.id,
      }),
      supabase.rpc("get_financial_planning_context", {
        p_company_id: activeCompany.id,
      }),
    ]);
    if (read !== latestRead.current) return;

    if (financialResult.error || planningResult.error) {
      setError(
        financialResult.error?.message ||
          planningResult.error?.message ||
          "Não foi possível montar o painel executivo.",
      );
      loaded.current = false;
    } else {
      loaded.current = true;
      setFinancial((financialResult.data ?? {}) as FinancialContext);
      setPlanning((planningResult.data ?? {}) as PlanningContext);
    }

    setLoading(false);
  }

  useEffect(() => {
    setAiInsight("");
    setAiError("");
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  const executive = useMemo(() => {
    const accounts = financial.accounts ?? [];
    const currentBalance =
      accounts.length > 0
        ? cents(accounts.reduce((sum, account) => sum + numberValue(account.estimated_balance), 0))
        : numberValue(financial.cash?.current_balance);

    const monthIncome = numberValue(financial.current_month_realized?.income);
    const monthExpense = numberValue(financial.current_month_realized?.expense);
    const monthResult = numberValue(financial.current_month_realized?.result);

    const receivable30 = numberValue(financial.next_30_days?.receivable);
    const payable30 = numberValue(financial.next_30_days?.payable);
    const net30 = receivable30 - payable30;
    const projected30 = cents(currentBalance + net30);

    const overdueReceivable = numberValue(financial.overdue?.receivable_amount);
    const overduePayable = numberValue(financial.overdue?.payable_amount);

    const budgets = planning.budgets ?? [];
    const goals = planning.goals ?? [];
    const alerts = financial.alerts?.items ?? [];
    const criticalAlerts = financial.alerts?.critical_count ?? 0;

    const budgetRows = budgets
      .map((item) => {
        const amount = numberValue(item.amount);
        const committed = numberValue(item.committed);
        const ratio =
          numberValue(item.usage_ratio) ||
          (amount > 0 ? committed / amount : 0);

        return {
          ...item,
          amount,
          committed,
          remaining: numberValue(item.remaining),
          ratio,
          status:
            committed >= amount
              ? ("exceeded" as const)
              : ratio >= numberValue(item.alert_percent) / 100
                ? ("warning" as const)
                : ("healthy" as const),
        };
      })
      .sort((a, b) => b.ratio - a.ratio);

    const budgetRisk = budgetRows.filter((item) => item.status !== "healthy");
    const exceededBudgets = budgetRows.filter((item) => item.status === "exceeded");

    const goalRows = goals.map((goal) => ({
      ...goal,
      target: numberValue(goal.amount),
      current: numberValue(goal.current_value),
      projected: numberValue(goal.projected_value),
      ratio: numberValue(goal.projected_ratio),
    }));

    const offTrackGoals = goalRows.filter((goal) => !goal.on_track);

    const riskLevel: "critical" | "warning" | "healthy" =
      projected30 < 0 || criticalAlerts > 0 || exceededBudgets.length > 0
        ? "critical"
        : budgetRisk.length > 0 ||
            offTrackGoals.length > 0 ||
            overduePayable > 0 ||
            overdueReceivable > 0 ||
            currentBalance < 0 ||
            projected30 < Math.max(100, currentBalance * 0.15)
          ? "warning"
          : "healthy";

    const insights: Array<{ tone: "good" | "warn" | "bad"; text: string }> = [];

    if (projected30 < 0) {
      insights.push({
        tone: "bad",
        text: `O caixa projetado para 30 dias fica negativo em ${money.format(Math.abs(projected30))}.`,
      });
    } else if (net30 < 0) {
      insights.push({
        tone: "warn",
        text: `Os próximos 30 dias consomem ${money.format(Math.abs(net30))} de caixa líquido.`,
      });
    } else if (net30 > 0) {
      insights.push({
        tone: "good",
        text: `O fluxo previsto para 30 dias adiciona ${money.format(net30)} ao caixa.`,
      });
    }

    if (monthResult < 0) {
      insights.push({
        tone: "bad",
        text: `O mês está com resultado realizado negativo de ${money.format(Math.abs(monthResult))}.`,
      });
    } else if (monthResult > 0) {
      insights.push({
        tone: "good",
        text: `O resultado realizado do mês está positivo em ${money.format(monthResult)}.`,
      });
    }

    if (exceededBudgets[0]) {
      insights.push({
        tone: "bad",
        text:
          exceededBudgets[0].remaining < 0
            ? `${exceededBudgets[0].name} já ultrapassou o orçamento mensal em ${money.format(
                Math.abs(exceededBudgets[0].remaining),
              )}.`
            : `${exceededBudgets[0].name} já comprometeu todo o orçamento mensal.`,
      });
    } else if (budgetRisk[0]) {
      insights.push({
        tone: "warn",
        text: `${budgetRisk[0].name} já comprometeu ${percent.format(
          budgetRisk[0].ratio,
        )} do orçamento.`,
      });
    } else if (budgetRows.length > 0) {
      insights.push({
        tone: "good",
        text: "Os orçamentos cadastrados estão dentro dos limites configurados.",
      });
    } else {
      insights.push({
        tone: "warn",
        text: "Ainda não há orçamento mensal cadastrado para acompanhar desvios.",
      });
    }

    const overdue = [
      overduePayable > 0 && `${money.format(overduePayable)} a pagar`,
      overdueReceivable > 0 && `${money.format(overdueReceivable)} a receber`,
    ].filter((item): item is string => Boolean(item));
    if (overdue.length > 0) {
      insights.push({ tone: "warn", text: `Há ${listFormat.format(overdue)} em atraso.` });
    }

    return {
      currentBalance,
      monthIncome,
      monthExpense,
      monthResult,
      receivable30,
      payable30,
      net30,
      projected30,
      overdueReceivable,
      overduePayable,
      budgetRows,
      budgetRisk,
      exceededBudgets,
      goalRows,
      offTrackGoals,
      alerts,
      criticalAlerts,
      riskLevel,
      insights: insights.slice(0, 4),
    };
  }, [financial, planning]);

  const trend = useMemo(() => {
    const items = (financial.monthly_realized_trend ?? []).slice(-6).map((item) => ({
      month: item.month,
      income: numberValue(item.income),
      expense: numberValue(item.expense),
      result: numberValue(item.result),
    }));

    return { items };
  }, [financial.monthly_realized_trend]);

  const upcoming = useMemo(
    () =>
      (financial.upcoming_30_days ?? [])
        .slice()
        .sort(
          (a, b) =>
            a.due_date.localeCompare(b.due_date) ||
            numberValue(b.amount) - numberValue(a.amount),
        )
        .slice(0, 5),
    [financial.upcoming_30_days],
  );

  const priorityAlerts = useMemo(
    () =>
      executive.alerts
        .slice()
        .sort((a, b) => {
          const weight = { critical: 0, warning: 1, info: 2 };
          return weight[a.severity] - weight[b.severity];
        })
        .slice(0, 4),
    [executive.alerts],
  );

  async function generateAIInsight() {
    if (!supabase || !activeCompany || aiLoading) return;

    setAiLoading(true);
    setAiError("");

    const { data, error: invokeError } = await supabase.functions.invoke("valora-ai", {
      body: {
        companyId: activeCompany.id,
        today: localToday(),
        messages: [
          {
            role: "user",
            content:
              "Faça uma leitura executiva do momento financeiro da empresa em no máximo 4 pontos curtos. Foque em caixa atual e próximos 30 dias, resultado do mês, orçamentos/metas e a principal prioridade do gestor. Não crie nem proponha lançamentos. Não use markdown complexo; seja direto.",
          },
        ],
      },
    });

    if (invokeError || !data?.answer) {
      setAiError(
        invokeError?.message ||
          data?.error ||
          "A Valora IA não conseguiu gerar a leitura executiva agora.",
      );
    } else {
      setAiInsight(String(data.answer));
    }

    setAiLoading(false);
  }

  const loadFailed = Boolean(error) && !loading && !financial.accounts;
  const budgetsNearLimit = executive.budgetRisk.length - executive.exceededBudgets.length;
  const reasons = [
    executive.currentBalance < 0 && "saldo negativo hoje",
    executive.projected30 < 0 && "caixa negativo em 30 dias",
    executive.criticalAlerts > 0 && plural(executive.criticalAlerts, "alerta crítico", "alertas críticos"),
    executive.exceededBudgets.length > 0 &&
      plural(executive.exceededBudgets.length, "orçamento estourado", "orçamentos estourados"),
    budgetsNearLimit > 0 && plural(budgetsNearLimit, "orçamento perto do limite", "orçamentos perto do limite"),
    executive.offTrackGoals.length > 0 && plural(executive.offTrackGoals.length, "meta em risco", "metas em risco"),
    executive.overduePayable > 0 && `${money.format(executive.overduePayable)} a pagar em atraso`,
    // Money to receive is usually one of the critical alerts counted above: it is named only when there are none.
    executive.criticalAlerts === 0 &&
      executive.overdueReceivable > 0 &&
      `${money.format(executive.overdueReceivable)} a receber em atraso`,
  ].filter((reason): reason is string => Boolean(reason));
  const reasonText = listFormat.format(reasons).replace(/^./, (letter) => letter.toUpperCase());

  // The panel only judges what it can read: with no entries or alerts nothing is "in order" yet, plan or not.
  // The six months of the trend always arrive, filled with zeros when nothing happened.
  const accountCount = financial.accounts?.length ?? 0;
  const hasMovement = trend.items.some((item) => item.income !== 0 || item.expense !== 0);
  const hasEntries =
    hasMovement ||
    upcoming.length > 0 ||
    numberValue(financial.pending?.receivable) > 0 ||
    numberValue(financial.pending?.payable) > 0 ||
    numberValue(financial.cash?.realized_net_all_time) !== 0;
  const hasPlan = executive.budgetRows.length > 0 || executive.goalRows.length > 0;
  const nothingToRead =
    !hasEntries &&
    executive.offTrackGoals.length === 0 &&
    executive.alerts.length === 0 &&
    executive.currentBalance >= 0;
  const nothingYet = nothingToRead && !hasPlan && accountCount === 0;
  const healthyText = hasPlan
    ? `${listFormat.format([
        "Caixa",
        ...(executive.budgetRows.length > 0 ? ["orçamentos"] : []),
        ...(executive.goalRows.length > 0 ? ["metas"] : []),
      ])} estão dentro do planejado.`
    : `Em 30 dias, o saldo previsto é de ${money.format(executive.projected30)}.`;
  const today = new Date().toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" });

  return (
    <>
      <PageHeader
        title={activeCompany?.name}
        description={`Posição financeira em ${today}.`}
        actions={
          <>
            <button type="button" className="ghost" onClick={() => onNavigate("planning")}>
              <InterfaceIcon name="target" /> Planejamento
            </button>
            <button type="button" className="primary" onClick={() => onNavigate("ai")}>
              <InterfaceIcon name="sparkle" /> Abrir Valora IA
            </button>
          </>
        }
      />

      {loading ? (
        <LoadingState label="Montando a visão executiva" shape="page" rows={7} />
      ) : loadFailed || (error && nothingYet) ? (
        <section className="panel">
          <LoadErrorState
            title="Não foi possível montar a visão executiva"
            message={error}
            onRetry={() => void load()}
          />
        </section>
      ) : nothingYet ? (
        <section className="panel">
          <EmptyState
            icon="wallet"
            title="Nenhuma conta ativa nesta empresa"
            action={
              <button type="button" className="ghost write-action" onClick={() => onNavigate("accounts")}>
                Cadastrar contas
              </button>
            }
          >
            Com contas e lançamentos cadastrados, este painel mostra saldo, resultado do mês e projeção de caixa.
          </EmptyState>
        </section>
      ) : (
        <>
          {error && <Notice tone="error">{error}</Notice>}

          {nothingToRead ? (
            <StatusBanner
              tone="neutral"
              title="Ainda não há lançamentos para mostrar"
              action={
                <button type="button" className="text-button" onClick={() => onNavigate("transactions")}>
                  Abrir lançamentos <InterfaceIcon name="chevron-right" />
                </button>
              }
            >
              Com receitas e despesas cadastradas, este painel mostra o resultado do mês e a projeção de caixa.
            </StatusBanner>
          ) : <StatusBanner
            tone={executive.riskLevel}
            title={
              executive.riskLevel === "critical"
                ? "Há pontos críticos que pedem ação"
                : executive.riskLevel === "warning"
                  ? "Alguns indicadores pedem atenção"
                  : "Finanças em ordem"
            }
            action={(executive.riskLevel === "healthy" || executive.alerts.length > 0 || unreadAlerts > 0) && (
              <button type="button" className="text-button" onClick={() => onNavigate("alerts")}>
                Ver alertas <InterfaceIcon name="chevron-right" />
              </button>
            )}
          >
            {executive.riskLevel === "healthy"
              ? healthyText
              : reasonText
                ? `${reasonText}.`
                : `O saldo previsto em 30 dias é baixo: ${money.format(executive.projected30)}.`}
          </StatusBanner>}

          <MetricStrip label="Indicadores principais">
            <Metric
              lead
              label="Saldo atual"
              value={money.format(executive.currentBalance)}
              note={
                accountCount > 0
                  ? `Em ${plural(accountCount, "conta ativa", "contas ativas")}`
                  : "Nenhuma conta ativa"
              }
              tone={executive.currentBalance < 0 ? "negative" : "neutral"}
            />
            <Metric
              label="Resultado do mês"
              value={money.format(executive.monthResult)}
              note={`Receitas ${compactMoney.format(executive.monthIncome)}, despesas ${compactMoney.format(
                executive.monthExpense,
              )}`}
              tone={executive.monthResult < 0 ? "negative" : "neutral"}
            />
            <Metric
              label="Saldo previsto em 30 dias"
              value={money.format(executive.projected30)}
              note={
                executive.net30 !== 0
                  ? `${executive.net30 < 0 ? "Queda" : "Aumento"} de ${money.format(Math.abs(executive.net30))}`
                  : executive.receivable30 > 0
                    ? "Entradas e saídas se equilibram"
                    : executive.overduePayable + executive.overdueReceivable > 0
                      ? "Sem contar o que está em atraso"
                      : "Sem entradas ou saídas previstas"
              }
              tone={executive.projected30 < 0 ? "negative" : "neutral"}
            />
            <Metric
              label="Planejamento em risco"
              value={executive.budgetRisk.length + executive.offTrackGoals.length}
              note={
                hasPlan
                  ? `${plural(executive.budgetRisk.length, "orçamento", "orçamentos")} e ${plural(
                      executive.offTrackGoals.length,
                      "meta",
                      "metas",
                    )}`
                  : "Sem orçamentos ou metas neste mês"
              }
              tone={executive.budgetRisk.length + executive.offTrackGoals.length > 0 ? "warning" : "neutral"}
            />
          </MetricStrip>

          <div className="main-aside">
            <section className="panel">
              <PanelHeader
                title="Receitas e despesas"
                description="O que entrou e saiu do caixa nos últimos 6 meses."
                aside={
                  <button type="button" className="text-button" onClick={() => onNavigate("reports")}>
                    Ver relatórios
                  </button>
                }
              />
              {!hasMovement ? (
                <p className="empty-inline">Nenhum lançamento pago ou recebido nos últimos 6 meses.</p>
              ) : (
                <TimeChart
                  table={false}
                  label="Receitas e despesas dos últimos 6 meses"
                  points={trend.items.map((item) => ({
                    key: item.month,
                    label: monthShort(item.month),
                    title: monthTitle(item.month),
                  }))}
                  panes={[
                    {
                      key: "flow",
                      series: [
                        { key: "income", label: "Receitas", tone: "income", kind: "bar", values: trend.items.map((item) => item.income) },
                        { key: "expense", label: "Despesas", tone: "expense", kind: "bar", values: trend.items.map((item) => item.expense) },
                      ],
                    },
                  ]}
                  footer={[{ label: "Resultado", values: trend.items.map((item) => item.result) }]}
                />
              )}
            </section>

            <section className="panel">
              <PanelHeader
                title="Atenção agora"
                description="Os alertas mais importantes de hoje."
                aside={
                  <button type="button" className="text-button" onClick={() => onNavigate("alerts")}>
                    Ver todos
                  </button>
                }
              />
              <SignalList
                items={
                  priorityAlerts.length === 0
                    ? [{ key: "clear", tone: "success", title: "Nenhum alerta prioritário" }]
                    : priorityAlerts.map((alert, index) => ({
                        key: `${alert.title}-${index}`,
                        tone: alert.severity === "critical" ? "danger" : alert.severity,
                        tag: alert.severity === "critical" ? "Crítico" : undefined,
                        title: alert.title,
                        text: alert.message,
                      }))
                }
              />
            </section>
          </div>

          <div className="main-aside">
            <section className="panel">
              <PanelHeader
                title="Próximos 30 dias"
                description="Entradas e saídas já previstas."
                aside={
                  <button type="button" className="text-button" onClick={() => onNavigate("reports")}>
                    Abrir projeção completa
                  </button>
                }
              />
              <div className="dash-cash">
                <div>
                  <dl className="sum-list sum-list--full">
                    <div><dt>Saldo atual</dt><dd>{money.format(executive.currentBalance)}</dd></div>
                    <div><dt>A receber</dt><dd>{flowMoney("income", executive.receivable30)}</dd></div>
                    <div><dt>A pagar</dt><dd>{flowMoney("expense", executive.payable30)}</dd></div>
                    <div className="sum-total">
                      <dt>Saldo previsto</dt>
                      <dd className={executive.projected30 < 0 ? "is-negative" : undefined}>
                        {money.format(executive.projected30)}
                      </dd>
                    </div>
                  </dl>

                  {(executive.overdueReceivable > 0 || executive.overduePayable > 0) && (
                    <p className="dash-note">
                      Em atraso: {money.format(executive.overdueReceivable)} a receber e{" "}
                      {money.format(executive.overduePayable)} a pagar. Esses valores não entram no saldo previsto.
                    </p>
                  )}
                </div>

                <div className="dash-agenda">
                  <h3>Próximos vencimentos</h3>
                  {upcoming.length === 0 ? (
                    <p className="empty-inline">Nenhum vencimento nos próximos 30 dias.</p>
                  ) : (
                    <ul className="agenda-list">
                      {upcoming.map((item, index) => (
                        <li key={`${item.due_date}-${item.description}-${index}`}>
                          <time dateTime={item.due_date}>{dueDate(item.due_date)}</time>
                          <div>
                            <strong>{item.description}</strong>
                            {item.partner && <small>{item.partner}</small>}
                          </div>
                          <span className={`amount ${item.type}`}>
                            {flowMoney(item.type, numberValue(item.amount))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>

            <section className="panel">
              <PanelHeader
                title="Metas do mês"
                description="Realizado e projeção até o fim do mês."
                aside={
                  <button type="button" className="text-button" onClick={() => onNavigate("planning")}>
                    Gerenciar
                  </button>
                }
              />
              {executive.goalRows.length === 0 ? (
                <div className="empty-inline">
                  <p>Nenhuma meta definida para este mês.</p>
                  <button type="button" className="text-button" onClick={() => onNavigate("planning")}>
                    Definir metas
                  </button>
                </div>
              ) : (
                <ul className="usage-list">
                  {executive.goalRows.map((goal) => (
                    <li key={goal.id}>
                      <div>
                        <strong>{goalLabels[goal.kind]}</strong>
                        <Badge tone={goal.on_track ? "success" : "warning"}>
                          {goal.on_track ? "No plano" : "Atenção"}
                        </Badge>
                        <b>{goal.target > 0 ? percent.format(goal.projected / goal.target) : "—"}</b>
                      </div>
                      <Meter
                        label={`${goalLabels[goal.kind]}: projeção de ${money.format(goal.projected)} para ${money.format(goal.target)}`}
                        value={goal.target > 0 ? (goal.current / goal.target) * 100 : 0}
                        projected={goal.target > 0 ? (goal.projected / goal.target) * 100 : 0}
                        tone={goal.on_track ? "success" : "warning"}
                      />
                      <div>
                        <small>{money.format(goal.projected)} previstos</small>
                        <small>{goal.kind === "expense" ? "limite" : "meta"} {money.format(goal.target)}</small>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="panel">
            <PanelHeader
              title="Orçamentos"
              description="Quanto do limite do mês já foi usado."
              aside={
                <>
                  {executive.budgetRows.length > 0 && <MeterKey items={["Realizado", "Previsto", "Limite de alerta"]} />}
                  <button type="button" className="text-button" onClick={() => onNavigate("planning")}>
                    Gerenciar
                  </button>
                </>
              }
            />
            {executive.budgetRows.length === 0 ? (
              <div className="empty-inline">
                <p>Nenhum orçamento definido para este mês.</p>
                <button type="button" className="text-button" onClick={() => onNavigate("planning")}>
                  Criar orçamento
                </button>
              </div>
            ) : (
              <ul className="usage-list usage-list--columns">
                {executive.budgetRows.slice(0, 4).map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <Badge tone={item.status === "exceeded" ? "danger" : item.status === "warning" ? "warning" : "success"}>
                        {item.status === "exceeded" ? "Estourado" : item.status === "warning" ? "Atenção" : "No plano"}
                      </Badge>
                      <b>{percent.format(item.ratio)}</b>
                    </div>
                    <Meter
                      label={`${item.name}: ${percent.format(item.ratio)} do orçamento comprometido`}
                      value={item.amount > 0 ? (numberValue(item.realized) / item.amount) * 100 : 0}
                      projected={item.ratio * 100}
                      mark={numberValue(item.alert_percent)}
                      tone={item.status === "exceeded" ? "danger" : item.status === "warning" ? "warning" : "success"}
                    />
                    <div>
                      <small>{money.format(item.committed)} de {money.format(item.amount)}</small>
                      <small>
                        {item.remaining >= 0
                          ? `${money.format(item.remaining)} disponíveis`
                          : `${money.format(Math.abs(item.remaining))} acima`}
                      </small>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel panel--flush ai-brief">
            <div className="ai-brief-reading">
              <PanelHeader
                title="Leitura executiva"
                description="O que o caixa, o mês e o planejamento dizem agora."
              />
              <SignalList
                items={executive.insights.map((insight, index) => ({
                  key: String(index),
                  tone: insight.tone === "good" ? "success" : insight.tone === "warn" ? "warning" : "danger",
                  text: insight.text,
                }))}
              />
            </div>

            <div className="ai-brief-assistant">
              <h2><InterfaceIcon name="sparkle" /> Valora IA</h2>
              {aiInsight ? (
                <div className="ai-brief-answer">{aiInsight}</div>
              ) : (
                <p>Peça uma análise curta que cruza caixa, projeção, orçamentos, metas e riscos.</p>
              )}
              {aiError && <Notice tone="error">{aiError}</Notice>}
              <div className="ai-brief-actions">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => void generateAIInsight()}
                  disabled={aiLoading}
                  aria-busy={aiLoading || undefined}
                >
                  {aiLoading ? "Analisando" : aiInsight ? "Atualizar análise" : "Gerar análise"}
                </button>
                <button type="button" className="text-button" onClick={() => onNavigate("ai")}>
                  Conversar com a IA <InterfaceIcon name="chevron-right" />
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </>
  );
}
