
import { useEffect, useMemo, useRef, useState } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { settledDate } from "../lib/dates";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { CashFlowProjection } from "./CashFlowProjection";
import { FinancialScenarios } from "./FinancialScenarios";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import {
  changeText,
  EmptyState,
  Flow,
  flowMoney,
  LoadErrorState,
  LoadingState,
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
  Segmented,
  Statement,
  TimeChart,
} from "./ui";

type ReportBasis = "realized" | "scheduled";
export type ReportView = "cashflow" | "projection" | "scenarios" | "dre";
type PeriodPreset = "month" | "90days" | "year";
type TransactionType = "income" | "expense";
type DreGroup =
  | "revenue"
  | "other_income"
  | "cost"
  | "operating_expense"
  | "tax"
  | "other_expense";

type Transaction = {
  id: string;
  description: string;
  amount: number | string;
  type: TransactionType;
  status: "pending" | "paid" | "cancelled";
  due_date: string;
  paid_at: string | null;
  category_id: string | null;
  cost_center_id: string | null;
  account_id: string | null;
  partner_id: string | null;
};

type NamedItem = { id: string; name: string };
type Category = NamedItem & { dre_group: DreGroup | null };

type DreSummary = {
  revenue: number;
  taxes: number;
  netRevenue: number;
  costs: number;
  grossProfit: number;
  operatingExpenses: number;
  operatingResult: number;
  otherIncome: number;
  otherExpenses: number;
  netResult: number;
  grossMargin: number;
  operatingMargin: number;
  netMargin: number;
};


const percent = percentFormat(1, 1);
/** The exported file keeps the plain hyphen, which spreadsheets read as a negative number. */
const csvPercent = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function firstDayOfCurrentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

function todayIso() {
  const now = new Date();
  return localIso(now);
}

function startOfYear() {
  return `${new Date().getFullYear()}-01-01`;
}

function localIso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function dateForTransaction(item: Transaction, basis: ReportBasis) {
  if (basis === "realized") return settledDate(item.paid_at);
  return item.due_date;
}

function monthKey(date: string) {
  return date.slice(0, 7);
}

function monthLabel(key: string) {
  const [year, month] = key.split("-").map(Number);
  const name = new Date(year, month - 1, 1).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
  return `${name}/${String(year).slice(-2)}`;
}

function monthTitle(key: string) {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1)
    .toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    .replace(/^./, (letter) => letter.toUpperCase());
}

function formatDate(value: string) {
  return new Date(value + "T12:00:00").toLocaleDateString("pt-BR");
}

