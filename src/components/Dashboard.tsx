import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { needsAttention, type AlertFeed, type CompanyAlert } from "../lib/alerts";
import { cents, movesCash, projectCash } from "../lib/cashProjection";
import { localDate, localDateIn, shortDate } from "../lib/dates";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { describeCash, describeProblems, findProblems, type Problem } from "./financialStatus";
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

type DashboardNavTarget =
  | "planning"
  | "reports"
  | "projection"
  | "alerts"
  | "payables"
  | "receivables"
  | "ai"
  | "accounts"
  | "transactions";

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
  monthly_realized_trend?: MonthlyTrendItem[];
  upcoming_30_days?: UpcomingItem[];
  accounts?: FinancialAccount[];
};

/** An entry still to be paid or received, with what it takes to know how it moves the cash. */
type PendingEntry = {
  type: "income" | "expense";
  amount: number | string;
  due_date: string;
  account_id: string | null;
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

/** Today and the next 30 days: the same days that "Saldo previsto em 30 dias" adds up. */
const PROJECTED_DAYS = 31;

const goalLabels: Record<PlanningGoal["kind"], string> = {
  revenue: "Meta de receita",
  expense: "Limite de despesas",
  cash: "Saldo mínimo",
};

/** What the button of the banner says, by the screen it opens. */
const detailLabels: Record<Problem["seeIn"], string> = {
  projection: "Ver projeção",
  alerts: "Ver alertas",
  payables: "Ver contas a pagar",
  receivables: "Ver contas a receber",
};

function numberValue(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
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
  return value.slice(0, 7) === localDate().slice(0, 7) ? `${name}, em andamento` : name;
}

export function Dashboard({
  alerts,
  onRefreshAlerts,
  onNavigate,
}: {
  alerts: AlertFeed;
  onRefreshAlerts: () => void;
  onNavigate: (target: DashboardNavTarget) => void;
}) {
  const { activeCompany } = useCompany();
  const [financial, setFinancial] = useState<FinancialContext>({});
  const [planning, setPlanning] = useState<PlanningContext>({});
  const [pending, setPending] = useState<PendingEntry[]>([]);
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
    const client = supabase;
    const companyId = activeCompany.id;

    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }

    const [financialResult, planningResult, pendingResult] = await Promise.all([
      supabase.rpc("get_ai_operational_context", {
        p_company_id: activeCompany.id,
      }),
      supabase.rpc("get_financial_planning_context", {
        p_company_id: activeCompany.id,
      }),
      // All of them, with their days: the cash can go below zero and come back before the 30 days end.
      readRows<PendingEntry>((from, to) =>
        client
          .from("transactions")
          .select("type, amount, due_date, account_id", { count: "exact" })
          .eq("company_id", companyId)
          .eq("status", "pending")
          .lte("due_date", localDateIn(PROJECTED_DAYS - 1))
          .order("due_date")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    if (financialResult.error || planningResult.error || pendingResult.error) {
      setError(
        financialResult.error?.message ||
          planningResult.error?.message ||
          pendingResult.error?.message ||
          "Não foi possível montar o painel executivo.",
      );
      loaded.current = false;
    } else {
      loaded.current = true;
      setFinancial((financialResult.data ?? {}) as FinancialContext);
      setPlanning((planningResult.data ?? {}) as PlanningContext);
      setPending(pendingResult.data);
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

    const overdue = {
      payable: numberValue(financial.overdue?.payable_amount),
      receivable: numberValue(financial.overdue?.receivable_amount),
    };

    const activeAccounts = new Set(accounts.map((account) => account.id));
    const cash = describeCash(
      projectCash({
        balance: currentBalance,
        pending: pending.filter((entry) => movesCash(entry, activeAccounts)),
        today: localDate(),
        days: PROJECTED_DAYS,
      }),
      projected30,
      overdue,
    );

    const budgets = planning.budgets ?? [];
    const goals = planning.goals ?? [];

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
      label: goalLabels[goal.kind],
      target: numberValue(goal.amount),
      current: numberValue(goal.current_value),
      projected: numberValue(goal.projected_value),
      ratio: numberValue(goal.projected_ratio),
    }));

    const offTrackGoals = goalRows.filter((goal) => !goal.on_track);

    const insights: Array<{ tone: "good" | "warn" | "bad"; text: string }> = [];

    if (cash.level !== "none") {
      insights.push({ tone: cash.level === "negative" ? "bad" : "warn", text: `${cash.title}. ${cash.text}` });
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

    const overdueAmounts = [
      overdue.payable > 0 && `${money.format(overdue.payable)} a pagar`,
      overdue.receivable > 0 && `${money.format(overdue.receivable)} a receber`,
    ].filter((item): item is string => Boolean(item));
    if (overdueAmounts.length > 0) {
      insights.push({ tone: "warn", text: `Há ${listFormat.format(overdueAmounts)} em atraso.` });
    }

    return {
      currentBalance,
      cash,
      monthIncome,
      monthExpense,
      monthResult,
      receivable30,
      payable30,
      net30,
      projected30,
      overdue,
      budgetRows,
      budgetRisk,
      goalRows,
      offTrackGoals,
      insights: insights.slice(0, 4),
    };
  }, [financial, planning, pending]);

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

  // A list being refreshed, or that could not be, may still count what was just paid: it says nothing.
  const currentAlerts = useMemo(() => (alerts.status === "ready" ? alerts.items : []), [alerts]);

  const priorityAlerts = useMemo(() => {
    const weight = (alert: CompanyAlert) => {
      if (alert.severity === "critical") return 0;
      if (needsAttention(alert)) return 1;
      return alert.severity === "warning" ? 2 : 3;
    };
    return currentAlerts
      .slice()
      .sort((a, b) => weight(a) - weight(b))
      .slice(0, 4);
  }, [currentAlerts]);

  async function generateAIInsight() {
    if (!supabase || !activeCompany || aiLoading) return;

    setAiLoading(true);
    setAiError("");

    const { data, error: invokeError } = await supabase.functions.invoke("valora-ai", {
      body: {
        companyId: activeCompany.id,
        today: localDate(),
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
  const problems = findProblems({
    cash: executive.cash,
    overdue: executive.overdue,
    budgets: executive.budgetRisk,
    goals: executive.offTrackGoals,
    alerts: currentAlerts,
  });
  const [worst] = problems;
  // Green is what is left: no problem found, and the alerts read just now.
  const status = worst?.critical
    ? "critical"
    : alerts.status === "loading"
      ? "checking"
      : problems.length > 0
        ? "warning"
        : alerts.status === "failed"
          ? "unchecked"
          : "healthy";

  // With no alert to list, Alertas would say that all is well: the problem then has no button.
  const details = worst?.seeIn === "alerts" && currentAlerts.length === 0 ? null : (worst?.seeIn ?? "alerts");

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
    currentAlerts.length === 0 &&
    executive.currentBalance >= 0;
  const nothingYet = nothingToRead && !hasPlan && accountCount === 0;
  // With nothing else to read, the alerts decide which of the screens below opens.
  const waiting = loading || (!loadFailed && nothingToRead && alerts.status === "loading");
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

      {waiting ? (
        <LoadingState label="Montando a visão executiva" shape="page" rows={7} />
      ) : loadFailed || (error && nothingYet) ? (
        <section className="panel">
          <LoadErrorState
            title="Não foi possível montar a visão executiva"
            message={error}
            onRetry={() => {
              void load();
              if (alerts.status === "failed") onRefreshAlerts();
            }}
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
          ) : status === "checking" ? (
            <StatusBanner tone="neutral" title="Conferindo os alertas">
              Em instantes, o resumo das finanças aparece aqui.
            </StatusBanner>
          ) : status === "unchecked" ? (
            <StatusBanner
              tone="neutral"
              icon="attention"
              title="Não foi possível conferir os alertas"
              action={
                <button type="button" className="text-button" onClick={() => onRefreshAlerts()}>
                  Tentar novamente
                </button>
              }
            >
              Sem eles, não dá para dizer se está tudo em ordem.
            </StatusBanner>
          ) : (
            <StatusBanner
              tone={status}
              title={worst?.title ?? "Finanças em ordem"}
              action={
                details && (
                  <button type="button" className="text-button" onClick={() => onNavigate(details)}>
                    {detailLabels[details]} <InterfaceIcon name="chevron-right" />
                  </button>
                )
              }
            >
              {problems.length > 0 ? describeProblems(problems) : healthyText}
            </StatusBanner>
          )}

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
                    : executive.overdue.payable + executive.overdue.receivable > 0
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
              {alerts.status === "loading" ? (
                <LoadingState label="Conferindo os alertas" shape="lines" rows={3} />
              ) : alerts.status === "failed" ? (
                <div className="empty-inline">
                  <p>Não foi possível conferir os alertas.</p>
                  <button type="button" className="text-button" onClick={() => onRefreshAlerts()}>
                    Tentar novamente
                  </button>
                </div>
              ) : (
                <SignalList
                  items={
                    priorityAlerts.length === 0
                      ? [{ key: "clear", tone: "success", title: "Nenhum alerta prioritário" }]
                      : priorityAlerts.map((alert) => ({
                          key: alert.id,
                          tone: alert.severity === "critical" ? "danger" : alert.severity,
                          tag: alert.severity === "critical" ? "Crítico" : undefined,
                          title: alert.title,
                          text: alert.message,
                        }))
                  }
                />
              )}
            </section>
          </div>

          <div className="main-aside">
            <section className="panel">
              <PanelHeader
                title="Próximos 30 dias"
                description="Entradas e saídas já previstas."
                aside={
                  <button type="button" className="text-button" onClick={() => onNavigate("projection")}>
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

                  {(executive.overdue.receivable > 0 || executive.overdue.payable > 0) && (
                    <p className="dash-note">
                      Em atraso: {money.format(executive.overdue.receivable)} a receber e{" "}
                      {money.format(executive.overdue.payable)} a pagar. Esses valores não entram no saldo previsto.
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
                          <time dateTime={item.due_date}>{shortDate(item.due_date)}</time>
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
                        <strong>{goal.label}</strong>
                        <Badge tone={goal.on_track ? "success" : "warning"}>
                          {goal.on_track ? "No plano" : "Atenção"}
                        </Badge>
                        <b>{goal.target > 0 ? percent.format(goal.projected / goal.target) : "—"}</b>
                      </div>
                      <Meter
                        label={`${goal.label}: projeção de ${money.format(goal.projected)} para ${money.format(goal.target)}`}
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
