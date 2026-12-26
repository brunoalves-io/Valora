import { MonthPicker } from "./MonthPicker";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import { useCompany } from "../contexts/CompanyContext";
import { startOfLocalDay } from "../lib/dates";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import {
  Badge,
  EmptyState,
  LoadErrorState,
  LoadingState,
  Meter,
  MeterKey,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  PageNote,
  PanelHeader,
  percentFormat,
  plural,
} from "./ui";

type BudgetScope = "category" | "cost_center";
type GoalKind = "revenue" | "expense" | "cash";
type TransactionType = "income" | "expense";

type Category = {
  id: string;
  name: string;
  type: "income" | "expense" | "both";
  active: boolean;
};

type CostCenter = {
  id: string;
  name: string;
  active: boolean;
};

type Budget = {
  id: string;
  scope: BudgetScope;
  category_id: string | null;
  cost_center_id: string | null;
  amount: number | string;
  alert_percent: number;
  active: boolean;
};

type Goal = {
  id: string;
  kind: GoalKind;
  amount: number | string;
  active: boolean;
};

type Transaction = {
  id: string;
  type: TransactionType;
  amount: number | string;
  status: "paid" | "pending" | "cancelled";
  due_date: string;
  paid_at: string | null;
  category_id: string | null;
  cost_center_id: string | null;
  account_id: string | null;
};

type Account = {
  id: string;
  opening_balance: number | string;
  active: boolean;
};

type DeleteTarget =
  | { kind: "budget"; id: string; label: string }
  | { kind: "goal"; id: string; label: string };


const percent = percentFormat(0, 1);

const goalLabels: Record<GoalKind, string> = {
  revenue: "Meta de receita",
  expense: "Limite de despesas",
  cash: "Saldo mínimo",
};

function currentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function periodStart(month: string) {
  return `${month}-01`;
}

function nextMonthStart(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const next = new Date(year, monthNumber, 1, 12);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
}

function periodEnd(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber, 0, 12).toISOString().slice(0, 10);
}

function monthLabel(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber - 1, 1, 12)
    .toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    .replace(/^./, (value) => value.toUpperCase());
}