function csvCell(value: string | number) {
  const text = String(value ?? "");
  return '"' + text.replace(/"/g, '""') + '"';
}

function previousPeriod(startDate: string, endDate: string) {
  const start = new Date(startDate + "T12:00:00");
  const end = new Date(endDate + "T12:00:00");
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);

  const previousEnd = new Date(start);
  previousEnd.setDate(previousEnd.getDate() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setDate(previousStart.getDate() - days + 1);

  return {
    start: localIso(previousStart),
    end: localIso(previousEnd),
  };
}

function variation(current: number, previous: number) {
  if (Math.abs(previous) < 0.009) return null;
  return (current - previous) / Math.abs(previous);
}

function variationText(current: number, previous: number) {
  const value = variation(current, previous);
  if (value === null) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${csvPercent.format(value)}`;
}

function defaultDreGroup(type: TransactionType): DreGroup {
  return type === "income" ? "revenue" : "operating_expense";
}

function calculateDre(
  items: Transaction[],
  categoryMap: Map<string, Category>,
): DreSummary {
  let revenue = 0;
  let taxes = 0;
  let costs = 0;
  let operatingExpenses = 0;
  let otherIncome = 0;
  let otherExpenses = 0;

  for (const item of items) {
    const amount = Number(item.amount);
    const group =
      (item.category_id ? categoryMap.get(item.category_id)?.dre_group : null) ??
      defaultDreGroup(item.type);

    if (item.type === "income") {
      if (group === "other_income") otherIncome += amount;
      else revenue += amount;
      continue;
    }

    if (group === "tax") taxes += amount;
    else if (group === "cost") costs += amount;
    else if (group === "other_expense") otherExpenses += amount;
    else operatingExpenses += amount;
  }

  const netRevenue = revenue - taxes;
  const grossProfit = netRevenue - costs;
  const operatingResult = grossProfit - operatingExpenses;
  const netResult = operatingResult + otherIncome - otherExpenses;

  return {
    revenue,
    taxes,
    netRevenue,
    costs,
    grossProfit,
    operatingExpenses,
    operatingResult,
    otherIncome,
    otherExpenses,
    netResult,
    grossMargin: netRevenue > 0 ? grossProfit / netRevenue : 0,
    operatingMargin: netRevenue > 0 ? operatingResult / netRevenue : 0,
    netMargin: revenue > 0 ? netResult / revenue : 0,
  };
}

export function ReportsPage({ initialView = "cashflow" }: { initialView?: ReportView }) {
  const { activeCompany } = useCompany();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [costCenters, setCostCenters] = useState<NamedItem[]>([]);
  const [accounts, setAccounts] = useState<NamedItem[]>([]);
  const [partners, setPartners] = useState<NamedItem[]>([]);
  const [view, setView] = useState(initialView);
  const [basis, setBasis] = useState<ReportBasis>("realized");
  const [startDate, setStartDate] = useState(firstDayOfCurrentMonth());
  const [endDate, setEndDate] = useState(todayIso());
  const [typeFilter, setTypeFilter] = useState<"all" | TransactionType>("all");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [costCenterFilter, setCostCenterFilter] = useState("");
  const [accountFilter, setAccountFilter] = useState("");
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

    const [txResult, categoryResult, costCenterResult, accountResult, partnerResult] =
      await Promise.all([
        readRows<Transaction>((from, to) =>
          client
            .from("transactions")
            .select(
              "id, description, amount, type, status, due_date, paid_at, category_id, cost_center_id, account_id, partner_id",
              { count: "exact" },
            )
            .eq("company_id", companyId)
            .neq("status", "cancelled")
            .order("due_date", { ascending: true })
            .order("created_at", { ascending: true })
            .order("id")
            .range(from, to),
        ),
        supabase
          .from("categories")
          .select("*")
          .eq("company_id", activeCompany.id)
          .order("name"),
        supabase
          .from("cost_centers")
          .select("id, name")
          .eq("company_id", activeCompany.id)
          .order("name"),
        supabase
          .from("financial_accounts")
          .select("id, name")
          .eq("company_id", activeCompany.id)
          .order("name"),
        readRows<NamedItem>((from, to) =>
          client
            .from("business_partners")
            .select("id, name", { count: "exact" })
            .eq("company_id", companyId)
            .order("name")
            .order("id")
            .range(from, to),
        ),
      ]);
    if (read !== latestRead.current) return;

    const firstError =
      txResult.error ||
      categoryResult.error ||
      costCenterResult.error ||
      accountResult.error ||
      partnerResult.error;

    loaded.current = !firstError;
    if (firstError) {
      setError(firstError.message);
    } else {
      setTransactions(txResult.data);
      setCategories((categoryResult.data ?? []) as Category[]);
      setCostCenters((costCenterResult.data ?? []) as NamedItem[]);
      setAccounts((accountResult.data ?? []) as NamedItem[]);
      setPartners(partnerResult.data);
    }

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  const categoryMap = useMemo(
    () => new Map(categories.map((item) => [item.id, item])),
    [categories],
  );
  const categoryNames = useMemo(
    () => new Map(categories.map((item) => [item.id, item.name])),
    [categories],
  );
  const costCenterNames = useMemo(
    () => new Map(costCenters.map((item) => [item.id, item.name])),
    [costCenters],
  );
  const accountNames = useMemo(
    () => new Map(accounts.map((item) => [item.id, item.name])),
    [accounts],
  );
  const partnerNames = useMemo(
    () => new Map(partners.map((item) => [item.id, item.name])),
    [partners],
  );

  const period = useMemo(
    () => previousPeriod(startDate, endDate),
    [startDate, endDate],
  );

  const dreSchemaReady =
    categories.length === 0 || categories.every((item) => Boolean(item.dre_group));

  function matchesSharedFilters(
    item: Transaction,
    periodStart: string,
    periodEnd: string,
    includeType: boolean,
  ) {
    if (basis === "realized" && item.status !== "paid") return false;

    const referenceDate = dateForTransaction(item, basis);
    if (!referenceDate) return false;
    if (referenceDate < periodStart || referenceDate > periodEnd) return false;
    if (includeType && typeFilter !== "all" && item.type !== typeFilter) return false;
    if (categoryFilter && item.category_id !== categoryFilter) return false;
    if (costCenterFilter && item.cost_center_id !== costCenterFilter) return false;
    if (accountFilter && item.account_id !== accountFilter) return false;

    return true;
  }

  const filteredTransactions = useMemo(
    () =>
      transactions.filter((item) =>
        matchesSharedFilters(item, startDate, endDate, true),
      ),
    [
      transactions,
      basis,
      startDate,
      endDate,
      typeFilter,
      categoryFilter,
      costCenterFilter,
      accountFilter,
    ],
  );

  const dreTransactions = useMemo(
    () =>
      transactions.filter((item) =>
        matchesSharedFilters(item, startDate, endDate, false),
      ),
    [
      transactions,
      basis,
      startDate,
      endDate,
      categoryFilter,
      costCenterFilter,
      accountFilter,
    ],
  );

  const previousDreTransactions = useMemo(
    () =>
      transactions.filter((item) =>
        matchesSharedFilters(item, period.start, period.end, false),
      ),
    [
      transactions,
      basis,
      period.start,
      period.end,
      categoryFilter,
      costCenterFilter,
      accountFilter,
    ],
  );

  const summary = useMemo(() => {
    const income = filteredTransactions
      .filter((item) => item.type === "income")
      .reduce((sum, item) => sum + Number(item.amount), 0);

    const expense = filteredTransactions
      .filter((item) => item.type === "expense")
      .reduce((sum, item) => sum + Number(item.amount), 0);

    const result = income - expense;

    return {
      income,
      expense,
      result,
      margin: income > 0 ? result / income : 0,
      count: filteredTransactions.length,
    };
  }, [filteredTransactions]);

  const monthlyFlow = useMemo(() => {
    const map = new Map<string, { income: number; expense: number }>();

    for (const item of filteredTransactions) {
      const referenceDate = dateForTransaction(item, basis);
      if (!referenceDate) continue;

      const key = monthKey(referenceDate);
      const current = map.get(key) ?? { income: 0, expense: 0 };
      current[item.type] += Number(item.amount);
      map.set(key, current);
    }

    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, values]) => ({
        key,
        label: monthLabel(key),
        income: values.income,
        expense: values.expense,
        result: values.income - values.expense,
      }));
  }, [filteredTransactions, basis]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, { income: number; expense: number }>();

    for (const item of filteredTransactions) {
      const key = item.category_id ?? "__uncategorized__";
      const current = map.get(key) ?? { income: 0, expense: 0 };
      current[item.type] += Number(item.amount);
      map.set(key, current);
    }

    return Array.from(map.entries())
      .map(([id, values]) => ({
        id,
        name:
          id === "__uncategorized__"
            ? "Sem categoria"
            : categoryNames.get(id) ?? "Categoria removida",
        ...values,
        total: values.income + values.expense,
      }))
      .sort((a, b) => b.total - a.total);
  }, [filteredTransactions, categoryNames]);

  const costCenterBreakdown = useMemo(() => {
    const map = new Map<string, { income: number; expense: number }>();

    for (const item of filteredTransactions) {
      const key = item.cost_center_id ?? "__unassigned__";
      const current = map.get(key) ?? { income: 0, expense: 0 };
      current[item.type] += Number(item.amount);
      map.set(key, current);
    }

    return Array.from(map.entries())
      .map(([id, values]) => ({
        id,
        name:
          id === "__unassigned__"
            ? "Sem centro de custo"
            : costCenterNames.get(id) ?? "Centro removido",
        ...values,
        result: values.income - values.expense,
      }))
      .sort((a, b) => Math.abs(b.result) - Math.abs(a.result));
  }, [filteredTransactions, costCenterNames]);

  const dre = useMemo(
    () => calculateDre(dreTransactions, categoryMap),
    [dreTransactions, categoryMap],
  );

  const previousDre = useMemo(
    () => calculateDre(previousDreTransactions, categoryMap),
    [previousDreTransactions, categoryMap],
  );

  const dreRows = useMemo(
    () => [
      { key: "revenue", label: "(+) Receita bruta", current: dre.revenue, previous: previousDre.revenue, kind: "line" },
      { key: "taxes", label: "(−) Impostos e deduções", current: dre.taxes, previous: previousDre.taxes, kind: "line" },
      { key: "netRevenue", label: "Receita líquida", current: dre.netRevenue, previous: previousDre.netRevenue, kind: "subtotal" },
      { key: "costs", label: "(−) Custos diretos", current: dre.costs, previous: previousDre.costs, kind: "line" },
      { key: "grossProfit", label: "Lucro bruto", current: dre.grossProfit, previous: previousDre.grossProfit, kind: "subtotal" },
      { key: "operatingExpenses", label: "(−) Despesas operacionais", current: dre.operatingExpenses, previous: previousDre.operatingExpenses, kind: "line" },
      { key: "operatingResult", label: "Resultado operacional", current: dre.operatingResult, previous: previousDre.operatingResult, kind: "subtotal" },
      { key: "otherIncome", label: "(+) Outras receitas", current: dre.otherIncome, previous: previousDre.otherIncome, kind: "line" },
      { key: "otherExpenses", label: "(−) Outras despesas", current: dre.otherExpenses, previous: previousDre.otherExpenses, kind: "line" },
      { key: "netResult", label: "Resultado líquido", current: dre.netResult, previous: previousDre.netResult, kind: "total" },
    ],
    [dre, previousDre],
  );

  const monthlyDre = useMemo(() => {
    const map = new Map<string, Transaction[]>();

    for (const item of dreTransactions) {
      const referenceDate = dateForTransaction(item, basis);
      if (!referenceDate) continue;
      const key = monthKey(referenceDate);
      const current = map.get(key) ?? [];
      current.push(item);
      map.set(key, current);
    }

    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, items]) => ({
        key,
        label: monthLabel(key),
        ...calculateDre(items, categoryMap),
      }));
  }, [dreTransactions, basis, categoryMap]);

  function applyPreset(preset: PeriodPreset) {
    const now = new Date();

    if (preset === "month") {
      setStartDate(firstDayOfCurrentMonth());
      setEndDate(todayIso());
      return;
    }

    if (preset === "year") {
      setStartDate(startOfYear());
      setEndDate(todayIso());
      return;
    }

    const start = new Date(now);
    start.setDate(start.getDate() - 89);
    setStartDate(localIso(start));
    setEndDate(todayIso());
  }

  const activePreset = useMemo(() => {
    if (endDate !== todayIso()) return "";
    if (startDate === firstDayOfCurrentMonth()) return "month";
    if (startDate === startOfYear()) return "year";
    const start = new Date();
    start.setDate(start.getDate() - 89);
    return startDate === localIso(start) ? "90days" : "";
  }, [startDate, endDate]);

  function exportCsv() {
    if (view === "dre") {
      const header = ["Linha", "Período atual", "Período anterior", "Variação"];
      const rows = dreRows.map((row) => [
        row.label,
        row.current.toFixed(2).replace(".", ","),
        row.previous.toFixed(2).replace(".", ","),
        variationText(row.current, row.previous),
      ]);

      const csv = [header, ...rows]
        .map((row) => row.map((cell) => csvCell(cell)).join(";"))
        .join("\r\n");

      const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `valora-dre-${startDate}-a-${endDate}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      return;
    }

    const header = [
      "Data",
      "Descrição",
      "Tipo",
      "Status",
      "Categoria",
      "Centro de custo",
      "Conta",
      "Cliente/Fornecedor",
      "Valor",
    ];

    const rows = filteredTransactions.map((item) => {
      const referenceDate = dateForTransaction(item, basis) ?? "";
      return [
        referenceDate,
        item.description,
        item.type === "income" ? "Receita" : "Despesa",
        item.status === "paid" ? "Pago/Recebido" : "Pendente",
        item.category_id ? categoryNames.get(item.category_id) ?? "" : "",
        item.cost_center_id ? costCenterNames.get(item.cost_center_id) ?? "" : "",
        item.account_id ? accountNames.get(item.account_id) ?? "" : "",
        item.partner_id ? partnerNames.get(item.partner_id) ?? "" : "",
        Number(item.amount).toFixed(2).replace(".", ","),
      ];
    });

    const csv = [header, ...rows]
      .map((row) => row.map((cell) => csvCell(cell)).join(";"))
      .join("\r\n");

    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `valora-fluxo-${startDate}-a-${endDate}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  const filtered = view === "cashflow" || view === "dre";
  const loadFailed = Boolean(error) && !loading && transactions.length === 0;
  const topExpenses = categoryBreakdown
    .filter((item) => item.expense > 0)
    .sort((a, b) => b.expense - a.expense)
    .slice(0, 6);
  const paid = basis === "realized";

  return (
    <>
      <PageHeader
        title="Relatórios"
        description="Fluxo de caixa, projeção, cenários e DRE gerencial em uma visão integrada."
        actions={filtered && (
          <button
            type="button"
            className="ghost"
            onClick={exportCsv}
            disabled={
              view === "dre"
                ? dreTransactions.length === 0
                : filteredTransactions.length === 0
            }
          >
            <InterfaceIcon name="download" /> Exportar CSV
          </button>
        )}
      />

      <Segmented
        className="view-tabs"
        label="Tipo de relatório"
        value={view}
        onChange={(next) => {
          setView(next);
          if (next !== "cashflow") setTypeFilter("all");
        }}
        options={[
          { value: "cashflow", label: "Fluxo de caixa" },
          { value: "projection", label: "Projeção" },
          { value: "scenarios", label: "Cenários" },
          { value: "dre", label: "DRE" },
        ]}
      />

      {filtered && (
        <section className="panel filter-panel" aria-label="Filtros do relatório">
          <div className="toolbar">
            <div className="toolbar-group">
              <Segmented
                label="Visão"
                value={basis}
                onChange={setBasis}
                options={[
                  { value: "realized", label: "Realizado" },
                  { value: "scheduled", label: "Previsto" },
                ]}
              />
              <Segmented
                label="Período"
                value={activePreset}
                onChange={(preset) => { if (preset) applyPreset(preset); }}
                options={[
                  { value: "month", label: "Este mês" },
                  { value: "90days", label: "90 dias" },
                  { value: "year", label: "Este ano" },
                ]}
              />
              <label>
                De
                <DateInput value={startDate} onChange={(event) => setStartDate(event.target.value)} />
              </label>
              <label>
                Até
                <DateInput value={endDate} min={startDate} onChange={(event) => setEndDate(event.target.value)} />
              </label>
            </div>

            <div className="toolbar-group">
              {view === "cashflow" && (
                <select
                  aria-label="Tipo"
                  value={typeFilter}
                  onChange={(event) =>
                    setTypeFilter(event.target.value as "all" | TransactionType)
                  }
                >
                  <option value="all">Receitas e despesas</option>
                  <option value="income">Somente receitas</option>
                  <option value="expense">Somente despesas</option>
                </select>
              )}
              <select
                aria-label="Categoria"
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value)}
              >
                <option value="">Todas as categorias</option>
                {categories.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
              <select
                aria-label="Centro de custo"
                value={costCenterFilter}
                onChange={(event) => setCostCenterFilter(event.target.value)}
              >
                <option value="">Todos os centros</option>
                {costCenters.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
              <select
                aria-label="Conta"
                value={accountFilter}
                onChange={(event) => setAccountFilter(event.target.value)}
              >
                <option value="">Todas as contas</option>
                {accounts.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </div>
          </div>
        </section>
      )}

      {filtered && !loadFailed && error && <Notice tone="error">{error}</Notice>}

      {view === "projection" ? (
        <CashFlowProjection />
      ) : view === "scenarios" ? (
        <FinancialScenarios />
      ) : loading ? (
        <LoadingState label="Montando o relatório" shape="page" rows={6} />
      ) : loadFailed ? (
        <section className="panel">
          <LoadErrorState
            title="Não foi possível montar o relatório"
            message={error}
            onRetry={() => void load()}
          />
        </section>
      ) : view === "cashflow" ? (
        filteredTransactions.length === 0 ? (
          <section className="panel">
            <EmptyState icon="chart" title="Nenhuma movimentação com estes filtros">
              {paid
                ? "O fluxo realizado usa lançamentos já pagos ou recebidos no período. Amplie as datas ou veja o previsto."
                : "O fluxo previsto usa a data de vencimento dos lançamentos. Amplie as datas ou limpe os filtros."}
            </EmptyState>
          </section>
        ) : (
        <>
          <MetricStrip label="Resumo do fluxo de caixa">
            <Metric
              lead
              label="Resultado"
              value={money.format(summary.result)}
              note={plural(summary.count, "lançamento no período", "lançamentos no período")}
              tone={summary.result < 0 ? "negative" : "neutral"}
            />
            <Metric
              label="Receitas"
              value={money.format(summary.income)}
              note={paid ? "Recebidas no período" : "Previstas no período"}
            />
            <Metric
              label="Despesas"
              value={money.format(summary.expense)}
              note={paid ? "Pagas no período" : "Previstas no período"}
            />
            <Metric
              label="Margem gerencial"
              value={summary.income > 0 ? percent.format(summary.margin) : "—"}
              note="Resultado sobre as receitas"
              tone={summary.margin < 0 ? "negative" : "neutral"}
            />
          </MetricStrip>

          <div className="main-aside">
            <section className="panel">
              <PanelHeader
                title="Fluxo mensal"
                description={paid ? "Movimentações pela data da baixa." : "Movimentações pela data de vencimento."}
              />
              {monthlyFlow.length === 1 ? (
                <div className="single-period">
                  <RankList
                    label={`Receitas e despesas em ${monthTitle(monthlyFlow[0].key).toLowerCase()}`}
                    tone="income"
                    items={[
                      { key: "income", label: "Receitas", value: monthlyFlow[0].income, tone: "income" },
                      { key: "expense", label: "Despesas", value: monthlyFlow[0].expense, tone: "expense" },
                    ]}
                  />
                  <p>
                    O período tem só {monthTitle(monthlyFlow[0].key).toLowerCase()}.
                    {activePreset !== "90days" && (
                      <button type="button" className="text-button" onClick={() => applyPreset("90days")}>
                        Comparar os últimos 90 dias
                      </button>
                    )}
                  </p>
                </div>
              ) : (
                <TimeChart
                  label="Receitas e despesas por mês"
                  points={monthlyFlow.map((item) => ({
                    key: item.key,
                    label: item.label,
                    title: monthTitle(item.key),
                  }))}
                  panes={[
                    {
                      key: "flow",
                      series: [
                        { key: "income", label: "Receitas", tone: "income", kind: "bar", values: monthlyFlow.map((item) => item.income) },
                        { key: "expense", label: "Despesas", tone: "expense", kind: "bar", values: monthlyFlow.map((item) => item.expense) },
                      ],
                    },
                  ]}
                  footer={[{ label: "Resultado", values: monthlyFlow.map((item) => item.result) }]}
                />
              )}
            </section>

            <section className="panel">
              <PanelHeader title="Maiores despesas" description="Categorias que mais consumiram caixa no período." />
              {topExpenses.length === 0 ? (
                <p className="empty-inline">Nenhuma despesa no período.</p>
              ) : (
                <RankList
                  label="Maiores despesas do período"
                  tone="expense"
                  items={topExpenses.map((item) => ({ key: item.id, label: item.name, value: item.expense }))}
                />
              )}
            </section>
          </div>

          <div className="split-grid">
            <section className="panel table-panel">
              <PanelHeader title="Por categoria" description="Composição de receitas e despesas." />
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Categoria</th>
                      <th className="num">Receitas</th>
                      <th className="num">Despesas</th>
                      <th className="num">Movimentado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoryBreakdown.map((item) => (
                      <tr key={item.id}>
                        <td><strong>{item.name}</strong></td>
                        <td className={item.income ? "num" : "num cell-muted"}>{money.format(item.income)}</td>
                        <td className={item.expense ? "num" : "num cell-muted"}>{money.format(item.expense)}</td>
                        <td className="num"><strong>{money.format(item.total)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel table-panel">
              <PanelHeader title="Por centro de custo" description="Resultado por área, obra ou projeto." />
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Centro de custo</th>
                      <th className="num">Receitas</th>
                      <th className="num">Despesas</th>
                      <th className="num">Resultado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {costCenterBreakdown.map((item) => (
                      <tr key={item.id}>
                        <td><strong>{item.name}</strong></td>
                        <td className={item.income ? "num" : "num cell-muted"}>{money.format(item.income)}</td>
                        <td className={item.expense ? "num" : "num cell-muted"}>{money.format(item.expense)}</td>
                        <td className="num">
                          <strong className={item.result < 0 ? "is-negative" : undefined}>
                            {money.format(item.result)}
                          </strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section className="panel table-panel">
            <PanelHeader
              title="Lançamentos do período"
              description="Tudo o que compõe os números acima."
              aside={plural(filteredTransactions.length, "registro", "registros")}
            />
            <div className="table-scroll table-scroll--sticky">
              <table>
                <thead>
                  <tr>
                    <th>{paid ? "Baixa" : "Vencimento"}</th>
                    <th>Descrição</th>
                    <th>Tipo</th>
                    <th>Categoria</th>
                    <th>Centro de custo</th>
                    <th>Conta</th>
                    <th className="num">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTransactions.map((item) => {
                    const referenceDate = dateForTransaction(item, basis);
                    return (
                      <tr key={item.id}>
                        <td className="num-date">{referenceDate ? formatDate(referenceDate) : "—"}</td>
                        <td>
                          <strong>{item.description}</strong>
                          {item.partner_id && (
                            <small className="cell-subtitle">
                              {partnerNames.get(item.partner_id) ?? "Cadastro removido"}
                            </small>
                          )}
                        </td>
                        <td><Flow type={item.type} /></td>
                        <td>{item.category_id ? categoryNames.get(item.category_id) ?? "—" : "—"}</td>
                        <td>{item.cost_center_id ? costCenterNames.get(item.cost_center_id) ?? "—" : "—"}</td>
                        <td>{item.account_id ? accountNames.get(item.account_id) ?? "—" : "—"}</td>
                        <td className={`amount ${item.type}`}>
                          {flowMoney(item.type, Number(item.amount))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
        )
      ) : (
        <>
          {!dreSchemaReady && (
            <Notice tone="warning" title="Classificação da DRE ainda não ativada">
              Enquanto isso, o Valora classifica cada lançamento só pelo tipo: receita ou despesa.
              <details className="disclosure">
                <summary>Detalhe técnico</summary>
                Aplique a migration <code>20261029_014_professional_dre.sql</code> no Supabase.
              </details>
            </Notice>
          )}

          <MetricStrip label="Resumo da DRE">
            <Metric
              lead
              label="Resultado líquido"
              value={money.format(dre.netResult)}
              note={`Margem líquida ${dre.revenue > 0 ? percent.format(dre.netMargin) : "—"}`}
              tone={dre.netResult < 0 ? "negative" : "neutral"}
            />
            <Metric
              label="Receita líquida"
              value={money.format(dre.netRevenue)}
              note={
                variation(dre.netRevenue, previousDre.netRevenue) === null
                  ? "Sem período anterior para comparar"
                  : `${changeText(dre.netRevenue, previousDre.netRevenue)} ante o período anterior`
              }
              tone={dre.netRevenue < 0 ? "negative" : "neutral"}
            />
            <Metric
              label="Lucro bruto"
              value={money.format(dre.grossProfit)}
              note={`Margem bruta ${dre.netRevenue > 0 ? percent.format(dre.grossMargin) : "—"}`}
              tone={dre.grossProfit < 0 ? "negative" : "neutral"}
            />
            <Metric
              label="Resultado operacional"
              value={money.format(dre.operatingResult)}
              note={`Margem operacional ${dre.netRevenue > 0 ? percent.format(dre.operatingMargin) : "—"}`}
              tone={dre.operatingResult < 0 ? "negative" : "neutral"}
            />
          </MetricStrip>

          <div className="main-aside">
            <section className="panel panel--flush">
              <PanelHeader
                title="DRE gerencial"
                description={
                  paid
                    ? "Regime de caixa, com lançamentos já pagos ou recebidos."
                    : "Visão prevista, pela data de vencimento."
                }
                aside={
                  <span className="period-pair">
                    <span>Atual: {formatDate(startDate)} a {formatDate(endDate)}</span>
                    <span>Anterior: {formatDate(period.start)} a {formatDate(period.end)}</span>
                  </span>
                }
              />
              <Statement
                label="Demonstração do resultado do período"
                columns={["Atual", "Anterior", "Variação"]}
                rows={dreRows.map((row) => ({
                  key: row.key,
                  label: row.label,
                  kind: row.kind as "line" | "subtotal" | "total",
                  value: row.current,
                  previous: row.previous,
                }))}
              />
            </section>

            <section className="panel">
              <PanelHeader title="Maiores gastos" description="O que mais pesou no resultado do período." />
              {topExpenses.length === 0 ? (
                <p className="empty-inline">Nenhuma despesa no período.</p>
              ) : (
                <RankList
                  label="Maiores gastos do período"
                  tone="expense"
                  items={topExpenses.map((item) => ({ key: item.id, label: item.name, value: item.expense }))}
                />
              )}
            </section>
          </div>

          <section className="panel table-panel">
            <PanelHeader
              title="Evolução mensal"
              description="Receita líquida, lucro bruto e resultado, mês a mês."
            />
            {monthlyDre.length === 0 ? (
              <p className="empty-inline">Nenhum lançamento no período escolhido.</p>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Mês</th>
                      <th className="num">Receita líquida</th>
                      <th className="num">Lucro bruto</th>
                      <th className="num">Resultado operacional</th>
                      <th className="num">Resultado líquido</th>
                      <th className="num">Margem líquida</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyDre.map((month) => (
                      <tr key={month.key}>
                        <td><strong>{monthTitle(month.key)}</strong></td>
                        <td className="num">{money.format(month.netRevenue)}</td>
                        <td className={month.grossProfit < 0 ? "num is-negative" : "num"}>
                          {money.format(month.grossProfit)}
                        </td>
                        <td className={month.operatingResult < 0 ? "num is-negative" : "num"}>
                          {money.format(month.operatingResult)}
                        </td>
                        <td className="num">
                          <strong className={month.netResult < 0 ? "is-negative" : undefined}>
                            {money.format(month.netResult)}
                          </strong>
                        </td>
                        <td className="num">
                          {month.revenue > 0 ? percent.format(month.netMargin) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <PageNote>
            As margens bruta e operacional são calculadas sobre a receita líquida; a margem líquida, sobre a receita bruta.
            Cada lançamento entra na linha definida em “Grupo na DRE”, na tela Categorias. Sem categoria, ou quando o
            grupo não aceita o tipo do lançamento, as receitas vão para Receita bruta e as despesas, para Despesas
            operacionais.
          </PageNote>
        </>
      )}
    </>
  );
}
