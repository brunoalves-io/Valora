import { useEffect, useMemo, useRef, useState } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import {
  Badge,
  EmptyState,
  Flow,
  flowMoney,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PanelHeader,
  plural,
  Segmented,
  StatusBanner,
  TimeChart,
} from "./ui";

type Horizon = 7 | 30 | 60 | 90;
type TransactionType = "income" | "expense";

type Account = {
  id: string;
  name: string;
  opening_balance: number | string;
  active: boolean;
};

type Transaction = {
  id: string;
  description: string;
  amount: number | string;
  type: TransactionType;
  status: "pending" | "paid" | "cancelled";
  due_date: string;
  paid_at: string | null;
  account_id: string | null;
};

type DailyPoint = {
  date: string;
  income: number;
  expense: number;
  balance: number;
};


function localIso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function todayIso() {
  return localIso(new Date());
}

function addDaysIso(value: string, days: number) {
  const date = new Date(value + "T12:00:00");
  date.setDate(date.getDate() + days);
  return localIso(date);
}

function formatDate(value: string) {
  return new Date(value + "T12:00:00").toLocaleDateString("pt-BR");
}

function compactDate(value: string) {
  return new Date(value + "T12:00:00").toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

function signedAmount(item: Transaction) {
  const amount = Number(item.amount);
  return item.type === "income" ? amount : -amount;
}

export function CashFlowProjection() {
  const { activeCompany } = useCompany();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [horizon, setHorizon] = useState<Horizon>(30);
  const [accountId, setAccountId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);

  /** `quiet` keeps what is on the screen, messages included, while it is read again. */
  async function load({ quiet = false } = {}) {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestRead.current;

    if (!quiet) {
      setLoading(true);
      setError("");
    }

    const [accountResult, txResult] = await Promise.all([
      supabase
        .from("financial_accounts")
        .select("id, name, opening_balance, active")
        .eq("company_id", activeCompany.id)
        .eq("active", true)
        .order("name"),
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select("id, description, amount, type, status, due_date, paid_at, account_id", { count: "exact" })
          .eq("company_id", companyId)
          .neq("status", "cancelled")
          .order("due_date", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    if (accountResult.error || txResult.error) {
      setError(
        accountResult.error?.message ||
          txResult.error?.message ||
          "Não foi possível montar a projeção.",
      );
      loaded.current = false;
    } else {
      loaded.current = true;
      setAccounts((accountResult.data ?? []) as Account[]);
      setTransactions(txResult.data);
    }

    setLoading(false);
  }

  useEffect(() => {
    setAccountId("");
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  const projection = useMemo(() => {
    const today = todayIso();
    const endDate = addDaysIso(today, horizon - 1);
    const activeIds = new Set(accounts.map((account) => account.id));

    const scopedAccounts = accountId
      ? accounts.filter((account) => account.id === accountId)
      : accounts;

    const scopedIds = new Set(scopedAccounts.map((account) => account.id));

    const openingBalance = scopedAccounts.reduce(
      (sum, account) => sum + Number(account.opening_balance ?? 0),
      0,
    );

    const realizedNet = transactions
      .filter(
        (item) =>
          item.status === "paid" &&
          Boolean(item.account_id) &&
          scopedIds.has(item.account_id as string),
      )
      .reduce((sum, item) => sum + signedAmount(item), 0);

    const currentBalance = openingBalance + realizedNet;

    const pending = transactions
      .filter((item) => {
        if (item.status !== "pending") return false;
        if (item.due_date > endDate) return false;

        if (accountId) return item.account_id === accountId;

        return !item.account_id || activeIds.has(item.account_id);
      })
      .map((item) => ({
        ...item,
        forecastDate: item.due_date < today ? today : item.due_date,
      }))
      .sort((a, b) =>
        a.forecastDate.localeCompare(b.forecastDate) ||
        a.due_date.localeCompare(b.due_date) ||
        a.description.localeCompare(b.description),
      );

    const dailyMap = new Map<string, { income: number; expense: number }>();
    for (const item of pending) {
      const current = dailyMap.get(item.forecastDate) ?? { income: 0, expense: 0 };
      if (item.type === "income") current.income += Number(item.amount);
      else current.expense += Number(item.amount);
      dailyMap.set(item.forecastDate, current);
    }

    const daily: DailyPoint[] = [];
    let runningBalance = currentBalance;

    for (let index = 0; index < horizon; index += 1) {
      const date = addDaysIso(today, index);
      const flow = dailyMap.get(date) ?? { income: 0, expense: 0 };
      runningBalance += flow.income - flow.expense;
      daily.push({
        date,
        income: flow.income,
        expense: flow.expense,
        balance: runningBalance,
      });
    }

    const income = pending
      .filter((item) => item.type === "income")
      .reduce((sum, item) => sum + Number(item.amount), 0);

    const expense = pending
      .filter((item) => item.type === "expense")
      .reduce((sum, item) => sum + Number(item.amount), 0);

    const projectedBalance = daily.at(-1)?.balance ?? currentBalance;
    const minimum = daily.reduce(
      (lowest, item) =>
        item.balance < lowest.balance ? { balance: item.balance, date: item.date } : lowest,
      { balance: currentBalance, date: today },
    );

    const firstNegative =
      currentBalance < 0
        ? today
        : daily.find((item) => item.balance < 0)?.date ?? null;

    const overdue = transactions.filter((item) => {
      if (item.status !== "pending" || item.due_date >= today) return false;
      if (accountId) return item.account_id === accountId;
      return !item.account_id || activeIds.has(item.account_id);
    });

    const overdueIncome = overdue
      .filter((item) => item.type === "income")
      .reduce((sum, item) => sum + Number(item.amount), 0);

    const overdueExpense = overdue
      .filter((item) => item.type === "expense")
      .reduce((sum, item) => sum + Number(item.amount), 0);

    const unassignedPending = accountId
      ? 0
      : pending.filter((item) => !item.account_id).length;

    const unassignedPaid = accountId
      ? 0
      : transactions.filter((item) => item.status === "paid" && !item.account_id).length;

    const bucketSize = horizon <= 7 ? 1 : horizon <= 30 ? 3 : horizon <= 60 ? 5 : 7;
    const buckets: Array<{
      start: string;
      end: string;
      income: number;
      expense: number;
      balance: number;
    }> = [];

    for (let start = 0; start < daily.length; start += bucketSize) {
      const slice = daily.slice(start, start + bucketSize);
      if (!slice.length) continue;
      buckets.push({
        start: slice[0].date,
        end: slice[slice.length - 1].date,
        income: slice.reduce((sum, item) => sum + item.income, 0),
        expense: slice.reduce((sum, item) => sum + item.expense, 0),
        balance: slice[slice.length - 1].balance,
      });
    }

    return {
      today,
      endDate,
      currentBalance,
      income,
      expense,
      projectedBalance,
      minimum,
      firstNegative,
      overdueIncome,
      overdueExpense,
      unassignedPending,
      unassignedPaid,
      pending,
      buckets,
    };
  }, [accounts, transactions, horizon, accountId]);

  if (loading) {
    return (
      <section className="panel">
        <LoadingState label="Calculando a projeção de caixa" shape="page" rows={6} />
      </section>
    );
  }

  const nothingToProject = accounts.length === 0 && projection.pending.length === 0;

  if (error && nothingToProject) {
    return (
      <section className="panel">
        <LoadErrorState
          title="Não foi possível montar a projeção"
          message={error}
          onRetry={() => void load()}
        />
      </section>
    );
  }

  if (nothingToProject) {
    return (
      <section className="panel">
        <EmptyState icon="chart" title="Ainda não há o que projetar">
          A projeção parte do saldo das contas e soma o que está previsto para entrar e sair.
          Cadastre uma conta em Contas e caixas e registre os próximos lançamentos.
        </EmptyState>
      </section>
    );
  }

  const riskLevel = projection.firstNegative
    ? "danger"
    : projection.minimum.balance < 0
      ? "danger"
      : projection.minimum.balance < Math.max(100, projection.currentBalance * 0.15)
        ? "warning"
        : "healthy";

  const selectedAccountName = accountId
    ? accounts.find((account) => account.id === accountId)?.name ?? "Conta"
    : "Todas as contas";

  const withoutAccount = projection.unassignedPending + projection.unassignedPaid;
  const negativeIndex = projection.firstNegative
    ? projection.buckets.findIndex(
        (item) => item.start <= projection.firstNegative! && item.end >= projection.firstNegative!,
      )
    : -1;

  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}

      <section className="panel filter-panel" aria-label="Opções da projeção">
        <div className="toolbar">
          <div className="toolbar-group">
            <Segmented
              label="Horizonte da projeção"
              value={String(horizon)}
              onChange={(days) => setHorizon(Number(days) as Horizon)}
              options={[7, 30, 60, 90].map((days) => ({ value: String(days), label: `${days} dias` }))}
            />
            <select
              aria-label="Conta"
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
            >
              <option value="">Todas as contas</option>
              {accounts.map((account) => (
                <option value={account.id} key={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </div>
          <button className="ghost" type="button" onClick={() => void load()}>
            <InterfaceIcon name="sync" /> Atualizar
          </button>
        </div>
      </section>

      <StatusBanner
        tone={riskLevel === "danger" ? "critical" : riskLevel}
        title={
          projection.firstNegative
            ? `Risco de caixa negativo em ${formatDate(projection.firstNegative)}`
            : riskLevel === "warning"
              ? "Reserva de caixa ficará apertada neste horizonte"
              : "Nenhum saldo negativo projetado neste horizonte"
        }
      >
        Menor saldo previsto: {money.format(projection.minimum.balance)}
        {projection.minimum.date !== projection.today
          ? ` em ${formatDate(projection.minimum.date)}`
          : ", no saldo atual"}.
      </StatusBanner>

      <MetricStrip label="Resumo da projeção">
        <Metric
          lead
          label="Saldo projetado"
          value={money.format(projection.projectedBalance)}
          note={`Em ${formatDate(projection.endDate)}, ${money.format(projection.projectedBalance - projection.currentBalance)} de variação`}
          tone={projection.projectedBalance < 0 ? "negative" : "neutral"}
        />
        <Metric
          label="Saldo atual"
          value={money.format(projection.currentBalance)}
          note={selectedAccountName}
          tone={projection.currentBalance < 0 ? "negative" : "neutral"}
        />
        <Metric
          label="Entradas previstas"
          value={money.format(projection.income)}
          note={`Até ${formatDate(projection.endDate)}`}
        />
        <Metric
          label="Saídas previstas"
          value={money.format(projection.expense)}
          note={`Até ${formatDate(projection.endDate)}`}
        />
      </MetricStrip>

      <div className="main-aside">
        <section className="panel">
          <PanelHeader
            title={`Próximos ${horizon} dias`}
            description="Os vencidos entram no primeiro dia, para mostrar a pressão real sobre o caixa."
          />
          <TimeChart
            label="Saldo, entradas e saídas projetadas"
            points={projection.buckets.map((item) => ({
              key: item.start,
              label: compactDate(item.end),
              title:
                item.start === item.end
                  ? formatDate(item.start)
                  : `${compactDate(item.start)} a ${formatDate(item.end)}`,
            }))}
            panes={[
              {
                key: "balance",
                title: "Saldo no fim do período",
                series: [
                  { key: "balance", label: "Saldo", tone: "balance", kind: "line", values: projection.buckets.map((item) => item.balance) },
                ],
              },
              {
                key: "flow",
                title: "Entradas e saídas",
                size: "sm",
                series: [
                  { key: "income", label: "Entradas", tone: "income", kind: "bar", values: projection.buckets.map((item) => item.income) },
                  { key: "expense", label: "Saídas", tone: "expense", kind: "bar", values: projection.buckets.map((item) => item.expense) },
                ],
              },
            ]}
            danger={
              negativeIndex >= 0 && projection.buckets[negativeIndex].balance < 0
                ? { series: "balance", index: negativeIndex, label: `Negativo em ${compactDate(projection.firstNegative!)}` }
                : null
            }
          />
        </section>

        <section className="panel">
          <PanelHeader title="Leitura de liquidez" description="O que pode apertar o caixa neste horizonte." />
          <ul className="fact-rows">
            <li>
              <div><strong>Menor saldo</strong><small>Em {formatDate(projection.minimum.date)}</small></div>
              <b className={projection.minimum.balance < 0 ? "is-negative" : undefined}>
                {money.format(projection.minimum.balance)}
              </b>
            </li>
            <li>
              <div><strong>Resultado previsto</strong><small>Entradas menos saídas</small></div>
              <b className={projection.income - projection.expense < 0 ? "is-negative" : undefined}>
                {money.format(projection.income - projection.expense)}
              </b>
            </li>
            <li>
              <div><strong>Vencido a pagar</strong><small>Já deveria ter saído</small></div>
              <b>{money.format(projection.overdueExpense)}</b>
            </li>
            <li>
              <div><strong>Vencido a receber</strong><small>Já deveria ter entrado</small></div>
              <b>{money.format(projection.overdueIncome)}</b>
            </li>
            <li>
              <div>
                <strong>Qualidade da projeção</strong>
                <small>
                  {withoutAccount === 0
                    ? "Todos os lançamentos têm conta definida"
                    : `Sem conta: ${plural(projection.unassignedPending, "pendente", "pendentes")} e ${plural(projection.unassignedPaid, "realizado", "realizados")}`}
                </small>
              </div>
              <Badge tone={withoutAccount === 0 ? "success" : "warning"}>
                {withoutAccount === 0 ? "Completa" : "Revisar"}
              </Badge>
            </li>
          </ul>
        </section>
      </div>

      <section className="panel table-panel">
        <PanelHeader
          title="Próximos impactos no caixa"
          description="Primeiro os vencidos, depois os próximos compromissos e recebimentos."
          aside={
            projection.pending.length > 14
              ? `14 primeiros de ${projection.pending.length}`
              : projection.pending.length > 0 && plural(projection.pending.length, "lançamento", "lançamentos")
          }
        />
        {projection.pending.length === 0 ? (
          <p className="empty-inline">Nenhuma conta pendente dentro deste horizonte.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Vencimento</th>
                  <th>Descrição</th>
                  <th>Tipo</th>
                  <th>Conta</th>
                  <th className="num">Impacto</th>
                </tr>
              </thead>
              <tbody>
                {projection.pending.slice(0, 14).map((item) => (
                  <tr key={item.id}>
                    <td className="num-date">
                      {formatDate(item.due_date)}
                      {item.due_date < projection.today && <> <Badge tone="danger">Vencido</Badge></>}
                    </td>
                    <td><strong>{item.description}</strong></td>
                    <td><Flow type={item.type}>{item.type === "income" ? "Entrada" : "Saída"}</Flow></td>
                    <td className={item.account_id ? undefined : "cell-muted"}>
                      {item.account_id
                        ? accounts.find((account) => account.id === item.account_id)?.name ?? "Conta removida"
                        : "Sem conta"}
                    </td>
                    <td className={`amount ${item.type}`}>
                      {flowMoney(item.type, Number(item.amount))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