function moneyInput(value: number | string) {
  return Number(value).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (!clean) return 0;
  const normalized = clean.includes(",")
    ? clean.replace(/\./g, "").replace(",", ".")
    : clean;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function PlanningPage() {
  const { activeCompany, activeRole } = useCompany();
  const [month, setMonth] = useState(currentMonthValue());
  const [categories, setCategories] = useState<Category[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [monthTransactions, setMonthTransactions] = useState<Transaction[]>([]);
  const [paidTransactions, setPaidTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingBudget, setSavingBudget] = useState(false);
  const [savingGoal, setSavingGoal] = useState(false);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [budgetForm, setBudgetForm] = useState({
    scope: "category" as BudgetScope,
    targetId: "",
    amount: "",
    alertPercent: 80,
  });
  const [goalForm, setGoalForm] = useState({
    kind: "revenue" as GoalKind,
    amount: "",
  });

  const [openForm, setOpenForm] = useState<"budget" | "goal" | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [saved, setSaved] = useState("");

  const canConfigure = activeRole !== "viewer";

  async function refreshPlanningAlerts() {
    if (!supabase || !activeCompany || month !== currentMonthValue()) return;
    await supabase.rpc("refresh_financial_planning_alerts", {
      p_company_id: activeCompany.id,
    });
  }

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);
  // Saving may end after the month changed: the list follows the month chosen now, and its form stays as it is.
  const chosenMonth = useRef(month);
  chosenMonth.current = month;
  // False until the month chosen is read: the lists are still of the one before, not to be shown or saved over.
  const [ready, setReady] = useState(false);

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

    const start = periodStart(chosenMonth.current);
    const end = periodEnd(chosenMonth.current);
    const next = nextMonthStart(chosenMonth.current);

    const [
      categoryResult,
      costCenterResult,
      budgetResult,
      goalResult,
      paidMonthResult,
      pendingMonthResult,
      accountResult,
      allPaidResult,
    ] = await Promise.all([
      supabase
        .from("categories")
        .select("id, name, type, active")
        .eq("company_id", activeCompany.id)
        .eq("active", true)
        .order("name"),
      supabase
        .from("cost_centers")
        .select("id, name, active")
        .eq("company_id", activeCompany.id)
        .eq("active", true)
        .order("name"),
      supabase
        .from("financial_budgets")
        .select("id, scope, category_id, cost_center_id, amount, alert_percent, active")
        .eq("company_id", activeCompany.id)
        .eq("period_start", start)
        .eq("active", true)
        .order("created_at"),
      supabase
        .from("financial_goals")
        .select("id, kind, amount, active")
        .eq("company_id", activeCompany.id)
        .eq("period_start", start)
        .eq("active", true)
        .order("kind"),
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select("id, type, amount, status, due_date, paid_at, category_id, cost_center_id, account_id", { count: "exact" })
          .eq("company_id", companyId)
          .eq("status", "paid")
          .gte("paid_at", startOfLocalDay(start))
          .lt("paid_at", startOfLocalDay(next))
          .order("id")
          .range(from, to),
      ),
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select("id, type, amount, status, due_date, paid_at, category_id, cost_center_id, account_id", { count: "exact" })
          .eq("company_id", companyId)
          .eq("status", "pending")
          .gte("due_date", start)
          .lte("due_date", end)
          .order("id")
          .range(from, to),
      ),
      supabase
        .from("financial_accounts")
        .select("id, opening_balance, active")
        .eq("company_id", activeCompany.id)
        .eq("active", true),
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select("id, type, amount, status, due_date, paid_at, category_id, cost_center_id, account_id", { count: "exact" })
          .eq("company_id", companyId)
          .eq("status", "paid")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    const firstError = [
      categoryResult.error,
      costCenterResult.error,
      budgetResult.error,
      goalResult.error,
      paidMonthResult.error,
      pendingMonthResult.error,
      accountResult.error,
      allPaidResult.error,
    ].find(Boolean);

    loaded.current = !firstError;
    if (firstError) {
      setError(firstError.message);
    } else {
      setCategories((categoryResult.data ?? []) as Category[]);
      setCostCenters((costCenterResult.data ?? []) as CostCenter[]);
      setBudgets((budgetResult.data ?? []) as Budget[]);
      setGoals((goalResult.data ?? []) as Goal[]);
      setMonthTransactions([...paidMonthResult.data, ...pendingMonthResult.data]);
      setAccounts((accountResult.data ?? []) as Account[]);
      setPaidTransactions(allPaidResult.data);
      setReady(true);
    }

    setLoading(false);
  }

  useEffect(() => {
    setReady(false);
    setBudgetForm({
      scope: "category",
      targetId: "",
      amount: "",
      alertPercent: 80,
    });
    setGoalForm({ kind: "revenue", amount: "" });
    setOpenForm(null);
    setEditingLabel("");
    setSaved("");
    void load();
  }, [activeCompany?.id, month]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  const categoryMap = useMemo(
    () => new Map(categories.map((item) => [item.id, item.name])),
    [categories],
  );

  const costCenterMap = useMemo(
    () => new Map(costCenters.map((item) => [item.id, item.name])),
    [costCenters],
  );

  const budgetRows = useMemo(() => {
    return budgets
      .map((budget) => {
        const relevant = monthTransactions.filter((item) => {
          if (item.type !== "expense") return false;
          if (budget.scope === "category") return item.category_id === budget.category_id;
          return item.cost_center_id === budget.cost_center_id;
        });

        const realized = relevant
          .filter((item) => item.status === "paid")
          .reduce((sum, item) => sum + Number(item.amount), 0);
        const pending = relevant
          .filter((item) => item.status === "pending")
          .reduce((sum, item) => sum + Number(item.amount), 0);
        const committed = realized + pending;
        const amount = Number(budget.amount);
        const ratio = amount > 0 ? committed / amount : 0;

        return {
          ...budget,
          name:
            budget.scope === "category"
              ? categoryMap.get(budget.category_id ?? "") ?? "Categoria removida"
              : costCenterMap.get(budget.cost_center_id ?? "") ?? "Centro removido",
          realized,
          pending,
          committed,
          remaining: amount - committed,
          ratio,
          status:
            committed >= amount
              ? ("exceeded" as const)
              : ratio >= budget.alert_percent / 100
                ? ("warning" as const)
                : ("healthy" as const),
        };
      })
      .sort((a, b) => b.ratio - a.ratio);
  }, [budgets, monthTransactions, categoryMap, costCenterMap]);

  const financials = useMemo(() => {
    const revenueRealized = monthTransactions
      .filter((item) => item.type === "income" && item.status === "paid")
      .reduce((sum, item) => sum + Number(item.amount), 0);
    const revenuePending = monthTransactions
      .filter((item) => item.type === "income" && item.status === "pending")
      .reduce((sum, item) => sum + Number(item.amount), 0);
    const expenseRealized = monthTransactions
      .filter((item) => item.type === "expense" && item.status === "paid")
      .reduce((sum, item) => sum + Number(item.amount), 0);
    const expensePending = monthTransactions
      .filter((item) => item.type === "expense" && item.status === "pending")
      .reduce((sum, item) => sum + Number(item.amount), 0);

    const openingBalance = accounts.reduce(
      (sum, item) => sum + Number(item.opening_balance ?? 0),
      0,
    );
    const activeAccountIds = new Set(accounts.map((item) => item.id));
    const realizedNet = paidTransactions
      .filter(
        (item) =>
          Boolean(item.account_id) &&
          activeAccountIds.has(item.account_id as string),
      )
      .reduce(
        (sum, item) =>
          sum + (item.type === "income" ? Number(item.amount) : -Number(item.amount)),
        0,
      );

    return {
      revenueRealized,
      revenuePending,
      expenseRealized,
      expensePending,
      currentBalance: openingBalance + realizedNet,
    };
  }, [monthTransactions, accounts, paidTransactions]);

  const goalRows = useMemo(() => {
    return goals.map((goal) => {
      const target = Number(goal.amount);
      let realized = 0;
      let projected = 0;
      let direction: "minimum" | "maximum" = "minimum";

      if (goal.kind === "revenue") {
        realized = financials.revenueRealized;
        projected = financials.revenueRealized + financials.revenuePending;
      } else if (goal.kind === "expense") {
        direction = "maximum";
        realized = financials.expenseRealized;
        projected = financials.expenseRealized + financials.expensePending;
      } else {
        realized = financials.currentBalance;
        projected = financials.currentBalance;
      }

      const ratio = target > 0 ? realized / target : 0;
      const projectedRatio = target > 0 ? projected / target : 0;
      const healthy =
        direction === "maximum" ? projected <= target : projected >= target;

      return {
        ...goal,
        target,
        realized,
        projected,
        ratio,
        projectedRatio,
        direction,
        healthy,
      };
    });
  }, [goals, financials]);

  const summary = useMemo(() => {
    const totalBudget = budgetRows.reduce((sum, item) => sum + Number(item.amount), 0);
    return {
      totalBudget,
      budgets: budgetRows.length,
      warning: budgetRows.filter((item) => item.status === "warning").length,
      exceeded: budgetRows.filter((item) => item.status === "exceeded").length,
    };
  }, [budgetRows]);

  function budgetLabel(scope: BudgetScope, targetId: string) {
    return (scope === "category" ? categoryMap : costCenterMap).get(targetId) ?? "destino selecionado";
  }

  function closeForm() {
    setOpenForm(null);
    setEditingLabel("");
    setError("");
    setSaved("");
    setBudgetForm({ scope: "category", targetId: "", amount: "", alertPercent: 80 });
    setGoalForm({ kind: "revenue", amount: "" });
  }

  function openNew(form: "budget" | "goal") {
    closeForm();
    setOpenForm(form);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Saving a budget or a goal that already exists updates it: editing only fills the same form.
  function editBudget(item: Budget, label: string) {
    closeForm();
    setBudgetForm({
      scope: item.scope,
      targetId: (item.scope === "category" ? item.category_id : item.cost_center_id) ?? "",
      amount: moneyInput(item.amount),
      alertPercent: item.alert_percent,
    });
    setEditingLabel(label);
    setOpenForm("budget");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function editGoal(goal: Goal) {
    closeForm();
    setGoalForm({ kind: goal.kind, amount: moneyInput(goal.amount) });
    setEditingLabel(goalLabels[goal.kind]);
    setOpenForm("goal");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveBudget(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany || !canConfigure) return;

    const amount = parseMoney(budgetForm.amount);
    if (!budgetForm.targetId || amount <= 0) {
      setError("Escolha a categoria/centro de custo e informe um orçamento válido.");
      return;
    }

    setSavingBudget(true);
    setError("");
    setSaved("");

    const existing = budgets.find((item) =>
      budgetForm.scope === "category"
        ? item.scope === "category" && item.category_id === budgetForm.targetId
        : item.scope === "cost_center" && item.cost_center_id === budgetForm.targetId,
    );

    const payload = {
      company_id: activeCompany.id,
      period_start: periodStart(month),
      scope: budgetForm.scope,
      category_id: budgetForm.scope === "category" ? budgetForm.targetId : null,
      cost_center_id: budgetForm.scope === "cost_center" ? budgetForm.targetId : null,
      amount,
      alert_percent: Math.max(1, Math.min(100, budgetForm.alertPercent)),
      active: true,
      updated_at: new Date().toISOString(),
    };

    const result = existing
      ? await supabase
          .from("financial_budgets")
          .update(payload)
          .eq("id", existing.id)
          .eq("company_id", activeCompany.id)
      : await supabase.from("financial_budgets").insert(payload);

    if (result.error) {
      setError(result.error.message);
    } else {
      if (chosenMonth.current === month) {
        setBudgetForm({
          scope: budgetForm.scope,
          targetId: "",
          amount: "",
          alertPercent: 80,
        });
        setSaved(`Orçamento de ${budgetLabel(budgetForm.scope, budgetForm.targetId)} salvo em ${money.format(amount)}.`);
        if (editingLabel) setOpenForm(null);
        setEditingLabel("");
      }
      await refreshPlanningAlerts();
      await load();
    }

    setSavingBudget(false);
  }

  async function saveGoal(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany || !canConfigure) return;

    const amount = parseMoney(goalForm.amount);
    if (amount <= 0) {
      setError("Informe um valor válido para a meta.");
      return;
    }

    setSavingGoal(true);
    setError("");
    setSaved("");

    const existing = goals.find((item) => item.kind === goalForm.kind);
    const payload = {
      company_id: activeCompany.id,
      period_start: periodStart(month),
      kind: goalForm.kind,
      amount,
      active: true,
      updated_at: new Date().toISOString(),
    };

    const result = existing
      ? await supabase
          .from("financial_goals")
          .update(payload)
          .eq("id", existing.id)
          .eq("company_id", activeCompany.id)
      : await supabase.from("financial_goals").insert(payload);

    if (result.error) {
      setError(result.error.message);
    } else {
      if (chosenMonth.current === month) {
        setGoalForm({ kind: goalForm.kind, amount: "" });
        setSaved(`${goalLabels[goalForm.kind]} salva em ${money.format(amount)}.`);
        if (editingLabel) setOpenForm(null);
        setEditingLabel("");
      }
      await refreshPlanningAlerts();
      await load();
    }

    setSavingGoal(false);
  }

  async function confirmDelete() {
    if (!supabase || !activeCompany || !deleteTarget || !canConfigure) return;
    setDeleting(true);
    setError("");

    const table =
      deleteTarget.kind === "budget" ? "financial_budgets" : "financial_goals";

    const { error: deleteError } = await supabase
      .from(table)
      .delete()
      .eq("id", deleteTarget.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(deleteError.message);
    } else {
      await refreshPlanningAlerts();
      await load();
      setDeleteTarget(null);
    }

    setDeleting(false);
  }

  const targetOptions =
    budgetForm.scope === "category"
      ? categories.filter((item) => item.type === "expense" || item.type === "both")
      : costCenters;

  const loadFailed = !loading && !ready;
  const period = monthLabel(month).toLowerCase();
  const budgetsAtRisk = summary.warning + summary.exceeded;
  const newBudgetButton = canConfigure && (
    <button type="button" className="primary" onClick={() => openNew("budget")}>
      <span className="button-plus">+</span> Novo orçamento
    </button>
  );

  return (
    <>
      <PageHeader
        title="Planejamento"
        description="Defina limites mensais, acompanhe o comprometimento e antecipe desvios."
        actions={
          <>
            <MonthPicker label="Período" value={month} onChange={(value) => setMonth(value)} />
            {canConfigure && (openForm ? (
              <button type="button" className="ghost" onClick={closeForm}>Fechar</button>
            ) : !loadFailed && (
              <>
                <button type="button" className="ghost" onClick={() => openNew("goal")}>
                  <span className="button-plus">+</span> Nova meta
                </button>
                {newBudgetButton}
              </>
            ))}
          </>
        }
      />

      {!openForm && !loadFailed && error && <Notice tone="error">{error}</Notice>}
      {!openForm && saved && <Notice tone="success">{saved}</Notice>}

      {canConfigure && openForm === "budget" && (
        <form className="panel form-panel" onSubmit={saveBudget}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingLabel ? "Editar orçamento" : "Novo orçamento"}</h2>
              <p>
                {editingLabel
                  ? `${editingLabel}, ${period}.`
                  : `Limite de despesas em ${period}. Se o destino já tiver orçamento, o valor é atualizado.`}
              </p>
            </div>
            <div className="form-grid">
              <label className="col-6">
                Controlar por
                <select
                  value={budgetForm.scope}
                  disabled={Boolean(editingLabel)}
                  onChange={(event) =>
                    setBudgetForm({
                      ...budgetForm,
                      scope: event.target.value as BudgetScope,
                      targetId: "",
                    })
                  }
                >
                  <option value="category">Categoria</option>
                  <option value="cost_center">Centro de custo</option>
                </select>
              </label>
              <label className="col-6">
                {budgetForm.scope === "category" ? "Categoria" : "Centro de custo"}
                <select
                  value={budgetForm.targetId}
                  disabled={Boolean(editingLabel)}
                  onChange={(event) =>
                    setBudgetForm({ ...budgetForm, targetId: event.target.value })
                  }
                  required
                >
                  <option value="">Selecione</option>
                  {targetOptions.map((item) => (
                    <option value={item.id} key={item.id}>{item.name}</option>
                  ))}
                </select>
              </label>
              <label className="col-6">
                Limite do mês
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    value={budgetForm.amount}
                    onChange={(event) =>
                      setBudgetForm({ ...budgetForm, amount: event.target.value })
                    }
                    inputMode="decimal"
                    placeholder="0,00"
                    required
                  />
                </span>
              </label>
              <label className="col-6">
                Avisar quando chegar a
                <span className="input-group">
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={budgetForm.alertPercent}
                    onChange={(event) =>
                      setBudgetForm({
                        ...budgetForm,
                        alertPercent: Number(event.target.value),
                      })
                    }
                  />
                  <span aria-hidden="true">%</span>
                </span>
                <small>Percentual do limite já pago ou comprometido.</small>
              </label>
            </div>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          {saved && <Notice tone="success">{saved}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={closeForm}>Cancelar</button>
            <button className="primary" disabled={savingBudget || !ready} aria-busy={savingBudget || undefined}>
              {savingBudget ? "Salvando" : editingLabel ? "Salvar alterações" : "Salvar orçamento"}
            </button>
          </div>
        </form>
      )}

      {canConfigure && openForm === "goal" && (
        <form className="panel form-panel" onSubmit={saveGoal}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingLabel ? "Editar meta" : "Nova meta"}</h2>
              <p>
                {editingLabel
                  ? `${editingLabel}, ${period}.`
                  : `Objetivo da empresa em ${period}. Se a meta já existir, o valor é atualizado.`}
              </p>
            </div>
            <div className="form-grid">
              <label className="col-6">
                Meta
                <select
                  value={goalForm.kind}
                  disabled={Boolean(editingLabel)}
                  onChange={(event) =>
                    setGoalForm({ ...goalForm, kind: event.target.value as GoalKind })
                  }
                >
                  <option value="revenue">Receita do mês</option>
                  <option value="expense">Limite de despesas</option>
                  <option value="cash">Saldo mínimo</option>
                </select>
              </label>
              <label className="col-6">
                Valor
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    value={goalForm.amount}
                    onChange={(event) => setGoalForm({ ...goalForm, amount: event.target.value })}
                    inputMode="decimal"
                    placeholder="0,00"
                    required
                  />
                </span>
              </label>
            </div>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          {saved && <Notice tone="success">{saved}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={closeForm}>Cancelar</button>
            <button className="primary" disabled={savingGoal || !ready} aria-busy={savingGoal || undefined}>
              {savingGoal ? "Salvando" : editingLabel ? "Salvar alterações" : "Salvar meta"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <LoadingState label="Montando o planejamento" shape="page" rows={5} />
      ) : loadFailed ? (
        <section className="panel">
          <LoadErrorState
            title="Não foi possível carregar o planejamento"
            message={error || "Tente de novo em instantes."}
            onRetry={() => void load()}
          />
        </section>
      ) : (
        <>
          <MetricStrip label={`Resumo do planejamento em ${period}`}>
            <Metric
              label="Limites cadastrados"
              value={money.format(summary.totalBudget)}
              note={`${plural(summary.budgets, "orçamento", "orçamentos")} no mês`}
            />
            <Metric
              label="Receita realizada"
              value={money.format(financials.revenueRealized)}
              note={`Prevista: ${money.format(financials.revenueRealized + financials.revenuePending)}`}
            />
            <Metric
              label="Despesa realizada"
              value={money.format(financials.expenseRealized)}
              note={`Comprometida: ${money.format(financials.expenseRealized + financials.expensePending)}`}
            />
            <Metric
              label="Orçamentos em risco"
              value={budgetsAtRisk}
              note={
                budgetsAtRisk === 0
                  ? "Nenhum limite perto de estourar"
                  : [
                      summary.exceeded > 0 && plural(summary.exceeded, "estourado", "estourados"),
                      summary.warning > 0 && `${summary.warning} em atenção`,
                    ].filter(Boolean).join(" e ")
              }
              tone={summary.exceeded > 0 ? "negative" : summary.warning > 0 ? "warning" : "neutral"}
            />
          </MetricStrip>

          <section className="panel table-panel">
            <PanelHeader
              title="Orçamentos"
              description="O comprometido soma o que já foi pago e o que ainda vence no mês."
              aside={budgetRows.length > 0 && <MeterKey items={["Realizado", "Previsto", "Limite de alerta"]} />}
            />

            {budgetRows.length === 0 ? (
              <EmptyState
                icon="target"
                title={`Nenhum orçamento em ${period}`}
                action={!openForm && newBudgetButton}
              >
                Defina quanto a empresa pode gastar por categoria ou centro de custo. O Valora avisa quando o limite se aproxima.
              </EmptyState>
            ) : (
              <div className="table-scroll">
                <table className="planning-table">
                  <thead>
                    <tr>
                      <th>Orçamento</th>
                      <th>Uso do limite</th>
                      <th className="num">Orçado</th>
                      <th className="num">Realizado</th>
                      <th className="num">Previsto</th>
                      <th className="num">Comprometido</th>
                      <th className="num">Disponível</th>
                      {canConfigure && <th className="right"><span className="visually-hidden">Ações</span></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {budgetRows.map((item) => {
                      const amount = Number(item.amount);
                      return (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.name}</strong>
                            <span className="cell-subtitle">
                              {item.scope === "category" ? "Categoria" : "Centro de custo"}
                            </span>
                          </td>
                          <td className="cell-meter">
                            <div>
                              <Badge
                                tone={
                                  item.status === "exceeded" ? "danger"
                                  : item.status === "warning" ? "warning"
                                  : "success"
                                }
                              >
                                {item.status === "exceeded" ? "Estourado"
                                  : item.status === "warning" ? "Atenção"
                                  : "No plano"}
                              </Badge>
                              <strong>{percent.format(item.ratio)}</strong>
                            </div>
                            <Meter
                              label={`${item.name}: ${percent.format(item.ratio)} do limite comprometido, alerta em ${item.alert_percent}%`}
                              value={amount > 0 ? (item.realized / amount) * 100 : 0}
                              projected={item.ratio * 100}
                              mark={item.alert_percent}
                              tone={
                                item.status === "exceeded" ? "danger"
                                : item.status === "warning" ? "warning"
                                : "success"
                              }
                            />
                          </td>
                          <td className="num"><strong>{money.format(amount)}</strong></td>
                          <td className="num">{money.format(item.realized)}</td>
                          <td className="num">{money.format(item.pending)}</td>
                          <td className="num">{money.format(item.committed)}</td>
                          <td className="num">
                            <strong className={item.remaining < 0 ? "is-negative" : undefined}>
                              {money.format(item.remaining)}
                            </strong>
                          </td>
                          {canConfigure && (
                            <td>
                              <div className="record-actions">
                                <button
                                  className="table-action"
                                  type="button"
                                  onClick={() => editBudget(item, item.name)}
                                >
                                  Editar
                                </button>
                                <button
                                  className="table-action danger"
                                  type="button"
                                  onClick={() =>
                                    setDeleteTarget({ kind: "budget", id: item.id, label: item.name })
                                  }
                                >
                                  Excluir
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel table-panel">
            <PanelHeader
              title="Metas do mês"
              description="O que já aconteceu e a projeção até o fim do mês, comparados com o objetivo."
            />

            {goalRows.length === 0 ? (
              <EmptyState
                icon="target"
                title={`Nenhuma meta em ${period}`}
                action={!openForm && canConfigure && (
                  <button type="button" className="ghost" onClick={() => openNew("goal")}>
                    <span className="button-plus">+</span> Nova meta
                  </button>
                )}
              >
                Acompanhe a receita do mês, um limite de despesas ou o saldo mínimo em caixa.
              </EmptyState>
            ) : (
              <div className="table-scroll">
                <table className="planning-table">
                  <thead>
                    <tr>
                      <th>Meta</th>
                      <th>Progresso previsto</th>
                      <th className="num">Objetivo</th>
                      <th className="num">Realizado agora</th>
                      <th className="num">Projeção do mês</th>
                      {canConfigure && <th className="right"><span className="visually-hidden">Ações</span></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {goalRows.map((goal) => (
                      <tr key={goal.id}>
                        <td>
                          <strong>{goalLabels[goal.kind]}</strong>
                          <span className="cell-subtitle">
                            {goal.direction === "maximum" ? "Não passar do objetivo" : "Chegar ao objetivo"}
                          </span>
                        </td>
                        <td className="cell-meter">
                          <div>
                            <Badge tone={goal.healthy ? "success" : "warning"}>
                              {goal.healthy ? "No plano" : "Atenção"}
                            </Badge>
                            <strong>{percent.format(goal.projectedRatio)}</strong>
                          </div>
                          <Meter
                            label={`${goalLabels[goal.kind]}: projeção de ${percent.format(goal.projectedRatio)} do objetivo`}
                            value={goal.ratio * 100}
                            projected={goal.projectedRatio * 100}
                            tone={goal.healthy ? "success" : "warning"}
                          />
                        </td>
                        <td className="num"><strong>{money.format(goal.target)}</strong></td>
                        <td className="num">{money.format(goal.realized)}</td>
                        <td className="num">
                          <strong>{money.format(goal.projected)}</strong>
                          {goal.kind === "cash" && <span className="cell-subtitle">Saldo atual</span>}
                        </td>
                        {canConfigure && (
                          <td>
                            <div className="record-actions">
                              <button className="table-action" type="button" onClick={() => editGoal(goal)}>
                                Editar
                              </button>
                              <button
                                className="table-action danger"
                                type="button"
                                onClick={() =>
                                  setDeleteTarget({
                                    kind: "goal",
                                    id: goal.id,
                                    label: goalLabels[goal.kind],
                                  })
                                }
                              >
                                Excluir
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <PageNote>
            No mês atual, o Valora cria alertas quando um orçamento chega ao percentual configurado, quando um
            limite estoura ou quando uma meta entra em risco.
          </PageNote>
        </>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget?.kind === "budget" ? "Excluir orçamento?" : "Excluir meta?"}
        description={
          deleteTarget
            ? `Você está prestes a excluir “${deleteTarget.label}” de ${monthLabel(month)}.`
            : ""
        }
        warning="Os lançamentos financeiros não serão alterados."
        confirmLabel={deleteTarget?.kind === "budget" ? "Excluir orçamento" : "Excluir meta"}
        busy={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
